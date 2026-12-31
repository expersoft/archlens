// The preview of a planning draft: the base as the plan would leave it, drawn with what changes marked.
import { createHash } from 'node:crypto';
import {
  relationshipIds, queryOn, previewSummary, annotateView, normalizeModel, resolveView,
  emptyViewMessage, lineDiff, ELEMENT_TYPES,
} from '../../../../scripts/lib/index.ts';
import { navHelpers } from '../bases.ts';
import { labelsOf } from '../catalog.ts';
import { hideMachinePaths } from '../redact.ts';
import { drawResolved } from '../views.ts';
import { abortError, raceAbort } from '../ask/abort.ts';
import { linkKey, linkName, NO_LINKS } from './links.ts';
import { baseIds, originOfLink, refOf } from './line.ts';
import { reachDraft } from './reach.ts';
import { deltaElements, fieldsOf as editedFields, originOf } from './edits.ts';
import { flipSpec, titleFor } from '../navigation.ts';
import type {
  Change, ChangeKind, CodedError, DeltaElement, DiffLine, ElementCard, ElementType, Model, ModelRelationship, PendingQuestion, PlanPreview, RawRelationship, SpecInput, View,
} from '../../../../scripts/lib/index.ts';
import type { BaseContext } from '../bases.ts';
import type { ElementLabels, Mark } from '../catalog.ts';
import type { Action, NavContext, Notation } from '../navigation.ts';
import type { DrawView, ResolvedDrawing } from '../views.ts';
import type { PreviewDraft, Previewed } from './jobs.ts';
import type { LinkRef } from './link-edits.ts';

/** The card of an element, with the labels the screen shows. */
type LabeledCard = ElementCard & { element: ElementLabels };
/** Where a change came from: the screen, the chat or both. */
export type Origin = 'tela' | 'chat' | 'ambos';
/** `before` and `after` as text, '—' when absent. */
export interface FieldDiff { field: string; before: string; after: string; origin: 'tela' | 'chat' }
interface ChangeBase {
  sign: Mark; id: string; name: string; origin: Origin;
  /** What the screen can take back of it, as the `undo` edit names it. */
  undo?: string[];
  /** The element whose removal takes this one along. */
  with?: string;
}
export type DocChange = ChangeBase & { kind: 'doc'; origin: 'tela' | 'chat'; lines: { added: number; removed: number }; diff: DiffLine[] };
export type DraftChange = DocChange
  | ChangeBase & { kind: 'element'; type: string; description?: string; fields: FieldDiff[] }
  | ChangeBase & { kind: 'relationship'; type: string; ends: string[]; description?: string; fields: FieldDiff[]; /** The screen can take it back, by this name (`undo-link`). */ link?: LinkRef };
type ViewKind = 'change' | 'saved' | 'asked';
/** A view of the preview: drawn, or the `error` that stood in its place. */
export type PreviewView = { key: string; title: string | null; kind: ViewKind; spec: SpecInput } & (
  | { html: ResolvedDrawing['html']; viewData: ResolvedDrawing['data']; alertInfo: ResolvedDrawing['alertInfo']; summary?: ResolvedDrawing['summary']; error?: undefined }
  | { error: string; html?: undefined });
export interface PreviewOptions { notation?: Notation; draw: DrawView; signal?: AbortSignal }
export interface AffectedView { key: string; title: string; spec: SpecInput; error?: string }
export interface PreviewResult {
  views: PreviewView[]; skipped: { key?: string; error: string }[]; summary: string; changes: DraftChange[];
  /** The saved views the draft touches, not drawn; `error`: why the draft leaves one with nothing to draw. */
  affected: AffectedView[];
  questions: Omit<PendingQuestion, 'n'>[]; report: string | null; warning?: string;
}

/** The draft previewed: who made each change comes from it. */

const TOUCHED = new Set<ChangeKind>(['added', 'changed', 'removed', 'retired']);
/** The drawing broke, not the spec. */
const DRAWING_FAILED = new Set<string | undefined>(['E_VIEW_CRASH', 'E_VIEW_TIMEOUT', 'E_VIEW_MEMORY']);
/** The key of the change view. */
const CHANGE_KEY = 'delta';
const planError = (message: string, code: string) => Object.assign(new Error(message), { code });

