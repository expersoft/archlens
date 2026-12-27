// Preview of an unmerged delta (or a partly answered plan): the model the merge would produce, what changed
// against the base, the questions still open, and removed items kept as "ghosts" so views can show what goes
// away. Pure: never writes, never mutates its inputs.
import { previewMerge, relationshipIds, relationshipKeys, canonicalJson, mergeError, resolutionKind } from './merge.ts';
import { indexTree, attach } from './raw-tree.ts';
import { describeItem } from './merge-report.ts';
import type { Delta, RawElement, RawModel, RawRelationship, ViewSpec } from './formats.ts';
import type { Docs } from './node-doc.ts';
import type { Cascade, OpItem, Plan, PlanItem } from './merge.ts';
import type { TreeEntry } from './raw-tree.ts';
import type { View } from './query.ts';

export type ChangeKind = 'added' | 'changed' | 'retired' | 'removed';
/** A field that changed; undefined on the side that does not have it. */
export interface FieldChange { field: string; before: unknown; after: unknown }
/** `fields`: only for 'changed' and 'retired'. */
export interface Change { kind: ChangeKind; fields?: FieldChange[] }
/** A question still open; `assumed` is the answer the preview shows. */
export type PendingQuestion = { n: number; key: string; question: string; assumed: string | null; options: string[] };
/** The base after a change, and what changed. */
export interface Preview {
  /** The result, with what went away put back. */
  raw: RawModel;
  changes: Map<string, Change>; relChanges: Map<string, Change>;
  /** Id of a relationship in the base → its id in `raw`. */
  relMap: Map<string, string>;
  /** Open questions by what they are about: an element or relationship id, or "view:<key>". */
  pending: Map<string, PendingQuestion[]>;
  /** What the views show even when its status would hide it. */
  keep: Set<string>;
  views: ViewSpec[]; droppedViews: string[];
}
/** The preview of a plan. */
export interface PlanPreview extends Preview { plan: Plan }

const ELEMENT_COMPARED = ['name', 'type', 'description', 'technology', 'external', 'c4', 'parent', 'group', 'status', 'statusReason', 'tags', 'aliases', 'properties', 'owner', 'url'];
const REL_COMPARED = ['description', 'technology', 'accessType', 'status', 'statusReason', 'tags', 'properties'];
const OPTIONS: Record<string, string[]> = { conflict: ['keep', 'take', 'value:<x>'], 'view-conflict': ['keep', 'take'], 'possible-duplicate': ['same', 'different'], op: ['yes', 'no'] };
const ASSUMED: Record<string, string> = { conflict: 'take', 'possible-duplicate': 'different', op: 'yes' };

const elementValue = (entry: TreeEntry, f: string): unknown => (f === 'parent' ? entry.parent ?? undefined : f === 'status' ? entry.el.status ?? 'active' : entry.el[f as keyof RawElement]);
const relValue = (r: RawRelationship, f: string): unknown => (f === 'status' ? r.status ?? 'active' : r[f as keyof RawRelationship]);
const diff = <T>(names: string[], a: T, b: T, get: (item: T, field: string) => unknown): FieldChange[] => names
  .filter(f => canonicalJson(get(a, f)) !== canonicalJson(get(b, f)))
  .map(f => ({ field: f, before: get(a, f), after: get(b, f) }));
const turnedRetired = (before: { status?: string }, after: { status?: string }): boolean => after.status === 'retired' && (before.status ?? 'active') !== 'retired';
const groupBy = <T>(list: T[], keyOf: (x: T) => string): Map<string, T[]> => {
  const out = new Map<string, T[]>();
  for (const x of list) {
    const k = keyOf(x);
    if (!out.has(k)) out.set(k, []);
    out.get(k)!.push(x);
  }
  return out;
};

