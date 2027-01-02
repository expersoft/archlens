// Copies of a base in use, and bringing one back. Files are replaced one by one and without a lock, so a copy is only kept
// when nothing changed while it was made; and it has the name of a copy only once it is whole.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { openStore, resolveBase } from './store/index.ts';
import { writeWhole } from './store/convert.ts';
import { contentVersion } from './store/ops.ts';
import type { Docs } from './node-doc.ts';
import type { Snapshot } from './store/ops.ts';

export const BACKUP_FILE = 'archlens-backup.json';
/** Beside architecture/, in the copy of a base of a database: the documentation, which a json base has no place for ({ "<id>": "<text>" }). */
export const DOCS_FILE = 'documentacao.json';
const BASE = 'architecture';
const TRIES = 5;
const WAIT_MS = 200;
/** The name of a file about to take the place of another (store/atomic.ts), and how long one may be: older, its process died. */
const TEMP = /\.tmp-\d+$/;
const TEMP_MS = 60_000;
const PARTIAL = '.parcial-';
const PARTIAL_MS = 24 * 3600_000;

export interface BackupInfo { archlens: string; id: string; /** The content version of the base. */ version: string; at: string; /** Of a base of a database: what the store said of itself when it was copied. */ stamp?: string }
export interface BackupCopy { path: string; info: BackupInfo }
type Made = BackupCopy & { /** The old copies that went. */ removed: string[] };
export interface BackupOptions { id?: string; keep?: number; now?: () => Date }
export interface Restored {
  path: string; version: string;
  /** Where the base that was there is now. */
  previous: string | null;
  /** Somebody wrote the base while it was brought back. */
  changed: boolean;
}
export type BackupErrorCode = 'E_BACKUP_BUSY' | 'E_BACKUP_REMOTE' | 'E_BACKUP_LINK' | 'E_BACKUP_INVALID' | 'E_BACKUP_WRITE' | 'E_RESTORE_NOT_EMPTY' | 'E_RESTORE_MOUNT';
const backupError = (code: BackupErrorCode, message: string) => Object.assign(new Error(`${code}: ${message}`), { code });
const codeOf = (e: unknown) => (e as NodeJS.ErrnoException).code ?? '';