// Everything below works over what the `preview` job of the base gave (jobs.ts).
const models = new WeakMap<Previewed, Model>();
/** The model the preview draws: what the draft removes is still in it. */
export function previewModel(previewed: Previewed): Model {
  const model = models.get(previewed) ?? normalizeModel(previewed.preview.raw);
  models.set(previewed, model);
  return model;
}
const open = (previewed: Previewed) => ({ p: previewed.preview, warning: previewed.warning, model: previewModel(previewed) });

const nodesOf = (model: Model, p: PlanPreview, spec: SpecInput): View['nodes'] => {
  try { return resolveView(model, spec, { keep: p.keep }).nodes; } catch { return []; }
};

// Ids the draft touches: elements added, changed or removed, and both ends of every relationship that is.
function touchedIds(model: Model, p: PlanPreview): string[] {
  const ids = new Set([...p.changes].filter(([, c]) => TOUCHED.has(c.kind)).map(([id]) => id));
  const changed = new Set([...p.relChanges].filter(([, c]) => TOUCHED.has(c.kind)).map(([id]) => id));
  if (changed.size) {
    for (const [r, id] of relationshipIds(p.raw)) if (changed.has(id)) { ids.add(r.from); ids.add(r.to); }
  }
  return [...ids].filter(id => model.elements.has(id));
}

/**
 * The change view. Without `notation`, the first that shows every element the draft changes (or, when only relationships
 * change, their ends): containers of the one system the change is in, the landscape, then ArchiMate around them, which
 * always does (C4 leaves the purely ArchiMate ones out). In C4, the level that shows the most of them. A grouping is a frame,
 * never a node: it counts only when nothing else changes, and then the view is of what is in it.
 */
function changeSpec(model: Model, p: PlanPreview, notation?: Notation): SpecInput {
  const all = touchedIds(model, p), isUnit = (id: string) => model.elements.get(id)!.type === 'grouping';
  const touched = all.filter(id => !isUnit(id)), units = all.filter(isUnit);
  const [unit, ...others] = units;
  if (unit && !touched.length) {
    const inside = { key: CHANGE_KEY, title: 'O que muda', groups: { only: [unit, ...others] as [string, ...string[]] } };
    return notation === 'c4' ? { ...inside, notation, level: 'landscape' } : { ...inside, notation: 'archimate', viewpoint: 'layered' };
  }
  const changed = touched.filter(id => TOUCHED.has(p.changes.get(id)?.kind as ChangeKind));
  const wanted = changed.length ? changed : touched;
  const { systemOf } = navHelpers(model);
  const systems = new Set(touched.map(systemOf).filter(s => s !== null));
  const change = { key: CHANGE_KEY, title: 'O que muda' };
  const archimate: SpecInput = { ...change, notation: 'archimate', viewpoint: 'layered', anchor: touched[0], traverse: { mode: 'both', maxDepth: 1 }, include: touched };
  if (notation === 'archimate' && touched.length) return archimate;
  const c4 = { ...change, notation: 'c4' as const, focus: touched, depth: 1 };
  const landscape: SpecInput = { ...c4, level: 'landscape' };
  const container: SpecInput | null = systems.size === 1 ? { ...c4, level: 'container', scope: [...systems][0]! } : null;
  const missing = (s: SpecInput) => { const shown = new Set(nodesOf(model, p, s).map(n => n.id)); return wanted.filter(id => !shown.has(id)).length; };
  if (container) {
    const left = missing(container);
    if (!left || (notation === 'c4' && left < missing(landscape))) return container;
  }
  return notation === 'c4' || !missing(landscape) ? landscape : archimate;
}

function specsOf(model: Model, p: PlanPreview, notation?: Notation): [SpecInput, ...SpecInput[]] {
  return [changeSpec(model, p, notation), ...savedTouched(model, p)];
}

function savedTouched(model: Model, p: PlanPreview): PlanPreview['views'] {
  const ids = new Set(touchedIds(model, p));
  return p.views.filter(v => p.pending.has(`view:${v.key}`) || nodesOf(model, p, v).some(n => ids.has(n.id)));
}

const affectedViews = (model: Model, p: PlanPreview): AffectedView[] => savedTouched(model, p).map(spec => {
  const { key, title = key } = spec;
  try {
    const view = resolveView(model, spec, { keep: p.keep });
    return { key, title, spec, ...(view.nodes.length ? {} : { error: emptyViewMessage(model, spec, view) }) };
  } catch (e) { return { key, title, spec, error: hideMachinePaths((e as Error).message) }; }
});

