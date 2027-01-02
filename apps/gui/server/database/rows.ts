// A base as its rows: read whole, brought up to date by what changed, and written object by object. All of it runs inside the
// transaction of whoever calls. What a base is always comes from the rows, and never from applying the ops, or the order of
// what was written here and what another process reads would part.
import { randomUUID } from 'node:crypto';
import { contentVersion, manifestOf, objectVersionsOf, relationshipsById, sortParentsFirst, storedSnapshot, storeError } from '../../../../scripts/lib/index.ts';
import type { Manifest, Notes, ObjectChange, PreparedWrite, RawChangelogEntry, RawElement, RawModel, Snapshot, StoredRelationship, StoredSnapshot, ViewSpec } from '../../../../scripts/lib/index.ts';
import { halfBase } from './errors.ts';
import type { Query } from './connect.ts';

interface Row<T> { position: number; data: T }
type Table<T> = ReadonlyMap<string, Row<T>>;
/** A base at one of its writes: `seq` counts them, and `applyId` is the last one. Never changed once made. */
export interface Rows {
  seq: number; applyId: string; manifest: Manifest;
  /** The option of archlens.json, kept for when the base goes back to a folder. */
  outputs: unknown;
  elements: Table<RawElement>; relationships: Table<StoredRelationship>; views: Table<ViewSpec>;
  docs: ReadonlyMap<string, string>; notes: ReadonlyMap<string, string>; rounds: readonly RawChangelogEntry[];
}

/** Beyond this, reading it all is less work than looking for each. */
const MANY = 2_000;
/** Rows in each command of a write. */
const BATCH = 1_000;

export const stampOf = ({ seq, applyId }: Pick<Rows, 'seq' | 'applyId'>): string => `${seq}:${applyId}`;
const HEAD = `select seq::float8 as seq, apply_id as "applyId", counts from archlens.base where id = $1`;
type Counts = Record<'element' | 'relationship' | 'view' | 'doc' | 'note' | 'round', number>;
type Head = Pick<Rows, 'seq' | 'applyId'>;
const countsOf = (r: Omit<Rows, 'seq' | 'applyId'>): Counts =>
  ({ element: r.elements.size, relationship: r.relationships.size, view: r.views.size, doc: r.docs.size, note: r.notes.size, round: r.rounds.length });
/** Whether `rows` is all there is: a database being restored brings the row of the base before the others, and each table apart. */
const whole = (rows: Rows, counts: Counts): boolean => Object.entries(countsOf(rows)).every(([name, n]) => counts[name as keyof Counts] === n);
/** The last write of a base; null when there is no such base. */
export async function readHead(query: Query, base: string, { lock = false } = {}): Promise<Head & { counts: Counts } | null> {
  return (await query<Head & { counts: Counts }>(lock ? `${HEAD} for update` : HEAD, [base]))[0] ?? null;
}

interface Data<T> { id: string; position: number; data: T }
const table = <T>(rows: Data<T>[]): Table<T> => new Map(rows.map(({ id, position, data }) => [id, { position, data }]));
const readObjects = <T>(query: Query, name: string, key: string, base: string, ids?: string[]) =>
  query<Data<T>>(`select ${key} as id, position, data from archlens.${name} where base_id = $1${ids ? ` and ${key} = any($2::text[])` : ''} order by position`, ids ? [base, ids] : [base]);
const readTexts = (query: Query, name: string, key: string, base: string, ids?: string[]) =>
  query<{ id: string; text: string }>(`select ${key} as id, text from archlens.${name} where base_id = $1${ids ? ` and ${key} = any($2::text[])` : ''}`, ids ? [base, ids] : [base]);
const readRounds = async (query: Query, base: string, from = 0) =>
  (await query<{ data: RawChangelogEntry }>('select data from archlens.round where base_id = $1 and position >= $2 order by position', [base, from])).map(r => r.data);
const readBase = async (query: Query, base: string) => (await query<{ manifest: Manifest | null; outputs: unknown }>('select manifest, outputs from archlens.base where id = $1', [base]))[0];

