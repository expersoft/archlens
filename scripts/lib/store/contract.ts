// The connector contract (store v3): what every store adapter offers, and fileConnector,
// which builds a connector from "how to read the base folder" and "which files the base should have".
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { applyOps, contentVersion } from './ops.ts';
import { changedSince, storedSnapshot } from './snapshot.ts';
import { writeFilesAtomically } from './atomic.ts';
import { storeError, docsUnsupported } from './errors.ts';
import { docOf } from '../node-doc.ts';
import { objectVersionsOf, checkExpect } from './versions.ts';
import type { Author } from '../author.ts';
import type { RawChangelogEntry, RawModel, RawRelationship } from '../formats.ts';
import type { CodedError } from '../coded-error.ts';
import type { AppliedOps, MaybeEmpty, Snapshot, StoreOp } from './ops.ts';
import type { Changed, StoredSnapshot } from './snapshot.ts';
import type { FileChanges } from './atomic.ts';
import type { ApplyJournal, Issued, RemoteResponse } from './gbrain-mcp.ts';
import type { DuplicateConflict, ExpectedVersions, ObjectConflict } from './versions.ts';
export type { DuplicateConflict, ExpectedVersions, ObjectConflict };

export type ConnectorKind = 'json' | 'markdown' | 'gbrain' | 'legacy';
export type Versioning = 'object' | 'base';
/** Where a base is: its folder, the old single file, or a database, which has no files: its `path` is then only a name for people. */
export interface Locator { kind: 'folder' | 'legacy' | 'database'; path: string; exists?: boolean; docPath?: string }
/** With `anyFormat`, a base of the 1.x comes as written: its types, relationships and nested children are not the ones RawModel names. */
export interface ReadOptions { anyFormat?: boolean }
export interface SubgraphQuery { seeds?: string[]; depth?: number; via?: RawRelationship['type'][] }
export interface ApplyOptions {
  /** What the plan read: the versions of its objects, or else (`expect` missing) the version of the whole base. */
  expect?: ExpectedVersions; baseVersion?: string | null;
  /**
   * The caller's own conflicts (a duplicate created in parallel) over the base about to be written and what the ops make of
   * it; it throws when `next` must not be written. Called once per attempt, with `expect` or `baseVersion` already holding.
   * It only reads `base`, which is the one the connector keeps: changing it would spoil this write and the next reading.
   */
  check?: (base: Snapshot | null, next: AppliedOps) => (ObjectConflict | DuplicateConflict)[];
  /** Who the write is of; the round already says it, and only a gbrain in git mode reads this, for the commit. */
  author?: Author;
  /** Only a gbrain in MCP mode reads these: the plan its journal keeps, and the response to its read-check. */
  plan?: ApplyJournal['plan']; readCheck?: RemoteResponse[];
}
/** `preserved`: files written to keep text people wrote in what was removed; `entry`: the round as written. */
export interface ApplyResult { version: string | null; preserved: string[]; entry: RawChangelogEntry | null; commit?: string; request?: undefined }
/**
 * What every store adapter offers. Whatever goes to the store answers with a promise, and every failure rejects it (the
 * methods are `async`: none throws on the call). Only a gbrain in MCP mode answers apply with a request for the agent
 * instead of a result.
 */
export interface Connector<Applied = ApplyResult | Issued> {
  kind: ConnectorKind | (string & {}); writable: boolean; locator: Locator; versioning: Versioning; supportsDocs: boolean;
  describe(): string;
  /** The whole base, never the same object twice; null when there is none. */
  read(opts?: ReadOptions): Promise<StoredSnapshot | null>;
  /** The base only when it is not the one `stamp` came from (null: there was none). */
  readIfChanged(stamp: string | null): Promise<Changed>;
  readDoc(id: string): Promise<string | null>;
  version(): Promise<string | null>;
  /** ref → version in `snapshot`, without going back to the store. */
  objectVersions(refs: Iterable<string>, snapshot: MaybeEmpty | null): Map<string, string | null>;
  apply(ops: StoreOp[], opts?: ApplyOptions): Promise<Applied>;
  history(): Promise<RawChangelogEntry[]>;
  /** Only a store that can read part of a base without reading it all; see readSubgraph in snapshot.ts. */
  partial?: { readSubgraph(query: SubgraphQuery): Promise<{ raw: RawModel }> };
}
/** A base read from a folder: `ctx` is what its adapter needs to write it back. */
export type FolderBase<Ctx> = Snapshot & { ctx: Ctx };
/** The page of each element: its file, and the text people wrote in it. */
export type VaultPages = Map<string, { rel: string; userText?: string; name?: string }>;
interface WithPages { pages: VaultPages }

export const CONNECTOR_METHODS = ['describe', 'read', 'readIfChanged', 'readDoc', 'version', 'objectVersions', 'apply', 'history'] as const;
export const CONNECTOR_KINDS: readonly ConnectorKind[] = ['json', 'markdown', 'gbrain', 'legacy'];
// "object": each object has its own version (apply checks the plan's objects); "base": one version for the whole base.
export const VERSIONING: readonly Versioning[] = ['object', 'base'];