/** The change view, then every saved view whose result holds an element the draft adds, changes or removes, or that has a question of its own. */
export function defaultPreviewSpecs(previewed: Previewed): SpecInput[] {
  const { p, model } = open(previewed);
  return specsOf(model, p);
}

/** Navigation over the preview: the base as the draft leaves it, so what the draft adds can be explored too. */
function navOf(previewed: Previewed): { p: PlanPreview; model: Model; nav: NavContext } {
  const { p, model } = open(previewed);
  return { p, model, nav: { model, ...navHelpers(model) } };
}

// A navigated view carries its own key and title, so it can be listed and drawn again with the next draft.
const keyed = (nav: NavContext, spec: SpecInput): SpecInput => ({ key: `nav-${createHash('sha1').update(JSON.stringify(spec)).digest('hex').slice(0, 10)}`, title: titleFor(nav, spec), ...spec });
export const keyActions = (nav: NavContext, actions: Action[]): Action[] => actions.map(a => ({ ...a, ...(a.spec ? { spec: keyed(nav, a.spec) } : {}), ...(a.sub ? { sub: keyActions(nav, a.sub) } : {}) }));

/** The same subject in the other notation, over the preview model; the change view gives the change view. */
export function previewFlip(previewed: Previewed, spec: SpecInput): SpecInput {
  const { p, model, nav } = navOf(previewed);
  if (spec.key === CHANGE_KEY) return changeSpec(model, p, spec.notation === 'c4' ? 'archimate' : 'c4');
  return keyed(nav, flipSpec(nav, spec));
}

/** The documentation the draft writes for a node; undefined when it does not touch it. */
export function docOfDraft({ plan }: Pick<PreviewDraft, 'plan'>, id: string): string | undefined {
  const kept = plan?.items?.some(i => i.kind === 'doc' && i.target === id && i.resolution === 'keep');
  return kept ? undefined : plan?.delta?.docs?.find(d => d?.id === id)?.text;
}

/**
 * A node as the draft leaves it: its card over the preview model (with the type labels), whether the draft removes it,
 * and `doc`, the text the draft writes for it (undefined when the draft does not touch its documentation).
 */
export function previewElement(ctx: Pick<BaseContext, 'raw' | 'model'>, previewed: Previewed | null, { plan }: PreviewDraft, id: string): { card: LabeledCard; removed: boolean; doc: string | undefined } {
  // An empty draft (nothing proposed, nothing edited: `previewed` null) leaves the base as it is.
  const { p, model } = previewed ? open(previewed) : { p: { raw: ctx.raw, changes: new Map<string, Change>() }, model: ctx.model };
  const el = model.elements.get(id);
  if (!el) throw planError(`"${id}" não existe na base nem no rascunho`, 'E_UNKNOWN_REF');
  const card = queryOn({ raw: p.raw }, { element: id, format: 'json' }) as LabeledCard;
  if (card?.element) Object.assign(card.element, labelsOf(navHelpers(model), el));
  return { card, removed: p.changes.get(id)?.kind === 'removed', doc: docOfDraft({ plan }, id) };
}

export const SIGN: Record<ChangeKind, Mark> = { added: '+', changed: '~', removed: '−', retired: '−' };
const VALUE_MAX = 300;
const text = (v: unknown): string => {
  if (v === undefined || v === null || v === '') return '—';
  const t = typeof v === 'string' ? v : JSON.stringify(v);
  return t.length > VALUE_MAX ? `${t.slice(0, VALUE_MAX)}…` : t;
};
const PROPS = 'properties';
const ownKey = (o: unknown, k: string): o is Record<string, unknown> => o !== null && typeof o === 'object' && Object.hasOwn(o, k);

/** The fields that change, `properties` one field per key (`properties.<k>`, '—' when absent), with their origin. */
function fieldsOf(c: Change, origin: (field: string, before: unknown) => 'tela' | 'chat'): FieldDiff[] {
  const out: FieldDiff[] = [];
  for (const f of c.fields ?? []) {
    if (f.field !== PROPS) { out.push({ field: f.field, before: text(f.before), after: text(f.after), origin: origin(f.field, f.before) }); continue; }
    const before = f.before ?? {}, after = f.after ?? {};
    for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const b = ownKey(before, k) ? before[k] : undefined, a = ownKey(after, k) ? after[k] : undefined;
      if (JSON.stringify(b) === JSON.stringify(a)) continue;
      const field = `${PROPS}.${k}`;
      out.push({ field, before: text(b), after: text(a), origin: origin(field, b) });
    }
  }
  return out;
}