/** The whole base, or null when the database says there is none. Refuses, as no contact, one that is there by halves. */
export async function readRows(query: Query, base: string): Promise<Rows | null> {
  const found = await readHead(query, base);
  if (!found) return null;
  const { counts, ...head } = found;
  const { manifest, outputs } = await readBase(query, base);
  const rows: Rows = {
    ...head, manifest: manifest ?? {} as Manifest, outputs,
    elements: table(await readObjects<RawElement>(query, 'element', 'id', base)),
    relationships: table(await readObjects<StoredRelationship>(query, 'relationship', 'id', base)),
    views: table(await readObjects<ViewSpec>(query, 'view', 'key', base)),
    docs: new Map((await readTexts(query, 'doc', 'element_id', base)).map(d => [d.id, d.text])),
    notes: new Map((await readTexts(query, 'note', 'name', base)).map(n => [n.id, n.text])),
    rounds: await readRounds(query, base),
  };
  if (!whole(rows, counts)) throw halfBase(base);
  return rows;
}

/** `map` with the rows of `ids` as they are now: the ones that did not come are gone. */
function renewed<V>(map: ReadonlyMap<string, V>, ids: string[], now: Iterable<[string, V]>): ReadonlyMap<string, V> {
  if (!ids.length) return map;
  const out = new Map(map);
  for (const id of ids) out.delete(id);
  for (const [id, value] of now) out.set(id, value);
  return out;
}

/**
 * `known` brought up to date by what `change` says came after it. null when that cannot be told, and the base has to be read
 * whole: a number missing, the last write known not being there any more (the database came back from a backup), too much.
 */
export async function readChanges(query: Query, base: string, known: Rows): Promise<Rows | null> {
  const found = await readHead(query, base);
  if (!found) return null;
  const { counts, ...head } = found;
  if (stampOf(head) === stampOf(known)) return known;
  if (head.seq <= known.seq) return null;
  const links = await query<{ seq: number; applyId: string; ref: string }>(
    'select seq::float8 as seq, apply_id as "applyId", ref from archlens.change where base_id = $1 and seq >= $2 order by seq limit $3', [base, known.seq, MANY + 1]);
  const writes = new Map(links.map(l => [l.seq, l.applyId]));
  if (links.length > MANY || writes.size !== head.seq - known.seq + 1 || writes.get(known.seq) !== known.applyId || writes.get(head.seq) !== head.applyId) return null;
  const ids: Record<string, string[]> = { manifest: [], element: [], relationship: [], view: [], doc: [], note: [], round: [] };
  for (const ref of new Set(links.filter(l => l.seq > known.seq).map(l => l.ref))) {
    const at = ref.indexOf(':');
    ids[at < 0 ? ref : ref.slice(0, at)]?.push(ref.slice(at + 1));
  }
  const objects = async <T>(map: Table<T>, kind: 'element' | 'relationship' | 'view', key: string): Promise<Table<T>> =>
    (ids[kind].length ? renewed(map, ids[kind], table(await readObjects<T>(query, kind, key, base, ids[kind]))) : map);
  const texts = async (map: ReadonlyMap<string, string>, kind: 'doc' | 'note', key: string) =>
    (ids[kind].length ? renewed(map, ids[kind], (await readTexts(query, kind, key, base, ids[kind])).map((d): [string, string] => [d.id, d.text])) : map);
  const rows: Rows = {
    ...head, outputs: known.outputs,
    manifest: ids.manifest.length ? (await readBase(query, base)).manifest ?? {} as Manifest : known.manifest,
    elements: await objects(known.elements, 'element', 'id'),
    relationships: await objects(known.relationships, 'relationship', 'id'),
    views: await objects(known.views, 'view', 'key'),
    docs: await texts(known.docs, 'doc', 'element_id'),
    notes: await texts(known.notes, 'note', 'name'),
    rounds: ids.round.length ? [...known.rounds, ...await readRounds(query, base, known.rounds.length)] : known.rounds,
  };
  return whole(rows, counts) ? rows : null;
}

const inOrder = <T>(rows: Table<T>): T[] => [...rows.values()].sort((a, b) => a.position - b.position).map(r => r.data);

