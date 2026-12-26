// Incremental merge of a delta into the knowledge base. planMerge classifies and never decides;
// applyPlan replays the same merge with the user's answers. Pure: no file I/O.
import { createHash } from 'node:crypto';
import { STATUSES, RELATIONSHIP_TYPES } from './registry.ts';
import { validateModel } from './validate.ts';
import { aliasKey, findCandidates } from './match.ts';
import { addSources, deltaSources } from './sources.ts';
import { indexTree, orderDelta, attach, detach, descendantsOf } from './raw-tree.ts';
import { FORMAT, canonicalElements, canonicalRelationship, sortParentsFirst } from './canonical.ts';
import { docHash, checkDocText } from './node-doc.ts';
import type { CodedError } from './coded-error.ts';
import type { CanonicalRelationship, TypeAndKind } from './canonical.ts';
import type { Delta, DeltaElement, DeltaRelationship, MergePlan, RawChangelogEntry, RawElement, RawModel, RawRelationship, RawSource, ViewSpec } from './formats.ts';
import type { Candidate, MatchEntry } from './match.ts';
import type { Docs } from './node-doc.ts';
import type { FlatElement, TreeIndex } from './raw-tree.ts';
import type { ElementType, RelationshipType, Status } from './registry.ts';
import type { Sourced } from './sources.ts';
import type { StoreOp } from './store/ops.ts';
import type { Finding } from './validate.ts';

/** What keeps the plan from being applied: a finding of the validation, or of the merge, which may come without a hint. */
export type PlanError = Omit<Finding, 'hint'> & { hint?: string };
/** What removing an element takes with it. `members`: only for a grouping, whose members lose it and stay. */
export type Cascade = { elements: string[]; relationships: string[]; views: { key: string; action: 'remove' | 'trim' }[]; members?: string[] };
/** `when`: the item only exists under that answer ("<key>=<answer>"). `resolution`: only a question's counts; the file is edited by hand, so validResolution checks it. */
type ItemBase = { n: number; key: string; when?: string; resolution?: string | null };
type DocText = { kind: 'doc'; target: string; field: 'doc'; base: string; delta: string };
export type NewItem = ItemBase & { class: 'new'; op?: undefined } & (
  | { kind: 'element'; target: string; type?: string; name: string; parent: string | null }
  | { kind: 'relationship'; target: string; from: string; to: string; type?: string }
  | { kind: 'view'; target: string }
  | { kind: 'assumption'; target: string; added: string[] });
/** An item of the delta that matched the base with no question; `from`: its id in the delta, when it is another. */
export type MatchedItem = ItemBase & { class: 'unchanged' | 'enrich'; op?: undefined } & (
  | { kind: 'element'; target: string; from?: string }
  | { kind: 'relationship' | 'view'; target: string }
  | DocText);
export type ConflictItem = ItemBase & { class: 'conflict'; op?: undefined } & (
  | { kind: 'element' | 'relationship'; target: string; field: string; base: unknown; delta: unknown }
  | { kind: 'view'; target: string; base: ViewSpec; delta: ViewSpec }
  | DocText);
export type DuplicateItem = ItemBase & { class: 'possible-duplicate'; op?: undefined; kind: 'element'; target: string; candidate: string; score: number; why: string };
/** One of the delta's ops. With `error`, it was refused, and `op` may be any text; `noop`: the base already is so. */
export type OpItem = ItemBase & { class: 'op'; kind?: undefined; target: string } & (
  | { op: 'rename'; noop?: undefined; from: string; to: string; error?: undefined }
  | { op: 'rename'; noop: true; error?: undefined }
  | { op: 'alias'; noop?: undefined; add: string[]; error?: undefined }
  | { op: 'status'; noop?: undefined; from: Status; status: Status; reason?: string; views?: string[]; error?: undefined }
  | { op: 'status'; noop: true; from?: undefined; status: Status; reason?: undefined; views?: undefined; error?: undefined }
  | { op: 'remove'; noop?: undefined; cascade: Cascade; error?: undefined }
  | { op: string; noop?: undefined; from?: undefined; status?: undefined; reason?: undefined; views?: undefined; cascade?: undefined; error: 'E_UNKNOWN_REF' | 'E_OP' | 'E_STATUS' });
/** One line of a plan (in a blocked one, an id, key or end the delta lacks is missing here too). The conflicts, the possible duplicates and the removals and retirements are questions. */
export type PlanItem = NewItem | MatchedItem | ConflictItem | DuplicateItem | OpItem;
/** What the plan says of a node's documentation: `base` is the text there is, `delta` the one that replaces it. */
export type DocItem = Extract<PlanItem, { kind: 'doc' }>;
/** An item before the plan numbers it. */
type Unnumbered<T> = T extends unknown ? Omit<T, 'n'> : never;
export type DraftItem = Unnumbered<PlanItem>;
/** A plan as planMerge makes it (and `finalize` closes it, with `ops` and what goes with them). */
export interface Plan extends MergePlan {
  base: string; created: string; items: PlanItem[]; summary: Record<string, number>; blocked: boolean; errors: PlanError[];
  entry?: RawChangelogEntry | null; ops?: StoreOp[];
}
/** key → resolution, as someone wrote them. */
export type Answers = Map<string, unknown>;
export interface PlanOptions {
  base?: string; today?: string; answers?: Answers | Record<string, unknown> | null; storeVersion?: string | null; docs?: Docs;
}
/** What the merge's decisions relied on, and the documentation in the end. `entry` is null when the plan changes nothing. */
export interface AppliedPlan { raw: RawModel; entry: RawChangelogEntry | null; read: Set<string>; candidates: Record<string, string[]>; docs: Docs }

type MergedModel = RawModel & { model: { relationships: RawRelationship[] } };
type RelIds = Map<RawRelationship, string>;
/** What naming the relationships of a model takes. */
interface RelContext { raw: { model: { relationships: RawRelationship[] } }; tree: TreeIndex }
interface MergeContext extends RelContext {
  raw: MergedModel; delta: Delta; mode: 'plan' | 'apply'; resolutions: Answers; items: DraftItem[]; errors: PlanError[];
  aliases: Map<string, string>; idMap: Map<string, string>; fresh: Set<string>; freshSources: WeakSet<RawSource>;
  log: { added: string[]; changed: Set<string>; status: Record<string, Status>; removed: string[]; decisions: string[]; docs: string[] };
  read: Set<string>; candidates: Map<string, string[]>; docs: Map<string, string>; reviewed: Map<string, string>;
  inBase: { elements: Set<string>; relationships: Set<RawRelationship>; views: Set<string> };
  pool: MatchEntry[]; removing: Set<string>; typeOf: (id: string) => ElementType | null; inferredKinds: Set<string>;
  /** Set when the ops start (runOps). */
  relIds: RelIds;
}
/** An element of the delta, in the vocabulary of 2.0. */
type IncomingElement = FlatElement['el'];
/** An element or a relationship seen as its fields, to compare and fill them by name. */
interface FieldBag { properties?: Record<string, unknown>; [field: string]: unknown }
/** "nesting" when it is an object; the short form, a string, has no "except". */
type NestingSpec = Extract<ViewSpec['nesting'], object>;
type FieldMerge = [field: string, base: unknown, delta: unknown, apply: (v: unknown) => void];