/** 'tela', 'chat' or 'ambos' (both touched it). */
const originAll = (origins: Set<Origin>): Origin => (origins.has('tela') && origins.has('chat') ? 'ambos' : origins.has('tela') ? 'tela' : 'chat');

/**
 * What the draft adds (+), changes (~) and removes (−), elements then relationships, with the type, the description of
 * what is added and the fields that change, the documentation written (with its line diff), and the questions still open.
 */
/** What the draft changes, for whoever has only the preview. */
export const changesOf = (previewed: Previewed, draft: PreviewDraft): DraftChange[] => deltaList(previewModel(previewed), previewed.preview, draft).changes;

function deltaList(model: Model, p: PlanPreview, { edits: given, delta, plan, links = NO_LINKS }: PreviewDraft): Pick<PreviewResult, 'changes' | 'questions'> {
  const edits = given ?? {};
  const chat = new Map(deltaElements(delta).map(({ el }) => [el.id as string, el as DeltaElement]));
  /** What each removal of the plan takes along: id → the element removed. */
  const taken = new Map<string, string>();
  for (const it of p.plan?.items ?? []) {
    if (it.class !== 'op' || it.op !== 'remove' || !('cascade' in it) || it.resolution === 'no') continue;
    for (const x of [...it.cascade!.elements, ...it.cascade!.relationships]) taken.set(x, it.target);
  }
  const removedBy = (id: string) => (Object.hasOwn(edits, id) && edits[id].remove ? 'tela' : 'chat');
  const withOf = (id: string) => { const root = taken.get(id); return root === undefined || root === id ? {} : { with: root }; };
  /** Who set a field of a node: what only the screen created is all its own, and a rename also leaves the old name behind. */
  const originFor = (id: string, field: string, before: unknown) => {
    if (Object.hasOwn(edits, id) && edits[id].create && !chat.has(id)) return 'tela';
    if (field === 'group' && typeof before === 'string' && taken.has(before)) return removedBy(before);
    return originOf(edits, id, field === 'aliases' && !chat.get(id)?.aliases ? 'name' : field);
  };
  /** The name of what was created on screen goes with its creation. */
  const undoOf = (id: string) => {
    const entry = Object.hasOwn(edits, id) ? edits[id] : undefined;
    const undo = entry?.remove ? ['remove'] : editedFields(entry).filter(f => !(f === 'name' && entry!.create));
    return undo.length ? { undo } : {};
  };
  // The documentation travels apart from the model: its changes come from the plan's items, in full (no VALUE_MAX cut).
  const docs: DocChange[] = [];
  for (const it of p.plan?.items ?? []) {
    if (it.kind !== 'doc' || it.class === 'unchanged' || it.resolution === 'keep') continue;
    const before = it.base ?? '', after = it.delta ?? '';
    const sign = !before.trim() ? '+' : !after.trim() ? '−' : '~';
    const diff = lineDiff(before, after);
    const lines = { added: diff.filter(l => l.sign === '+').length, removed: diff.filter(l => l.sign === '-').length };
    docs.push({ sign, kind: 'doc', id: it.target, name: model.elements.get(it.target)?.name ?? it.target, origin: originOf(edits, it.target, 'doc'), lines, diff, ...(originOf(edits, it.target, 'doc') === 'tela' ? { undo: ['doc'] } : {}) });
  }
  const changes = [...p.changes].map(([id, c]): DraftChange => {
    const el = model.elements.get(id);
    const fields = fieldsOf(c, (field, before) => originFor(id, field, before));
    // A screen documentation counts too.
    const origins = new Set<Origin>(fields.map(f => f.origin));
    if (c.kind === 'removed') origins.add(removedBy(taken.get(id) ?? id));
    if (c.kind === 'retired' && !fields.length) origins.add(originOf(edits, id, 'status'));
    if (c.kind === 'added') {
      if (chat.has(id) || !(Object.hasOwn(edits, id) && edits[id].create)) origins.add('chat');
      if (originOf(edits, id) === 'tela') origins.add('tela');
    }
    const doc = docs.find(d => d.id === id);
    if (doc) origins.add(doc.origin);
    return {
      sign: SIGN[c.kind], kind: 'element', id, name: el?.name ?? id, type: ELEMENT_TYPES[el?.type as ElementType]?.label ?? el?.type ?? '',
      ...(c.kind === 'added' && el?.description ? { description: text(el.description) } : {}), fields, origin: originAll(origins), ...(taken.has(id) && taken.get(id) !== id ? withOf(id) : undoOf(id)),
    };
  });
  const ends = new Map([...relationshipIds(p.raw)].map(([r, id]) => [id, r]));
  // over the preview, whose elements are the base's and the draft's: only who proposes each link is read of it
  const { scene } = reachDraft({ delta, plan, edits }, model), proposer = originOfLink(scene, links, delta), back = baseIds(p);
  const cuts = new Map(links.remove.filter(c => c.id !== undefined).map(c => [c.id!, c])), made = new Set(links.add.map(linkKey));
  const asked = new Set((delta?.ops ?? []).filter(o => o?.op === 'remove').map(o => o.id));
  const named = ({ id, from, to, type, description, technology, accessType }: LinkRef): LinkRef => { const r = { id, from, to, type, description, technology, accessType } as ModelRelationship; return refOf(r, id === undefined ? undefined : r); };
  /** Which of two parallels leaves is told by what it says. */
  const saying = (r: { description?: string | null; technology?: string | null } | undefined) => { const d = [r?.description, r?.technology].filter(Boolean).join(', '); return d ? { description: text(d) } : {}; };
  const typeOf = (r: { type?: string; accessType?: string | null } | undefined) => (r?.type === 'access' && r.accessType ? `access (${r.accessType})` : r?.type ?? '');
  /** Whose the change is, and what the screen can take back of it. */
  const linkOf = (now: string, r: RawRelationship | undefined, kind: ChangeKind): { origin: Origin; link?: LinkRef; with?: string } => {
    const id = back.get(now) ?? now, root = taken.get(id);
    if (root !== undefined && root !== id) return { origin: removedBy(root), with: root };
    const cut = kind === 'removed' ? cuts.get(id) : undefined;
    if (cut) return { origin: asked.has(id) ? 'ambos' : 'tela', link: named(cut) };
    if (kind === 'removed' || !r || !made.has(linkKey(r as LinkRef))) return { origin: 'chat' };
    return { origin: proposer(r as LinkRef), link: named(links.add.find(l => linkKey(l) === linkKey(r as LinkRef))!) };
  };
  for (const [id, c] of p.relChanges) {
    const r = ends.get(id);
    const name = r ? `${model.elements.get(r.from)?.name ?? r.from} → ${model.elements.get(r.to)?.name ?? r.to}` : id;
    changes.push({
      sign: SIGN[c.kind], kind: 'relationship', id, name, type: typeOf(r), ends: r ? [r.from, r.to] : [],
      ...(c.kind === 'added' && r?.description ? { description: text(r.description) } : c.kind === 'removed' ? saying(r) : {}), fields: fieldsOf(c, () => 'chat'), ...linkOf(id, r, c.kind),
    });
  }
  // what only the chat proposed, and the screen took out, is not in the plan either
  for (const cut of links.remove) {
    if (cut.id !== undefined) continue;
    changes.push({ sign: '−', kind: 'relationship', id: `out:${linkKey(cut)}${JSON.stringify([cut.description, cut.technology, cut.accessType])}`, name: linkName(scene, cut), type: typeOf(cut), ends: [cut.from, cut.to], ...saying(cut), fields: [], origin: 'tela', link: named(cut) });
  }
  // a new element the screen removed never gets to the plan: it is told all the same, or there would be no taking it back
  for (const [id, e] of Object.entries(edits)) {
    if (!e.remove || p.changes.has(id) || model.elements.has(id)) continue;
    const type = e.create?.type ?? chat.get(id)?.type?.replace(/^archimate:/, '') ?? '';
    changes.push({ sign: '−', kind: 'element', id, name: e.name ?? chat.get(id)?.name ?? id, type: ELEMENT_TYPES[type as ElementType]?.label ?? type, fields: [], origin: 'tela', undo: ['remove'] });
  }
  changes.push(...docs);
  const seen = new Set<string>();
  const questions: PreviewResult['questions'] = [];
  for (const q of [...p.pending.values()].flat()) {
    if (seen.has(q.key)) continue;
    seen.add(q.key);
    questions.push({ key: q.key, question: q.question, options: q.options, assumed: q.assumed });
  }
  return { changes, questions };
}

