// Registry of the bases the GUI serves: loads each one, keeps its model, and reloads it when the store version changes.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { Worker } from 'node:worker_threads';
import {
  openStore, resolveBase, MANIFEST, readJson, contentVersion, subgraphOf, normalizeModel, c4KindOf,
  CORE_WORKER_ARGV,
} from '../../../scripts/lib/index.ts';
import { hideMachinePaths } from './redact.ts';
import type { C4Kind, CodedError, Connector, Locator, Model, ModelElement, OpenedStore, RawModel } from '../../../scripts/lib/index.ts';
import type { BaseEntry, GuiConfig } from './config.ts';

/** The C4 kind of an element (null: none), and the id of the system it belongs to. */
interface NavHelpers { kind(el: ModelElement | null | undefined): C4Kind | null; systemOf(id: string): string | null }
/** One snapshot of a base, as the routes use it (see contextOf). */
export interface BaseContext extends NavHelpers {
  id: string; name: string; store: OpenedStore; raw: RawModel; model: Model; version: string | null;
  snapshot: Pick<Connector, 'read' | 'readSubgraph' | 'history' | 'readDoc'>;
  readDoc(id: string): Promise<string | null>;
  readDocInTurn(id: string): Promise<string | null>;
}
/** What the registry keeps of each base. While it cannot be read, there is `error` instead of `ctx`. */
interface Slot {
  entry: BaseEntry; remote: boolean; store?: OpenedStore; ctx?: BaseContext; error?: string;
  /** The read under way, and the end of the queue of the base (see inTurn). */
  busy?: Promise<void> | null; turn?: Promise<unknown>;
  settings?: string; signature?: string | null;
}
type OpenSlot = Slot & { store: OpenedStore };
export type BaseStatus = { id: string; name: string; ok: true; error?: undefined } | { id: string; name: string; ok: false; error?: string };
export type Registry = ReturnType<typeof createBaseRegistry>;

/** What bases-worker.ts gets: with `doc`, it reads the documentation of that node instead of the base. */
export interface ReadJob { locator: Locator; known?: string | null; doc?: string }
/** What it posts. `raw` is missing when the version is the `known` one. */
export interface ReadBase { version: string | null; raw?: RawModel | null; error?: undefined }
export interface ReadDoc { text: string | null; error?: undefined }
export interface ReadFailure { error: { message: string; code?: string } }

const guiError = (message: string) => Object.assign(new Error(message), { code: 'E_GUI_BASE' });

/** A connector that goes to a remote on every read (gbrain git: one `git fetch` each), run synchronously. */
const isRemote = (store: Connector) => store.kind === 'gbrain';

/** The C4 kind of an element and the system it belongs to (itself, if it is one), over one model. */
export function navHelpers(model: Model): NavHelpers {
  const kind = (el: ModelElement | null | undefined) => c4KindOf(model, el);
  const systemOf = (id: string) => {
    const seen = new Set<string>();
    let cur = model.elements.get(id);
    while (cur && !seen.has(cur.id)) {
      if (kind(cur) === 'softwareSystem') return cur.id;
      seen.add(cur.id);
      cur = cur.parent ? model.elements.get(cur.parent) : undefined;
    }
    return null;
  };
  return { kind, systemOf };
}

/**
 * The context of one snapshot of the base: `raw`, its `version` and the model the views use. `readDoc(id)` resolves to the
 * current documentation of a node, read with `readRemoteDoc` on a remote connector; that waits for the turn of the base, so
 * who already has it uses `readDocInTurn(id)`.
 */
function contextOf(slot: OpenSlot, raw: RawModel | null | undefined, version: string | null, readRemoteDoc: (id: string) => Promise<string | null>): BaseContext {
  const { entry, store } = slot;
  if (!raw) throw guiError('a base está vazia ou não existe');
  const model = normalizeModel(raw);
  const fmt = (model.issues ?? []).find(i => i.code === 'E_STORE_FORMAT');
  if (fmt) throw Object.assign(new Error(fmt.message), { code: 'E_STORE_FORMAT' });
  const { kind, systemOf } = navHelpers(model);
  // The reads of `query --element` over this snapshot: the card matches the views and never goes back to the connector.
  // The documentation is the exception: it is not in `raw`, so `readDoc` asks the connector for the current text, and on a
  // remote one that runs git on this thread (`ctx.readDoc` does not).
  const snapshot: BaseContext['snapshot'] = { read: () => ({ raw }), readSubgraph: q => subgraphOf(raw, q), history: () => raw.changelog ?? [], readDoc: id => store.readDoc(id) };
  const readDocInTurn = async (id: string) => (isRemote(store) ? readRemoteDoc(id) : snapshot.readDoc(id));
  const readDoc = (id: string) => (isRemote(store) ? inTurn(slot, () => readDocInTurn(id)) : readDocInTurn(id));
  return { id: entry.id, name: entry.name ?? model.name ?? entry.id, store, raw, model, version, kind, systemOf, snapshot, readDoc, readDocInTurn };
}

