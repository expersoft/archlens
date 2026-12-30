// The preview of a planning draft: the base as the plan would leave it, drawn with what changes marked.
import { createHash } from 'node:crypto';
import { relationshipIds } from '../../../../scripts/lib/merge.mjs';
import { preview as previewOf, show, query } from '../../../../scripts/lib/api.mjs';
import { previewSummary, annotateView } from '../../../../scripts/lib/preview.mjs';
import { normalizeModel } from '../../../../scripts/lib/model.mjs';
import { resolveView } from '../../../../scripts/lib/query.mjs';
import { emptyViewMessage } from '../../../../scripts/lib/query-where.mjs';
import { lineDiff } from '../../../../scripts/lib/node-doc.mjs';
import { ELEMENT_TYPES } from '../../../../scripts/lib/registry.mjs';
import { subgraphOf } from '../../../../scripts/lib/store/contract.mjs';
import { navHelpers } from '../bases.mjs';
import { labelsOf } from '../catalog.mjs';
import { hideMachinePaths } from '../redact.mjs';
import { drawResolved } from '../views.mjs';
import { abortError, raceAbort } from '../ask/abort.mjs';
import { originOf } from './edits.mjs';
import { actionsFor, currentOf, flipSpec, titleFor } from '../navigation.mjs';

const TOUCHED = new Set(['added', 'changed', 'removed', 'retired']);
/** The drawing broke, not the spec. */
const DRAWING_FAILED = new Set(['E_VIEW_CRASH', 'E_VIEW_TIMEOUT', 'E_VIEW_MEMORY']);
const planError = (message, code) => Object.assign(new Error(message), { code });

// The draft's plan is made from the agent's delta with the screen edits on top: a draft with only screen edits has a
// plan and no delta.
function open(ctx, draft) {
  if (!draft.plan && !draft.delta) throw planError('o rascunho ainda não tem delta para pré-visualizar', 'E_GUI_PREVIEW');
  const { preview: p, warning } = previewOf(ctx.store, draft.plan ? { plan: draft.plan } : { delta: draft.delta });
  return { p, warning, model: normalizeModel(p.raw) };
}

const nodesOf = (model, p, spec) => {
  try { return resolveView(model, spec, { keep: p.keep }).nodes; } catch { return []; }
};

// Ids the draft touches: elements added, changed or removed, and both ends of every relationship that is.
function touchedIds(model, p) {
  const ids = new Set([...p.changes].filter(([, c]) => TOUCHED.has(c.kind)).map(([id]) => id));
  const changed = new Set([...p.relChanges].filter(([, c]) => TOUCHED.has(c.kind)).map(([id]) => id));
  if (changed.size) {
    for (const [r, id] of relationshipIds(p.raw)) if (changed.has(id)) { ids.add(r.from); ids.add(r.to); }
  }
  return [...ids].filter(id => model.elements.has(id));
}

/**
 * The change view. Without `notation`, the first that shows a touched element: containers of the one system the change
 * is in, the landscape, then ArchiMate around the touched elements (C4 ignores the purely ArchiMate ones). With it, the
 * first of that notation. A grouping is a frame, never a node: it counts only when nothing else changes, and then the
 * view is of what is in it.
 */
function changeSpec(model, p, notation) {
  const all = touchedIds(model, p), isUnit = id => model.elements.get(id).type === 'grouping';
  const touched = all.filter(id => !isUnit(id)), units = all.filter(isUnit);
  if (units.length && !touched.length) {
    const inside = { key: 'delta', title: 'O que muda', groups: { only: units } };
    return notation === 'c4' ? { ...inside, notation, level: 'landscape' } : { ...inside, notation: 'archimate', viewpoint: 'layered' };
  }
  const { systemOf } = navHelpers(model);
  const systems = new Set(touched.map(systemOf));
  const change = { key: 'delta', title: 'O que muda' };
  const c4 = { ...change, focus: touched, depth: 1 };
  const candidates = [];
  if (systems.size === 1 && !systems.has(null)) candidates.push({ ...c4, notation: 'c4', level: 'container', scope: [...systems][0] });
  candidates.push({ ...c4, notation: 'c4', level: 'landscape' });
  const archimate = { ...change, notation: 'archimate', viewpoint: 'layered', anchor: touched[0], traverse: { mode: 'both', maxDepth: 1 }, include: touched };
  const shows = s => nodesOf(model, p, s).some(n => (touched.length ? n.isFocus || touched.includes(n.id) : true));
  if (notation === 'archimate' && touched.length) return archimate;
  if (notation === 'c4') return candidates.find(shows) ?? candidates.at(-1);
  return touched.length ? [...candidates, archimate].find(shows) ?? archimate : candidates.at(-1);
}

function specsOf(model, p, notation) {
  const ids = new Set(touchedIds(model, p));
  const saved = p.views.filter(v => p.pending.has(`view:${v.key}`) || nodesOf(model, p, v).some(n => ids.has(n.id)));
  return [changeSpec(model, p, notation), ...saved];
}