// Every method name of the contract is a method of Connector, and the other way round.
type Checked<T extends true[]> = T;
type MethodsOf<T> = { [K in keyof T]-?: T[K] extends (...args: never[]) => unknown ? K : never }[keyof T];
export type ConnectorMethodsMatch = Checked<[
  [(typeof CONNECTOR_METHODS)[number]] extends [MethodsOf<Connector>] ? true : false,
  [MethodsOf<Connector>] extends [(typeof CONNECTOR_METHODS)[number]] ? true : false,
]>;

export function checkConnector<C extends Partial<Connector>>(c: C): C {
  if (typeof c?.kind !== 'string' || !c.kind) throw new Error(`conector de tipo desconhecido: ${c?.kind}`);
  if (!VERSIONING.includes(c.versioning as Versioning)) throw new Error(`o conector ${c.kind} não declara versioning (${VERSIONING.join(' | ')})`);
  if (typeof c.supportsDocs !== 'boolean') throw new Error(`o conector ${c.kind} não declara supportsDocs`);
  for (const m of CONNECTOR_METHODS) if (typeof c[m] !== 'function') throw new Error(`o conector ${c.kind} não tem ${m}()`);
  return c;
}

/** objectVersions for a "base" connector: the version of the whole base for every ref. */
export const baseVersions = (refs: Iterable<string>, snapshot: MaybeEmpty | null): Map<string, string | null> => {
  const version = contentVersion(snapshot);
  return new Map([...refs].map((ref): [string, string | null] => [ref, version]));
};

export const short = (v: string | null | undefined): string => (v ? String(v).replace(/^sha256:/, '').slice(0, 12) : 'base inexistente');
export const conflictError = (baseVersion: string | null, now: string | null) => storeError('E_STORE_CONFLICT',
  `a base mudou depois que as mudanças foram calculadas (${short(baseVersion)} → ${short(now)}); nada foi gravado. `
  + 'Gere o plano de novo com "archlens merge --plan"', { now });
/**
 * Objects of the plan (`conflicts`: [{ ref, planned, current }]) that changed since it was made. `base`: the one they were
 * found in, to name them (only to read: it is the one the connector keeps); not enumerable, so the error is logged or sent without
 * the whole base.
 */
export const objectConflictError = (conflicts: (ObjectConflict | DuplicateConflict)[], base?: MaybeEmpty | null) => Object.defineProperty(storeError('E_STORE_CONFLICT',
  `${conflicts.length} objeto(s) do plano mudaram depois que as mudanças foram calculadas (${conflicts.map(c => c.ref).join(', ')}); nada foi gravado. `
  + 'Gere o plano de novo com "archlens plan --answers"', { conflicts }), 'base', { value: base });

/** Refuses (E_STORE_CONFLICT) when what the plan read, `expect` or else `baseVersion`, is no longer what `base` has. `versionsOf`: the objectVersions of the connector over `base`. */
export function assertExpected(base: MaybeEmpty | null, versionsOf: (refs: string[]) => Map<string, string | null>, { expect, baseVersion = null }: Pick<ApplyOptions, 'expect' | 'baseVersion'>): void {
  if (expect) {
    const conflicts = checkExpect(versionsOf(Object.keys(expect)), expect);
    if (conflicts.length) throw objectConflictError(conflicts, base);
    return;
  }
  const now = contentVersion(base);
  if (now !== baseVersion) throw conflictError(baseVersion, now);
}

/** The round the ops appended, as written (its id is the one given when written), or null. */
export const appendedEntry = (next: Snapshot, ops: StoreOp[]): RawChangelogEntry | null => (ops.some(o => o?.op === 'appendHistory') ? next.raw.changelog?.at(-1) ?? null : null);

const RESTARTS = 3; // writes started over because another process wrote the base meanwhile
class BaseMoved extends Error {}
/** What the files are made from, besides the documentation: that one is checked page by page (verifyDocs). */
const written = (base: FolderBase<unknown> | null) => { if (!base) return null; const { pages: _pages, ...ctx } = (base.ctx ?? {}) as Partial<WithPages>; return { raw: base.raw, notes: base.notes, ctx }; };

/**
 * A connector over a base folder. Its methods never wait in the middle: each read and each write is one step of this process,
 * and no other request gets between its parts. `load(opts)` reads it ({ raw, notes, ctx, docs? } or null when there is no base); `docs`:
 * the base keeps the documentation of its nodes, in read().docs, and accepts putDoc;
 * `shared`: load hands out objects it keeps for the next one, so what leaves the connector is a copy of the model;
 * `contents(next, cur, ops)` lists the files the base should have (relative path → text, null to delete); it may leave out the ones `ops`
 * cannot change. A file with the same content before and after the ops stays as it is, whatever its format, but the `generated` ones:
 * nobody writes those, so one that is not what it should be is made again; `after(next)`
 * runs once the files are in place; `preserved()` lists the files this apply wrote to keep text people wrote in what it
 * removed. apply writes only the files whose text changes, all or nothing, once the plan's versions still hold: `expect`
 * (ref → version, for "object" connectors) or `baseVersion`; checked on the base it reads and again right before the swap.
 * `check(base, next)` runs once per attempt, before the files are built.
 * The pages are built from what was read: right before the swap, a page about to be rewritten must also still hold the
 * same documentation (`cur.ctx.pages`: id → { rel }), or a text saved in between, which no plan names, would be lost.
 * When another process wrote anything else meanwhile, the write starts over from what is there now, up to RESTARTS times.
 */