/** The base of `rows`, sharing its objects: only to read. */
export function baseOf(rows: Rows): Snapshot & { notes: Notes } {
  const raw = { ...rows.manifest, model: { elements: sortParentsFirst(inOrder(rows.elements)), relationships: inOrder(rows.relationships) } } as RawModel;
  if (rows.views.size) raw.views = inOrder(rows.views);
  if (rows.rounds.length) raw.changelog = [...rows.rounds];
  return { raw, notes: Object.fromEntries(rows.notes), docs: Object.fromEntries(rows.docs) };
}
/** The base of `rows`, with new objects at each call. */
export function snapshotOf(rows: Rows): StoredSnapshot {
  return Object.defineProperty(storedSnapshot(structuredClone(baseOf(rows))), 'stamp', { value: stampOf(rows), enumerable: true });
}

/** A text the database does not keep: with a null character, or half of a pair. */
const BROKEN = /[\0\p{Surrogate}]/u;
const broken = (v: unknown): boolean => (typeof v === 'string' ? BROKEN.test(v)
  : Array.isArray(v) ? v.some(broken)
  : v !== null && typeof v === 'object' && Object.entries(v).some(([k, x]) => BROKEN.test(k) || broken(x)));

/** Refuses (E_STORE_TEXT), saying in which object, a text the database would change or not take. */
export function assertStorable(changes: readonly Pick<ObjectChange, 'ref' | 'kind' | 'id' | 'after'>[], rounds: readonly RawChangelogEntry[] = []): void {
  const WHERE: Record<ObjectChange['kind'], string> = { manifest: 'na descrição da base', element: 'no elemento', relationship: 'na relação', view: 'na visão', note: 'na nota', doc: 'na documentação de' };
  const refuse = (where: string) => {
    throw storeError('E_STORE_TEXT', `${where} há um caractere que o banco não guarda (nulo, ou um símbolo pela metade), em geral colado de outro programa; apague-o e tente de novo. Nada foi gravado`);
  };
  for (const { ref, kind, id, after } of changes) if (broken(after) || BROKEN.test(ref)) {
    const name = (after as { name?: unknown; title?: unknown } | null)?.name ?? (after as { title?: unknown } | null)?.title ?? id;
    refuse(`${WHERE[kind]}${id === null ? '' : ` "${String(name).replace(/[\0\p{Surrogate}]/gu, '\uFFFD')}" (${ref.replace(/[\0\p{Surrogate}]/gu, '\uFFFD')})`}`);
  }
  if (rounds.some(broken)) refuse('na rodada do histórico');
}

/** The columns taken from `data`, by table: what a search looks for. */
const str = (v: unknown) => (v === undefined || v === null ? null : String(v));
const COLUMNS = {
  element: (e: RawElement) => ({ type: str(e.type), name: str(e.name), parent_id: str(e.parent), group_id: str(e.group), status: str(e.status) }),
  relationship: (r: StoredRelationship) => ({ type: str(r.type), from_id: str(r.from), to_id: str(r.to), status: str(r.status) }),
  view: (_: ViewSpec) => ({}),
};
type ObjectKind = keyof typeof COLUMNS;
const KEY: Record<ObjectKind, string> = { element: 'id', relationship: 'id', view: 'key' };

/** Puts `rows`, whose keys are the same in all of them, in archlens.`name`; `types`: the ones that are not text. */
async function put(query: Query, name: string, key: string, base: string, rows: Record<string, unknown>[], types: Record<string, string> = {}): Promise<void> {
  if (!rows.length) return;
  const columns = Object.keys(rows[0]);
  const set = columns.filter(c => c !== key).map(c => `${c} = excluded.${c}`).join(', ');
  const text = `insert into archlens.${name} (org_id, base_id, ${columns.join(', ')})
    select current_setting('app.org_id'), $1, ${columns.join(', ')} from json_to_recordset($2::json) as r(${columns.map(c => `${c} ${types[c] ?? 'text'}`).join(', ')})
    on conflict (org_id, base_id, ${key}) do update set ${set}`;
  for (let n = 0; n < rows.length; n += BATCH) await query(text, [base, JSON.stringify(rows.slice(n, n + BATCH))]);
}
/** The row of an object. */
const rowOf = (kind: ObjectKind, id: string, position: number, data: unknown, version: string | null): Record<string, unknown> => ({ [KEY[kind]]: id, position, ...COLUMNS[kind](data as never), version, data });
const TYPES = { position: 'integer', data: 'json' };

/** A change as written: nothing is undefined, as nothing will be when it is read. */
const plain = (v: unknown): unknown => JSON.parse(JSON.stringify(v));