/** One read of the store: the version is that of the same snapshot. */
function readStore(store: Connector) {
  const snap = store.read();
  if (typeof (snap as { then?: unknown } | null)?.then === 'function') {
    throw Object.assign(new Error('conector assíncrono ainda não suportado pela GUI'), { code: 'E_GUI_BASE' });
  }
  return { raw: snap?.raw ?? null, version: contentVersion(snap) };
}

// Folders people's tools keep inside a base and change all the time: no connector reads from them.
const TOOL_FOLDERS = new Set(['.git', '.obsidian']);

const SLICE_MS = 5;

/**
 * What the files of a local base look like, without reading them: path, times and size of everything under `path` (a folder,
 * or the file of an old base). It covers more than the connector reads, so that no file is missed: too much only costs a
 * read. null when it cannot tell. In slices, giving way to the requests: with thousands of files, an asynchronous `stat` for
 * each keeps this thread busy over ten times longer than the synchronous ones (docs/desempenho/medicao-2.md).
 */
async function signatureOf(path: string): Promise<string | null> {
  const hash = createHash('sha256');
  const pending: { at: string; above: string[] }[] = [{ at: path, above: [] }]; // `above`: the real paths of the folders it is in, for a link that leads back to one
  let since = performance.now();
  try {
    while (pending.length) {
      if (performance.now() - since > SLICE_MS) {
        await nextTurn();
        since = performance.now();
      }
      const { at, above } = pending.pop()!;
      const s = statSync(at, { throwIfNoEntry: false }); // undefined: it went away meanwhile, or is a link to nothing
      hash.update(JSON.stringify(s?.isDirectory() ? [at] : [at, s?.mtimeMs, s?.ctimeMs, s?.size]));
      if (!s?.isDirectory()) continue;
      const real = realpathSync(at);
      if (above.includes(real)) continue;
      const inside = [...above, real];
      for (const name of readdirSync(at)) if (!TOOL_FOLDERS.has(name)) pending.push({ at: join(at, name), above: inside });
    }
  } catch { return null; }
  return hash.digest('hex');
}

/**
 * The connector the manifest names now and its settings (gbrain: mode, repository, branch…): with others, the same content
 * needs a new context, or a plan would be written to the old place.
 */
function connectorOf(locator: Locator) {
  const store = openStore(locator);
  const manifest = join(locator.path, MANIFEST);
  return { store, settings: existsSync(manifest) ? JSON.stringify((readJson(manifest) as { store?: unknown }).store) : undefined };
}

/** A read in a worker thread (see bases-worker.ts): `data` is { locator, known } or { locator, doc }. */
function readOffThread<Answer extends ReadBase | ReadDoc>(data: ReadJob, workers: Set<Worker>): Promise<Answer> {
  return new Promise((done, fail) => {
    const w = new Worker(new URL('./bases-worker.ts', import.meta.url), { workerData: data, execArgv: CORE_WORKER_ARGV });
    workers.add(w);
    w.once('message', (m: Answer | ReadFailure) => (m.error ? fail(Object.assign(new Error(m.error.message), { code: m.error.code })) : done(m)));
    w.once('error', fail);
    w.once('exit', code => { workers.delete(w); if (code) fail(guiError(`a leitura da base parou (código ${code})`)); });
  });
}

/**
 * Runs `fn` once what is queued for this base is done, even if that failed. On gbrain git every read fetches, checks out
 * and cleans the worktree of the tip, where a write puts its files before `git add`: a read in the middle would wipe them.
 * `fn` must not wait on the queue itself (reload, ctx.readDoc), or it waits for its own end.
 */
const inTurn = <T>(slot: Slot, fn: () => T | Promise<T>): Promise<T> => (slot.turn = (slot.turn ?? Promise.resolve()).then(() => fn(), () => fn()));

// Shown in the GUI (GET /api/bases): which file, never where the server keeps it.
const describe = (e: CodedError) => hideMachinePaths(`${e.code ? `${e.code}: ` : ''}${e.message}`);

