// The operations behind the plan/apply/show/query commands, over a store connector. Pure apart from reading the store.
import { basename } from 'node:path';
import { planMerge, applyPlan, hashRaw, openQuestions, canonicalJson, mergeError, describe, PLAN_VERSION } from './merge.ts';
import { diffRaw, contentVersion, applyOps } from './store/ops.ts';
import { writeSetOf, objectVersionsOf, checkExpect } from './store/versions.ts';
import { conflictError, short, appendedEntry } from './store/contract.ts';
import { subgraphOf } from './store/snapshot.ts';
import { docOf } from './node-doc.ts';
import { storeError, docsUnsupported } from './store/errors.ts';
import { previewModel, diffModels, removedRelIds } from './preview.ts';
import { validateModel } from './validate.ts';
import { reportData, formatReport } from './plan-report.ts';
import { viewAnswer, formatViewAnswer, elementCard, formatElementCard } from './query-md.ts';
import { findCandidates } from './match.ts';
import { normalizeModel } from './model.ts';
import { suggestViews } from './suggest.ts';
import { indexTree } from './raw-tree.ts';
import { RELATIONSHIP_TYPES } from './registry.ts';
import { authorName } from './author.ts';
import type { Author } from './author.ts';
import type { Delta, RawChangelogEntry, RawElement, RawModel, RawRelationship, ViewSpec } from './formats.ts';
import type { CodedError } from './coded-error.ts';
import type { Candidate } from './match.ts';
import type { ElementType } from './registry.ts';
import type { SpecInput } from './view-ir.ts';
import type { ElementCard, ViewAnswer } from './query-md.ts';
import type { Answers, Plan } from './merge.ts';
import type { PlanPreview } from './preview.ts';
import type { PlanReport } from './plan-report.ts';
import type { ApplyResult, DuplicateConflict, ObjectConflict } from './store/contract.ts';
import type { Issued, RemoteRequest, RemoteResponse } from './store/gbrain-mcp.ts';
import type { ExpectedVersions } from './store/versions.ts';
import type { OpenedStore } from './store/index.ts';
import type { MaybeEmpty, Snapshot, StoreOp } from './store/ops.ts';
import type { StoredSnapshot } from './store/snapshot.ts';
import type { Docs } from './node-doc.ts';
import type { Notes } from './doc.ts';

/** A plan with nothing left to answer and the ops that write it. A plan without `objects` or `knownCandidates` was made by an older version. */
export interface FinalPlan extends Plan { state: 'final'; ops: StoreOp[]; objects?: ExpectedVersions; knownCandidates?: Record<string, string[]> }
/** What a connector's E_STORE_CONFLICT carries: the objects and the base they were found in, or (`now`) the version of the whole base. */
type Conflict = CodedError & { conflicts?: PlanConflict[]; base?: MaybeEmpty | null; now?: string | null };
type PlanConflict = ObjectConflict | DuplicateConflict;
/** The round written, or (`request`) what the agent has to send for a gbrain in MCP mode. */
export type Applied = { version: string | null; entry: RawChangelogEntry | null; preserved: string[]; commit?: string; request?: undefined; apply?: undefined }
  | { request: RemoteRequest; apply: string | null; entry: RawChangelogEntry | null; version: null; preserved: string[]; commit?: undefined };
export interface QueryOptions {
  view?: string | null; spec?: SpecInput | SpecInput[] | null; element?: string | null; depth?: number; via?: RawRelationship['type'][] | null;
  format?: string; doc?: boolean; docMax?: number;
}

/** What is known of a connector without reading it: what the functions over a snapshot (…On) need besides the snapshot. */
export type StoreInfo = Pick<OpenedStore, 'locator' | 'supportsDocs' | 'objectVersions'>;

export interface PlanOptions { answers?: Answers | Record<string, unknown> | null; today?: string }
export interface PreviewInput { delta?: Delta; plan?: Plan }
export interface PreviewOutcome { raw: RawModel; preview: PlanPreview; warning?: string }
/** What a question reads of a base; without `docs`, the card of an element comes without its documentation. */
export interface QueryBase { raw: RawModel; docs?: Docs }
export type QueryAnswer = string | ViewAnswer | ViewAnswer[] | ElementCard;