/** Writes `write`, prepared over `known`, which has to be the base now, with its row locked. Gives the base after it, or `known` when nothing changed. */
export async function writeRows(query: Query, base: string, known: Rows, write: PreparedWrite, { author, applyId = randomUUID() }: { author?: string | null; applyId?: string } = {}): Promise<Rows> {
  const { changes, rounds } = write;
  if (!changes.length && !rounds.length) return known;
  const seq = known.seq + 1;
  const of = (kind: ObjectChange['kind']) => changes.filter(c => c.kind === kind);

  const objects = async <T>(map: Table<T>, kind: ObjectKind): Promise<Table<T>> => {
    const mine = of(kind);
    if (!mine.length) return map;
    const out = new Map(map);
    let last = -1;
    for (const r of map.values()) last = Math.max(last, r.position);
    const rows: Record<string, unknown>[] = [];
    for (const c of mine) {
      if (c.op === 'delete') { out.delete(c.id!); continue; }
      const row = { position: map.get(c.id!)?.position ?? ++last, data: plain(c.after) as T };
      out.set(c.id!, row);
      rows.push(rowOf(kind, c.id!, row.position, row.data, c.version));
    }
    await put(query, kind, KEY[kind], base, rows, TYPES);
    await remove(kind, KEY[kind], mine);
    return out;
  };
  const remove = async (name: string, key: string, mine: ObjectChange[]) => {
    const gone = mine.filter(c => c.op === 'delete').map(c => c.id);
    if (gone.length) await query(`delete from archlens.${name} where base_id = $1 and ${key} = any($2::text[])`, [base, gone]);
  };
  const texts = async (map: ReadonlyMap<string, string>, kind: 'doc' | 'note', key: string) => {
    const mine = of(kind);
    if (!mine.length) return map;
    const kept = mine.filter(c => c.op !== 'delete');
    await put(query, kind, key, base, kept.map(c => ({ [key]: c.id, version: c.version, text: c.after })));
    await remove(kind, key, mine);
    return renewed(map, mine.map(c => c.id!), kept.map((c): [string, string] => [c.id!, c.after as string]));
  };

  const manifest = of('manifest')[0];
  const next: Rows = {
    seq, applyId, outputs: known.outputs, manifest: manifest ? plain(manifest.after) as Manifest : known.manifest,
    elements: await objects(known.elements, 'element'), relationships: await objects(known.relationships, 'relationship'), views: await objects(known.views, 'view'),
    docs: await texts(known.docs, 'doc', 'element_id'), notes: await texts(known.notes, 'note', 'name'),
    rounds: rounds.length ? [...known.rounds, ...rounds.map(r => plain(r) as RawChangelogEntry)] : known.rounds,
  };
  await putRounds(query, base, next.rounds, known.rounds.length);

  // an element and the relationships that leave it have one version: it moves for all of them when any moves
  const origins = new Set(changes.flatMap(c => (c.kind === 'element' ? [c.id!] : c.kind === 'relationship' ? [c.before, c.after].flatMap(r => str((r as StoredRelationship | null)?.from) ?? []) : [])));
  if (origins.size) {
    const versions = JSON.stringify([...objectVersionsOf(write.next, [...origins].map(id => `element:${id}`))].map(([ref, version]) => ({ id: ref.slice('element:'.length), version })));
    for (const [name, key] of [['element', 'id'], ['relationship', 'from_id']]) {
      await query(`update archlens.${name} t set version = v.version from json_to_recordset($2::json) as v(id text, version text) where t.base_id = $1 and t.${key} = v.id and t.version is distinct from v.version`, [base, versions]);
    }
  }

  const round = write.entry?.id ?? null, who = write.entry?.author ?? author ?? null;
  const said = [
    ...changes.map(({ ref, op, before, after }) => ({ ref, op, before, after })),
    ...rounds.map((_, n) => ({ ref: `round:${known.rounds.length + n}`, op: 'insert', before: null, after: null })), // what it says is in its own row
  ];
  for (let n = 0; n < said.length; n += BATCH) {
    await query(`insert into archlens.change (org_id, base_id, seq, ref, apply_id, round_id, author, op, before, after)
      select current_setting('app.org_id'), $1, $2, ref, $3, $4, $5, op, before, after from json_to_recordset($6::json) as r(ref text, op text, before json, after json)`,
    [base, seq, applyId, round, who, JSON.stringify(said.slice(n, n + BATCH))]);
  }
  await query('update archlens.base set seq = $2, apply_id = $3, version = $4, name = $5, manifest = $6::json, counts = $7::json, updated_at = now() where id = $1',
    [base, seq, applyId, write.version, str(next.manifest.name), JSON.stringify(next.manifest), JSON.stringify(countsOf(next))]);
  return next;
}

