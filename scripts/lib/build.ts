// @ts-nocheck
// Rendering of a base's views to one HTML page and its visual check: what "archlens build", "deliver" and "render" print
// comes back as data (warnings, quality results); refusals are errors with a code.
import { mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { normalizeModel } from './model.ts';
import { validateModel } from './validate.ts';
import { resolveView } from './query.ts';
import { layoutView } from './layout.ts';
import { viewAlertInfo } from './view-build.ts';
import { fitsView } from './view-size.ts';
import { summarizeView } from './view-summary.ts';
import { emptyViewMessage } from './query-where.ts';
import { renderHtml } from './render.ts';
import { suggestViews } from './suggest.ts';
import { annotateView } from './preview.ts';
import { inspectHtml } from './deliver.ts';
import { docToHtml } from './node-doc.ts';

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

const UNEXPECTED = 'erro inesperado ao desenhar a visão';
// The refusals of the core about a spec: their messages are written for the user and only name what the base says.
const SPEC_ERRORS = new Set(['E_UNKNOWN_REF', ...['GRANULARITY', 'GROUP', 'LEVEL', 'NESTING', 'NOTATION', 'SCOPE', 'SPEC', 'STATUS', 'STEP', 'TRAVERSE', 'VIEWPOINT', 'WHERE'].map(c => `E_VIEW_${c}`)]);

/** The reason of a failure as the page shows it, without the code. Any other error may name paths of the machine: generic text. */
const reasonOf = e => tooMuch(e) ?? (SPEC_ERRORS.has(e?.code) ? e.message.replace(`${e.code}: `, '') : UNEXPECTED);

/**
 * A resolved view laid out for the page: { laid, lines, summary? } (`summary` as in renderViews' `summarized`), or
 * { missing } with the reason when it is too large and has no map. Any other failure throws.
 */
async function layOut(model, view, spec, { full, draw, limits, onStop }) {
  const { key, title } = view;
  const lines = [];
  let laid = null, stopped = null, summary: any;
  if (full || fitsView(view, limits)) {
    try { laid = await draw(view); } catch (e) {
      stopped = tooMuch(e);
      if (!stopped) throw e;
      onStop(e);
    }
    if (!laid && !stopped) throw new Error('o desenho voltou vazio');
  }
  if (!laid) {
    const s = summarizeView(model, view, spec);
    if (s.kind === 'list') return { missing: `${stopped ?? 'grande demais'} e ${NO_MAP}` };
    laid = await layoutView(s.view);
    summary = { key, title, ...s.full, ...(stopped ? { reason: stopped } : {}) };
    lines.push(`  aviso: "${key}": ${s.note} (${stopped ?? 'use --full para desenhar tudo'})`);
  }
  if (laid.layoutStyle) lines.push(`  layout "${key}": ${laid.layoutStyle}${laid.layoutAuto ? ` (auto; ${Object.entries(laid.layoutScores).map(([k, q]) => `${k} ${q.score}`).join(', ')})` : ' (pedido na visão)'}`);
  // no mapa, o tamanho já foi dito acima
  for (const a of viewAlertInfo(view, laid)) if (!summary || a.kind !== 'size') lines.push(`  aviso: ${a.text}`);
  return { laid, lines, summary };
}

/**
 * The page of `specs` over `raw`, each view on its own: `summarized` lists the ones shown as the summary map (too large to
 * draw, unless `full`; or stopped by time, memory or the stack, with the `reason`) and `failed` the ones left out of the
 * page, which names them. In a preview, a view that does not resolve is only a warning: the delta may have removed its
 * scope. `warnings` are the lines the CLI prints while rendering, in order ("  layout …" and "  aviso: …").
 * `draw` lays out a whole view (the map always uses layoutView); `onError` gets { key, error } with the original error of a
 * view; `limits` is for tests. Throws E_BUILD_INVALID (with `errors`) on model errors, E_BUILD_VIEW (with `failed`) when
 * nothing is left and some view failed, and E_BUILD_EMPTY when no view has content. A `draw` that rejects with
 * E_VIEW_CANCELLED stops everything with that error: there is no page.
 */
export async function renderViews(raw, specs, { title, preview, docs, full = false, draw = layoutView, onError, limits } = {}) {
  const { errors } = validateModel(raw);
  if (errors.length) throw buildError('E_BUILD_INVALID', `${errors.length} erro(s) no modelo; corrija antes de renderizar`, { errors, warnings: [] });
  const model = normalizeModel(raw);
  const warnings = [];
  const failed = [];
  let drawn = []; // { key, title, laid, summary? } of the views on the page
  const fail = (key, viewTitle, reason, detail = reason) => {
    failed.push({ key, title: viewTitle, reason });
    warnings.push(`  aviso: visão "${key}" ficou fora da página: ${detail}`);
  };
  const failWith = (key, viewTitle, e) => {
    const reason = reasonOf(e);
    const original = e?.message ?? String(e);
    onError?.({ key, error: e });
    fail(key, viewTitle, reason, SPEC_ERRORS.has(e?.code) ? original : `${reason} (${original})`);
  };
  for (const spec of specs) {
    let view: any;
    try { view = resolveView(model, spec, preview ? { keep: preview.keep } : {}); } catch (e) {
      if (preview) warnings.push(`  aviso: visão "${spec.key}" não abre na prévia: ${e.message}`);
      else failWith(spec.key, spec.title ?? spec.key, e);
      continue;
    }
    const { key, title: viewTitle } = view;
    try {
      if (preview) annotateView(view, preview);
      if (!view.nodes.length) { warnings.push(`  aviso: ${emptyViewMessage(model, spec, view)}`); continue; }
      const { missing, lines, ...one } = await layOut(model, view, spec, { full, draw, limits, onStop: error => onError?.({ key, error }) });
      if (missing) { fail(key, viewTitle, missing); continue; }
      warnings.push(...lines);
      drawn.push({ key, title: viewTitle, ...one });
    } catch (e) {
      // whoever draws is shutting down: a page without the views still to come would replace a good one
      if (e?.code === 'E_VIEW_CANCELLED') throw e;
      failWith(key, viewTitle, e);
    }
  }
  const page = views => renderHtml({
    title: title ?? model.name, subtitle: `${views.length} visão(ões) · archlens${preview ? ' · prévia' : ''}`, views, failed,
    docs: preview ? undefined : docsHtml(docs, views), ...(preview ? { preview: { label: preview.label } } : {}),
  });
  const laidOf = list => list.map(d => d.laid);
  let html = null;
  try { if (drawn.length) html = page(laidOf(drawn)); } catch (e) {
    // some view does not become HTML: finds which, one by one, and the page goes without them
    const broken = new Set();
    for (const d of drawn) {
      try { page([d.laid]); } catch (err) { broken.add(d); failWith(d.key, d.title, err); }
    }
    if (!broken.size) throw e;
    drawn = drawn.filter(d => !broken.has(d));
    if (drawn.length) html = page(laidOf(drawn));
  }
  if (!drawn.length && failed.length) throw buildError('E_BUILD_VIEW', 'nenhuma visão pôde ser gerada', { warnings, failed });
  if (!drawn.length) throw buildError('E_BUILD_EMPTY', 'nenhuma visão com conteúdo', { warnings });
  return { html, laid: laidOf(drawn), warnings, summarized: drawn.flatMap(d => d.summary ?? []), failed };
}

/**
 * Renders `specs` to `out` and checks it in Chromium (screenshots under `shots`: a folder, true for "<out>.shots", false for
 * none). With `strict` and quality problems or a view that failed, the page goes to "<out>.rejected.html" (`rejected`) and `out` is kept.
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
  if (strict && (problems || failed.length)) {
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