export function fileConnector<Ctx>({ kind, dir, locator, describe, load, contents, after, preserved, generated = [], versioning = 'base', docs = false, shared = false }: {
  kind: ConnectorKind; dir: string; locator: Locator; describe: string;
  load: (opts?: ReadOptions) => FolderBase<Ctx> | null;
  contents: (next: AppliedOps, cur: FolderBase<Ctx> | null, ops: StoreOp[]) => FileChanges;
  after?: (next: AppliedOps) => void; preserved?: () => string[]; generated?: string[]; versioning?: Versioning; docs?: boolean; shared?: boolean;
}): Connector<ApplyResult> {
  const read = (opts?: ReadOptions) => { const r = load(opts); return r && storedSnapshot({ raw: shared ? structuredClone(r.raw) : r.raw, notes: r.notes, ...(docs ? { docs: r.docs } : {}) }); };
  const c: Connector<ApplyResult> = {
    kind, writable: true, locator, versioning, supportsDocs: docs,
    describe: () => describe,
    async read(opts) { return read(opts); },
    async readIfChanged(stamp) { return changedSince(stamp, read()); },
    async readDoc(id) { return docOf(docs ? load()?.docs : undefined, id); },
    async version() { const r = load(); return r && storedSnapshot(r).version; },
    objectVersions(refs, snapshot) {
      return versioning === 'object' ? objectVersionsOf(snapshot, refs) : baseVersions(refs, snapshot);
    },
    async history() { return load()?.raw.changelog ?? []; },
    async apply(ops, { expect, baseVersion = null, check } = {}) {
      if (!docs && Array.isArray(ops) && ops.some(o => o?.op === 'putDoc')) throw docsUnsupported();
      const verify = (base: FolderBase<Ctx> | null) => assertExpected(base, refs => c.objectVersions(refs, base), { expect, baseVersion });
      /** The files of `cur` with nothing changed; none when the format refuses it as it is: these ops may be what repairs it. */
      const asItIs = (cur: FolderBase<Ctx>): FileChanges => {
        try { return new Map(contents(applyOps(cur, []), cur, [])); } catch (e) {
          if (!(e as CodedError).code?.startsWith('E_STORE_')) throw e;
          return new Map();
        }
      };
      /** One write over the base as it is now; BaseMoved, with nothing written, when another process wrote it meanwhile. */
      const attempt = (): ApplyResult => {
        const cur = load();
        verify(cur);
        const next = applyOps(cur, ops);
        const refused = check?.(cur, next) ?? [];
        if (refused.length) throw objectConflictError(refused, cur);
        const changes: FileChanges = new Map();
        const before = cur ? asItIs(cur) : new Map();
        for (const [rel, text] of contents(next, cur, ops)) {
          const path = join(dir, rel);
          const exists = existsSync(path);
          if (exists && text !== null && before.get(rel) === text && !generated.includes(rel)) continue;
          if (text === null ? exists : !(exists && readFileSync(path, 'utf8') === text)) changes.set(rel, text);
        }
        const verifyDocs = (base: FolderBase<Ctx> | null) => {
          if (!docs || !cur || !base) return;
          const refs = [...new Set([...(cur.ctx as WithPages).pages, ...(base.ctx as WithPages).pages].filter(([, p]) => changes.has(p.rel)).map(([id]) => `doc:${id}`))];
          const conflicts = checkExpect(objectVersionsOf(base, refs), Object.fromEntries(objectVersionsOf(cur, refs)));
          if (conflicts.length) throw objectConflictError(conflicts, base);
        };
        writeFilesAtomically(dir, changes, { check: () => {
          const base = load();
          const moved = !isDeepStrictEqual(written(base), written(cur));
          if (!moved && isDeepStrictEqual(base?.docs, cur?.docs)) return; // checked already
          verify(base);
          verifyDocs(base);
          // Another apply wrote objects this one does not touch: the files made from the older base would undo it.
          if (moved) throw new BaseMoved();
        } });
        after?.(next);
        return { version: contentVersion(next), preserved: preserved?.() ?? [], entry: appendedEntry(next, ops) };
      };
      for (let n = 0; n <= RESTARTS; n++) {
        try { return attempt(); } catch (e) { if (!(e instanceof BaseMoved)) throw e; }
      }
      throw storeError('E_STORE_CONFLICT', `a base mudou durante a gravação ${RESTARTS + 1} vezes seguidas (outros applies gravando ao mesmo tempo); nada foi gravado. Rode o apply de novo`, { now: contentVersion(load()) });
    },
  };
  return c;
}