export function previewModel(baseRaw: RawModel | null | undefined, { delta, plan, docs }: { delta?: Delta; plan?: Plan; docs?: Docs } = {}): PlanPreview {
  if ((delta === undefined) === (plan === undefined)) throw mergeError('E_PREVIEW_INPUT', 'informe um delta ou um plano (e não os dois)');
  const answers = plan ? new Map(plan.items.filter(i => i.resolution != null).map((i): [string, unknown] => [i.key, i.resolution])) : undefined;
  const merged = previewMerge(baseRaw, plan ? plan.delta : delta!, { answers, docs, ...(plan?.base ? { base: plan.base } : {}) });
  if (merged.plan.blocked) {
    throw mergeError('E_PREVIEW_BLOCKED', `o plano está bloqueado (${merged.plan.errors.length} erro(s)); corrija o delta antes de pré-visualizar`,
      { errors: merged.plan.errors, plan: merged.plan });
  }
  // merged.raw is a private clone: runMerge never shares objects with the base or the delta
  const d = diffModels(baseRaw, merged.raw, { deltaViews: (plan ? plan.delta : delta!).views, removedRels: removedRelIds(merged.plan) });
  return { ...d, pending: pendingByTarget(merged.plan, merged.idMap, d.relMap), plan: merged.plan };
}

/** Ids of the base relationships the plan's removals take away (an open question counts as "yes", as the preview assumes). */
export function removedRelIds(plan: Plan): Set<string> {
  const removals = plan.items.filter((i): i is OpItem & { cascade?: Cascade } => i.class === 'op' && i.op === 'remove' && i.resolution !== 'no');
  return new Set(removals.flatMap(i => i.cascade?.relationships ?? []));
}

/**
 * What changed between two bases (`raw` is the result): the comparison part of previewModel, with no open questions.
 * Mutates `raw` (ghosts of what went away are put back) and returns it; `relMap` maps base relationship ids to the preview's.
 * `removedRels`: ids of base relationships known to be removed, which never pair with one of the result.
 */
export function diffModels(baseRaw: RawModel | null | undefined, raw: RawModel, { deltaViews = [], removedRels = new Set() }:
  { deltaViews?: ViewSpec[] | null; removedRels?: Set<string> } = {}): Preview {
  const before = baseRaw ? indexTree(baseRaw) : new Map<string, TreeEntry>();
  const after = indexTree(raw);
  const changes = new Map<string, Change>();
  for (const [id, a] of after) {
    const b = before.get(id);
    if (!b) { changes.set(id, { kind: 'added' }); continue; }
    const fields = diff(ELEMENT_COMPARED, b, a, elementValue);
    if (fields.length) changes.set(id, { kind: turnedRetired(b.el, a.el) ? 'retired' : 'changed', fields });
  }
  // Ghosts: removed elements go back under their old parent (indexTree walks top-down, so parents come first).
  for (const [id, b] of before) {
    if (after.has(id)) continue;
    const el = structuredClone(b.el);
    attach(raw, after, el, b.parent ?? null);
    changes.set(id, { kind: 'removed' });
  }
  // Members of a removed grouping keep it in the preview, so its frame shows as removed around them.
  const removedGroups = new Set([...before].filter(([id, b]) => changes.get(id)?.kind === 'removed' && b.el.type === 'grouping').map(([id]) => id));
  if (removedGroups.size) {
    for (const [id, a] of after) {
      const b = before.get(id);
      const g = b && [b.el.group, b.parent].find(x => removedGroups.has(x!));
      if (g && a.el.group == null && a.el.type !== 'grouping') a.el.group = g;
    }
  }

  const { relChanges, relMap } = diffRelationships(baseRaw, raw, removedRels);

  const { views, droppedViews } = previewViews(baseRaw?.views ?? [], raw.views ?? [], deltaViews ?? []);

  const gone = ([, c]: [string, Change]) => c.kind === 'removed' || c.kind === 'retired';
  const keep = new Set([...[...changes].filter(gone), ...[...relChanges].filter(gone)].map(([id]) => id));
  // What sits inside an element retired here stays visible too (a retired system's container view is not empty).
  const retired = new Set([...changes].filter(([, c]) => c.kind === 'retired').map(([id]) => id));
  const underRetired = (id: string) => {
    const seen = new Set<string>();
    for (let cur = after.get(id)?.parent; cur != null && !seen.has(cur); cur = after.get(cur)?.parent) {
      if (retired.has(cur)) return true;
      seen.add(cur);
    }
    return false;
  };
  if (retired.size) for (const id of after.keys()) if (underRetired(id)) keep.add(id);
  return { raw, changes, relChanges, relMap, pending: new Map(), keep, views, droppedViews };
}