/** The change view, then every saved view whose result holds an element the draft adds, changes or removes, or that has a question of its own. */
export function defaultPreviewSpecs(ctx, draft) {
  const { p, model } = open(ctx, draft);
  return specsOf(model, p);
}

/** Navigation over the preview: the base as the draft leaves it, so what the draft adds can be explored too. */
function navOf(ctx, draft) {
  const { p, model } = open(ctx, draft);
  return { p, model, nav: { model, ...navHelpers(model) } };
}

// A navigated view carries its own key and title, so it can be listed and drawn again with the next draft.
const keyed = (nav, spec) => ({ key: `nav-${createHash('sha1').update(JSON.stringify(spec)).digest('hex').slice(0, 10)}`, title: titleFor(nav, spec), ...spec });
const keyActions = (nav, actions) => actions.map(a => ({ ...a, ...(a.spec ? { spec: keyed(nav, a.spec) } : {}), ...(a.sub ? { sub: keyActions(nav, a.sub) } : {}) }));

/** The context-menu actions of an element, over the preview model (it may be one the draft adds). */
export function previewActions(ctx, draft, id, spec) {
  const { nav } = navOf(ctx, draft);
  return keyActions(nav, actionsFor(nav, id, spec ? currentOf(nav.model, spec) : undefined));
}

/** The same subject in the other notation, over the preview model; the change view gives the change view. */
export function previewFlip(ctx, draft, spec) {
  const { p, model, nav } = navOf(ctx, draft);
  if (spec.key === 'delta') return changeSpec(model, p, spec.notation === 'c4' ? 'archimate' : 'c4');
  return keyed(nav, flipSpec(nav, spec));
}

/**
 * A node as the draft leaves it: its card over the preview model (with the type labels), whether the draft removes it,
 * and `doc`, the text the draft writes for it (undefined when the draft does not touch its documentation).
 */
export function previewElement(ctx, draft, id) {
  // An empty draft (nothing proposed, nothing edited) leaves the base as it is.
  const { p, model } = draft.plan || draft.delta ? open(ctx, draft) : { p: { raw: ctx.raw, changes: new Map() }, model: ctx.model };
  const el = model.elements.get(id);
  if (!el) throw planError(`"${id}" não existe na base nem no rascunho`, 'E_UNKNOWN_REF');
  const { raw } = p;
  const snapshot = { read: () => ({ raw }), readSubgraph: q => subgraphOf(raw, q), history: () => raw.changelog ?? [], readDoc: () => null };
  const card = query(snapshot, { element: id, format: 'json' });
  if (card?.element) Object.assign(card.element, labelsOf(navHelpers(model), el));
  const plan = draft.plan;
  const written = plan?.delta?.docs?.find(d => d?.id === id);
  const kept = plan?.items?.some(i => i.kind === 'doc' && i.target === id && i.resolution === 'keep');
  return { card, removed: p.changes.get(id)?.kind === 'removed', doc: written && !kept ? written.text : undefined };
}

const SIGN = { added: '+', changed: '~', removed: '−', retired: '−' };
const VALUE_MAX = 300;
const text = v => {
  if (v === undefined || v === null || v === '') return '—';
  const t = typeof v === 'string' ? v : JSON.stringify(v);
  return t.length > VALUE_MAX ? `${t.slice(0, VALUE_MAX)}…` : t;
};
const PROPS = 'properties';
const ownKey = (o, k) => o !== null && typeof o === 'object' && Object.hasOwn(o, k);

/** The fields that change, `properties` one field per key (`properties.<k>`, '—' when absent), with their origin. */
function fieldsOf(c, origin) {
  const out = [];
  for (const f of c.fields ?? []) {
    if (f.field !== PROPS) { out.push({ field: f.field, before: text(f.before), after: text(f.after), origin: origin(f.field) }); continue; }
    const before = f.before ?? {}, after = f.after ?? {};
    for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const b = ownKey(before, k) ? before[k] : undefined, a = ownKey(after, k) ? after[k] : undefined;
      if (JSON.stringify(b) === JSON.stringify(a)) continue;
      const field = `${PROPS}.${k}`;
      out.push({ field, before: text(b), after: text(a), origin: origin(field) });
    }
  }
  return out;
}

/** 'tela', 'chat' or 'ambos' (both touched it). */
const originAll = origins => (origins.has('tela') && origins.has('chat') ? 'ambos' : origins.has('tela') ? 'tela' : 'chat');

/**
 * What the draft adds (+), changes (~) and removes (−), elements then relationships, with the type, the description of
 * what is added and the fields that change, the documentation written (with its line diff), and the questions still open.
 */
