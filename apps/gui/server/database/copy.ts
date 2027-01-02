// A whole base from a folder to a database, and back: what "archlens store copy" does. All or nothing, and only after what
// was written is read back and found the same. The source is never changed.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { backupSnapshot, filesOutsideBase, MANIFEST, manifestOf, objectVersionsOf, openStore, readJson, relationshipsById, renewBackup, resolveBase, sortParentsFirst, sourceParts, storeError, writeWhole } from '../../../../scripts/lib/index.ts';
import { fillBase, insertBase, readHead, readRows, snapshotOf, stampOf } from './rows.ts';
import { assertSchema } from './schema.ts';
import type { BackupCopy, Docs, Snapshot, StoredSnapshot } from '../../../../scripts/lib/index.ts';
import type { Database, Query } from './connect.ts';
import type { DatabaseError } from './errors.ts';

const ORG = 'default';
/** One copy may be long, and it holds only the base it makes. */
const LONG = { totalMs: 600_000 };

export interface Counts { elements: number; relationships: number; views: number; rounds: number; docs: number }
export interface Copied {
  counts: Counts; version: string;
  /** Files of the source that are not of the base. */
  outside: string[];
  /** What there was in its place. */
  replaced?: Counts;
  dryRun: boolean;
}
/** `name`: of the database, as people know it. */
interface There { db: Database; name: string; base: string }

const docsOf = (docs: Docs | undefined) => Object.entries(docs ?? {}).filter(([, text]) => text.trim());
const countsOf = ({ raw, docs }: Snapshot): Counts => ({
  elements: raw.model?.elements?.length ?? 0, relationships: raw.model?.relationships?.length ?? 0, views: raw.views?.length ?? 0, rounds: raw.changelog?.length ?? 0, docs: docsOf(docs).length,
});
const orderOf = ({ raw }: Snapshot) => JSON.stringify([sortParentsFirst(raw.model?.elements ?? []).map(e => e.id), [...relationshipsById(raw).keys()], (raw.views ?? []).map(v => v.key)]);
/** `loose`: for a store that trims the documentation. */
function sameDocs(a: Docs | undefined, b: Docs | undefined, { loose = false } = {}): boolean {
  const text = (docs: Docs | undefined) => JSON.stringify(docsOf(docs).map(([id, t]) => [id, loose ? t.trim() : t]).sort(([x], [y]) => (x! < y! ? -1 : 1)));
  return text(a) === text(b);
}

interface Source { snapshot: Snapshot; version: string; stamp: string; outputs?: unknown; outside(): string[] }
/** The base of a folder, of any connector, or of a copy made by "backup". */
async function readSource(path: string): Promise<Source> {
  const { base, docs } = sourceParts(path);
  const locator = resolveBase(base);
  if (!locator.exists) throw storeError('E_STORE_NOT_FOUND', `não há base em ${path}`);
  if (locator.kind !== 'folder') throw storeError('E_STORE_LEGACY', `${path} está num formato antigo; converta-a antes com "archlens migrate"`);
  const read = await openStore(locator).read();
  if (!read) throw storeError('E_STORE_NOT_FOUND', `não há base em ${path}`);
  const { outputs } = readJson(join(locator.path, MANIFEST)) as { outputs?: unknown };
  const all = { ...read.docs, ...docs };
  return {
    snapshot: { raw: read.raw, notes: read.notes, docs: all }, version: read.version!, stamp: JSON.stringify([read.stamp, docs, outputs]),
    ...(outputs === undefined ? {} : { outputs }), outside: () => filesOutsideBase(locator),
  };
}

const contentOf = async (query: Query, base: string): Promise<{ stamp: string; counts: Counts; empty: boolean } | null> => {
  const head = await readHead(query, base);
  if (!head) return null;
  const [n] = await query<Counts & { notes: number }>(`select ${['element', 'relationship', 'view', 'round', 'doc', 'note'].map(t => `(select count(*)::int from archlens.${t} where base_id = $1) as ${t}s`).join(', ')}`, [base]);
  const { notes, ...counts } = n!;
  return { stamp: stampOf(head), counts, empty: !notes && Object.values(counts).every(v => v === 0) };
};

/** Undoes the transaction of a rehearsal. */
class Undo extends Error {}

/** `confirm`: asked before the content of a base is changed for another; false gives up. */
export async function copyIn({ source, db, name, base, replace = false, dryRun = false, confirm = async () => true }:
  There & { source: string; replace?: boolean; dryRun?: boolean; confirm?: (there: Counts) => Promise<boolean> }): Promise<Copied> {
  const from = await readSource(source);
  const changed = (what: string) => storeError('E_STORE_CONFLICT', `${what} mudou durante a cópia; nada foi gravado. Copie de novo com ninguém editando`);
  const there = await db.withOrg(ORG, 'read', async query => { await assertSchema(query); return contentOf(query, base); });
  const full = there !== null && !there.empty;
  if (full && !replace) throw storeError('E_STORE_EXISTS', `a base "${base}" já tem conteúdo no banco "${name}" (${there.counts.elements} elementos, ${there.counts.rounds} rodadas); para trocá-lo pelo da pasta, use --replace`);
  if (full && !dryRun && !await confirm(there.counts)) throw storeError('E_STORE_EXISTS', 'a base do banco não foi trocada');
  const result: Copied = { counts: countsOf(from.snapshot), version: from.version, outside: from.outside(), ...(full ? { replaced: there.counts } : {}), dryRun };
  try {
    await db.withOrg(ORG, 'write', async query => {
      await insertBase(query, base, manifestOf(from.snapshot.raw));
      await readHead(query, base, { lock: true });
      const now = await contentOf(query, base);
      if (there ? now?.stamp !== there.stamp : !now?.empty) throw changed('a base do banco');
      await fillBase(query, base, from.snapshot, from.outputs);
      const rows = await readRows(query, base).catch((e: DatabaseError) => { if (e.incomplete) return null; throw e; });
      const back = rows && snapshotOf(rows);
      if (!back || back.version !== from.version || orderOf(back) !== orderOf(from.snapshot) || !sameDocs(back.docs, from.snapshot.docs)) {
        throw storeError('E_STORE_CONVERT', 'a base lida do banco não reproduz a original; nada foi gravado');
      }
      if ((await readSource(source)).stamp !== from.stamp) throw changed('a pasta de origem');
      if (dryRun) throw new Undo();
    }, LONG);
  } catch (e) {
    if ((e as DatabaseError).uncertain) throw storeError('E_STORE_UNCERTAIN', 'o banco caiu na hora de confirmar e não sei se a cópia entrou; confira com --verify antes de copiar de novo');
    if (!(e instanceof Undo)) throw e;
  }
  return result;
}

