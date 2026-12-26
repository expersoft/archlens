// Store operations: the closed list of writes every connector understands, the diff that produces them from two bases,
// the reference implementation that applies them, and the content version. Pure.
import { createHash } from 'node:crypto';
import { canonicalJson, relationshipIds } from '../merge.ts';
import { sortParentsFirst } from '../canonical.ts';
import { NOTE_NAMES } from '../doc.ts';
import { checkDocText, docOf, docOfUserText } from '../node-doc.ts';
import { storeError } from './errors.ts';
import type { RawChangelogEntry, RawElement, RawModel, RawRelationship, ViewSpec } from '../formats.ts';
import type { NoteName, Notes } from '../doc.ts';
import type { Docs } from '../node-doc.ts';

/** The top-level fields of a base except the model, views and changelog. */
export type Manifest = Pick<RawModel, 'archlens' | 'name' | 'description' | 'meta' | 'assumptions' | 'properties'> & { [k: string]: unknown };
export type StoredRelationship = RawRelationship & { id: string };
/** One write. The ops may come from a plan file: applyOps checks each one. */
export type StoreOp =
  | { op: 'setManifest'; manifest: Manifest }
  | { op: 'upsertElement'; element: RawElement }
  | { op: 'removeElement'; id: string }
  | { op: 'upsertRelationship'; relationship: StoredRelationship }
  | { op: 'removeRelationship'; id: string }
  | { op: 'putView'; view: ViewSpec }
  | { op: 'removeView'; key: string }
  | { op: 'putNote'; name: NoteName; text: string }
  | { op: 'putDoc'; id: string; text: string }
  | { op: 'appendHistory'; entry: RawChangelogEntry };
/** What is read from a base, and written to it, at once. Without `docs`, it says nothing about the documentation. */
export interface Snapshot { raw: RawModel; notes?: Notes; docs?: Docs }
/** What there is of a base before the first write, when `raw` is null, or a base read. */
export type MaybeEmpty = Snapshot | { raw: null; notes?: Notes; docs?: Docs };
/** The base after the ops; `docChanges` is what they wrote. */
export interface AppliedOps extends Snapshot { notes: Notes; docs: Docs; docChanges: Docs }

export const OPS = ['setManifest', 'upsertElement', 'removeElement', 'upsertRelationship', 'removeRelationship', 'putView', 'removeView', 'putNote', 'putDoc', 'appendHistory'] as const;

// The list and the union name the same ops.
type Checked<T extends true[]> = T;
export type OpsMatch = Checked<[
  [(typeof OPS)[number]] extends [StoreOp['op']] ? true : false,
  [StoreOp['op']] extends [(typeof OPS)[number]] ? true : false,
]>;

const BODY = ['model', 'views', 'changelog'];

/** The manifest of a raw base: its top-level fields except the model, views and changelog. */
export const manifestOf = (raw: RawModel | null | undefined): Manifest => Object.fromEntries(Object.entries(raw ?? {}).filter(([k]) => !BODY.includes(k)));

const same = (a: unknown, b: unknown): boolean => canonicalJson(a) === canonicalJson(b);
const elementsById = (raw: RawModel | null | undefined) => new Map((raw?.model?.elements ?? []).filter(e => e && typeof e.id === 'string').map(e => [e.id, e]));
// Also read before validation, which reports a "views" that is not a list.
const viewsByKey = (raw: RawModel | null | undefined) => new Map((Array.isArray(raw?.views) ? raw.views : []).filter(v => v && v.key != null).map(v => [v.key, v]));

/** id → relationship, generated ids filled in (as normalizeModel names them). */
export function relationshipsById(raw: RawModel | null | undefined): Map<string, StoredRelationship> {
  const ids = relationshipIds(raw ?? {});
  const out = new Map<string, StoredRelationship>();
  for (const r of raw?.model?.relationships ?? []) {
    if (!r || typeof r !== 'object') continue;
    const id = r.id ?? ids.get(r)!;
    out.set(id, { ...r, id });
  }
  return out;
}

/**
 * Ops that turn `before` ({ raw, notes, docs? }, or null for a new base) into `after`. The history only grows. An `after`
 * without `docs` says nothing about the documentation: the connector keeps it. The text of an element that goes is not
 * cleared either: the connector moves it to notes/removidos/.
 */