export const PLAN_VERSION = '1.0';
const ELEMENT_FIELDS = ['type', 'name', 'description', 'technology', 'external', 'c4', 'owner', 'url', 'status', 'statusReason', 'group'];
const REL_FIELDS = ['description', 'technology', 'accessType', 'status', 'statusReason'];
export const VIEW_REFS = ['scope', 'anchor'] as const;
export const VIEW_LISTS = ['focus', 'expand', 'include'] as const;
const RESOLUTION: Record<string, RegExp> = {
  conflict: /^(keep|take|value:[\s\S]*)$/,
  'view-conflict': /^(keep|take)$/,
  'possible-duplicate': /^(same|different)$/,
  op: /^(yes|no)$/,
};

export function mergeError<X extends object = object>(code: string, message: string, extra: X = {} as X): Error & { code: string } & X {
  const err = new Error(`${code}: ${message}`) as Error & { code: string };
  err.code = code;
  return Object.assign(err, extra);
}

export function hashRaw(raw: RawModel | null | undefined): string {
  return raw ? `sha256:${createHash('sha256').update(JSON.stringify(raw)).digest('hex')}` : 'none';
}

/** JSON with sorted keys (undefined dropped), so equality ignores key order. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).sort().filter(k => (v as Record<string, unknown>)[k] !== undefined).map(k => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

const isoToday = () => new Date().toISOString().slice(0, 10);

/**
 * `answers` (Map or object, key → resolution) pre-fills questions answered in an earlier plan, so that
 * a possible duplicate answered "same" is planned (and its follow-up questions asked) as apply will see it.
 * `docs` (id → text): the documentation of the base's nodes, which travels apart from the model.
 */
export function planMerge(baseRaw: RawModel | null | undefined, delta: Delta, opts: PlanOptions = {}): Plan {
  return planContext(baseRaw, delta, opts).plan;
}

/**
 * What a plan simulates, for previews: the merged model (open questions at their plan default, answered
 * ones as answered), the plan itself and delta id → final id. Pure; never throws on a blocked plan.
 */
export function previewMerge(baseRaw: RawModel | null | undefined, delta: Delta, opts: PlanOptions = {}): { plan: Plan; raw: MergedModel; idMap: Map<string, string> } {
  const { ctx, plan } = planContext(baseRaw, delta, opts);
  return { plan, raw: ctx.raw, idMap: ctx.idMap };
}

function planContext(baseRaw: RawModel | null | undefined, delta: Delta, { base = 'ARCHITECTURE.md', today, answers, storeVersion, docs }: PlanOptions = {}): { ctx: MergeContext; plan: Plan } {
  checkDelta(delta);
  const earlier = answers instanceof Map ? answers : new Map(Object.entries(answers ?? {}));
  const ctx = runMerge(baseRaw, delta, { mode: 'plan', resolutions: earlier, docs });
  const errors = [...ctx.errors, ...validateModel(ctx.raw).errors];
  const summary: Record<string, number> = {};
  for (const it of ctx.items) if (!it.when) summary[it.class] = (summary[it.class] ?? 0) + 1;
  const plan: Plan = {
    'archlens-plan': PLAN_VERSION, base, baseHash: hashRaw(baseRaw), ...(storeVersion !== undefined ? { storeVersion } : {}), created: today ?? isoToday(), delta,
    items: ctx.items.map((it, i) => ({ n: i + 1, ...it })), summary, blocked: errors.length > 0, errors,
  };
  return { ctx, plan };
}

/** `docs` as in planMerge; the result's `docs` is the whole documentation in the end, not only what the plan changed. */
export function applyPlan(baseRaw: RawModel | null | undefined, plan: Plan, { today, docs }: { today?: string; docs?: Docs } = {}): AppliedPlan {
  if (plan?.['archlens-plan'] !== PLAN_VERSION) throw mergeError('E_PLAN_SCHEMA', 'o arquivo não é um plano do archlens (gere com "archlens merge --plan")');
  // Plans made against a connector carry its version, which the connector checks when it applies the ops.
  if (!('storeVersion' in plan) && hashRaw(baseRaw) !== plan.baseHash) throw mergeError('E_PLAN_STALE', 'a base mudou depois que o plano foi gerado; rode "archlens merge --plan" de novo');
  checkDelta(plan.delta); // a saved plan may be edited by hand, or older than the check
  const { applicable: open, resolutions } = questionsOf(plan);
  const pending = open.filter(i => i.resolution == null);
  if (pending.length) throw mergeError('E_PLAN_PENDING', `${pending.length} decisão(ões) sem resposta: item(ns) ${pending.map(i => i.n).join(', ')}`, { pending });
  const bad = open.filter(i => !validResolution(i, i.resolution));
  if (bad.length) throw mergeError('E_PLAN_RESOLUTION', `resposta inválida no(s) item(ns) ${bad.map(i => `${i.n} (${JSON.stringify(i.resolution)})`).join(', ')}`);
  const date = today ?? isoToday();
  // The text each documentation item was reviewed against: its hash in a key is not enough once the text is gone.
  const reviewed = new Map(plan.items.filter(i => i.kind === 'doc').map((i): [string, string] => [i.target, i.base]));
  const ctx = runMerge(baseRaw, plan.delta, { mode: 'apply', resolutions, docs, reviewed });
  const errors = [...ctx.errors, ...validateModel(ctx.raw).errors];
  if (errors.length) throw mergeError('E_MERGE_INVALID', `o resultado do merge é inválido (${errors.length} erro(s)); nada foi gravado`, { errors });
  // What the merge's decisions relied on, and the possible duplicates of each new element (answered or not).
  const seen = { read: ctx.read, candidates: Object.fromEntries(ctx.candidates), docs: Object.fromEntries([...ctx.docs].filter(([id]) => ctx.tree.has(id))) };
  if (baseRaw && !ctx.log.docs.length && canonicalJson(ctx.raw) === canonicalJson(baseRaw)) return { raw: baseRaw, entry: null, ...seen };
  const entry = changelogEntry(ctx, date);
  ctx.raw.changelog = [...(ctx.raw.changelog || []), entry];
  return { raw: ctx.raw, entry, ...seen };
}

/** The questions of a plan that apply given its own answers (a `when` item only exists under its parent's answer). */
function questionsOf(plan: Plan): { applicable: PlanItem[]; resolutions: Answers } {
  // Only questions take answers; a resolution written on an informational item is ignored.
  const questions = plan.items.filter(i => 'resolution' in i && isQuestion(i));
  const resolutions = new Map(questions.map((i): [string, unknown] => [i.key, i.resolution]));
  const applies = (it: PlanItem) => {
    if (!it.when) return true;
    const at = it.when.lastIndexOf('=');
    return resolutions.get(it.when.slice(0, at)) === it.when.slice(at + 1);
  };
  return { applicable: questions.filter(applies), resolutions };
}

/** The applicable questions of a plan whose answer is missing or invalid; none means apply can run. */
export const openQuestions = (plan: Plan): PlanItem[] => questionsOf(plan).applicable.filter(i => !validResolution(i, i.resolution));

const isQuestion = (it: PlanItem): boolean => it.class === 'conflict' || it.class === 'possible-duplicate'
  || (it.class === 'op' && !it.noop && !it.error && (it.op === 'remove' || (it.op === 'status' && it.status === 'retired')));
export const resolutionKind = (it: Pick<DraftItem, 'class' | 'kind'>): string => (it.class === 'conflict' && (it.kind === 'view' || it.kind === 'doc') ? 'view-conflict' : it.class);

