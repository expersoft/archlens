// What the user edits on screen: a layer of the draft apart from the agent's delta (a set_delta never
// erases it). The plan is made from the agent's delta with these edits on top; an edit answers its own question.
//
// Edits = { [id]: NodeEdits }: only what the screen changed of each element (a null property removes the key from the base
//   node). A created element keeps its name and the rest in the same fields as the others.
// Kept  = { id, field, value }[]: "keep mine" answers to a chat proposal (`field` as fieldsOf names it, `value` what the
//   chat proposed); a different proposal opens a new conflict. `remove`: `value` lists what the chat proposed in an element
//   the person removed; `remove-chat`: the removal the chat proposed does not hold.

// Only the fields used here, and no type of the core: a test of the interface imports this file, and the core would come
// along into the type check of the interface.
interface ElementShape { id?: string; properties?: Fields }
interface OpShape { op: string; id: string; name?: string; status?: string }
/** What is read of a delta. */
interface DeltaShape { model?: { elements?: ElementShape[]; relationships?: { from: string; to: string }[] }; docs?: { id: string; text: string }[]; ops?: OpShape[]; views?: object[] }
/** What is read of a plan. */
interface ItemShape { key: string; class?: string; target?: string; op?: string; status?: string; field?: string; candidate?: string; resolution?: string | null }
interface PlanShape { items: ItemShape[] }

/** `null` removes the property from the base node. */
export type EditValue = string | number | boolean | string[] | null;
export type EditStatus = 'draft' | 'planned' | 'active' | 'deprecated' | 'retired';
/** Where a new element goes and what it is; its C4 role comes from both. */
export interface NewElement { type: string; tags?: string[]; parent?: string; group?: string }
export interface NodeEdits {
  properties?: Record<string, EditValue>; doc?: string;
  name?: string; description?: string; status?: EditStatus; remove?: true; create?: NewElement;
  /** Ids of alike elements the person said are others. */
  distinct?: string[];
}
export type Edits = Record<string, NodeEdits>;
export interface Kept { id: string; field: string; value?: unknown }
/** One edit as the browser sends it: applyEdit checks every field. `op`: `properties`, `doc`, `undo` or `resolve`. */
export interface Edit { id?: unknown; op?: unknown; properties?: unknown; text?: unknown; field?: unknown; choice?: unknown }
/** An element the chat or the screen touches; of a relationship, `id` is the end outside and `name` both. */
export interface Touch { id: string; name: string; what: 'create' | 'change' | 'link' }
/** What keeps the draft from being applied until the person decides. */
export type ScreenConflict =
  /** A field where the user (`mine`) and the chat (`theirs`) want different values. */
  | { kind?: undefined; id: string; field: string; mine: EditValue; theirs: unknown }
  /** The person removed it; the chat proposes something in it. */
  | { kind: 'removed-here'; id: string; field: 'remove'; touches: Touch[] }
  /** The chat removes it; the person changed something in it. */
  | { kind: 'removed-there'; id: string; field: 'remove-chat'; touches: Touch[] }
  /** The name of a new element, or its id, now belongs to another. */
  | { kind: 'taken'; id: string; field: 'create'; name: string; by: { id: string; name: string }; sameId: boolean }
  /** A new element whose place is gone. */
  | { kind: 'orphan'; id: string; field: 'create'; name: string; missing: string }
  | LinkConflict;
/** Of a relationship of the screen: `id` is where it begins, `name` both ends, `field` its own. */
export type ElementConflict = Exclude<ScreenConflict, LinkConflict>;
export type LinkConflict =
  /** The person removed it, and the chat proposes it. */
  | { kind: 'link-removed'; id: string; field: string; name: string }
  /** Both made it, with another text or access. */
  | { kind: 'link-differs'; id: string; field: string; name: string; part: 'description' | 'technology' | 'accessType'; mine: string; theirs: string }
  /** It can no longer be made, or removed. */
  | { kind: 'link-refused'; id: string; field: string; name: string; why: string };
/** What applyEdit reads and changes of a draft. */
interface EditableDraft { delta?: DeltaShape | null; plan?: PlanShape | null; edits?: Edits; kept?: Kept[] }
type Fields = Record<string, unknown>;