export function diffRaw(before: Snapshot | null | undefined, after: Snapshot): StoreOp[] {
  const a = before?.raw ?? null;
  const b = after.raw;
  const ops: StoreOp[] = [];
  if (!a || !same(manifestOf(a), manifestOf(b))) ops.push({ op: 'setManifest', manifest: manifestOf(b) });
  const ra = relationshipsById(a), rb = relationshipsById(b);
  for (const id of ra.keys()) if (!rb.has(id)) ops.push({ op: 'removeRelationship', id });
  const ea = elementsById(a), eb = elementsById(b);
  for (const id of ea.keys()) if (!eb.has(id)) ops.push({ op: 'removeElement', id });
  for (const el of sortParentsFirst([...eb.values()])) if (!ea.has(el.id) || !same(ea.get(el.id), el)) ops.push({ op: 'upsertElement', element: el });
  for (const [id, r] of rb) if (!ra.has(id) || !same(ra.get(id), r)) ops.push({ op: 'upsertRelationship', relationship: r });
  const va = viewsByKey(a), vb = viewsByKey(b);
  for (const key of va.keys()) if (!vb.has(key)) ops.push({ op: 'removeView', key });
  for (const [key, v] of vb) if (!va.has(key) || !same(va.get(key), v)) ops.push({ op: 'putView', view: v });
  for (const name of NOTE_NAMES) {
    const text = after.notes?.[name];
    if (text != null && text !== before?.notes?.[name]) ops.push({ op: 'putNote', name, text });
  }
  if (after.docs !== undefined) {
    for (const id of [...new Set([...Object.keys(before?.docs ?? {}), ...Object.keys(after.docs)])].sort()) {
      const text = docOf(after.docs, id) ?? '';
      const doc = docOfUserText(text);
      if (doc !== docOfUserText(docOf(before?.docs, id)) && (doc || eb.has(id))) ops.push({ op: 'putDoc', id, text });
    }
  }
  const ha = a?.changelog ?? [], hb = b.changelog ?? [];
  if (hb.length < ha.length || !same(hb.slice(0, ha.length), ha)) {
    throw storeError('E_STORE_HISTORY', 'o histórico só cresce: uma rodada já registrada mudou ou sumiu');
  }
  for (const entry of hb.slice(ha.length)) ops.push({ op: 'appendHistory', entry });
  return ops;
}

/**
 * The round as appended to `history`: a plan's id is provisional, so one that a round already has (a parallel apply took
 * it) becomes "<date>-NN", NN = the day's highest sequence + 1. A free id stays, so a copied history keeps its ids.
 */
function numbered(entry: RawChangelogEntry, history: RawChangelogEntry[]): RawChangelogEntry {
  const e = structuredClone(entry);
  if (typeof e.date !== 'string' || !history.some(x => x?.id === e.id)) return e;
  const prefix = `${e.date}-`;
  const seqs = history.map(x => x?.id).filter(id => typeof id === 'string' && id.startsWith(prefix) && /^\d+$/.test(id.slice(prefix.length)))
    .map(id => Number(id.slice(prefix.length)));
  e.id = prefix + String(Math.max(0, ...seqs) + 1).padStart(2, '0');
  return e;
}

/**
 * Reference implementation: `base` ({ raw, notes, docs? } or null) with `ops` applied, in order. E_STORE_OP on a bad op.
 * `docs` is the documentation in the end (id → text, without empty texts), `docChanges` what these ops wrote ('' clears).
 */