/**
 * The views a preview offers: every base view in its base form (ghosts keep it resolvable even when the apply would
 * drop or trim it), except those the delta brings, which show as the merge leaves them; plus the delta's new views.
 * `droppedViews`: base views the apply removes or trims (not counting the delta's own changes).
 */
function previewViews(baseViews: ViewSpec[], resultViews: ViewSpec[], deltaViews: ViewSpec[]): Pick<Preview, 'views' | 'droppedViews'> {
  const fromDelta = new Set(deltaViews.map(v => v?.key));
  const result = new Map(resultViews.map(v => [v.key, v]));
  const views = baseViews.map(v => (fromDelta.has(v.key) && result.has(v.key) ? result.get(v.key)! : v));
  const baseKeys = new Set(baseViews.map(v => v.key));
  views.push(...resultViews.filter(v => fromDelta.has(v.key) && !baseKeys.has(v.key)));
  const droppedViews = baseViews
    .filter(v => !result.has(v.key) || (!fromDelta.has(v.key) && canonicalJson(result.get(v.key)) !== canonicalJson(v)))
    .map(v => v.key);
  return { views: structuredClone(views), droppedViews };
}

/**
 * Relationship changes between base and result, keyed by the result id (ghosts: a free id). Parallel relationships
 * share a "from|type|to" group, so ids ("#2", "#3"…) are only labels: within a group, base and result are matched by
 * description, then technology, then order. Also returns base id → id in the preview (to re-key open questions).
 * Removed relationships are appended to `raw` as ghosts.
 */
function diffRelationships(baseRaw: RawModel | null | undefined, raw: RawModel, removedRels: Set<string>): Pick<Preview, 'relChanges' | 'relMap'> {
  const beforeIds = baseRaw ? relationshipIds(baseRaw) : new Map<RawRelationship, string>();
  const beforeKeys = baseRaw ? relationshipKeys(baseRaw) : new Map<RawRelationship, string | null>();
  const afterIds = relationshipIds(raw);
  const afterKeys = relationshipKeys(raw);
  const groupOf = (keys: Map<RawRelationship, string | null>, ids: Map<RawRelationship, string>) => (r: RawRelationship) => keys.get(r) ?? `id:${ids.get(r)}`;
  const isRemoved = (r: RawRelationship) => removedRels.has(beforeIds.get(r)!);
  const before = groupBy([...beforeIds.keys()].filter(r => !isRemoved(r)), groupOf(beforeKeys, beforeIds));
  const after = groupBy([...afterIds.keys()], groupOf(afterKeys, afterIds));
  const pairs: [RawRelationship, RawRelationship, boolean][] = []; // [base, result, flipped]
  const leftBase: RawRelationship[] = [];
  const leftResult = new Set<RawRelationship>();
  const sameText = (f: 'description' | 'technology') => (a: RawRelationship, b: RawRelationship) => (a[f] ?? '') === (b[f] ?? '');
  for (const k of new Set([...before.keys(), ...after.keys()])) {
    const pool = [...(after.get(k) ?? [])];
    let rest = before.get(k) ?? [];
    for (const same of [sameText('description'), sameText('technology'), () => true]) {
      const next: RawRelationship[] = [];
      for (const b of rest) {
        const i = pool.findIndex(a => same(a, b));
        if (i < 0) next.push(b); else pairs.push([b, pool.splice(i, 1)[0], false]);
      }
      rest = next;
    }
    leftBase.push(...rest);
    pool.forEach(a => leftResult.add(a));
  }
  // A relationship whose canonical key flipped (an endpoint changed type) is one relationship, not removed + added:
  // pair each unmatched base relationship with an unmatched result one with the same raw from/to/type.
  const removed = [...beforeIds.keys()].filter(isRemoved);
  for (const b of leftBase) {
    const cands = [...leftResult].filter(a => a.from === b.from && a.to === b.to && a.type === b.type);
    const a = cands.find(c => c.description === b.description) ?? cands[0];
    if (!a) { removed.push(b); continue; }
    leftResult.delete(a);
    pairs.push([b, a, true]);
  }

  const relChanges = new Map<string, Change>();
  const relMap = new Map<string, string>();
  for (const [b, a, flipped] of pairs) {
    const oldId = beforeIds.get(b)!, id = afterIds.get(a)!;
    relMap.set(oldId, id);
    const fields = diff(REL_COMPARED, b, a, relValue);
    if (flipped) fields.unshift({ field: 'id', before: oldId, after: id });
    if (fields.length) relChanges.set(id, { kind: turnedRetired(b, a) ? 'retired' : 'changed', fields });
  }
  for (const a of leftResult) relChanges.set(afterIds.get(a)!, { kind: 'added' });
  const taken = new Set(afterIds.values());
  for (const b of removed) {
    const oldId = beforeIds.get(b)!;
    let id = oldId;
    for (let n = 1; taken.has(id); n++) id = `${oldId.replace(/#\d+$/, '')}#removed${n > 1 ? n : ''}`;
    taken.add(id);
    raw.model.relationships!.push({ ...structuredClone(b), id });
    relChanges.set(id, { kind: 'removed' });
    relMap.set(oldId, id);
  }
  return { relChanges, relMap };
}

