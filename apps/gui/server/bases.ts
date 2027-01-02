// Registry of the bases the GUI serves: keeps the model of each one, and has its worker (base-host.ts) read it again when the store changes.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { c4KindOf, initBase, resolveBase } from '../../../scripts/lib/index.ts';
import { createBaseHost, createWorkerSlots } from './base-host.ts';
import { modelOf } from './base-jobs.ts';
import { log } from './log.ts';
import { hideMachinePaths } from './redact.ts';
import type { C4Kind, CodedError, Model, ModelElement, RawModel } from '../../../scripts/lib/index.ts';
import type { BaseHost, JobOptions, WorkerSlots } from './base-host.ts';
import type { BaseCopy, BaseUpdate, JobName, Jobs, StoreView, WriteJob } from './base-jobs.ts';
import type { BaseEntry, GuiConfig } from './config.ts';

/** The C4 kind of an element (null: none), and the id of the system it belongs to. */
interface NavHelpers { kind(el: ModelElement | null | undefined): C4Kind | null; systemOf(id: string): string | null }
type NoMethods<T> = { [K in keyof T]: T[K] extends (...args: never[]) => unknown ? never : T[K] };
/** `T` as it is; does not compile when it has a method. */
type DataOnly<T extends NoMethods<T>> = T;
/** One snapshot of a base, as the routes use it. `store` only describes the connector, which is in the worker. */
export interface BaseContext extends NavHelpers {
  id: string; name: string; store: DataOnly<StoreView>; raw: RawModel; model: Model; version: string | null;
  /** Changes with anything of the base, the documentation included, which `version` leaves out. */
  stamp: string | null;
  /** The documentation of a node, of this same reading. */
  readDoc(id: string): Promise<string | null>;
  /** What a job of the worker gives, for who has only the context; see `run` of the registry. */
  run<J extends JobName>(job: J, input: Jobs[J]['input']): Promise<Jobs[J]['output']>;
}
/** What the registry keeps of each base. While it cannot be read, there is `error` instead of `ctx`. */
interface Slot {
  entry: BaseEntry; host: BaseHost; loading: boolean; store?: StoreView; ctx?: BaseContext; error?: string;
  /** What `ctx` came from. */
  copy?: BaseCopy;
  /** The first load (`loading` until it ends), the check under way, and the end of the line of `building`. */
  first?: Promise<void>; busy?: Promise<void> | null; built?: Promise<unknown>;
  signature?: string | null;
}
export type BaseStatus = { id: string; name: string } & (
  | { ok: true; loading?: undefined; error?: undefined }
  | { ok: false; loading: true; error?: undefined }
  | { ok: false; loading?: undefined; error?: string });
export type Registry = ReturnType<typeof createBaseRegistry>;
export interface RegistryOptions { pollMs?: number; remotePollMs?: number; idleMs?: number; worker?: URL; slots?: WorkerSlots }

/** 404, and nothing else: who may not open a base is told the same. */
export const unknownBase = (id: string) => Object.assign(new Error(`base desconhecida: ${id}`), { code: 'E_GUI_BASE', status: 404 });
const guiError = (message: string) => Object.assign(new Error(message), { code: 'E_GUI_BASE' });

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

// Shown in the GUI (GET /api/bases): which file, never where the server keeps it.
const describe = (e: Pick<CodedError, 'code' | 'message'>) => hideMachinePaths(`${e.code ? `${e.code}: ` : ''}${e.message}`);

/** Makes the base of an entry that asks for it, where there is nothing: a folder with anything in it is never touched. */
function createMissing({ id, name, path, create }: BaseEntry): void {
  if (!create) return;
  try {
    if (!existsSync(path) || !readdirSync(path).length) initBase(path, { name: name ?? id, store: { kind: create } });
  } catch (e) { log.error(`archlens: não consegui criar a base "${id}":`, { error: e, base: id }); }
}

/**
 * `pollMs`: how often the files of a local base (json, markdown) are checked; it is read again only when they changed.
 * `remotePollMs`: how often a remote one (gbrain git) is read. Until a read ends, the model in memory goes on answering.
 * `idleMs`, `worker` and `slots`: see createBaseHost; the bases of a registry share the slots.
 */