// Resolved here, with what the draft changes marked; only the drawing goes to the pool, which never sees the draft's model.
async function draw(model: Model, p: PlanPreview, spec: SpecInput, drawing: DrawView) {
  const view = resolveView(model, spec, { keep: p.keep });
  if (!view.nodes.length) throw planError(emptyViewMessage(model, { key: 'view', ...spec }, view), 'E_VIEW_EMPTY');
  return { view, ...(await drawResolved(drawing, model, annotateView(view, p), spec, { title: model.name, subtitle: 'archlens · prévia' })) };
}

/** `drawing`, given up on when the client leaves. */
const until = (drawing: DrawView, signal?: AbortSignal): DrawView => job => {
  if (signal?.aborted) throw abortError();
  return raceAbort(drawing(job), signal);
};

/** One view of the preview; `{ key: 'delta', notation?, nesting? }` is the change view, made for the draft as it is. */
export async function drawView(previewed: Previewed, asked: SpecInput, { draw: drawing, signal }: Pick<PreviewOptions, 'draw' | 'signal'>): Promise<ResolvedDrawing & { spec: SpecInput; title: string }> {
  const { p, model, nav } = navOf(previewed);
  const { nesting } = asked;
  const spec = asked.key === CHANGE_KEY ? { ...changeSpec(model, p, asked.notation), ...(nesting === undefined ? {} : { nesting }) } : asked;
  const { view: _, ...drawn } = await draw(model, p, spec, until(drawing, signal));
  return { ...drawn, spec, title: spec.title ?? titleFor(nav, spec) };
}