function deltaList(model, p, edits) {
  // The documentation travels apart from the model: its changes come from the plan's items, in full (no VALUE_MAX cut).
  const docs = [];
  for (const it of p.plan?.items ?? []) {
    if (it.kind !== 'doc' || it.class === 'unchanged' || it.resolution === 'keep') continue;
    const before = it.base ?? '', after = it.delta ?? '';
    const sign = !before.trim() ? '+' : !after.trim() ? '−' : '~';
    const diff = lineDiff(before, after);
    const lines = { added: diff.filter(l => l.sign === '+').length, removed: diff.filter(l => l.sign === '-').length };
    docs.push({ sign, kind: 'doc', id: it.target, name: model.elements.get(it.target)?.name ?? it.target, origin: originOf(edits, it.target, 'doc'), lines, diff });
  }
  const changes = [...p.changes].map(([id, c]) => {
    const el = model.elements.get(id);
    const fields = fieldsOf(c, field => originOf(edits, id, field));
    // Only the chat adds, removes or retires a node; the screen edits a node it adds. A screen documentation counts too.
    const origins = new Set(fields.map(f => f.origin));
    if (c.kind !== 'changed') origins.add('chat');
    if (c.kind === 'added' && originOf(edits, id) === 'tela') origins.add('tela');
    const doc = docs.find(d => d.id === id);
    if (doc) origins.add(doc.origin);
    return {
      sign: SIGN[c.kind], kind: 'element', id, name: el?.name ?? id, type: ELEMENT_TYPES[el?.type]?.label ?? el?.type ?? '',
      ...(c.kind === 'added' && el?.description ? { description: text(el.description) } : {}), fields, origin: originAll(origins),
    };
  });
  const ends = new Map([...relationshipIds(p.raw)].map(([r, id]) => [id, r]));
  for (const [id, c] of p.relChanges) {
    const r = ends.get(id);
    const name = r ? `${model.elements.get(r.from)?.name ?? r.from} → ${model.elements.get(r.to)?.name ?? r.to}` : id;
    changes.push({
      sign: SIGN[c.kind], kind: 'relationship', id, name, type: r?.type ?? '', ends: r ? [r.from, r.to] : [],
      ...(c.kind === 'added' && r?.description ? { description: text(r.description) } : {}), fields: fieldsOf(c, () => 'chat'), origin: 'chat',
    });
  }
  changes.push(...docs);
  const seen = new Set();
  const questions = [];
  for (const q of [...p.pending.values()].flat()) {
    if (seen.has(q.key)) continue;
    seen.add(q.key);
    questions.push({ key: q.key, question: q.question, options: q.options, assumed: q.assumed });
  }
  return { changes, questions };
}

// Resolved here, with what the draft changes marked; only the drawing goes to the pool, which never sees the draft's model.
async function drawView(model, p, spec, kind, draw) {
  const view = resolveView(model, spec, { keep: p.keep });
  if (!view.nodes.length) throw planError(emptyViewMessage(model, { key: 'view', ...spec }, view), 'E_VIEW_EMPTY');
  const annotated = annotateView(view, p);
  const { html, data, alertInfo, summary } = await drawResolved(draw, model, annotated, spec, { title: model.name, subtitle: 'archlens · prévia' });
  return { key: view.key, title: view.title, html, viewData: data, alertInfo, kind, spec, ...(summary ? { summary } : {}) };
}

/**
 * The views of the preview, drawn by `draw` (the pool's). Without `specs`: the defaults (the change view that cannot be drawn
 * comes back with an `error`, a saved one goes to `skipped`). With `specs`: exactly those, drawn with the draft's change on
 * them; an invalid one is an error, and one whose drawing broke (its map included) comes back with an `error`. A view that is too large, or was
 * stopped by time or memory, comes back as its map, with `summary`. `signal`: the client gave up.
 */
export async function buildPreview(ctx, draft, specs, { notation, draw, signal }) {
  const { p, warning, model } = open(ctx, draft);
  const views = [], skipped = [];
  const drawOne = (spec, kind) => {
    if (signal?.aborted) throw abortError();
    return drawView(model, p, spec, kind, job => raceAbort(draw(job), signal));
  };
  /** Runs one view; `onFail` gets the message of its failure, which leaves the others alone. */
  const attempt = async (spec, kind, onFail, survives = () => true) => {
    try { views.push(await drawOne(spec, kind)); } catch (e) {
      if (signal?.aborted || !survives(e)) throw e;
      onFail(hideMachinePaths(e.message));
    }
  };
  if (specs) {
    for (const s of specs) {
      const { key = 'view', title = key } = s;
      await attempt(s, 'asked', error => views.push({ kind: 'asked', key, title, error, spec: s }), e => DRAWING_FAILED.has(e.code));
    }
  } else {
    const [change, ...saved] = specsOf(model, p, notation);
    await attempt(change, 'change', error => views.push({ kind: 'change', key: 'delta', title: 'O que muda', error, spec: change }));
    for (const s of saved) await attempt(s, 'saved', error => skipped.push({ key: s.key, error }));
  }
  const report = draft.plan ? show(ctx.store, draft.plan) : null;
  return { views, skipped, summary: previewSummary(p), ...deltaList(model, p, draft.edits ?? {}), report, ...(warning ? { warning } : {}) };
}