const hasOwn = (o: object | null | undefined, k: string) => o != null && Object.prototype.hasOwnProperty.call(o, k);
const isObject = (v: unknown): v is Fields => v !== null && typeof v === 'object' && !Array.isArray(v);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const editError = (message: string) => Object.assign(new Error(message), { code: 'E_GUI_DRAFT' });
const PROP = 'properties.';

const isValue = (v: unknown): v is EditValue => v === null || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))
  || (Array.isArray(v) && v.every(x => typeof x === 'string'));
const KEPT_FIELDS = ['doc', 'name', 'description', 'status', 'remove', 'remove-chat'];
const isField = (f: unknown): f is string => typeof f === 'string' && (KEPT_FIELDS.includes(f) || (f.startsWith(PROP) && f.slice(PROP.length).trim() !== ''));
const EDIT_STATUSES: readonly unknown[] = ['draft', 'planned', 'active', 'deprecated', 'retired'] satisfies EditStatus[];
export const NAME_MAX = 200;
/** Keys a plain object reads from its prototype: refused, the core would drop them or answer the inherited value. */
export const RESERVED_KEYS = ['__proto__', 'constructor', 'prototype'];

function checkProperties(id: string, props: unknown): asserts props is Record<string, EditValue> {
  if (!isObject(props)) throw editError(`as propriedades editadas de "${id}" são inválidas`);
  for (const [k, v] of Object.entries(props)) {
    if (!k.trim()) throw editError(`chave de propriedade vazia nas edições de "${id}"`);
    if (RESERVED_KEYS.includes(k.trim())) throw editError(`a chave "${k}" é reservada; use outro nome de propriedade em "${id}"`);
    if (!isValue(v)) throw editError(`valor inválido na propriedade "${k}" de "${id}"`);
  }
}

const isIds = (v: unknown): v is string[] => Array.isArray(v) && v.every(x => typeof x === 'string');
const isText = (v: unknown) => typeof v === 'string' && v.trim() !== '';

export function checkName(id: string, name: unknown): asserts name is string {
  if (!isText(name)) throw editError(`dê um nome a "${id}"`);
  if ((name as string).length > NAME_MAX) throw editError(`o nome de "${id}" passa de ${NAME_MAX} caracteres`);
}
export function checkStatus(id: string, status: unknown): asserts status is EditStatus {
  if (!EDIT_STATUSES.includes(status)) throw editError(`ciclo de vida inválido em "${id}"`);
}
export function checkDescription(id: string, description: unknown): asserts description is string {
  if (typeof description !== 'string') throw editError(`a descrição de "${id}" precisa ser texto`);
}

function checkCreate(id: string, entry: Fields): void {
  if (RESERVED_KEYS.includes(id)) throw editError(`o identificador "${id}" é reservado`);
  const { create } = entry;
  const extra = isObject(create) ? Object.keys(create).filter(k => !['type', 'tags', 'parent', 'group'].includes(k)) : [];
  if (extra.length) throw editError(`campos desconhecidos ao criar "${id}": ${extra.join(', ')}`);
  if (!isObject(create) || !isText(create.type) || (hasOwn(create, 'tags') && !isIds(create.tags)) || ['parent', 'group'].some(k => hasOwn(create, k) && !isText(create[k]))) {
    throw editError(`a criação de "${id}" é inválida`);
  }
  checkName(id, entry.name);
}

const ENTRY_FIELDS = ['properties', 'doc', 'name', 'description', 'status', 'remove', 'create', 'distinct'];