export function createBaseRegistry(config: Pick<GuiConfig, 'bases'>, { pollMs = 5000, remotePollMs = 30000, idleMs, worker, slots: places = createWorkerSlots() }: RegistryOptions = {}) {
  const slots = new Map<string, Slot>(); // by id
  let closed = false;

  const slotOf = (id: string): Slot => {
    const slot = slots.get(id);
    if (!slot) throw unknownBase(id);
    return slot;
  };
  const contextOf = (slot: Slot): BaseContext => {
    if (!slot.ctx) throw guiError(slot.loading ? `base "${slot.entry.id}" ainda carregando` : `base "${slot.entry.id}" com erro: ${slot.error}`);
    return slot.ctx;
  };
  /** The base as it is now, once its first load ended. */
  const context = async (id: string): Promise<BaseContext> => {
    const slot = slotOf(id);
    await slot.first;
    return contextOf(slot);
  };
  /** Only the code: the message may quote what the base holds. */
  const tell = ({ entry: { id }, error }: Slot, what: string) => {
    log.error(`archlens: a base "${id}" ${what} (${/^E\w+/.exec(error!)?.[0] ?? 'erro'}); ela volta sozinha quando puder ser aberta, e até lá não é copiada. "archlens validate" diz o que há`, { base: id });
  };
  const fail = (slot: Slot, e: Pick<CodedError, 'code' | 'message'>) => {
    const before = slot.error;
    slot.ctx = slot.copy = undefined;
    slot.error = describe(e);
    if (!slot.loading && !before && !closed) tell(slot, 'saiu do ar');
  };

  /** The base as its worker read it: from here on, the one every route uses. */
  function onBase(slot: Slot, update: BaseUpdate): void {
    slot.store = update.store ?? slot.store;
    if (update.error) { fail(slot, update.error); return; }
    const { entry } = slot;
    const { snapshot } = update;
    try {
      const model = modelOf(snapshot?.raw);
      const { raw, version, stamp, docs } = snapshot!;
      slot.ctx = {
        id: entry.id, name: entry.name ?? model.name ?? entry.id, store: update.store, raw, model, version, stamp, ...navHelpers(model),
        run: async (job, input) => (await run(entry.id, job, input)).out,
        readDoc: async id => (docs && Object.hasOwn(docs, id) ? docs[id] : null),
      };
      slot.copy = update;
      if (slot.error) log.info(`a base "${entry.id}" voltou`, { base: entry.id });
      slot.error = undefined;
    } catch (e) { fail(slot, e as CodedError); }
  }
  for (const entry of config.bases) {
    createMissing(entry);
    const slot: Slot = {
      entry, loading: true,
      host: createBaseHost(entry, { onBase: u => onBase(slot, u), copy: () => slot.copy, worker, idleMs, slots: places }),
    };
    slots.set(entry.id, slot);
  }

  /** Where the files of the base are, before its worker has told. */
  const folderOf = (slot: Slot): string => {
    if (slot.store) return slot.store.locator.path;
    try { return resolveBase(slot.entry.path).path; } catch { return slot.entry.path; }
  };
  const check = async (slot: Slot) => {
    // Taken before the read, so that what changes during it is seen in the next cycle, and out of the line of the base: a
    // long walk keeps nobody waiting. If it crosses a write of the GUI, the base is only read once more.
    const signature = slot.store?.remote ? null : await signatureOf(folderOf(slot));
    if (slot.ctx && (closed || (signature !== null && signature === slot.signature))) return;
    await slot.host.run('refresh', null);
    slot.signature = signature;
  };
  const refreshSlot = (slot: Slot) => (slot.busy ??= check(slot)
    .catch(e => fail(slot, e))
    .finally(() => { slot.busy = null; }));
  const refresh = (pick: (slot: Slot) => boolean = () => true) => Promise.all([...slots.values()].filter(pick).map(refreshSlot)).then(() => {});
  for (const slot of slots.values()) slot.first = refreshSlot(slot).then(() => { slot.loading = false; });
  const ready = Promise.all([...slots.values()].map(s => s.first)).then(() => {
    const all = [...slots.values()];
    if (!closed && all.some(s => !s.error)) for (const s of all) if (s.error) tell(s, 'não abriu'); // none at all: whoever started the server says it
  });

  /** Runs a job of base-jobs.ts in the line of the base; `ctx` is the context the job ran over. */
  async function run<J extends JobName>(id: string, job: J, input: Jobs[J]['input'], opts?: JobOptions): Promise<{ ctx: BaseContext; out: Jobs[J]['output'] }> {
    const slot = slotOf(id);
    await context(id);
    return slot.host.run(job, input, opts).then(out => ({ ctx: contextOf(slot), out }), e => {
      contextOf(slot); // a base that can no longer be read says so in the words of the registry
      throw e;
    });
  }
  /**
   * The same for a job that writes. What it did is told whatever became of the base meanwhile: `store` instead of a
   * context, which a base that cannot be read after the write does not have.
   */
  async function write<J extends WriteJob>(id: string, job: J, input: Jobs[J]['input'], opts?: JobOptions): Promise<{ store: StoreView; out: Jobs[J]['output'] }> {
    const slot = slotOf(id);
    await context(id);
    try {
      const out = await slot.host.run(job, input, opts);
      return { store: slot.store!, out };
    } catch (e) {
      if ((e as CodedError).code !== 'E_GUI_APPLY_WORKER') contextOf(slot);
      throw e;
    }
  }

  const timers = [
    setInterval(() => { void refresh(s => !s.store?.remote); }, pollMs),
    setInterval(() => { void refresh(s => !!s.store?.remote); }, remotePollMs),
  ];
  for (const t of timers) t.unref();

  return {
    /** Every base loaded, or with its error; never rejects. */
    ready,
    context, run, write,
    refresh: () => refresh(),
    /** One at a time for each base, out of its line: who writes the diagrams, which take longer than anybody should wait. */
    async building<T>(id: string, fn: () => Promise<T>): Promise<T> {
      const slot = slotOf(id);
      const mine = (slot.built ?? Promise.resolve()).then(fn, fn);
      slot.built = mine;
      return mine;
    },
    /** Reads one base again now (after the GUI wrote it), after any check already under way. */
    async reload(id: string) {
      const slot = slotOf(id);
      await slot.busy;
      slot.signature = undefined; // reads even if nothing seems to have changed
      await refreshSlot(slot);
    },
    list: (): BaseStatus[] => [...slots.values()].map(({ entry, ctx, loading, error }) => {
      if (ctx) return { id: entry.id, name: ctx.name, ok: true };
      return { id: entry.id, name: entry.name ?? entry.id, ok: false, ...(loading ? { loading } : { error }) };
    }),
    /** The same as `context`, for who knows the base has loaded: while it has not, throws. */
    get: (id: string): BaseContext => contextOf(slotOf(id)),
    async close(): Promise<void> {
      closed = true;
      for (const t of timers) clearInterval(t);
      await Promise.all([...slots.values()].map(s => s.host.close()));
    },
  };
}