function checkDelta(delta: Delta): void {
  if (!delta || typeof delta !== 'object' || delta['archlens-delta'] !== '1.0') {
    throw mergeError('E_DELTA_SCHEMA', 'o delta precisa de "archlens-delta": "1.0" (veja references/merge.md)');
  }
  const bad = (path: string, want: string) => mergeError('E_DELTA_SCHEMA', `"${path}" precisa ser ${want} (veja references/merge.md)`);
  const listAt = (v: unknown, path: string): (Item | null | undefined)[] => {
    if (v != null && !Array.isArray(v)) throw bad(path, 'uma lista');
    return v ?? [];
  };
  const objectsAt = (v: unknown, path: string) => listAt(v, path).map((x, i) => {
    if (!isPlainObject(x)) throw bad(`${path}[${i}]`, 'um objeto');
    return x;
  });
  const objectAt = (v: unknown, path: string): void => {
    if (v != null && !isPlainObject(v)) throw bad(path, 'um objeto');
  };
  if (delta.model != null && !isPlainObject(delta.model)) throw bad('model', 'um objeto com "elements" e "relationships"');
  const checkElements = (list: unknown, path: string): void => listAt(list, path).forEach((e, i) => {
    listAt(e?.tags, `${path}[${i}].tags`);
    objectAt(e?.properties, `${path}[${i}].properties`);
    checkElements(e?.children, `${path}[${i}].children`);
  });
  checkElements(delta.model?.elements, 'model.elements');
  objectsAt(delta.model?.relationships, 'model.relationships').forEach((r, i) => {
    listAt(r.tags, `model.relationships[${i}].tags`);
    objectAt(r.properties, `model.relationships[${i}].properties`);
  });
  objectsAt(delta.views, 'views').forEach((v, i) => {
    for (const f of VIEW_LISTS) listAt(v[f], `views[${i}].${f}`);
    listAt((v.nesting as Item | null | undefined)?.except, `views[${i}].nesting.except`);
    listAt((v.groups as Item | null | undefined)?.only, `views[${i}].groups.only`);
    objectsAt(v.steps, `views[${i}].steps`);
  });
  listAt(delta.assumptions, 'assumptions');
  for (const [i, op] of listAt(delta.ops, 'ops').entries()) {
    if (!op || !op.op || !op.id) throw mergeError('E_DELTA_SCHEMA', `ops[${i}] precisa de "op" e "id"`);
    if (op.op === 'alias' && listAt(op.add, `ops[${i}].add`).some(a => typeof a !== 'string')) throw bad(`ops[${i}].add`, 'uma lista de textos');
  }
  if (delta.docs !== undefined && !Array.isArray(delta.docs)) throw mergeError('E_DELTA_SCHEMA', '"docs" precisa ser uma lista de { id, text }');
  for (const [i, d] of (delta.docs || []).entries()) {
    if (!d?.id || typeof d.text !== 'string') throw mergeError('E_DELTA_SCHEMA', `docs[${i}] precisa de "id" e "text"`);
  }
}

function emptyBase(delta: Delta): RawModel {
  return {
    archlens: FORMAT, name: delta.name ?? 'Arquitetura', ...(delta.description ? { description: delta.description } : {}),
    model: { elements: [], relationships: [] }, views: [],
  };
}

/** A null field of an element, relationship or view says nothing, as if absent; only "group" and the items of "properties" use null, to remove. */
function dropNulls(delta: Delta): void {
  const drop = (item: object) => { for (const f of Object.keys(item)) if (f !== 'group' && (item as Item)[f] === null) delete (item as Item)[f]; };
  const walk = (list: DeltaElement[] | null | undefined): void => { for (const e of list ?? []) if (e && typeof e === 'object') { drop(e); walk(e.children); } };
  walk(delta.model?.elements);
  for (const x of [...(delta.model?.relationships ?? []), ...(delta.views ?? [])]) drop(x);
}

type Item = Record<string, unknown>;
const isPlainObject = (v: unknown): v is Item => !!v && typeof v === 'object' && !Array.isArray(v);

/** What is there of a list of the base; validation reports one that is not a list, or an item that is not an object, and blocks the plan. */
const listOf = <T>(v: T[] | null | undefined): T[] => (Array.isArray(v) ? v : []);
const viewsOf = (raw: RawModel): ViewSpec[] => listOf(raw.views).filter(v => v && typeof v === 'object');

function runMerge(baseRaw: RawModel | null | undefined, delta: Delta, { mode, resolutions = new Map(), docs = {}, reviewed = new Map() }:
  { mode: MergeContext['mode']; resolutions?: Answers; docs?: Docs; reviewed?: Map<string, string> }): MergeContext {
  const raw = (baseRaw ? structuredClone(baseRaw) : emptyBase(delta)) as MergedModel; // the lists are filled in right below
  if (!raw.model || typeof raw.model !== 'object' || Array.isArray(raw.model)) throw mergeError('E_SCHEMA', 'a base não tem a chave "model", ou ela não é um objeto');
  for (const f of ['elements', 'relationships'] as const) {
    raw.model[f] ||= [];
    if (!Array.isArray(raw.model[f])) throw mergeError('E_SCHEMA', `"model.${f}" da base não é uma lista`);
  }
  delta = structuredClone(delta); // never mutate (or share nested objects with) the caller's delta
  dropNulls(delta);
  // The rest of the context is filled in below, before the merge that reads it.
  const ctx = {
    raw, delta, mode, resolutions, items: [], errors: [],
    tree: indexTree(raw), aliases: new Map(), idMap: new Map(), fresh: new Set(), freshSources: new WeakSet(),
    log: { added: [], changed: new Set(), status: {}, removed: [], decisions: [], docs: [] },
    read: new Set(), candidates: new Map(), docs: new Map(Object.entries(docs)), reviewed,
  } as Partial<MergeContext> as MergeContext;
  // The base's own objects, so that only they enter the read set (not what this delta adds).
  ctx.inBase = { elements: new Set(ctx.tree.keys()), relationships: new Set(raw.model.relationships), views: new Set(viewsOf(raw).map(v => v.key)) };
  // Fuzzy pool frozen before any merge, so simulated answers in plan mode cannot change what apply sees.
  ctx.pool = [...ctx.tree].map(([, { el, parent }]) => describe(el, parent));
  for (const [id, { el }] of ctx.tree) for (const a of aliasesOf(el)) if (!ctx.aliases.has(aliasKey(a))) ctx.aliases.set(aliasKey(a), id);
  // Ids the delta's ops remove (resolved against the base before any merge): never matched or offered as duplicates.
  ctx.removing = new Set((delta.ops || []).filter(o => o?.op === 'remove' && o.id).map(o => (ctx.tree.has(o.id) ? o.id : ctx.aliases.get(aliasKey(o.id)) ?? o.id)));
  ctx.typeOf = id => ctx.tree.get(id)?.el.type ?? null;
  // The delta in the 2.0 vocabulary: elements here (kinds inferred only for elements new to the base),
  // relationships once their ends resolve (mergeRelationships). The caller's delta is kept as written.
  const lookup = (id: string): TypeAndKind | null => {
    const el = ctx.tree.get(resolveRef(ctx, id))?.el;
    return el ? { type: el.type, kind: el.c4?.kind ?? null } : null;
  };
  const canon = canonicalElements(delta.model?.elements, { lookup });
  ctx.inferredKinds = canon.inferred;
  if (delta.model) delta.model.elements = canon.elements;
  mergeElements(ctx);
  mergeRelationships(ctx);
  mergeViews(ctx);
  mergeAssumptions(ctx);
  runOps(ctx);
  mergeDocs(ctx);
  raw.model.elements = sortParentsFirst(raw.model.elements);
  return ctx;
}