/** Validates the screen layer read from a draft (absent → empty); throws E_GUI_DRAFT. */
export function checkEdits(edits: unknown, kept: unknown): { edits: Edits; kept: Kept[] } {
  const e = edits ?? {};
  if (!isObject(e)) throw editError('as edições da tela do rascunho são inválidas');
  for (const [id, entry] of Object.entries(e)) {
    if (!id.trim() || !isObject(entry)) throw editError('as edições da tela do rascunho são inválidas');
    const extra = Object.keys(entry).filter(k => !ENTRY_FIELDS.includes(k));
    if (extra.length) throw editError(`campos desconhecidos nas edições de "${id}": ${extra.join(', ')}`);
    if (hasOwn(entry, 'properties')) checkProperties(id, entry.properties);
    if (hasOwn(entry, 'doc') && typeof entry.doc !== 'string') throw editError(`a documentação editada de "${id}" precisa ser texto`);
    if (hasOwn(entry, 'create')) checkCreate(id, entry);
    if (hasOwn(entry, 'name')) checkName(id, entry.name);
    if (hasOwn(entry, 'description')) checkDescription(id, entry.description);
    if (hasOwn(entry, 'status')) checkStatus(id, entry.status);
    if (hasOwn(entry, 'remove') && entry.remove !== true) throw editError(`a exclusão de "${id}" é inválida`);
    if (hasOwn(entry, 'distinct') && !isIds(entry.distinct)) throw editError(`"distinct" de "${id}" precisa ser uma lista de identificadores`);
  }
  const k = kept ?? [];
  if (!Array.isArray(k) || !k.every(x => isObject(x) && typeof x.id === 'string' && isField(x.field) && hasOwn(x, 'value'))) {
    throw editError('as respostas de conflito do rascunho são inválidas');
  }
  return { edits: e, kept: k } as { edits: Edits; kept: Kept[] };
}

/** Every element of a delta, the nested ones included, with the id of the one that holds it; what has no id is left out. */
export function deltaElements(delta: DeltaShape | null | undefined): { el: ElementShape; parent?: string }[] {
  const out: { el: ElementShape; parent?: string }[] = [];
  const walk = (list: unknown, over?: string): void => {
    if (!Array.isArray(list)) return;
    for (const el of list) {
      if (!isObject(el) || typeof el.id !== 'string') continue;
      const parent = typeof el.parent === 'string' ? el.parent : over;
      out.push({ el, ...(parent === undefined ? {} : { parent }) });
      walk(el.children, el.id);
    }
  };
  walk(delta?.model?.elements);
  return out;
}

/** The element `id` of a delta, at the top of `model.elements` or nested in `children` (the delta allows both). */
export function findDeltaElement(delta: DeltaShape | null | undefined, id: string): ElementShape | undefined {
  const walk = (list: unknown): ElementShape | undefined => {
    if (!Array.isArray(list)) return undefined;
    for (const e of list) {
      if (e?.id === id) return e;
      const found = walk(e?.children);
      if (found) return found;
    }
    return undefined;
  };
  return walk(delta?.model?.elements);
}

/** What composeDelta has to know of the base; made by reach(), which has it. */
export interface Composition {
  inBase(id: string): boolean;
  /** The id an id or an old name stands for. */
  ref(id: string): string;
  known(id: string): boolean;
  parent(id: string): string | undefined;
  /** What the screen removes, and all that goes with it. */
  removed: { root: string; ids: ReadonlySet<string> }[];
  /** New elements left out: nothing of the chat may point at them. */
  strip: ReadonlySet<string>;
  /** Screen edits left out. */
  skip: ReadonlySet<string>;
  /** Removals of the chat that do not hold. */
  overruled: ReadonlySet<string>;
}
const NONE: ReadonlySet<string> = new Set();
const ALONE: Composition = { inBase: () => true, ref: id => id, known: () => true, parent: () => undefined, removed: [], strip: NONE, skip: NONE, overruled: NONE };
const SCREEN = { kind: 'prompt', ref: 'gui' };

const strings = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === 'string');
/** The elements a view names. */
export const citedBy = (v: Fields): string[] => [
  ...['scope', 'anchor', 'focus', 'expand', 'include'].flatMap(f => strings(v[f])), ...strings(isObject(v.nesting) ? v.nesting.except : []), ...strings(isObject(v.groups) ? v.groups.only : []),
  ...(Array.isArray(v.steps) ? v.steps.filter(isObject).flatMap(s => strings([s.from, s.to])) : []),
];

/** A view without the elements of `out`; null when it is about one of them, or nothing would be left of a list of its own. */
function viewWithout(view: Fields, has: (id: string) => boolean): Fields | null {
  if (!citedBy(view).some(has)) return view;
  const v = structuredClone(view), left = (list: unknown) => (Array.isArray(list) ? list.filter(x => typeof x !== 'string' || !has(x)) : list);
  for (const f of ['expand', 'include']) if (Array.isArray(v[f])) v[f] = left(v[f]);
  if (isObject(v.nesting)) v.nesting.except = left(v.nesting.except);
  if (isObject(v.groups) && Array.isArray(v.groups.only)) { v.groups.only = left(v.groups.only); if (!(v.groups.only as unknown[]).length) return null; }
  return citedBy(v).some(has) ? null : v;
}