const EMPTY: { raw: null; notes: Notes; docs?: undefined; version: null } = { raw: null, notes: {}, version: null };

/** A plan of the current format that was already finalized. */
export const isFinal = (doc: Partial<Plan> | null | undefined): doc is FinalPlan => doc?.['archlens-plan'] === PLAN_VERSION && doc.state === 'final' && Array.isArray(doc.ops);

/** Refuses what is not a plan of the current format (a file of another kind, a list of items edited out of shape). */
function assertPlan(doc: Partial<Plan> | null | undefined): void {
  if (doc?.['archlens-plan'] !== PLAN_VERSION || !Array.isArray(doc.items) || !doc.items.every(i => i && typeof i === 'object')) {
    throw mergeError('E_PLAN_SCHEMA', 'o arquivo não é um plano do archlens (gere com "archlens plan")');
  }
}

/** Refuses a delta or plan that writes node documentation on a connector that has nowhere to keep it. */
function assertDocs(store: StoreInfo, doc: Partial<Delta> | Partial<Plan>): void {
  const writes = ((doc as Partial<Delta>).docs ?? (doc as Partial<Plan>).delta?.docs)?.length || (Array.isArray(doc.ops) && doc.ops.some(o => o?.op === 'putDoc'));
  if (writes && !store.supportsDocs) throw docsUnsupported();
}

/**
 * `plan` with its store operations: applies the (fully answered) plan to the loaded base and adds `entry` and `ops`
 * (the last op is appendHistory; a plan that changes nothing has no ops and no entry). applyPlan's errors surface as they are.
 * Also `objects`, the version in `loaded` of each object the merge read or the ops write (what apply checks), and
 * `knownCandidates`, the possible duplicates each new element already had.
 */