/** Whether `r` answers the question; only a text does (a list of one, ["keep"], reads the same as text but is not an answer). */
export const validResolution = (it: Pick<DraftItem, 'class' | 'kind'>, r: unknown): boolean => typeof r === 'string' && RESOLUTION[resolutionKind(it)].test(r);

/**
 * Records a question. Plan mode answers with an earlier valid answer (pre-filled in the item) or the
 * simulated default (left pending); apply mode with the user's answer.
 */
function decide(ctx: MergeContext, item: DraftItem, simulated: string): string {
  // Only a text gets past here: plan mode ignores any other answer below, and applyPlan refuses it before the merge.
  const r = ctx.resolutions.get(item.key) as string | null | undefined;
  if (ctx.mode === 'plan') {
    const earlier = validResolution(item, r) ? r! : null;
    ctx.items.push({ ...item, resolution: earlier });
    return earlier ?? simulated;
  }
  ctx.items.push({ ...item, resolution: null });
  if (r == null) {
    throw mergeError('E_PLAN_REPLAN', `a decisão "${item.key}" não está no plano (uma resposta, como "same" numa possível duplicata, abriu perguntas novas); gere o plano de novo reaproveitando as respostas: archlens merge <base.md> <delta.json> --plan <novo.json> --answers <plano.json>`);
  }
  return r;
}

function note(ctx: MergeContext, item: DraftItem): void {
  ctx.items.push(item);
}

/** The tree entry of element `id`; a base element consulted for a decision enters the read set. */
function readElement(ctx: MergeContext, id: string | null) {
  if (ctx.inBase.elements.has(id!)) ctx.read.add(`element:${id}`);
  return ctx.tree.get(id!);
}

function readRelationship(ctx: MergeContext, r: RawRelationship, id: string): void {
  if (ctx.inBase.relationships.has(r)) ctx.read.add(`relationship:${id}`);
}

function readView(ctx: MergeContext, key: string): void {
  if (ctx.inBase.views.has(key)) ctx.read.add(`view:${key}`);
}

/** Delta reference → canonical base id (delta id already merged, base id, or base alias). */
function resolveRef<R extends string | null | undefined>(ctx: MergeContext, ref: R): R | string {
  if (ref == null) return ref;
  const id = ctx.idMap.has(ref) ? ctx.idMap.get(ref)! : ctx.tree.has(ref) ? ref : ctx.aliases.get(aliasKey(ref)) ?? ref;
  readElement(ctx, id);
  return id;
}

/** An element as findCandidates compares it (apply rechecks the elements a plan creates with it). */
export const describe = (el: RawElement | IncomingElement, parent?: string | null): MatchEntry => ({
  id: el.id, names: [el.name ?? el.id, ...aliasesOf(el)], parent: parent ?? null, technology: el.technology,
  type: (el.type ?? null) as ElementType | null, // canonical: the entrance translated the 1.x and c4 names
});

type Match = { id: string; candidate?: undefined; candidates?: undefined } | { id?: undefined; candidate: Candidate | undefined; candidates: string[] };
/** The base element `el` is (`id`), or the possible duplicates found for it (`candidates`, best first; the best asked about). */
function findMatch(ctx: MergeContext, el: IncomingElement, parentId: string | null): Match {
  const matched = (id: string) => { readElement(ctx, id); return { id }; };
  if (ctx.tree.has(el.id)) return matched(el.id);
  // An element this delta removes (e.g. a placeholder a repository reading replaces) is never the match.
  const removed = (id: string) => ctx.removing.has(id);
  for (const k of [el.id, el.name, ...aliasesOf(el)]) {
    const id = k == null ? null : ctx.aliases.get(aliasKey(k));
    if (id && !removed(id)) return matched(id);
  }
  for (const a of aliasesOf(el)) if (ctx.tree.has(a) && !removed(a)) return matched(a);
  const pool = ctx.pool.filter(p => !ctx.fresh.has(p.id) && !removed(p.id));
  const found = findCandidates(describe(el, parentId), pool);
  if (found[0]) readElement(ctx, found[0].id); // "same" and "different" both depend on the candidate as it is
  return { candidate: found[0], candidates: found.map(c => c.id) };
}

function mergeElements(ctx: MergeContext): void {
  const isGrouping = (el: IncomingElement) => el.type === 'grouping';
  // Groupings first, so a member's "group" already resolves to the base id (duplicate answered same, alias, name).
  const list = orderDelta(ctx.delta.model?.elements);
  const ordered = [...list.filter(x => x.el.type && isGrouping(x.el)), ...list.filter(x => !(x.el.type && isGrouping(x.el)))];
  for (const { el: raw, parent } of ordered) {
    const el = raw.group != null ? { ...raw, group: resolveRef(ctx, raw.group) } : raw;
    const parentId = parent == null ? null : resolveRef(ctx, parent);
    const match = findMatch(ctx, el, parentId);
    if (match.id) {
      ctx.idMap.set(el.id, match.id);
      mergeElementInto(ctx, match.id, el, parentId);
      continue;
    }
    if (match.candidate) {
      const c = match.candidate;
      const key = `dup:${el.id}`;
      const res = decide(ctx, { key, class: 'possible-duplicate', kind: 'element', target: el.id, candidate: c.id, score: c.score, why: c.why }, 'different');
      // Unanswered: show what "same" would ask, as conditional questions. Answered: plan it for real.
      if (ctx.mode === 'plan' && !ctx.items.at(-1)!.resolution) mergeElementInto(ctx, c.id, el, parentId, { dry: true, when: `${key}=same` });
      if (res === 'same') {
        ctx.idMap.set(el.id, c.id);
        ctx.log.decisions.push(`duplicata: ${el.id} = ${c.id}`);
        // The delta's id and name become aliases, so the same delta matches directly next time.
        mergeElementInto(ctx, c.id, el, parentId, { aliases: [el.id, el.name] });
        continue;
      }
      if (ctx.mode === 'apply') ctx.log.decisions.push(`duplicata descartada: ${el.id} ≠ ${c.id}`);
    }
    ctx.candidates.set(el.id, match.candidates!);
    insertElement(ctx, el, parentId);
  }
}

function sameValue(field: string, a: unknown, b: unknown): boolean {
  if (field === 'name') return aliasKey(a) === aliasKey(b);
  return canonicalJson(a) === canonicalJson(b);
}

function parseValue(text: string, like: unknown): string | number | boolean {
  if (typeof like === 'boolean') return text === 'true';
  if (typeof like === 'number') return Number(text);
  return text;
}