/** `delta` with the element `from` written as `to` everywhere. */
export function withId<D extends DeltaShape>(delta: D | null, from: string, to: string): D | null {
  if (!delta) return delta;
  const out = structuredClone(delta), id = (v: unknown) => (v === from ? to : v);
  const put = (o: unknown, ...fields: string[]) => { if (isObject(o)) for (const f of fields) if (hasOwn(o, f)) o[f] = Array.isArray(o[f]) ? (o[f] as unknown[]).map(id) : id(o[f]); };
  for (const { el } of deltaElements(out)) put(el, 'id', 'parent', 'group');
  for (const r of out.model?.relationships ?? []) put(r, 'from', 'to');
  for (const o of [...(out.docs ?? []), ...(out.ops ?? [])]) put(o, 'id');
  for (const v of (out.views ?? []) as unknown[]) {
    put(v, 'scope', 'anchor', 'focus', 'expand', 'include');
    if (!isObject(v)) continue;
    put(v.nesting, 'except'); put(v.groups, 'only');
    if (Array.isArray(v.steps)) for (const s of v.steps) put(s, 'from', 'to');
  }
  return out;
}

/**
 * The agent's delta with the screen edits on top. No edits → `delta` itself. What the screen removes takes with it all the
 * chat proposed there: the merge would refuse part of it, and record as added what was never there. Only a new element
 * that a view of the chat names stays, to be removed by an op that also takes care of the view.
 */
export function composeDelta<D extends DeltaShape>(delta: D | null, edits: Edits | null | undefined, c: Partial<Composition> = {}): D | null {
  const { inBase, ref, known, parent, removed, strip, skip, overruled } = { ...ALONE, ...c };
  const leaving = new Set(removed.flatMap(r => [...r.ids])), gone = new Set([...leaving, ...strip]);
  const stay = new Set<string>();
  for (const v of (delta?.views ?? []).filter(isObject)) {
    for (const first of citedBy(v).map(ref)) for (let id: string | undefined = first; id !== undefined && leaving.has(id) && !inBase(id) && !stay.has(id); id = parent(id)) stay.add(id);
  }
  const live = Object.entries(edits ?? {}).filter(([id, e]) => (gone.has(id) ? stay.has(id) && !!e.create : !skip.has(id)));
  if (!live.length && !removed.length && !strip.size && !overruled.size) return delta;
  const out = (delta ? structuredClone(delta) : { 'archlens-delta': '1.0', source: { ...SCREEN }, summary: 'Edições feitas na tela' }) as D;

  if (gone.size && out.model?.elements) {
    const top: Fields[] = [];
    const sift = (list: unknown[]): Fields[] => list.filter((el): el is Fields => {
      if (!isObject(el)) return true; // the merge says what is wrong with it
      const id = ref(String(el.id)), leaves = gone.has(id) && !stay.has(id);
      if (Array.isArray(el.children)) el.children = sift(el.children);
      if (leaves && Array.isArray(el.children)) top.push(...el.children as Fields[]); // those that stay were only in its frame
      if (typeof el.group === 'string' && gone.has(ref(el.group))) delete el.group;
      if (typeof el.parent === 'string' && strip.has(ref(el.parent))) delete el.parent;
      return !leaves;
    });
    out.model.elements = [...sift(out.model.elements), ...top];
  }
  if (gone.size && out.model?.relationships) out.model.relationships = out.model.relationships.filter(r => !gone.has(ref(r?.from)) && !gone.has(ref(r?.to)));
  if (gone.size && out.docs) out.docs = out.docs.filter(d => !gone.has(ref(d?.id)));

  if (strip.size && out.views) out.views = out.views.map(v => (isObject(v) ? viewWithout(v, id => strip.has(ref(id))) : v)).filter((v): v is object => v !== null);

  const ops: OpShape[] = [];
  const elements = () => { out.model ??= {}; out.model.elements ??= []; return out.model.elements; };
  const entryOf = (id: string): Fields => {
    let el = (findDeltaElement(out, id) ?? deltaElements(out).find(x => ref(x.el.id as string) === id)?.el) as Fields | undefined;
    if (!el) { el = { id }; elements().push(el); }
    return el;
  };
  const mine = { rename: new Set<string>(), status: new Set<string>() };
  for (const [id, e] of live) {
    const news = !inBase(id);
    if (e.create) {
      const { parent: into, group, tags, type } = e.create;
      const el = entryOf(id);
      Object.assign(el, { name: e.name, type, ...(tags ? { tags: [...tags] } : {}), ...(into ? { parent: into } : {}), ...(group && known(group) && !gone.has(group) ? { group } : {}), sources: [{ ...SCREEN }] });
    }
    if (stay.has(id)) continue; // it only passes by, for a view
    if (e.properties && Object.keys(e.properties).length) { const el = entryOf(id); el.properties = { ...(el.properties as Fields ?? {}), ...e.properties }; }
    if (e.description !== undefined) entryOf(id).description = e.description;
    for (const [field, op] of [['name', 'rename'], ['status', 'status']] as const) {
      const value = e[field];
      if (value === undefined) continue;
      mine[op].add(id);
      if (news) { entryOf(id)[field] = value; continue; }
      const el = findDeltaElement(out, id) as Fields | undefined;
      if (el) delete el[field];
      ops.push(op === 'rename' ? { op, id, name: value } : { op, id, status: value });
    }
    if (typeof e.doc === 'string') {
      out.docs ??= [];
      const d = out.docs.find(x => x?.id === id);
      if (d) d.text = e.doc; else out.docs.push({ id, text: e.doc });
    }
  }
  if (out.ops) {
    out.ops = out.ops.filter(o => {
      const id = ref(o?.id);
      return !gone.has(id) && !(o?.op === 'remove' && overruled.has(id)) && !(o?.op === 'rename' && mine.rename.has(id)) && !(o?.op === 'status' && mine.status.has(id));
    });
  }
  for (const { root } of removed) if (inBase(root) || stay.has(root)) ops.push({ op: 'remove', id: root });
  if (ops.length) out.ops = [...(out.ops ?? []), ...ops];
  return out;
}