async function putRounds(query: Query, base: string, rounds: readonly RawChangelogEntry[], from: number): Promise<void> {
  const rows = rounds.slice(from).map((r, n) => ({ position: from + n, id: str(r.id), date: str(r.date), author: str(r.author), summary: str(r.summary), data: r }));
  await put(query, 'round', 'position', base, rows, TYPES);
}

/** A base with nothing in it; what `create` makes, and where a copy starts. False when there is one already. */
export async function insertBase(query: Query, base: string, manifest: Manifest, outputs?: unknown): Promise<boolean> {
  const made = await query(`insert into archlens.base (org_id, id, name, version, seq, apply_id, manifest, outputs)
    values (current_setting('app.org_id'), $1, $2, $3, 1, $4, $5::json, $6::json) on conflict do nothing returning 1`,
  [base, str(manifest.name), contentVersion({ raw: { ...manifest, model: { elements: [], relationships: [] } } as RawModel }), randomUUID(), JSON.stringify(manifest), outputs === undefined ? null : JSON.stringify(outputs)]);
  return made.length > 0;
}

/**
 * Puts the whole of `snapshot` in a base that exists and is locked, in the place of what it had. `change` stays as it was and
 * gets nothing: what was changed before is not known. Who was reading by the differences will not find them, and reads it all.
 */
export async function fillBase(query: Query, base: string, snapshot: Snapshot, outputs?: unknown): Promise<void> {
  const { raw } = snapshot;
  const manifest = manifestOf(raw);
  const objects: Record<ObjectKind, [string, unknown][]> = {
    element: [...new Map(sortParentsFirst(raw.model?.elements ?? []).map(e => [e.id, e]))],
    relationship: [...relationshipsById(raw)],
    view: [...new Map((raw.views ?? []).map(v => [String(v.key), v]))],
  };
  const texts = { doc: Object.entries(snapshot.docs ?? {}).filter(([, text]) => text), note: Object.entries(snapshot.notes ?? {}).filter(([, text]) => text != null) };
  const all = Object.entries({ ...objects, ...texts }).flatMap(([kind, list]) => list.map(([id, after]) => ({ ref: `${kind}:${id}`, kind: kind as ObjectChange['kind'], id, after })));
  assertStorable([{ ref: 'manifest', kind: 'manifest', id: null, after: manifest }, ...all], raw.changelog);
  const versions = objectVersionsOf(snapshot, all.map(o => o.ref));

  for (const name of ['element', 'relationship', 'view', 'doc', 'note', 'round']) await query(`delete from archlens.${name} where base_id = $1`, [base]);
  for (const kind of Object.keys(objects) as ObjectKind[]) await put(query, kind, KEY[kind], base, objects[kind].map(([id, data], n) => rowOf(kind, id, n, data, versions.get(`${kind}:${id}`) ?? null)), TYPES);
  for (const [kind, key] of [['doc', 'element_id'], ['note', 'name']] as const) await put(query, kind, key, base, texts[kind].map(([id, text]) => ({ [key]: id, version: versions.get(`${kind}:${id}`) ?? null, text })));
  await putRounds(query, base, raw.changelog ?? [], 0);
  const counts: Counts = { element: objects.element.length, relationship: objects.relationship.length, view: objects.view.length, doc: texts.doc.length, note: texts.note.length, round: raw.changelog?.length ?? 0 };
  await query('update archlens.base set seq = seq + 1, apply_id = $2, version = $3, name = $4, manifest = $5::json, outputs = $6::json, counts = $7::json, updated_at = now() where id = $1',
    [base, randomUUID(), contentVersion(snapshot), str(manifest.name), JSON.stringify(manifest), outputs === undefined ? null : JSON.stringify(outputs), JSON.stringify(counts)]);
}