/** [field, baseValue, deltaValue, apply] for the named fields plus every property the delta sets. */
function fieldsOf(target: FieldBag, incoming: FieldBag, names: string[]): FieldMerge[] {
  return [
    // "group": null takes the element out of its group: the key is removed, not set to null.
    ...names.map((f): FieldMerge => [f, target[f] ?? (f === 'status' ? 'active' : undefined), incoming[f], v => { if (f === 'group' && v === null) delete target[f]; else target[f] = v; }]),
    // Own keys only: a property named like an Object member (constructor, __proto__) is just a property.
    ...Object.entries(incoming.properties || {}).map(([k, v]): FieldMerge => [`properties.${k}`, target.properties && Object.hasOwn(target.properties, k) ? target.properties[k] : undefined, v, x => {
      // "properties": { k: null } removes the property (and the empty object it leaves).
      if (x === null) { if (target.properties) { delete target.properties[k]; if (!Object.keys(target.properties).length) delete target.properties; } return; }
      target.properties ||= {};
      if (!isPlainObject(target.properties)) return; // validation reports it, and blocks the plan
      Object.defineProperty(target.properties, k, { value: x, writable: true, enumerable: true, configurable: true });
    }]),
  ];
}

/** Field by field: empty in the base → fill; different → conflict question. Returns { filled, changed }. */
function reconcile(ctx: MergeContext, { fields, keyPrefix, kind, target, dry = false, when }:
  { fields: FieldMerge[]; keyPrefix: string; kind: 'element' | 'relationship'; target: string; dry?: boolean; when?: string }): { filled: boolean; changed: boolean } {
  let filled = false;
  let changed = false;
  for (const [field, bv, dv, apply] of fields) {
    if (dv === undefined || sameValue(field, bv, dv)) continue;
    if (dv === null && bv === undefined && field.startsWith('properties.')) continue; // nothing to remove
    if (bv === undefined || bv === '') {
      if (field === 'group' && dv === null) continue; // no group already
      if (!dry) { apply(dv); filled = true; }
      continue;
    }
    const item: DraftItem = { key: `${keyPrefix}:${field}`, class: 'conflict', kind, target, field, base: bv, delta: dv, ...(when ? { when } : {}) };
    if (dry) {
      const r = ctx.mode === 'plan' ? ctx.resolutions.get(item.key) : null;
      ctx.items.push({ ...item, resolution: validResolution(item, r) ? r as string : null });
      continue;
    }
    const res = decide(ctx, item, 'take');
    if (res === 'keep') {
      // A kept name is still a name people use for the element: keep it as an alias (asked once).
      if (kind === 'element' && field === 'name' && addAliases(ctx, target, [dv as string])) changed = true;
      continue;
    }
    apply(res === 'take' ? dv : parseValue(res.slice('value:'.length), dv));
    changed = true;
    ctx.log.decisions.push(`conflito ${target}.${field}: ${res === 'take' ? `take ${JSON.stringify(dv)}` : res}`);
  }
  return { filled, changed };
}

function addList<K extends string>(target: { [k in K]?: string[] }, key: K, list: string[] | null | undefined): boolean {
  if (!list) return false;
  const cur = target[key] || [];
  if (!Array.isArray(cur)) return false; // validation reports it, and blocks the plan
  const extra = list.filter(x => !cur.includes(x));
  if (!extra.length) return false;
  target[key] = [...cur, ...extra];
  return true;
}

/** A malformed (non-list) "aliases" is ignored here and reported by validation, which blocks the plan. */
const aliasesOf = (el: { aliases?: string[] }): string[] => (Array.isArray(el.aliases) ? el.aliases : []);

function addAliases(ctx: MergeContext, id: string, list: (string | null | undefined)[]): boolean {
  const target = ctx.tree.get(id)!.el;
  if (target.aliases !== undefined && !Array.isArray(target.aliases)) return false;
  const known = new Set([aliasKey(id), ...(target.name != null ? [aliasKey(target.name)] : []), ...aliasesOf(target).map(aliasKey)]);
  const extra: string[] = [];
  for (const a of list) {
    if (a == null || known.has(aliasKey(a))) continue;
    known.add(aliasKey(a));
    extra.push(a);
  }
  if (!extra.length) return false;
  target.aliases = [...aliasesOf(target), ...extra];
  for (const a of extra) if (!ctx.aliases.has(aliasKey(a))) ctx.aliases.set(aliasKey(a), id);
  return true;
}

function moveElement(ctx: MergeContext, baseId: string, newParent: string): void {
  if (newParent === baseId || descendantsOf(ctx.tree, baseId).includes(newParent)) {
    ctx.errors.push({
      code: 'E_PARENT_CYCLE', path: 'model.elements',
      message: `mover "${baseId}" para dentro de "${newParent}" criaria um ciclo: o pai novo é o próprio elemento ou um descendente dele`,
      hint: 'corrija o "parent" no delta ou responda "keep" para manter o pai atual',
    });
    return;
  }
  detach(ctx.tree, baseId);
  attach(ctx.raw, ctx.tree, ctx.tree.get(baseId)!.el, newParent);
}

function mergeElementInto(ctx: MergeContext, baseId: string, el: IncomingElement, parentId: string | null, { dry = false, when, aliases = [] }:
  { dry?: boolean; when?: string; aliases?: (string | undefined)[] } = {}): void {
  const entry = readElement(ctx, baseId)!;
  const target = entry.el;
  // A delta name that is already an alias of the element is not a conflict (the user answered it before).
  const knownName = el.name != null && aliasesOf(target).some(a => aliasKey(a) === aliasKey(el.name));
  // A kind the entrance inferred (the delta did not say it) is never written onto an element the base already has.
  const inferredKind = ctx.inferredKinds?.has(el.id);
  const fields = fieldsOf(target as unknown as FieldBag, el as FieldBag, ELEMENT_FIELDS).filter(([f]) => !(f === 'name' && knownName) && !(f === 'c4' && inferredKind));
  if (parentId != null && parentId !== entry.parent) {
    readElement(ctx, entry.parent); // the old parent: the move is decided against it
    fields.push(['parent', entry.parent ?? undefined, parentId, v => moveElement(ctx, baseId, resolveRef(ctx, v as string))]);
  }
  const { filled, changed } = reconcile(ctx, { fields, keyPrefix: `el:${el.id}`, kind: 'element', target: baseId, dry, when });
  if (dry) return;
  let more = addList(target, 'tags', el.tags);
  more = addAliases(ctx, baseId, [...aliasesOf(el), ...aliases]) || more;
  if (el.inferred === false && target.inferred) {
    delete target.inferred;
    delete target.confidence;
    more = true;
  }
  addSources(target, deltaSources(el, ctx.delta.source), ctx.freshSources);
  if (filled || changed || more) ctx.log.changed.add(baseId);
  note(ctx, { key: `el:${el.id}`, class: filled || changed || more ? 'enrich' : 'unchanged', kind: 'element', target: baseId, ...(el.id !== baseId ? { from: el.id } : {}) });
}

/** A null property removes a key; on a new element or relationship there is none to remove. */
function dropNullProperties(node: RawElement | RawRelationship): void {
  if (!node.properties) return;
  for (const [k, v] of Object.entries(node.properties)) if (v === null) delete node.properties[k];
  if (!Object.keys(node.properties).length) delete node.properties;
}

function insertElement(ctx: MergeContext, el: IncomingElement, parentId: string | null): void {
  const { source, sources, parent, ...rest } = el;
  const node = structuredClone(rest) as RawElement; // validation reports a type that is missing or unknown
  if (node.group === null) delete node.group;
  dropNullProperties(node);
  const srcs = deltaSources(el, ctx.delta.source);
  if (srcs.length) node.sources = srcs;
  attach(ctx.raw, ctx.tree, node, parentId);
  ctx.fresh.add(node.id);
  ctx.idMap.set(el.id, node.id);
  for (const a of aliasesOf(node)) if (!ctx.aliases.has(aliasKey(a))) ctx.aliases.set(aliasKey(a), node.id);
  ctx.log.added.push(node.id);
  note(ctx, { key: `el:${el.id}`, class: 'new', kind: 'element', target: node.id, type: el.type, name: el.name ?? el.id, parent: parentId });
}