const agentElement = findDeltaElement;
const agentDoc = (delta: DeltaShape | null | undefined, id: string) => delta?.docs?.find(x => x?.id === id);
const isKept = (kept: Kept[], id: string, field: string, value: unknown) => kept.some(k => k.id === id && k.field === field && same(k.value, value));

type FieldConflict = Extract<ScreenConflict, { kind?: undefined }>;
/** How to read a delta over its base: which element a reference is, and whether a value says something the base does not. */
export interface Reading { ref(id: string): string; says(id: string, field: 'name' | 'description' | 'status', value: unknown): boolean }
const AS_WRITTEN: Reading = { ref: id => id, says: () => true };

/** What the chat wants for the name, the description or the status of a node; undefined when it does not say. */
export function chatValue(delta: DeltaShape | null | undefined, id: string, field: 'name' | 'description' | 'status', { ref, says }: Reading = AS_WRITTEN): unknown {
  // an op runs after the elements, and the last one is what stays
  const op = field === 'description' ? undefined : delta?.ops?.filter(o => o && ref(o.id) === id && o.op === (field === 'name' ? 'rename' : 'status')).at(-1);
  const el = agentElement(delta, id) as Fields | undefined;
  const value = op ? op[field as 'name' | 'status'] : el?.[field] ?? undefined;
  return value !== undefined && says(id, field, value) ? value : undefined;
}

/** Where the agent proposes, for an edited node and field, a value other than the edited one and not kept yet. */
export function screenConflicts(delta: DeltaShape | null | undefined, edits: Edits | null | undefined, kept: Kept[] = [], reading?: Reading): FieldConflict[] {
  const out: FieldConflict[] = [];
  if (!delta) return out;
  for (const [id, e] of Object.entries(edits ?? {})) {
    const el = agentElement(delta, id);
    for (const field of ['name', 'description', 'status'] as const) {
      const mine = e[field];
      if (mine === undefined) continue;
      const theirs = chatValue(delta, id, field, reading);
      if (theirs !== undefined && theirs !== mine && !isKept(kept, id, field, theirs)) out.push({ id, field, mine, theirs });
    }
    for (const [k, mine] of Object.entries(e.properties ?? {})) {
      if (!hasOwn(el?.properties, k)) continue;
      const theirs = el!.properties![k];
      const field = PROP + k;
      if (!same(theirs, mine) && !isKept(kept, id, field, theirs)) out.push({ id, field, mine, theirs });
    }
    if (typeof e.doc === 'string') {
      const d = agentDoc(delta, id);
      if (d && d.text !== e.doc && !isKept(kept, id, 'doc', d.text)) out.push({ id, field: 'doc', mine: e.doc, theirs: d.text });
    }
  }
  return out;
}

