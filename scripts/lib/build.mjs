// Rendering of a base's views to one HTML page and its visual check: what "archlens build", "deliver" and "render" print
// comes back as data (warnings, quality results); refusals are errors with a code.
import { mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { normalizeModel } from './model.mjs';
import { validateModel } from './validate.mjs';
import { resolveView } from './query.mjs';
import { layoutView } from './layout.mjs';
import { viewAlertInfo } from './view-build.mjs';
import { fitsView } from './view-size.mjs';
import { summarizeView } from './view-summary.mjs';
import { emptyViewMessage } from './query-where.mjs';
import { renderHtml } from './render.mjs';
import { suggestViews } from './suggest.mjs';
import { annotateView } from './preview.mjs';
import { inspectHtml } from './deliver.mjs';
import { docToHtml } from './node-doc.mjs';

// The message is the sentence the CLI prints (no code prefix); `warnings` holds what came before the refusal.
const buildError = (code, message, extra) => Object.assign(new Error(message), { code }, extra);

/** The safe HTML of the texts in `docs` (id → text), only for nodes present in some of the laid out views. */
function docsHtml(docs, laid) {
  if (!docs) return undefined;
  const ids = new Set(laid.flatMap(v => v.nodes.map(n => n.id)));
  const out = {};
  for (const [id, text] of Object.entries(docs)) if (ids.has(id) && text?.trim()) out[id] = docToHtml(text);
  return out;
}

const NO_MAP = 'sem unidades para resumir';

/** Why a drawing that was too much for time, memory or the stack stopped; null for any other error. */
function tooMuch(e) {
  if (e?.code === 'E_VIEW_TIMEOUT') return 'o desenho passou do tempo limite';
  if (e?.code === 'E_VIEW_MEMORY') return 'o desenho passou da memória disponível';
  if (e instanceof RangeError && /call stack/i.test(e.message)) return 'desenho grande demais para o motor de layout';
  return null;
}

/** The reason of a failure as the page shows it: a coded message is written for the user, any other may name paths of the machine. */
const reasonOf = e => (/^E_/.test(e?.code ?? '') ? e.message : 'erro inesperado ao desenhar a visão');

/**
 * The page of `specs` over `raw`, each view on its own: `summarized` lists the ones shown as the summary map (too large to
 * draw, unless `full`; or stopped by time, memory or the stack, with the `reason`) and `failed` the ones left out of the
 * page, which names them. In a preview, a view that does not resolve is only a warning: the delta may have removed its
 * scope. `warnings` are the lines the CLI prints while rendering, in order ("  layout …" and "  aviso: …").
 * `draw` lays out a whole view (the map always uses layoutView); `onError` gets { key, error } with the original error of a
 * view; `limits` is for tests. Throws E_BUILD_INVALID (with `errors`) on model errors, E_BUILD_VIEW (with `failed`) when
 * nothing is left and some view failed, and E_BUILD_EMPTY when no view has content.
 */
export async function renderViews(raw, specs, { title, preview, docs, full = false, draw = layoutView, onError, limits } = {}) {
  const { errors } = validateModel(raw);
  if (errors.length) throw buildError('E_BUILD_INVALID', `${errors.length} erro(s) no modelo; corrija antes de renderizar`, { errors, warnings: [] });
  const model = normalizeModel(raw);
  const laid = [];
  const warnings = [];
  const summarized = [];
  const failed = [];
  const fail = (key, viewTitle, reason, detail = reason) => {
    failed.push({ key, title: viewTitle, reason });
    warnings.push(`  aviso: visão "${key}" ficou fora da página: ${detail}`);
  };
  const failWith = (key, viewTitle, e) => {
    const reason = reasonOf(e);
    const original = e?.message ?? String(e);
    onError?.({ key, error: e });
    fail(key, viewTitle, reason, reason === original ? reason : `${reason} (${original})`);
  };
  for (const spec of specs) {
    let view;
    try { view = resolveView(model, spec, preview ? { keep: preview.keep } : {}); } catch (e) {
      if (preview) { warnings.push(`  aviso: visão "${spec.key}" não abre na prévia: ${e.message}`); continue; }
      failWith(spec.key, spec.title ?? spec.key, e);
      continue;
    }
    if (preview) annotateView(view, preview);
    if (!view.nodes.length) { warnings.push(`  aviso: ${emptyViewMessage(model, spec, view)}`); continue; }
    let l = null, stopped = null;
    if (full || fitsView(view, limits)) {
      try { l = await draw(view); } catch (e) {
        stopped = tooMuch(e);
        if (!stopped) { failWith(view.key, view.title, e); continue; }
        onError?.({ key: view.key, error: e });
      }
    }
    if (!l) {
      const summary = summarizeView(model, view, spec);
      if (summary.kind === 'list') { fail(view.key, view.title, `${stopped ?? 'grande demais'} e ${NO_MAP}`); continue; }
      l = await layoutView(summary.view);
      summarized.push({ key: view.key, title: view.title, ...summary.full, ...(stopped ? { reason: stopped } : {}) });
      warnings.push(`  aviso: "${view.key}": ${summary.note} (${stopped ?? 'use --full para desenhar tudo'})`);
    }
    if (l.layoutStyle) warnings.push(`  layout "${spec.key}": ${l.layoutStyle}${l.layoutAuto ? ` (auto; ${Object.entries(l.layoutScores).map(([k, q]) => `${k} ${q.score}`).join(', ')})` : ' (pedido na visão)'}`);
    // no mapa, o tamanho já foi dito acima
    for (const a of viewAlertInfo(view, l)) if (!l.summary || a.kind !== 'size') warnings.push(`  aviso: ${a.text}`);
    laid.push(l);
  }
  if (!laid.length && failed.length) throw buildError('E_BUILD_VIEW', 'nenhuma visão pôde ser gerada', { warnings, failed });
  if (!laid.length) throw buildError('E_BUILD_EMPTY', 'nenhuma visão com conteúdo', { warnings });
  const subtitle = `${laid.length} visão(ões) · archlens${preview ? ' · prévia' : ''}`;
  const html = renderHtml({ title: title ?? model.name, subtitle, views: laid, failed, docs: preview ? undefined : docsHtml(docs, laid), ...(preview ? { preview: { label: preview.label } } : {}) });
  return { html, laid, warnings, summarized, failed };
}

/**
 * Renders `specs` to `out` and checks it in Chromium (screenshots under `shots`: a folder, true for "<out>.shots", false for
 * none). With `strict` and quality problems, the page goes to "<out>.rejected.html" (`rejected`) and `out` is kept.
 * Without Chromium the page is written and `available` is false, with the `reason`. The other options go to renderViews,
 * and its `summarized` and `failed` come back.
 */
export async function deliverHtml(raw, specs, out, { shots = true, strict = false, onCheck, ...opts } = {}) {
  const { html, warnings, summarized, failed } = await renderViews(raw, specs, opts);
  const stem = out.replace(/\.html?$/i, '');
  const tmp = `${stem}.candidate-${process.pid}.html`;
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(tmp, html);
  const shotsDir = typeof shots === 'string' ? shots : shots ? `${stem}.shots` : undefined;
  const report = await inspectHtml(tmp, { shotsDir, ...(onCheck ? { onCheck } : {}) });
  const problems = report.results.filter(r => r.issues.length).length;
  const res = { out, problems, results: report.results, available: report.available, ...(report.available ? {} : { reason: report.reason }), warnings, summarized, failed, shots: shotsDir };
  if (problems && strict) {
    const rejected = `${stem}.rejected.html`;
    renameSync(tmp, rejected);
    return { ...res, rejected };
  }
  renameSync(tmp, out);
  return res;
}

/** Where "archlens build" saves the page of a base: its diagrams/ folder, or next to an old single-file base. */
const diagramsDir = loc => (loc.kind === 'folder' && loc.exists ? join(loc.path, 'diagrams') : dirname(loc.path));
const pageName = loc => (loc.kind === 'folder' ? 'architecture'
  : basename(loc.path).replace(/\.(json|md)$/i, '').replace(/^ARCHITECTURE$/i, 'architecture').replace(/\.model$/, ''));

/**
 * The saved diagrams of a base: `specs` (by default its views, or the suggested ones) rendered to <dir>/<name>.html and
 * checked, with the options of deliverHtml. Does not write the document. Never throws for a missing Chromium (see deliverHtml).
 */
export async function buildDiagrams(store, raw, { dir = diagramsDir(store.locator), name, specs, preview, ...opts } = {}) {
  const model = specs ? null : normalizeModel(raw);
  const views = specs ?? (model.views.length ? model.views : suggestViews(model));
  mkdirSync(dir, { recursive: true });
  return deliverHtml(raw, views, join(dir, `${name ?? preview?.name ?? pageName(store.locator)}.html`), { ...opts, preview, docs: preview ? undefined : store.read()?.docs });
}