function relKey(ctx: RelContext, r: DeltaRelationship | RawRelationship): string | null {
  return RELATIONSHIP_TYPES[r.type as RelationshipType] ? `${r.from}|${r.type}|${r.to}` : null;
}

/** Generated id of a raw relationship (before de-duplication): explicit id, or from-type-to. */
export function relId(ctx: RelContext, r: DeltaRelationship | RawRelationship): string {
  return r.id ?? `${r.from}-${r.type}-${r.to}`;
}

/**
 * raw relationship → id, exactly as normalizeModel names it: walking the list in order, repeated ids get
 * "#2", "#3"…; relationships normalizeModel would skip (bad ends or type) keep their generated id.
 */
export function relIds(ctx: RelContext): RelIds {
  const ids: RelIds = new Map();
  const seen = new Map<string, number>();
  for (const r of ctx.raw.model.relationships) {
    if (!r || typeof r !== 'object') continue;
    const valid = r.from && r.to && ctx.tree.has(r.from) && ctx.tree.has(r.to) && !!RELATIONSHIP_TYPES[r.type!];
    let id = relId(ctx, r);
    if (valid) {
      if (seen.has(id)) { seen.set(id, seen.get(id)! + 1); id = `${id}#${seen.get(id)}`; } else seen.set(id, 1);
    }
    ids.set(r, id);
  }
  return ids;
}

function relContext(raw: Partial<RawModel> | null | undefined): RelContext & Pick<MergeContext, 'typeOf'> {
  const model = { elements: raw?.model?.elements ?? [], relationships: raw?.model?.relationships ?? [] };
  const tree = indexTree({ model });
  const typeOf = (id: string) => tree.get(id)?.el.type ?? null;
  return { raw: { model }, tree, typeOf };
}

/** raw relationship → id as normalizeModel names it, for any raw model (the preview diffs relationships by it). */
export function relationshipIds(raw: Partial<RawModel> | null | undefined): RelIds {
  return relIds(relContext(raw));
}

/** raw relationship → canonical "from|type|to" (null when it does not read), for any raw model. */
export function relationshipKeys(raw: Partial<RawModel> | null | undefined): Map<RawRelationship, string | null> {
  const ctx = relContext(raw);
  return new Map(ctx.raw.model.relationships.filter(r => r && typeof r === 'object').map(r => [r, relKey(ctx, r)]));
}

function mergeRelationships(ctx: MergeContext): void {
  const byKey = new Map<string, RawRelationship[]>(); // from|type|to → relationships (parallels share a key)
  const byId = new Map<string, RawRelationship>();
  const fresh = new Set<RawRelationship>(); // relationships added by this delta
  const ids = relIds(ctx);
  const index = (r: RawRelationship, id: string, k: string | null) => {
    byId.set(id, r);
    if (k) byKey.set(k, [...(byKey.get(k) ?? []), r]);
  };
  for (const [r, id] of ids) index(r, id, relKey(ctx, r));
  // What the delta's ops remove is never the match (as ctx.removing for elements): one relationship can give way to two.
  const removing = new Set([...ids].filter(([, id]) => ctx.removing.has(id)).map(([r]) => r));
  (ctx.delta.model?.relationships || []).forEach((dr, i) => {
    const ends = { ...dr, from: resolveRef(ctx, dr.from), to: resolveRef(ctx, dr.to) };
    const r = canonicalRelationship(ends, ctx.typeOf) ?? ends; // an unknown type stays, so validation reports it
    const k = relKey(ctx, r);
    const base = (r.id && byId.get(r.id)) || (k && sameRelationship(byKey.get(k) ?? [], r, fresh, removing));
    if (base) {
      readRelationship(ctx, base, ids.get(base)!);
      mergeRelInto(ctx, base, ids.get(base)!, r, i);
      return;
    }
    const { source, sources, ...rest } = r as typeof r & Sourced;
    const generated = relId(ctx, { ...r, id: undefined });
    let id = r.id ?? generated;
    for (let n = 2; byId.has(id); n++) id = `${generated}#${n}`;
    const node = structuredClone({ ...rest, id }) as RawRelationship; // validation reports an unknown type
    dropNullProperties(node);
    const srcs = deltaSources(dr, ctx.delta.source);
    if (srcs.length) node.sources = srcs;
    ctx.raw.model.relationships.push(node);
    ids.set(node, id);
    fresh.add(node);
    index(node, id, k);
    ctx.log.added.push(id);
    note(ctx, { key: `rel:${i}`, class: 'new', kind: 'relationship', target: id, from: r.from, to: r.to, type: r.type });
  });
}

/**
 * Which relationship of a from|type|to group the delta relationship `r` is: the one with the same description,
 * else the same technology; else the first one already in the base (a changed description is a conflict).
 * Relationships this delta added only match on description/technology, so parallels in one delta stay distinct.
 * Those the delta removes (`removing`) never match; and when it removes one of the group, `r` may be what replaces it, so
 * the first in the base is not a guess worth making: it would rewrite a parallel nobody mentioned.
 */
function sameRelationship(all: RawRelationship[], r: DeltaRelationship | CanonicalRelationship, fresh: Set<RawRelationship>, removing: Set<RawRelationship>): RawRelationship | null {
  const group = all.filter(g => !removing.has(g));
  const same = (f: 'description' | 'technology') => r[f] !== undefined && group.find(g => g[f] !== undefined && sameValue(f, g[f], r[f]));
  const bare = (x: DeltaRelationship | RawRelationship) => x.description === undefined && x.technology === undefined;
  const guess = group.length === all.length ? () => true : (g: RawRelationship) => bare(g) && bare(r);
  return same('description') || same('technology') || group.find(g => !fresh.has(g) && guess(g)) || null;
}

function mergeRelInto(ctx: MergeContext, base: RawRelationship, id: string, r: DeltaRelationship, i: number): void {
  const { filled, changed } = reconcile(ctx, { fields: fieldsOf(base as unknown as FieldBag, r as unknown as FieldBag, REL_FIELDS), keyPrefix: `rel:${i}`, kind: 'relationship', target: id });
  let more = addList(base, 'tags', r.tags);
  if (r.inferred === false && base.inferred) { delete base.inferred; more = true; }
  addSources(base, deltaSources(r, ctx.delta.source), ctx.freshSources);
  if (filled || changed || more) ctx.log.changed.add(id);
  note(ctx, { key: `rel:${i}`, class: filled || changed || more ? 'enrich' : 'unchanged', kind: 'relationship', target: id });
}

function rewriteView(ctx: MergeContext, view: ViewSpec): ViewSpec {
  const v = structuredClone(view);
  for (const f of VIEW_REFS) if (v[f]) v[f] = resolveRef(ctx, v[f]);
  for (const f of VIEW_LISTS) if (Array.isArray(v[f])) v[f] = v[f].map(x => resolveRef(ctx, x));
  if (Array.isArray((v.nesting as NestingSpec | undefined)?.except)) (v.nesting as NestingSpec).except = (v.nesting as NestingSpec).except!.map(x => resolveRef(ctx, x));
  if (Array.isArray(v.steps)) {
    v.steps = v.steps.map(s => ({ ...s, ...(s.from ? { from: resolveRef(ctx, s.from) } : {}), ...(s.to ? { to: resolveRef(ctx, s.to) } : {}) }));
  }
  return v;
}