/** Whether a question of the plan is about `field` of `id`. */
function asks(it: ItemShape, id: string, field: string): boolean {
  if (it.class === 'op') return it.target === id && ((field === 'remove' && it.op === 'remove') || (field === 'status' && it.op === 'status'));
  if (it.class === 'possible-duplicate') return it.target === id && (field === 'name' || field === 'create');
  return field === 'doc' ? it.key.startsWith(`doc:${id}:`) : it.key === `el:${id}:${field}` || (it.key.startsWith('el:') && it.target === id && it.field === field);
}

/**
 * key → the answer to the plan's questions an edit already answers (the edit is the user's own decision). Answered ones
 * count too: an edit made after an answer overrides it. `roots`: what the screen removes in this plan, and `leaving`, all
 * that goes with it, which is no duplicate of anything new.
 */
export function screenAnswers(plan: PlanShape | null | undefined, edits: Edits | null | undefined, roots: ReadonlySet<string> = NONE, leaving: ReadonlySet<string> = NONE): Record<string, 'take' | 'yes' | 'different'> {
  const out: Record<string, 'take' | 'yes' | 'different'> = {};
  if (!plan?.items) return out;
  const fields = Object.entries(edits ?? {}).flatMap(([id, e]) => fieldsOf(e).filter(f => f !== 'remove' && f !== 'create').map((f): [string, string] => [id, f]));
  for (const it of plan.items) {
    if (!('resolution' in it)) continue;
    if (it.class === 'possible-duplicate') {
      const others = hasOwn(edits, it.target!) ? edits![it.target!].distinct : undefined;
      if (others?.includes(it.candidate!) || leaving.has(it.candidate!)) out[it.key] = 'different';
    } else if (it.class === 'op' ? it.op === 'remove' && roots.has(it.target!) : false) out[it.key] = 'yes';
    else if (fields.some(([id, field]) => asks(it, id, field))) out[it.key] = it.class === 'op' ? 'yes' : 'take';
  }
  return out;
}

/** The plan with the answers of fields that left the screen layer cleared: they are the chat's question again. */
export function reopen<P extends PlanShape>(plan: P | null | undefined, id: string, fields: string[]): P | null | undefined {
  if (!plan?.items || !fields.length) return plan;
  return { ...plan, items: plan.items.map(it => ('resolution' in it && fields.some(f => asks(it, id, f)) ? { ...it, resolution: null } : it)) };
}

const ONE_BY_ONE = ['create', 'name', 'description', 'status', 'remove'] as const;
/** What the screen changed of a node, each under the name it is undone by. */
export const fieldsOf = (entry: NodeEdits | undefined): string[] => [...ONE_BY_ONE.filter(f => entry?.[f] !== undefined), ...Object.keys(entry?.properties ?? {}).map(k => PROP + k), ...(typeof entry?.doc === 'string' ? ['doc'] : [])];

/** `edits` with `edits[id]` replaced by `entry` (an empty entry leaves the layer). */
export function withEntry(edits: Edits, id: string, entry: NodeEdits): Edits {
  const out = { ...edits };
  const clean = { ...entry };
  if (clean.properties && !Object.keys(clean.properties).length) delete clean.properties;
  if (Object.keys(clean).length) out[id] = clean; else delete out[id];
  return out;
}

/**
 * Applies one screen edit to the draft: `properties` (replaces the node's edited properties; a value equal to the base
 * leaves the layer unless the chat proposes another), `doc`, `undo` (the node's edits and kept), `resolve` (a conflict:
 * `mine` keeps the edit for that proposal, `theirs` gives the field back to the chat). `baseProperties` is the node's
 * properties in the base (`{}` for a node new in the delta).
 */