/**
 * The views of the preview, drawn by `draw` (the pool's). Without `specs`: the defaults (the change view that cannot be drawn
 * comes back with an `error`, a saved one goes to `skipped`). With `specs` (none of them, for a list that is empty): exactly those, drawn with the draft's change on
 * them; an invalid one is an error, and one whose drawing broke (its map included) comes back with an `error`. A view that is too large, or was
 * stopped by time or memory, comes back as its map, with `summary`. `signal`: the client gave up.
 */
export async function buildPreview(previewed: Previewed, draft: PreviewDraft, specs: SpecInput[] | undefined, { notation, draw: drawing, signal }: PreviewOptions): Promise<PreviewResult> {
  const { p, warning, model } = open(previewed);
  const views: PreviewView[] = [], skipped: PreviewResult['skipped'] = [];
  const drawOne = async (spec: SpecInput, kind: ViewKind): Promise<PreviewView> => {
    if (signal?.aborted) throw abortError();
    const { view, html, data, alertInfo, summary } = await draw(model, p, spec, until(drawing, signal));
    return { key: view.key, title: view.title, html, viewData: data, alertInfo, kind, spec, ...(summary ? { summary } : {}) };
  };
  /** Runs one view; `onFail` gets the message of its failure, which leaves the others alone. */
  const attempt = async (spec: SpecInput, kind: ViewKind, onFail: (error: string) => void, survives: (e: unknown) => boolean = () => true) => {
    try { views.push(await drawOne(spec, kind)); } catch (e) {
      if (signal?.aborted || !survives(e)) throw e;
      onFail(hideMachinePaths((e as Error).message));
    }
  };
  if (specs) {
    for (const s of specs) {
      const { key = 'view', title = key } = s;
      await attempt(s, 'asked', error => views.push({ kind: 'asked', key, title, error, spec: s }), e => DRAWING_FAILED.has((e as CodedError).code));
    }
  } else {
    const [change, ...saved] = specsOf(model, p, notation);
    await attempt(change, 'change', error => views.push({ kind: 'change', key: 'delta', title: 'O que muda', error, spec: change }));
    for (const s of saved) await attempt(s, 'saved', error => skipped.push({ key: s.key, error }));
  }
  return { views, skipped, affected: affectedViews(model, p), summary: previewSummary(p), ...deltaList(model, p, draft), report: previewed.report, ...(warning ? { warning } : {}) };
}