const readThere = async ({ db, name, base }: There): Promise<{ snapshot: StoredSnapshot; stamp: string; outputs?: unknown }> => db.withOrg(ORG, 'read', async query => {
  await assertSchema(query);
  const rows = await readRows(query, base);
  if (!rows) throw storeError('E_STORE_NOT_FOUND', `a base "${base}" não existe no banco "${name}"`);
  const [{ outputs }] = await query<{ outputs: unknown }>('select outputs from archlens.base where id = $1', [base]) as [{ outputs: unknown }];
  return { snapshot: snapshotOf(rows), stamp: stampOf(rows), ...(outputs == null ? {} : { outputs }) };
}, LONG);

/** `dest` must not be there, or be an empty folder. `force`: in json, the documentation is left out. */
export async function copyOut({ db, name, base, dest, as, dryRun = false, force = false }: There & { dest: string; as: 'json' | 'markdown'; dryRun?: boolean; force?: boolean }): Promise<Copied> {
  const path = resolve(dest);
  if (existsSync(path) && readdirSync(path).length) throw storeError('E_STORE_EXISTS', `${dest} já tem conteúdo; dê uma pasta nova`);
  const { snapshot, outputs } = await readThere({ db, name, base });
  const counts = countsOf(snapshot);
  if (as === 'json' && counts.docs && !force) {
    throw storeError('E_STORE_CONVERT', `${counts.docs} elemento(s) têm documentação, e uma base json não tem onde guardá-la; use --as markdown, ou --force para deixá-la de fora`);
  }
  if (!dryRun) mkdirSync(dirname(path), { recursive: true });
  const made = dryRun ? mkdtempSync(join(tmpdir(), 'archlens-copia-')) : `${path}.copiando-${process.pid}`;
  try {
    mkdirSync(made, { recursive: true });
    writeWhole(made, snapshot, as, outputs);
    const back = await openStore(resolveBase(made)).read();
    if (back?.version !== snapshot.version || (as === 'markdown' && !sameDocs(back!.docs, snapshot.docs, { loose: true }))) throw storeError('E_STORE_CONVERT', 'a pasta lida de volta não reproduz a base do banco; nada foi gravado');
    if (!dryRun) {
      if (existsSync(path)) rmdirSync(path);
      renameSync(made, path);
    }
  } finally { rmSync(made, { recursive: true, force: true }); }
  return { counts: as === 'json' ? { ...counts, docs: 0 } : counts, version: snapshot.version!, outside: [], dryRun };
}

/** A copy of the base in the folder `out`, as "backup" makes them. `ifChanged`: when nothing did since the last one, that one gets today's date, and the base is not read. */
export async function backupOut({ out, id, keep, ifChanged = false, now, ...there }: There & { out: string; id: string; keep?: number; ifChanged?: boolean; now?: () => Date }): Promise<BackupCopy & { removed: string[]; renewed?: true }> {
  if (ifChanged) {
    const head = await there.db.withOrg(ORG, 'read', async query => { await assertSchema(query); return readHead(query, there.base); });
    const same = head && await renewBackup(out, { id, stamp: stampOf(head), now });
    if (same) return { ...same, removed: [], renewed: true };
  }
  const { snapshot, stamp, outputs } = await readThere(there);
  return backupSnapshot(snapshot, out, { id, keep, now, stamp, outputs });
}

/** What differs between a folder and a base, as refs ("element:<id>", "round:<position>", "manifest"); [] when they are the same. */
export async function compare({ source, db, name, base }: There & { source: string }): Promise<string[]> {
  const [{ snapshot: a }, { snapshot: b }] = [await readSource(source), await readThere({ db, name, base })];
  const refs = ({ raw, notes, docs }: Snapshot) => [
    ...(raw.model?.elements ?? []).map(e => `element:${e.id}`), ...[...relationshipsById(raw).keys()].map(id => `relationship:${id}`), ...(raw.views ?? []).map(v => `view:${v.key}`),
    ...docsOf(docs).map(([id]) => `doc:${id}`), ...Object.entries(notes ?? {}).filter(([, text]) => text != null).map(([n]) => `note:${n}`),
  ];
  const all = [...new Set([...refs(a), ...refs(b)])];
  const [va, vb] = [objectVersionsOf(a, all), objectVersionsOf(b, all)];
  const out = all.filter(ref => va.get(ref) !== vb.get(ref));
  const text = JSON.stringify;
  if (text(manifestOf(a.raw)) !== text(manifestOf(b.raw))) out.unshift('manifest');
  const [ra, rb] = [a.raw.changelog ?? [], b.raw.changelog ?? []];
  for (let n = 0; n < Math.max(ra.length, rb.length); n++) if (text(ra[n]) !== text(rb[n])) out.push(`round:${n}`);
  return out;
}