export function applyEdit<D extends EditableDraft>(draft: D, edit: Edit, baseProperties: Fields | null = {}, reading?: Reading): D & EditableDraft & { edits: Edits; kept: Kept[] } {
  const { edits, kept } = checkEdits(draft.edits, draft.kept);
  if (!isObject(edit) || typeof edit.id !== 'string' || !edit.id.trim()) throw editError('edição inválida');
  const { id } = edit;
  const entry = edits[id] ?? {};
  // What the chat proposes now for a field the user edits: the edit is the answer to it (only a later, different
  // proposal opens a conflict).
  const seen: Kept[] = [];
  let next: { edits: Edits; left: string[]; kept?: Kept[] };
  switch (edit.op) {
    case 'properties': {
      checkProperties(id, edit.properties);
      const base = baseProperties ?? {};
      const agent = agentElement(draft.delta, id)?.properties;
      const isBase = (k: string, v: unknown) => (v === null ? !hasOwn(base, k) : hasOwn(base, k) && same(base[k], v));
      const props = Object.fromEntries(Object.entries(edit.properties)
        .filter(([k, v]) => !(isBase(k, v) && (!hasOwn(agent, k) || isBase(k, agent![k])))));
      // Only the keys this edit changes answer the chat: a key re-sent unchanged keeps its pending conflict.
      const changed = (k: string, v: EditValue) => !hasOwn(entry.properties, k) || !same(entry.properties![k], v);
      for (const [k, v] of Object.entries(props)) {
        if (changed(k, v) && hasOwn(agent, k) && !same(agent![k], v)) seen.push({ id, field: PROP + k, value: agent![k] });
      }
      const left = Object.keys(entry.properties ?? {}).filter(k => !hasOwn(props, k)).map(k => PROP + k);
      next = { edits: withEntry(edits, id, { ...entry, properties: props }), left };
      break;
    }
    case 'doc': {
      if (typeof edit.text !== 'string') throw editError(`a documentação editada de "${id}" precisa ser texto`);
      const chat = agentDoc(draft.delta, id);
      if (entry.doc !== edit.text && typeof chat?.text === 'string' && chat.text !== edit.text) seen.push({ id, field: 'doc', value: chat.text });
      next = { edits: withEntry(edits, id, { ...entry, doc: edit.text }), left: [] };
      break;
    }
    case 'undo':
      next = { edits: withEntry(edits, id, {}), left: fieldsOf(entry), kept: kept.filter(k => k.id !== id) };
      break;
    case 'resolve': {
      const c = screenConflicts(draft.delta, edits, kept, reading).find(x => x.id === id && x.field === edit.field);
      if (!c) throw editError(`não há conflito em "${edit.field}" de "${id}"`);
      if (edit.choice === 'mine') next = { edits, left: [], kept: [...kept, { id, field: c.field, value: c.theirs }] };
      else if (edit.choice === 'theirs') {
        const rest = { ...entry, properties: { ...entry.properties } };
        if (c.field.startsWith(PROP)) delete rest.properties[c.field.slice(PROP.length)]; else delete rest[c.field as 'doc' | 'name' | 'description' | 'status'];
        next = { edits: withEntry(edits, id, rest), left: [c.field] };
      } else throw editError(`resposta de conflito desconhecida: ${edit.choice}`);
      break;
    }
    default:
      throw editError(`edição desconhecida: ${edit.op}`);
  }
  const nextKept = [
    ...(next.kept ?? kept).filter(k => !(k.id === id && (next.left.includes(k.field) || seen.some(x => x.field === k.field)))),
    ...seen,
  ];
  return { ...draft, edits: next.edits, kept: nextKept, plan: reopen(draft.plan, id, next.left) };
}

/** Who last set a node (or one of its fields) in the draft: the screen layer or the chat. */
export function originOf(edits: Edits | null | undefined, id: string, field?: string): 'tela' | 'chat' {
  const entry = edits?.[id];
  if (!entry) return 'chat';
  if (field === undefined) return fieldsOf(entry).length ? 'tela' : 'chat';
  return fieldsOf(entry).includes(field) ? 'tela' : 'chat';
}