/** Open questions of the plan (applicable `when` only), keyed by the element / relationship / view they are about. */
function pendingByTarget(plan: Plan, idMap: Map<string, string>, relMap: Map<string, string> = new Map()): Preview['pending'] {
  const answered = new Map(plan.items.filter(i => i.resolution != null).map((i): [string, unknown] => [i.key, i.resolution]));
  const applies = (it: PlanItem) => {
    if (!it.when) return true;
    const at = it.when.lastIndexOf('=');
    return answered.get(it.when.slice(0, at)) === it.when.slice(at + 1);
  };
  const out: Preview['pending'] = new Map();
  const add = (id: string | null | undefined, entry: PendingQuestion) => {
    if (id == null) return;
    if (!out.has(id)) out.set(id, []);
    out.get(id)!.push(entry);
  };
  for (const it of plan.items) {
    if (!('resolution' in it) || it.resolution != null || !applies(it)) continue;
    const entry: PendingQuestion = { n: it.n, key: it.key, question: describeItem(it), assumed: ASSUMED[it.class] ?? null,
      options: OPTIONS[resolutionKind(it)] ?? [] };
    if (it.class === 'possible-duplicate') {
      add(idMap.get(it.target) ?? it.target, entry);
      add(it.candidate, entry);
    } else if (it.kind === 'view') add(`view:${it.target}`, entry);
    else add(relMap.get(it.target) ?? it.target, entry);
  }
  return out;
}

export function previewSummary(p: PlanPreview): string {
  const tally = (map: Map<string, Change>) => {
    const count = (kinds: ChangeKind[]) => [...map.values()].filter(c => kinds.includes(c.kind)).length;
    return `+${count(['added'])} ~${count(['changed'])} −${count(['removed', 'retired'])}`;
  };
  const docs = p.plan.items.filter(i => i.kind === 'doc' && i.class !== 'unchanged' && i.resolution !== 'keep').length;
  const rels = p.relChanges?.size ? ` · relações ${tally(p.relChanges)}` : '';
  const questions = new Set([...p.pending.values()].flat().map(e => e.key)).size;
  return `${tally(p.changes)}${docs ? ` doc ${docs}` : ''}${rels}${questions ? `, ${questions} decisão(ões) pendente(s)` : ''}`;
}

/** Marks a resolved view (IR) with the preview: node.change / changeFields / pending, edge.change / pending, view.pending. */
export function annotateView<V extends View>(view: V, p: Preview): V {
  const about = p.pending.get(`view:${view.key}`);
  if (about) view.pending = about;
  for (const n of view.nodes) {
    const c = p.changes.get(n.id);
    if (c) {
      n.change = c.kind;
      if (c.fields) n.changeFields = c.fields;
    }
    const q = p.pending.get(n.id);
    if (q) n.pending = q;
  }
  for (const e of view.edges) {
    const kinds = (e.relIds || []).map(id => p.relChanges.get(id)?.kind ?? 'same');
    if (kinds.length && kinds.every(k => k === 'removed' || k === 'retired')) e.change = 'removed';
    else if (kinds.length && kinds.every(k => k === 'added')) e.change = 'added';
    else if (kinds.some(k => k !== 'same')) e.change = 'changed';
    const q = (e.relIds || []).flatMap(id => p.pending.get(id) ?? []);
    if (q.length) e.pending = q;
  }
  for (const g of view.groups ?? []) {
    const c = p.changes.get(g.id);
    if (c) g.change = c.kind;
  }
  return view;
}