const stamp = (d: Date) => `${d.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;
/** `path`, or the first `path-2`, `path-3`… that is free. */
function free(path: string): string {
  for (let n = 1; ; n++) { const p = n === 1 ? path : `${path}-${n}`; if (!existsSync(p)) return p; }
}
/** Whether `path` is `folder` or in it, links followed; `path` may not exist yet. */
function within(path: string, folder: string): boolean {
  let at = resolve(path), rest = '';
  while (!existsSync(at)) { rest = join(basename(at), rest); at = dirname(at); }
  const real = join(realpathSync(at), rest).replace(/[\\/]$/, '') + sep;
  return real.startsWith(realpathSync(folder) + sep);
}

/** The files of a base, and what tells whether they changed. */
interface Listing { files: string[]; folders: string[]; signature: string; /** Something is being written now. */ busy: boolean }

/** What goes in a copy: all but .archlens/ (what this machine keeps to itself) and what a dead process left half written. */
function listing(dir: string): Listing {
  const files: string[] = [], folders: string[] = [], seen: string[] = [];
  let busy = false;
  const walk = (at: string) => {
    for (const name of readdirSync(join(dir, at)).sort()) {
      const rel = join(at, name);
      if (rel === '.archlens') continue;
      const s = lstatSync(join(dir, rel), { bigint: true, throwIfNoEntry: false });
      if (!s) { busy = true; continue; } // it went away meanwhile
      if (s.isDirectory()) { folders.push(rel); seen.push(rel); walk(rel); continue; }
      if (!s.isFile()) throw backupError('E_BACKUP_LINK', `${rel} é um link ou um arquivo especial; a cópia só leva arquivos comuns. Troque-o pelo arquivo de verdade ou tire-o da base`);
      if (TEMP.test(name)) { if (Date.now() - Number(s.mtimeMs) < TEMP_MS) busy = true; continue; }
      files.push(rel);
      seen.push(`${rel}\0${s.mtimeNs}\0${s.ctimeNs}\0${s.size}`);
    }
  };
  walk('');
  return { files, folders, signature: seen.join('\n'), busy };
}

async function copyFiles({ files, folders }: Listing, from: string, to: string): Promise<void> {
  mkdirSync(to, { recursive: true });
  for (const f of folders) mkdirSync(join(to, f), { recursive: true });
  for (const f of files) await copyFile(join(from, f), join(to, f));
}

/** The version of a base read from scratch; null: there is none. */
const versionOf = (dir: string) => openStore(resolveBase(dir)).version();

/** Takes away what a copy that did not end left behind: of a process of this machine that is gone, or too old to be under way. */
function sweep(out: string): void {
  const own = partialPrefix();
  for (const name of readdirSync(out)) {
    if (!name.startsWith(PARTIAL)) continue;
    const pid = name.startsWith(own) ? Number(name.slice(own.length).split('-')[0]) : NaN;
    const path = join(out, name);
    const s = lstatSync(path, { throwIfNoEntry: false });
    if (s && ((pid > 0 && !alive(pid)) || Date.now() - s.mtimeMs > PARTIAL_MS)) rmSync(path, { recursive: true, force: true });
  }
}
/** With the name of the machine: two containers may share the folder and have the same process numbers. */
const partialPrefix = () => `${PARTIAL}${hostname().replace(/[^A-Za-z0-9.]/g, '_')}-`;
function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return codeOf(e) === 'EPERM'; }
}

/** The whole copies in `out`, newest first. */
export function backupsIn(out: string): BackupCopy[] {
  if (!existsSync(out)) return [];
  const copies: BackupCopy[] = [];
  for (const name of readdirSync(out)) {
    const path = join(out, name);
    if (name.startsWith(PARTIAL) || !existsSync(join(path, BASE))) continue;
    try { copies.push({ path, info: readInfo(path) }); } catch { /* not a copy of ours */ }
  }
  return copies.sort((a, b) => Date.parse(b.info.at) - Date.parse(a.info.at) || (a.path < b.path ? 1 : -1));
}
function readInfo(copy: string): BackupInfo {
  let info: Partial<BackupInfo> | null = null;
  try { info = JSON.parse(readFileSync(join(copy, BACKUP_FILE), 'utf8')); } catch { /* told below */ }
  if (typeof info?.id !== 'string' || typeof info.version !== 'string' || Number.isNaN(Date.parse(info.at ?? ''))) throw backupError('E_BACKUP_INVALID', `${copy} não é uma cópia do archlens (falta ${BACKUP_FILE}, ou ele está danificado)`);
  return info as BackupInfo;
}
/** The base in `path`, and the documentation kept beside it (null: none): `path` may be a copy made here, or the architecture/ of one. */
export function sourceParts(path: string): { base: string; docs: Docs | null } {
  const at = resolve(path);
  const copy = [at, basename(at) === BASE ? dirname(at) : at].find(p => existsSync(join(p, BACKUP_FILE)));
  if (!copy) return { base: path, docs: null };
  const file = join(copy, DOCS_FILE);
  let docs: unknown = null;
  if (existsSync(file)) {
    try { docs = JSON.parse(readFileSync(file, 'utf8')); } catch { /* told below */ }
    if (!docs || typeof docs !== 'object' || Object.values(docs).some(text => typeof text !== 'string')) throw backupError('E_BACKUP_INVALID', `a cópia ${path} está danificada: ${DOCS_FILE} não pode ser lido`);
  }
  return { base: join(copy, BASE), docs: docs as Docs | null };
}
const ownVersion = () => (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }).version;

/** Makes <out>/<id>-20270101T120000Z/ with what `fill` puts in its architecture/ (and beside it), and BACKUP_FILE; it has that name only when it is whole. */
async function make(out: string, name: string, { id, keep, now = () => new Date(), stamp: said }: BackupOptions & { id: string; stamp?: string }, fill: (base: string, copy: string) => Promise<string>): Promise<Made> {
  const partial = join(out, `${partialPrefix()}${process.pid}-${randomBytes(4).toString('hex')}`);
  try {
    mkdirSync(out, { recursive: true });
    sweep(out);
    const version = await fill(join(partial, BASE), partial);
    const at = now();
    const info: BackupInfo = { archlens: ownVersion(), id, version, at: at.toISOString(), ...(said === undefined ? {} : { stamp: said }) };
    writeInfo(partial, info);
    const path = free(nameOf(out, id, at));
    renameSync(partial, path);
    return { path, info, removed: keep ? prune(out, id, keep, path) : [] };
  } catch (e) {
    rmSync(partial, { recursive: true, force: true });
    const { syscall, message } = e as NodeJS.ErrnoException;
    throw syscall || /^E(NOSPC|DQUOT|IO|ROFS)$/.test(codeOf(e)) ? backupError('E_BACKUP_WRITE', `não consegui fazer a cópia de ${name} em ${out}: ${message}`) : e;
  }
}
const nameOf = (out: string, id: string, at: Date) => join(out, `${id.replace(/[^A-Za-z0-9._-]/g, '_')}-${stamp(at)}`);
const writeInfo = (copy: string, info: BackupInfo) => writeFileSync(join(copy, BACKUP_FILE), `${JSON.stringify(info, null, 2)}\n`);

/** Copies a base to <out>/<id>-20270101T120000Z/, with BACKUP_FILE and architecture/; then, with `keep`, only the newest stay. */
export async function backupBase(base: string, out: string, { id, ...rest }: BackupOptions = {}): Promise<Made> {
  const locator = resolveBase(base);
  const store = openStore(locator);
  if (store.kind === 'gbrain') throw backupError('E_BACKUP_REMOTE', `a base ${base} está num gbrain; quem guarda o histórico e as cópias dela é o repositório`);
  if (locator.kind !== 'folder') await store.read(); // the old format: refused in the words of the connector
  const dir = realpathSync(locator.path);
  if (within(out, dir)) throw backupError('E_BACKUP_INVALID', 'a pasta das cópias não pode ficar dentro da base');
  id ??= basename(dir) === BASE ? basename(dirname(dir)) || BASE : basename(dir);
  return make(out, base, { id, ...rest }, to => copyWhole(dir, to, base));
}

/** The same copy, made from a reading and not from a folder. `stamp`: what the store said of itself then. */
export function backupSnapshot(snapshot: Snapshot, out: string, { outputs, ...rest }: BackupOptions & { id: string; stamp: string; outputs?: unknown }): Promise<Made> {
  return make(out, `"${rest.id}"`, rest, async (to, copy) => {
    writeWhole(to, snapshot, 'json', outputs);
    if (Object.keys(snapshot.docs ?? {}).length) writeFileSync(join(copy, DOCS_FILE), `${JSON.stringify(snapshot.docs, null, 2)}\n`);
    const version = await versionOf(to);
    if (version === null || version !== contentVersion(snapshot)) throw backupError('E_BACKUP_INVALID', `a cópia de "${rest.id}", lida de volta, não é a base`);
    return version;
  });
}

/** The newest copy of `id` with today's date, when it has this `stamp` and still opens: nothing changed since. Null when there is none. */
export async function renewBackup(out: string, { id, stamp: said, now = () => new Date() }: { id: string; stamp: string; now?: () => Date }): Promise<BackupCopy | null> {
  const last = backupsIn(out).find(c => c.info.id === id);
  if (!last || last.info.stamp !== said) return null;
  try { if (await versionOf(sourceParts(last.path).base) !== last.info.version) return null; } catch { return null; }
  const at = now();
  const info = { ...last.info, at: at.toISOString() };
  const beside = join(last.path, `${BACKUP_FILE}.tmp-${process.pid}`);
  try {
    writeFileSync(beside, `${JSON.stringify(info, null, 2)}\n`);
    renameSync(beside, join(last.path, BACKUP_FILE));
    const path = nameOf(out, id, at) === last.path ? last.path : free(nameOf(out, id, at));
    if (path !== last.path) renameSync(last.path, path);
    return { path, info };
  } catch (e) {
    rmSync(beside, { force: true });
    throw backupError('E_BACKUP_WRITE', `não consegui renovar a cópia de "${id}" em ${out}: ${(e as Error).message}`);
  }
}

/** Copies `dir` to `to` until nothing changes meanwhile; the version of the copy. */
async function copyWhole(dir: string, to: string, name: string): Promise<string> {
  for (let n = 1; n <= TRIES; n++) {
    if (n > 1) await new Promise(ok => setTimeout(ok, WAIT_MS * (n - 1)));
    const before = listing(dir);
    if (before.busy) continue;
    rmSync(to, { recursive: true, force: true });
    try { await copyFiles(before, dir, to); } catch (e) {
      if (codeOf(e) === 'ENOENT') continue; // a file went away, and the others may have changed with it
      throw e;
    }
    let version: string | null = null, refused: unknown;
    try { version = await versionOf(to); } catch (e) { refused = e; }
    // after the reading, not before: what a write deletes at its end has time to go
    const after = listing(dir);
    if (after.busy || after.signature !== before.signature) continue;
    if (refused) throw refused;
    if (version === null) throw backupError('E_BACKUP_INVALID', `a cópia de ${name} não abriu como base`);
    return version;
  }
  throw backupError('E_BACKUP_BUSY', `a base ${name} mudou durante todas as ${TRIES} tentativas; tente de novo quando ninguém estiver gravando`);
}

/** Leaves `made`, just made, and the newest others of `id` up to `keep`: a clock that was ahead once would otherwise win for years. Each is renamed first: one half deleted must not look whole. */
function prune(out: string, id: string, keep: number, made: string): string[] {
  const removed: string[] = [];
  for (const { path } of backupsIn(out).filter(c => c.info.id === id && c.path !== made).slice(keep - 1)) {
    const going = join(out, `${partialPrefix()}${process.pid}-${randomBytes(4).toString('hex')}`);
    try {
      renameSync(path, going);
      removed.push(path);
      rmSync(going, { recursive: true, force: true });
    } catch { /* the new copy is made: what could not go is tried again next time */ }
  }
  return removed;
}

const isMount = (e: unknown) => ['EBUSY', 'EXDEV'].includes(codeOf(e));
const mountError = (dest: string) => backupError('E_RESTORE_MOUNT', `${dest} é um ponto de montagem e não pode ser trocada; use uma subpasta dela como base (por exemplo ${join(dest, 'architecture')}) e aponte a configuração para lá`);

/**
 * Brings a copy back to the folder `dest`, by a change of name in the same volume. What is there only goes, to
 * `<dest>.antes-<date>`, with `replace`. May run with the server on: it reads the base again in seconds.
 */
export async function restoreBase(copy: string, dest: string, { replace = false, now = () => new Date() }: { replace?: boolean; now?: () => Date } = {}): Promise<Restored> {
  const info = readInfo(resolve(copy));
  const from = join(resolve(copy), BASE);
  if (existsSync(join(resolve(copy), DOCS_FILE))) {
    throw backupError('E_BACKUP_INVALID', `esta cópia é de uma base do banco e traz a documentação à parte, que uma pasta json não guarda. Para devolvê-la ao banco: archlens store copy ${copy} --to <banco>/<base> --config archlens-gui.json --replace`);
  }
  const check = async (dir: string) => {
    let version: string | null = null, why = 'o conteúdo não é o que foi copiado';
    try { version = await versionOf(dir); } catch (e) { why = (e as Error).message; }
    if (version !== info.version) throw backupError('E_BACKUP_INVALID', `a cópia ${copy} está danificada: ${why}`);
  };
  await check(from);
  const path = existsSync(dest) ? realpathSync(dest) : resolve(dest);
  if (within(path, resolve(copy))) throw backupError('E_BACKUP_INVALID', 'o destino não pode ficar dentro da própria cópia');
  const there = lstatSync(path, { throwIfNoEntry: false });
  const full = !!there && (!there.isDirectory() || readdirSync(path).length > 0);
  if (full && !replace) throw backupError('E_RESTORE_NOT_EMPTY', `${dest} já tem conteúdo; com --replace, o que está lá fica guardado ao lado`);

  // Told before making anything beside it: beside a mount point is often a place where nothing can be written.
  if (there && there.dev !== lstatSync(dirname(path)).dev) throw mountError(dest);
  const staged = `${path}.restaurando-${process.pid}`;
  let previous: string | null = null;
  try {
    rmSync(staged, { recursive: true, force: true });
    try { await copyFiles(listing(from), from, staged); } catch (e) {
      const { syscall } = e as NodeJS.ErrnoException;
      throw syscall ? backupError('E_BACKUP_WRITE', `não consegui escrever ao lado de ${dest} (${codeOf(e)}), onde a base é preparada antes da troca; se ${dest} é um ponto de montagem, use uma subpasta dela como base`) : e;
    }
    await check(staged);
    try {
      if (full) { const aside = free(`${path}.antes-${stamp(now())}`); renameSync(path, aside); previous = aside; }
      else if (there) rmdirSync(path);
    } catch (e) { throw isMount(e) ? mountError(dest) : e; }
    try { renameSync(staged, path); } catch (e) {
      if (!previous) throw e;
      try { renameSync(previous, path); } catch { throw new Error(`a base não voltou e a de antes ficou em ${previous}; renomeie-a para ${path} (${(e as Error).message})`); }
      throw e;
    }
  } finally { rmSync(staged, { recursive: true, force: true }); }
  // a write that was under way when the folder changed may have ended in the new one
  const version = await versionOf(path).catch(() => null);
  return { path, version: version ?? info.version, previous, changed: version !== info.version };
}