export function applyOps(base: MaybeEmpty | null | undefined, ops: StoreOp[]): AppliedOps {
  if (!Array.isArray(ops)) throw storeError('E_STORE_OP', 'as operações precisam ser uma lista');
  const src: RawModel = base?.raw ? structuredClone(base.raw) : { model: { elements: [], relationships: [] } };
  let manifest = manifestOf(src);
  const elements = [...(src.model?.elements ?? [])];
  const generated = relationshipIds(src);
  const relId = (r: RawRelationship) => r?.id ?? generated.get(r);
  let relationships = [...(src.model?.relationships ?? [])];
  let views = src.views ? [...src.views] : undefined;
  let changelog = src.changelog ? [...src.changelog] : undefined;
  const notes: Notes = { ...(base?.notes ?? {}) };
  const docs = new Map(Object.entries(base?.docs ?? {}));
  const docChanges = new Map<string, string>();
  const bad = (i: number, why: string) => storeError('E_STORE_OP', `operação ${i + 1} (${ops[i]?.op ?? '?'}): ${why}`);
  const put = <T>(list: T[], item: T, keyOf: (x: T) => unknown) => {
    const at = list.findIndex(x => keyOf(x) === keyOf(item));
    if (at >= 0) list[at] = item; else list.push(item);
  };
  ops.forEach((op, i) => {
    switch (op?.op) {
      case 'setManifest':
        if (!op.manifest || typeof op.manifest !== 'object' || BODY.some(k => k in op.manifest)) throw bad(i, '"manifest" precisa ser um objeto sem model, views ou changelog');
        manifest = structuredClone(op.manifest);
        break;
      case 'upsertElement':
        if (typeof op.element?.id !== 'string') throw bad(i, '"element" precisa de "id"');
        put(elements, structuredClone(op.element), e => e?.id);
        break;
      case 'removeElement': {
        const at = elements.findIndex(e => e?.id === op.id);
        if (at >= 0) elements.splice(at, 1);
        break;
      }
      case 'upsertRelationship':
        if (typeof op.relationship?.id !== 'string') throw bad(i, '"relationship" precisa de "id"');
        put(relationships, structuredClone(op.relationship), relId);
        break;
      case 'removeRelationship':
        relationships = relationships.filter(r => relId(r) !== op.id);
        break;
      case 'putView':
        if (op.view?.key == null) throw bad(i, '"view" precisa de "key"');
        views ??= [];
        put(views, structuredClone(op.view), v => v?.key);
        break;
      case 'removeView':
        if (views) views = views.filter(v => v?.key !== op.key);
        break;
      case 'putNote':
        if (!NOTE_NAMES.includes(op.name) || typeof op.text !== 'string') throw bad(i, `uma nota precisa de "name" (${NOTE_NAMES.join(' | ')}) e "text"`);
        notes[op.name] = op.text;
        break;
      case 'putDoc': {
        if (typeof op.id !== 'string' || typeof op.text !== 'string') throw bad(i, 'precisa de "id" e "text"');
        if (!elements.some(e => e?.id === op.id)) throw bad(i, `o elemento "${op.id}" não existe na base`);
        checkDocText(op.text, op.id);
        const text = docOfUserText(op.text);
        docChanges.set(op.id, text);
        if (text) docs.set(op.id, text); else docs.delete(op.id);
        break;
      }
      case 'appendHistory':
        if (!op.entry || typeof op.entry !== 'object') throw bad(i, '"entry" precisa ser uma rodada do changelog');
        changelog = [...(changelog ?? []), numbered(op.entry, changelog ?? [])];
        break;
      default:
        throw bad(i, `operação desconhecida; use ${OPS.join(' | ')}`);
    }
  });
  const alive = new Set(elements.map(e => e?.id));
  for (const id of docChanges.keys()) {
    if (!alive.has(id)) throw storeError('E_STORE_OP', `a documentação de "${id}" foi escrita, mas o elemento sai da base nas mesmas operações; o texto não teria onde ficar`);
  }
  const raw: RawModel = { ...manifest, model: { ...src.model, elements: sortParentsFirst(elements), relationships } };
  if (views !== undefined) raw.views = views;
  if (changelog !== undefined) raw.changelog = changelog;
  return { raw, notes, docs: Object.fromEntries([...docs].filter(([id]) => alive.has(id))), docChanges: Object.fromEntries(docChanges) };
}

/** Fields that say something: empty lists, maps and texts count as absent. */
const meaningful = (obj: object): Record<string, unknown> => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== ''
  && !(Array.isArray(v) && !v.length) && !(v !== null && typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length)));
const byKey = (key: string) => (p: { [k: string]: unknown }, q: { [k: string]: unknown }) => (String(p[key]) < String(q[key]) ? -1 : String(p[key]) > String(q[key]) ? 1 : 0);

/** Version of a base ({ raw, notes }): a hash of its content that ignores order, layout and generated ids. */
export function contentVersion(base: MaybeEmpty | null | undefined): string | null {
  if (!base?.raw) return null;
  const { raw } = base;
  const content = {
    manifest: manifestOf(raw),
    elements: [...elementsById(raw).values()].map(meaningful).sort(byKey('id')),
    relationships: [...relationshipsById(raw).values()].map(meaningful).sort(byKey('id')),
    views: [...viewsByKey(raw).values()].sort(byKey('key')),
    changelog: raw.changelog ?? [],
    notes: Object.fromEntries(NOTE_NAMES.filter(n => base.notes?.[n] != null).map(n => [n, base.notes![n]])),
  };
  return `sha256:${createHash('sha256').update(canonicalJson(content)).digest('hex')}`;
}