/**
 * `pollMs`: how often the files of a local base (json, markdown) are checked; it is read again only when they changed.
 * `remotePollMs`: how often a remote one (gbrain git) is read. Both reads run in a worker thread, so that neither a large
 * base nor a `git fetch` stalls the requests; until one ends, the model in memory goes on answering.
 */
export function createBaseRegistry(config: Pick<GuiConfig, 'bases'>, { pollMs = 5000, remotePollMs = 30000 }: { pollMs?: number; remotePollMs?: number } = {}) {
  const slots = new Map<string, Slot>(); // by id
  const workers = new Set<Worker>();
  let closed = false;
  for (const entry of config.bases) slots.set(entry.id, { entry, remote: false });

  const remoteDoc = (slot: Slot) => async (id: string) => (await readOffThread<ReadDoc>({ locator: slot.store!.locator, doc: id }, workers)).text;

  const load = (slot: Slot) => {
    try {
      Object.assign(slot, connectorOf(resolveBase(slot.entry.path)));
      slot.remote = isRemote(slot.store!);
      const { raw, version } = readStore(slot.store!);
      slot.ctx = contextOf(slot as OpenSlot, raw, version, remoteDoc(slot));
      slot.error = undefined;
    } catch (e) { slot.ctx = undefined; slot.error = describe(e as CodedError); }
  };

  // The first load is synchronous (a remote one included), so list()/get() work right after creation.
  for (const slot of slots.values()) load(slot);

  const check = async (slot: Slot) => {
    if (!slot.store) return load(slot);
    const { locator } = slot.store;
    // Taken before the read, so that what changes during it is seen in the next cycle, and out of the turn of the base: a
    // long walk keeps nobody waiting. If it crosses a write of the GUI, the base is only read once more.
    const signature = slot.remote ? null : await signatureOf(locator.path);
    if (slot.ctx && signature !== null && signature === slot.signature) return;
    await inTurn(slot, async () => {
      if (closed) return;
      const { store, settings } = connectorOf(locator);
      const known = settings === slot.settings ? slot.ctx?.version : undefined;
      Object.assign(slot, { store, settings, remote: isRemote(store) });
      const { raw, version } = await readOffThread<ReadBase>({ locator, known }, workers);
      if (!slot.ctx || version !== known) {
        slot.ctx = contextOf(slot as OpenSlot, raw, version, remoteDoc(slot));
        slot.error = undefined;
      }
      slot.signature = signature;
    });
  };
  const refreshSlot = (slot: Slot) => (slot.busy ??= check(slot)
    .catch(e => { slot.ctx = undefined; slot.error = describe(e); })
    .finally(() => { slot.busy = null; }));
  const refresh = (pick: (slot: Slot) => boolean = () => true) => Promise.all([...slots.values()].filter(pick).map(refreshSlot)).then(() => {});

  const timers = [
    setInterval(() => { refresh(s => !s.remote); }, pollMs),
    setInterval(() => { refresh(s => s.remote); }, remotePollMs),
  ];
  for (const t of timers) t.unref();

  return {
    refresh: () => refresh(),
    /** Runs `fn` in the turn of the base (see inTurn): the GUI's writes, and its reads on this thread that a plan depends on. */
    async inTurn<T>(id: string, fn: () => T | Promise<T>): Promise<T> {
      const slot = slots.get(id);
      if (!slot) throw guiError(`base desconhecida: ${id}`);
      return inTurn(slot, fn);
    },
    /** Reads one base again now (after the GUI wrote it), after any read already under way. */
    async reload(id: string) {
      const slot = slots.get(id);
      if (!slot) throw guiError(`base desconhecida: ${id}`);
      await slot.busy;
      slot.signature = undefined; // reads even if nothing seems to have changed
      await refreshSlot(slot);
    },
    list: (): BaseStatus[] => [...slots.values()].map(({ entry, ctx, error }) => (ctx
      ? { id: entry.id, name: ctx.name, ok: true }
      : { id: entry.id, name: entry.name ?? entry.id, ok: false, error })),
    get(id: string): BaseContext {
      const slot = slots.get(id);
      if (!slot) throw guiError(`base desconhecida: ${id}`);
      if (!slot.ctx) throw guiError(`base "${id}" com erro: ${slot.error}`);
      return slot.ctx;
    },
    close() {
      closed = true;
      for (const t of timers) clearInterval(t);
      for (const w of workers) void w.terminate();
    },
  };
}