function finish(store: StoreInfo, loaded: MaybeEmpty, plan: Plan, today?: string): FinalPlan {
  const res = applyPlan(loaded.raw, plan, { today, docs: loaded.docs });
  const ops = res.entry ? diffRaw(loaded.raw ? loaded : null, { raw: res.raw, notes: loaded.notes, docs: res.docs }) : [];
  const refs = [...new Set([...res.read, ...writeSetOf(ops, loaded)])].sort();
  const versions = store.objectVersions?.(refs, loaded) ?? objectVersionsOf(loaded, refs);
  const sorted = <T>(obj: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(obj).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  return { ...plan, state: 'final', entry: res.entry, ops, objects: sorted(Object.fromEntries(versions)), knownCandidates: sorted(res.candidates) };
}

/**
 * The plan of `delta` against `base`, a snapshot read from the store: open while it is blocked or has questions without a valid answer
 * (`answers`: key → resolution, from answersOf), final (with the ops that write it) otherwise.
 */
export function planOn(store: StoreInfo, base: StoredSnapshot | null, delta: Delta, { answers, today }: PlanOptions = {}): { plan: Plan } {
  assertDocs(store, delta ?? {});
  const loaded = base ?? EMPTY;
  const storeVersion = loaded.version; // same read as the content, so the plan's version matches it
  const planned = planMerge(loaded.raw, delta, { base: basename(store.locator.path), answers, storeVersion, today, docs: loaded.docs });
  if (planned.blocked || openQuestions(planned).length) return { plan: { ...planned, state: 'open' } };
  return { plan: finish(store, loaded, planned, today) };
}

/** planOn over the base as it is now. */
export async function plan(store: OpenedStore, delta: Delta, opts?: PlanOptions): Promise<{ plan: Plan }> {
  assertDocs(store, delta ?? {}); // refused before reading
  return planOn(store, await store.read(), delta, opts);
}

/**
 * Turns a plan whose questions are all answered into a final one. Refuses a plan made against another store
 * version (E_STORE_CONFLICT); without a version, applyPlan checks the base hash.
 */
export function finalizeOn(store: StoreInfo, base: StoredSnapshot | null, plan: Plan, { today }: { today?: string } = {}): { plan: FinalPlan } {
  assertPlan(plan);
  assertDocs(store, plan);
  const loaded = base ?? EMPTY;
  const version = loaded.version;
  if ('storeVersion' in plan && plan.storeVersion !== version) throw conflictError(plan.storeVersion!, version);
  return { plan: finish(store, loaded, plan, today) };
}

/** finalizeOn over the base as it is now. */
export async function finalize(store: OpenedStore, plan: Plan, opts?: { today?: string }): Promise<{ plan: FinalPlan }> {
  assertPlan(plan);
  assertDocs(store, plan);
  return finalizeOn(store, await store.read(), plan, opts);
}

/** key → resolution of the answered items of a plan (open or final) and the delta they were given for. */
export function answersOf(doc: Plan, delta?: Delta): { answers: Answers; delta: Delta; otherDelta: boolean } {
  assertPlan(doc);
  return {
    answers: new Map(doc.items.filter(i => i.resolution != null).map((i): [string, unknown] => [i.key, i.resolution])),
    delta: delta ?? doc.delta,
    otherDelta: delta !== undefined && canonicalJson(doc.delta) !== canonicalJson(delta),
  };
}

function assertPreview(store: StoreInfo, { delta, plan }: PreviewInput): void {
  if ((delta === undefined) === (plan === undefined)) throw mergeError('E_PREVIEW_INPUT', 'informe um delta ou um plano (e não os dois)');
  if (plan !== undefined) assertPlan(plan);
  assertDocs(store, delta ?? plan ?? {});
}

/**
 * The preview of a delta or a plan (open or final) over `base`, a snapshot read from the store, never written: `{ raw, preview,
 * warning? }`. A final plan is shown through its ops (what apply would write), an open one with its questions pending.
 * `warning` is set when the base changed after the plan.
 */
export function previewOn(store: StoreInfo, base: StoredSnapshot | null, input: PreviewInput = {}): PreviewOutcome {
  assertPreview(store, input);
  const { delta, plan } = input;
  const loaded = base ?? EMPTY;
  const stale = plan && ('storeVersion' in plan ? plan.storeVersion !== loaded.version : plan.baseHash && plan.baseHash !== hashRaw(loaded.raw));
  const warning = stale ? 'a base mudou depois deste plano; a prévia usa a base atual' : undefined;
  let p: PlanPreview;
  if (plan && isFinal(plan)) {
    const raw = applyOps(loaded, plan.ops).raw;
    p = diffModels(loaded.raw, structuredClone(raw), { deltaViews: plan.delta?.views, removedRels: removedRelIds(plan) }) as PlanPreview; // with the plan, on the next line
    p.plan = plan;
  } else p = previewModel(loaded.raw, { ...(plan ? { plan } : { delta }), docs: loaded.docs });
  return { raw: p.raw, preview: p, ...(warning ? { warning } : {}) };
}

/** previewOn over the base as it is now. */
export async function preview(store: OpenedStore, input: PreviewInput = {}): Promise<PreviewOutcome> {
  assertPreview(store, input);
  return previewOn(store, await store.read(), input);
}

/**
 * Possible duplicates of the elements `plan` creates that it did not know (an element created, or renamed, in parallel):
 * findCandidates, as the plan ran it, against `loaded`, leaving out the candidates the plan already had.
 */
function parallelDuplicates(loaded: Snapshot | null, plan: FinalPlan): DuplicateConflict[] {
  const added = plan.entry?.added ?? [];
  if (!plan.knownCandidates || !added.length || !loaded?.raw) return [];
  const created = new Map(plan.ops.filter((o): o is Extract<StoreOp, { op: 'upsertElement' }> => o.op === 'upsertElement' && added.includes(o.element.id)).map((o): [string, RawElement] => [o.element.id, o.element]));
  const removed = new Set(plan.ops.filter(o => o.op === 'removeElement').map(o => o.id));
  // An id the plan creates that exists now is already a conflict of its own (its version was null).
  const pool = [...indexTree(loaded.raw)].filter(([id]) => !removed.has(id) && !created.has(id)).map(([, { el, parent }]) => describe(el, parent));
  const out: DuplicateConflict[] = [];
  for (const [id, el] of created) {
    const known = new Set(plan.knownCandidates[id] ?? []);
    for (const c of findCandidates(describe(el, el.parent ?? null), pool)) {
      if (!known.has(c.id)) out.push({ ref: `element:${id}`, reason: 'possible-duplicate', candidate: c.id });
    }
  }
  return out;
}

/** The conflicts for people: each object with its name (from `raw`, else from the plan's ops) and what happened to it. */
function conflictLabels(conflicts: PlanConflict[], raw: RawModel | null | undefined, plan: FinalPlan): string {
  const names = new Map((raw?.model?.elements ?? []).filter(e => e && typeof e.id === 'string').map(e => [e.id, e.name ?? e.id]));
  for (const o of plan.ops) if (o.op === 'upsertElement' && !names.has(o.element.id)) names.set(o.element.id, o.element.name ?? o.element.id);
  const element = (id: string) => (names.has(id) ? `"${names.get(id)}" (${id})` : id);
  return conflicts.map(c => conflictLabel(c, element)).join('; ');
}

function conflictLabel(c: PlanConflict, element: (id: string) => string): string {
  const at = c.ref.indexOf(':');
  const [kind, id] = at < 0 ? [c.ref, null] : [c.ref.slice(0, at), c.ref.slice(at + 1)];
  const what = ({ element: () => element(id!), relationship: () => `relação ${id}`, view: () => `visão ${id}`, note: () => `nota ${id}`, doc: () => `documentação de ${element(id!)}`, manifest: () => 'manifesto da base', page: () => `página ${id}` } as Record<string, (() => string) | undefined>)[kind]?.() ?? c.ref;
  if (c.reason === 'possible-duplicate') return `${what}: possível duplicata de ${element(c.candidate)}, que não estava na base do plano`;
  return `${what}: ${c.planned == null ? 'criado' : c.current == null ? 'removido' : 'alterado'} depois do plano`;
}

/** `plan` with its round signed by `author`. What the plan itself says of an author is dropped: it may have been written by hand. */
function signed(plan: FinalPlan, author: Author | undefined): FinalPlan {
  const name = authorName(author?.name);
  const sign = <E extends RawChangelogEntry | null | undefined>(entry: E): E => {
    if (!entry) return entry;
    const { author: _said, ...rest } = entry;
    return { ...rest, ...(name ? { author: name } : {}) } as E;
  };
  return { ...plan, entry: sign(plan.entry), ops: plan.ops.map(o => (o?.op === 'appendHistory' ? { ...o, entry: sign(o.entry) } : o)) };
}

/**
 * Writes a final plan through the connector, nothing else: the plan's ops, checked against what it was made for: on a
 * connector with per-object versions, the versions of the objects it read or writes (`objects`) and the possible
 * duplicates of what it creates; otherwise (or for a plan without `objects`) the version of the whole base. The merge is
 * not replayed, so a hand-edited plan is only checked for the model it would leave. The entry returned is the round as
 * written, with its final id. A connector that cannot write by itself (gbrain MCP: the agent calls the tools) returns the
 * request to hand to the agent instead (`{ request, apply }`): first the read-check, then, given its response
 * (`readCheck`), the writes; the receipts go to the connector (archlens apply <base> --receipts). `author`: who made the
 * change, told in the round.
 */
export async function apply(store: OpenedStore, given: Plan, { readCheck, author }: { readCheck?: RemoteResponse[]; author?: Author } = {}): Promise<Applied> {
  if (given?.['archlens-plan'] !== PLAN_VERSION) {
    throw mergeError('E_PLAN_SCHEMA', 'o arquivo não é um plano do archlens (gere com "archlens plan")');
  }
  const redo = 'archlens plan <base> --answers <plano> --out <novo>';
  if (!isFinal(given)) {
    assertPlan(given);
    const open = openQuestions(given);
    throw mergeError('E_PLAN_OPEN', open.length
      ? `o plano tem ${open.length} pergunta(s) sem resposta: item(ns) ${open.map(i => i.n).join(', ')}; responda e rode ${redo}`
      : given.blocked
        ? `o plano está bloqueado por erros do delta; corrija o delta e rode ${redo}`
        : `o plano está aberto, mas todas as perguntas já têm resposta; feche-o com ${redo}`);
  }
  const plan = signed(given, author);
  if (!plan.ops.length) return { version: null, entry: null, preserved: [] };
  store.assertWrite?.(); // before anything else: a refused plan should not send people to replan for nothing
  const stale = (now: string | null) => storeError('E_STORE_CONFLICT', `a base mudou depois do plano (${short(plan.storeVersion)} → ${short(now)}); `
    + `nada foi gravado. Refaça o plano reaproveitando as respostas: ${redo}`);
  const changed = (conflicts: PlanConflict[], raw: RawModel | null | undefined) => storeError('E_STORE_CONFLICT', `a base mudou depois do plano em ${conflicts.length} objeto(s) `
    + `que ele lê ou grava: ${conflictLabels(conflicts, raw, plan)}; nada foi gravado. `
    + `Refaça o plano reaproveitando as respostas: ${redo}`, { conflicts });
  const expect = store.versioning === 'object' && plan.objects ? plan.objects : null;
  // The version of the whole base ignores the documentation: without `objects`, a text edited since would go unnoticed.
  if (!expect && store.supportsDocs && plan.ops.some(o => o?.op === 'putDoc')) {
    throw mergeError('E_PLAN_SCHEMA', `o plano grava documentação, mas não traz "objects"; refaça-o: ${redo}`);
  }
  // The connector runs it on the base it writes over, once what the plan read still holds: the conflicts first (the model
  // errors would mislead), then the model the write would leave.
  const check = (base: Snapshot | null, made: Snapshot) => {
    const duplicates = expect ? parallelDuplicates(base, plan) : [];
    if (duplicates.length) return duplicates;
    const { errors } = validateModel(made.raw);
    if (errors.length) throw mergeError('E_MERGE_INVALID', `o resultado do plano é inválido (${errors.length} erro(s)); nada foi gravado`, { errors });
    return [];
  };
  try {
    const res = await store.apply(plan.ops, { ...(expect ? { expect } : { baseVersion: plan.storeVersion ?? null }), check,
      plan, ...(author ? { author } : {}), ...(readCheck ? { readCheck } : {}) });
    if (res.request) return { request: res.request, apply: res.apply ?? null, entry: res.entry ?? null, version: null, preserved: [] };
    return { version: res.version, entry: res.entry ?? plan.entry!, preserved: res.preserved, ...(res.commit ? { commit: res.commit } : {}) };
  } catch (e) {
    const { code, conflicts, base, now } = e as Conflict;
    if (code !== 'E_STORE_CONFLICT' || (!conflicts && now === undefined)) throw e;
    if (!conflicts) throw stale(now!);
    // What changed since the plan comes first from the connector: the duplicates created meanwhile are told with it.
    throw changed(conflicts.some(c => c.reason) ? conflicts : [...conflicts, ...parallelDuplicates(base?.raw ? base : null, plan)], base?.raw);
  }
}

/** The report of a plan (open or final) over `base`, a snapshot read from the store: markdown, or the structured data for `json`. */
export function showOn(store: StoreInfo, base: StoredSnapshot | null, plan: Plan, { format = 'md' }: { format?: string } = {}): string | PlanReport {
  assertPlan(plan);
  const loaded = base ?? EMPTY;
  const data = reportData(loaded.raw, plan, previewOn(store, base, { plan }).preview, { currentVersion: loaded.version });
  return format === 'json' ? data : formatReport(data);
}

/** showOn over the base as it is now. Never writes. */
export async function show(store: OpenedStore, plan: Plan, opts?: { format?: string }): Promise<string | PlanReport> {
  assertPlan(plan);
  return showOn(store, await store.read(), plan, opts);
}

/** Refuses, before the base is read, a question that no base could answer. */
function assertQuery({ view, spec, element, via, doc }: QueryOptions, supportsDocs: boolean): void {
  if (!element) {
    if (!view && (spec == null || (Array.isArray(spec) && !spec.length))) throw mergeError('E_QUERY_INPUT', 'informe --view <key>, --spec <json> ou --element <id>');
    return;
  }
  if (doc && !supportsDocs) throw docsUnsupported();
  const unknown = (via ?? []).filter(t => !Object.hasOwn(RELATIONSHIP_TYPES, t as string));
  if (unknown.length) {
    throw mergeError('E_QUERY_VIA', `tipo de relação desconhecido em --via: ${unknown.map(t => `"${t}"`).join(', ')}; use ${Object.keys(RELATIONSHIP_TYPES).join(', ')}`);
  }
}

/**
 * Answers a question about `base`, a snapshot read from a store. Views (`view` keys, comma-separated, and/or `spec` objects):
 * markdown, or the structures for `json` (one view → the object, several → a list). `element` gives the card of one element
 * (`depth` hops, over the relationship types in `via`).
 * In markdown the card also brings the node's documentation, cut at `docMax` characters when given.
 */
export function queryOn(base: QueryBase | null, opts: QueryOptions = {}): QueryAnswer {
  assertQuery(opts, true);
  const { view, spec, element, format = 'md' } = opts;
  if (element) return elementAnswer(base ?? { raw: {} as RawModel }, { ...opts, element });
  const keys = view ? String(view).split(',') : [];
  const specs = spec == null ? [] : Array.isArray(spec) ? spec : [spec];
  if (!base?.raw) throw mergeError('E_QUERY_INPUT', 'a base está vazia ou não existe');
  const model = normalizeModel(base.raw);
  const picked = keys.map(k => {
    const found = model.views.find(v => v.key === k) ?? suggestViews(model).find(v => v.key === k);
    if (!found) throw mergeError('E_QUERY_VIEW', `visão "${k}" não existe (veja "archlens views")`);
    return found;
  });
  const answers = [...picked, ...specs].map(sp => viewAnswer(model, sp));
  if (format === 'json') return answers.length === 1 ? answers[0] : answers;
  return answers.map(formatViewAnswer).join('\n');
}

/** queryOn over the base as it is now. */
export async function query(store: OpenedStore, opts: QueryOptions = {}): Promise<QueryAnswer> {
  assertQuery(opts, store.supportsDocs);
  const base = await store.read();
  if (opts.element && !base) throw storeError('E_STORE_NOT_FOUND', `base não encontrada: ${store.describe()}`);
  return queryOn(base, opts);
}

/** Ids and names in the base that look like the unknown `id`, best first. */
function similarTo(raw: RawModel | null | undefined, id: string): (Candidate & { name: string })[] {
  const els = (raw?.model?.elements ?? []).filter(e => e && typeof e.id === 'string');
  const pool = els.map(e => ({ id: e.id, names: [e.id, e.name ?? e.id, ...(Array.isArray(e.aliases) ? e.aliases : [])], parent: e.parent ?? null, technology: e.technology, type: e.type ?? null }));
  const found = new Map<string, Candidate>();
  for (const type of new Set(pool.map(p => p.type))) {
    for (const c of findCandidates({ id, names: [id], parent: null, type }, pool)) found.set(c.id, c);
  }
  const name = new Map(els.map(e => [e.id, e.name ?? e.id]));
  return [...found.values()].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, 5).map(c => ({ ...c, name: name.get(c.id)! }));
}

function elementAnswer(base: QueryBase, { element, depth = 1, via, format = 'md', doc, docMax }: QueryOptions & { element: string }): string | ElementCard {
  let sub: { raw: RawModel };
  try {
    sub = subgraphOf(base.raw, { seeds: [element], depth, ...(via?.length ? { via } : {}) });
  } catch (e) {
    if ((e as CodedError).code !== 'E_UNKNOWN_REF') throw e;
    const suggestions = similarTo(base.raw, element);
    const hint = suggestions.length ? `; quis dizer: ${suggestions.map(s => `${s.id} (${s.name})`).join(', ')}?` : '';
    throw Object.assign(new Error(`${(e as Error).message}${hint}`), { code: 'E_UNKNOWN_REF', suggestions });
  }
  if (doc) return docOf(base.docs, element) ?? '';
  const card = elementCard(sub, element, { history: base.raw.changelog ?? [], depth });
  return format === 'json' ? card : formatElementCard(card, { doc: docOf(base.docs, element), docMax });
}