function mergeViews(ctx: MergeContext): void {
  if (!ctx.delta.views?.length) return;
  ctx.raw.views ||= []; // validation accepts "", false and 0 as an empty list
  if (!Array.isArray(ctx.raw.views)) return;
  for (const dv of ctx.delta.views) {
    const v = rewriteView(ctx, dv);
    const key = `view:${v.key}`;
    const i = ctx.raw.views.findIndex(x => x?.key === v.key);
    readView(ctx, v.key);
    if (i < 0) {
      ctx.raw.views.push(v);
      ctx.log.added.push(key);
      note(ctx, { key, class: 'new', kind: 'view', target: v.key });
      continue;
    }
    if (canonicalJson(ctx.raw.views[i]) === canonicalJson(v)) {
      note(ctx, { key, class: 'unchanged', kind: 'view', target: v.key });
      continue;
    }
    const res = decide(ctx, { key, class: 'conflict', kind: 'view', target: v.key, base: ctx.raw.views[i], delta: v }, 'take');
    if (res !== 'take') continue;
    ctx.raw.views[i] = v;
    ctx.log.changed.add(key);
    ctx.log.decisions.push(`visão ${v.key}: take`);
  }
}

function mergeAssumptions(ctx: MergeContext): void {
  const current = ctx.raw.assumptions || [];
  if (!Array.isArray(current)) return;
  const extra = [...new Set(ctx.delta.assumptions || [])].filter(a => !current.includes(a));
  if (!extra.length) return;
  ctx.raw.assumptions = [...current, ...extra];
  note(ctx, { key: 'assumptions', class: 'new', kind: 'assumption', target: `${extra.length} premissa(s)`, added: extra });
}

/** The relationship an op names, by the ids fixed when the ops started; one an earlier op removed is gone. */
function findRelationship(ctx: MergeContext, id: string): RawRelationship | null {
  for (const [r, rid] of ctx.relIds) if (rid === id) return ctx.raw.model.relationships.includes(r) ? r : null;
  return null;
}

function runOps(ctx: MergeContext): void {
  // Fixed once: the "#2", "#3"… of id-less parallels are positions, which each removal would shift under the next op.
  ctx.relIds = relIds(ctx);
  (ctx.delta.ops || []).forEach((op, i) => {
    const key = `op:${i}`;
    const opError = (code: 'E_UNKNOWN_REF' | 'E_OP' | 'E_STATUS', message: string, hint: string) => {
      ctx.errors.push({ code, message: `ops[${i}] (${op.op}): ${message}`, path: `ops[${i}]`, hint });
      note(ctx, { key, class: 'op', op: op.op, target: op.id, error: code });
    };
    const elId = resolveRef(ctx, op.id);
    const el = ctx.tree.get(elId)?.el ?? null;
    const rel = el ? null : findRelationship(ctx, op.id);
    if (!el && !rel) return opError('E_UNKNOWN_REF', `"${op.id}" não existe`, 'use o id (ou alias) de um elemento, ou o id de uma relação');
    const id = el ? elId : ctx.relIds.get(rel!)!;
    if (rel) readRelationship(ctx, rel, id);
    const target = (el ?? rel)!;
    switch (op.op) {
      case 'rename': {
        if (!el) return opError('E_OP', 'rename só vale para elementos', 'para relações, mude "description" pelo delta');
        if (!op.name || op.name === (target as RawElement).name) return note(ctx, { key, class: 'op', op: 'rename', target: id, noop: true });
        const old = (target as RawElement).name;
        (target as RawElement).name = op.name;
        if (old) addAliases(ctx, id, [old]);
        ctx.log.changed.add(id);
        return note(ctx, { key, class: 'op', op: 'rename', target: id, from: old ?? id, to: op.name });
      }
      case 'alias': {
        if (!el) return opError('E_OP', 'alias só vale para elementos', 'relações são casadas por origem, tipo e destino');
        if (addAliases(ctx, id, op.add || [])) ctx.log.changed.add(id);
        return note(ctx, { key, class: 'op', op: 'alias', target: id, add: op.add || [] });
      }
      case 'status': {
        if (!STATUSES.includes(op.status)) return opError('E_STATUS', `status "${op.status}" inválido`, `use ${STATUSES.join(' | ')}`);
        const from = target.status ?? 'active';
        if (from === op.status) return note(ctx, { key, class: 'op', op: 'status', target: id, status: op.status, noop: true });
        const broken = el && op.status === 'retired' ? viewsHiding(ctx, id) : [];
        const item: DraftItem = { key, class: 'op', op: 'status', target: id, from, status: op.status, ...(op.reason ? { reason: op.reason } : {}),
          ...(broken.length ? { views: broken } : {}) };
        if (op.status === 'retired') {
          if (decide(ctx, item, 'yes') !== 'yes') { ctx.log.decisions.push(`status ${id} → retired: recusado`); return undefined; }
        } else note(ctx, item);
        target.status = op.status;
        if (op.reason) target.statusReason = op.reason;
        addSources(target, ctx.delta.source ? [ctx.delta.source] : [], ctx.freshSources);
        ctx.log.status[id] = op.status;
        return undefined;
      }
      case 'remove': {
        const { cascade, rels } = el ? removalCascade(ctx, id) : { cascade: { elements: [], relationships: [id], views: [] }, rels: [rel!] };
        // Everything the cascade reaches is read (cascade.relationships holds the ids of rels, in order).
        for (const x of [...cascade.elements, ...(cascade.members || [])]) readElement(ctx, x);
        rels.forEach((r, k) => readRelationship(ctx, r, cascade.relationships[k]));
        for (const v of cascade.views) readView(ctx, v.key);
        if (decide(ctx, { key, class: 'op', op: 'remove', target: id, cascade }, 'yes') !== 'yes') {
          ctx.log.decisions.push(`remover ${id}: recusado`);
          return undefined;
        }
        applyRemoval(ctx, cascade, rels);
        ctx.log.removed.push(...(el ? cascade.elements : [id]));
        return undefined;
      }
      default:
        return opError('E_OP', `operação desconhecida "${(op as { op: string }).op}"`, 'use rename | alias | status | remove');
    }
  });
}

/**
 * The delta's documentation, after the ops, so a node they remove is refused. Filling an empty node needs no question;
 * replacing a text does, and its key carries the hash of that text: an answer given for it does not hold for another.
 * Neither does it vanish when the text was emptied since: the node then asks again, with the hash of the empty text.
 * Apply refuses a text other than the one the plan's item was reviewed against.
 */
function mergeDocs(ctx: MergeContext): void {
  const seen = new Set<string>();
  (ctx.delta.docs || []).forEach((d, i) => {
    const fail = (message: string) => { ctx.errors.push({ code: 'E_DELTA_DOC', path: `docs[${i}]`, message: `docs[${i}]: ${message}` }); };
    const id = resolveRef(ctx, d.id);
    if (!ctx.tree.has(id)) return fail(ctx.log.removed.includes(id) ? `"${id}" é removido por este delta` : `"${d.id}" não existe`);
    if (seen.has(id)) return fail(`"${id}" aparece mais de uma vez`);
    seen.add(id);
    try { checkDocText(d.text, id); } catch (e) { return fail((e as Error).message.slice((e as CodedError).code!.length + 2)); }
    const base = ctx.docs.get(id) ?? '';
    const seenBase = ctx.reviewed.get(id);
    if (seenBase !== undefined && seenBase.trim() !== base.trim()) {
      throw mergeError('E_PLAN_REPLAN', `a documentação de "${id}" mudou depois que o plano foi revisado; nada foi gravado. Gere o plano de novo reaproveitando as respostas: archlens plan <base> --answers <plano> --out <novo>`);
    }
    const item: DocText = { kind: 'doc', target: id, field: 'doc', base, delta: d.text };
    const write = () => {
      if (d.text.trim()) ctx.docs.set(id, d.text); else ctx.docs.delete(id);
      ctx.log.docs.push(id);
    };
    if (d.text.trim() === base.trim()) return note(ctx, { key: `doc:${id}`, class: 'unchanged', ...item });
    const prefix = `doc:${id}:`;
    const answeredBefore = [...ctx.resolutions.keys()].some(k => k.startsWith(prefix) && k.length === prefix.length + 12);
    if (!base.trim() && !answeredBefore) {
      write();
      return note(ctx, { key: `doc:${id}`, class: 'enrich', ...item });
    }
    if (decide(ctx, { key: `${prefix}${docHash(base).slice(7, 19)}`, class: 'conflict', ...item }, 'take') !== 'take') return undefined;
    write();
    ctx.log.decisions.push(`documentação de ${id}: take`); // never the text: the round only says who changed
    return undefined;
  });
}

/** Saved views that stop resolving when `id` (and what is nested in it) is retired: it is their scope, anchor, focus or a group in groups.only. */
function viewsHiding(ctx: MergeContext, id: string): string[] {
  const hidden = new Set([id, ...descendantsOf(ctx.tree, id)]);
  return viewsOf(ctx.raw)
    .filter(v => !(Array.isArray(v.status) && v.status.includes('retired')))
    .filter(v => [v.scope, v.anchor, ...(Array.isArray(v.focus) ? v.focus : []), ...(Array.isArray(v.groups?.only) ? v.groups.only : [])].some(x => hidden.has(x!)))
    .map(v => v.key);
}

/** What removing element `id` takes with it: the plan's cascade (ids) and the raw relationships to drop. */
function removalCascade(ctx: MergeContext, id: string): { cascade: Cascade; rels: RawRelationship[] } {
  if (ctx.typeOf(id) === 'grouping') return groupingCascade(ctx, id);
  const gone = new Set([id, ...descendantsOf(ctx.tree, id)]);
  const ids = ctx.relIds;
  const rels = ctx.raw.model.relationships.filter(r => gone.has(r?.from) || gone.has(r?.to));
  const views: Cascade['views'] = [];
  for (const v of viewsOf(ctx.raw)) {
    if (VIEW_REFS.some(f => gone.has(v[f]!))) views.push({ key: v.key, action: 'remove' });
    else if (VIEW_LISTS.some(f => listOf(v[f]).some(x => gone.has(x))) || listOf((v.nesting as NestingSpec | undefined)?.except).some(x => gone.has(x)) || listOf(v.steps).some(s => gone.has(s?.from as string) || gone.has(s?.to as string))) {
      views.push({ key: v.key, action: 'trim' });
    }
  }
  return { cascade: { elements: [...gone], relationships: rels.map(r => ids.get(r)!), views }, rels };
}

/**
 * Removing a grouping removes only it: its direct members (by "group", or nested in it) lose the membership and stay;
 * saved views drop it from groups.only (a view left with no group is removed; crossOnly needs two groups).
 */
function groupingCascade(ctx: MergeContext, id: string): { cascade: Cascade; rels: RawRelationship[] } {
  const members = [...ctx.tree].filter(([x, { el, parent }]) => x !== id && (el.group === id || parent === id)).map(([x]) => x);
  const views: Cascade['views'] = [];
  for (const v of viewsOf(ctx.raw)) {
    const only = v.groups?.only;
    if (!Array.isArray(only) || !only.includes(id)) continue;
    views.push({ key: v.key, action: only.some(g => g !== id) ? 'trim' : 'remove' });
  }
  return { cascade: { elements: [id], relationships: [], views, members }, rels: [] };
}

function applyRemoval(ctx: MergeContext, cascade: Cascade, rels: RawRelationship[]): void {
  for (const m of cascade.members || []) {
    const entry = ctx.tree.get(m)!;
    if (entry.el.group === cascade.elements[0]) delete entry.el.group;
    if (entry.parent === cascade.elements[0]) { // nested in the grouping: back to the top level
      detach(ctx.tree, m);
      attach(ctx.raw, ctx.tree, entry.el, null);
    }
  }
  const gone = new Set(cascade.elements);
  // By object: parallel relationships may share from/type/to, so ids alone would not tell them apart.
  const drop = new Set(rels);
  ctx.raw.model.relationships = ctx.raw.model.relationships.filter(r => !drop.has(r));
  for (const id of cascade.elements) if (ctx.tree.has(id)) detach(ctx.tree, id);
  for (const id of cascade.elements) ctx.tree.delete(id);
  for (const [k, id] of ctx.aliases) if (gone.has(id)) ctx.aliases.delete(k);
  ctx.pool = ctx.pool.filter(p => !gone.has(p.id));
  const action = new Map(cascade.views.map(v => [v.key, v.action]));
  if (!action.size) return;
  ctx.raw.views = ctx.raw.views!.filter(v => action.get(v?.key) !== 'remove').map(v => {
    if (action.get(v?.key) !== 'trim') return v;
    const t = { ...v };
    for (const f of VIEW_LISTS) if (Array.isArray(t[f])) t[f] = t[f].filter(x => !gone.has(x));
    if (Array.isArray(t.groups?.only) && t.groups.only.some(x => gone.has(x))) {
      t.groups = { ...t.groups, only: t.groups.only.filter(x => !gone.has(x)) as [string, ...string[]] }; // one is left, or the view would go
      if (t.groups.crossOnly && t.groups.only!.length < 2) t.groups.crossOnly = false;
    }
    if (Array.isArray((t.nesting as NestingSpec | undefined)?.except)) { // an empty except returns the old nesting shape
      const { except, ...rest } = t.nesting as NestingSpec;
      const kept = except!.filter(x => !gone.has(x));
      t.nesting = kept.length ? { ...rest, except: kept } : rest;
    }
    if (Array.isArray(t.steps)) t.steps = t.steps.filter(s => !gone.has(s?.from as string) && !gone.has(s?.to as string));
    return t;
  });
}

function changelogEntry(ctx: MergeContext, date: string): RawChangelogEntry {
  const seq = (ctx.raw.changelog || []).filter(e => e.date === date).length + 1;
  const { added, changed, status, removed, decisions, docs } = ctx.log;
  return {
    id: `${date}-${String(seq).padStart(2, '0')}`, date,
    ...(ctx.delta.source ? { source: ctx.delta.source } : {}),
    summary: ctx.delta.summary ?? `+${added.length} ~${changed.size} −${removed.length}${docs.length ? ` doc ${docs.length}` : ''}`,
    added, changed: [...changed].filter(id => !added.includes(id)), status, removed, decisions, ...(docs.length ? { docs } : {}),
  };
}
