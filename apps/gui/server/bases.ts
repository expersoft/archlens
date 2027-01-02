// Registry of the bases the GUI serves: keeps the model of each one. Whoever uses a base has it checked first (freshness.ts), and
// its worker (base-host.ts) reads it again when it changed; nothing happens to a base nobody uses.
import { existsSync, readdirSync } from 'node:fs';
import { c4KindOf, initBase, isUnreachable, probeStore, resolveBase } from '../../../scripts/lib/index.ts';
import { createBaseHost, createWorkerSlots } from './base-host.ts';
import { modelOf } from './base-jobs.ts';
import { createProbes } from './database/probe.ts';
import { connectionOf } from './database/settings.ts';
import { createFreshness } from './freshness.ts';
import { log } from './log.ts';
import { createReach, signatureOf } from './reach.ts';
import { hideMachinePaths } from './redact.ts';
import type { C4Kind, CodedError, Model, ModelElement, RawModel } from '../../../scripts/lib/index.ts';
import type { BaseHost, JobOptions, WorkerSlots } from './base-host.ts';
import type { BaseCopy, BasePlace, BaseUpdate, DatabaseTimes, PlainError, JobName, Jobs, StoreView, WriteJob } from './base-jobs.ts';
import type { BaseEntry, GuiConfig } from './config.ts';
import type { Freshness } from './freshness.ts';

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
/** What the registry keeps of each base. While its store gives nothing that can be shown, there is `error` instead of `ctx`. */
interface Slot {
  entry: BaseEntry; host: BaseHost; fresh: Freshness; loading: boolean; store?: StoreView; ctx?: BaseContext; error?: string;
  /** What `ctx` came from. */
  copy?: BaseCopy;
  /** It left the memory for lack of use: nothing of the above, but the base is all right, and the next use reads it. */
  parked?: boolean;
  /** How many things under way need it in memory, and when it leaves it. */
  held: number; leave?: NodeJS.Timeout;
  /** As `ctx` has it, which may be gone. */
  name?: string;
  /** Since when its store cannot be reached (ISO): `ctx`, if there is one, is the last reading. */
  lost?: string;
  /** The first load (`loading` until it ends), and the end of the line of `building`. */
  first?: Promise<void>; built?: Promise<unknown>;
  /** Who runs the server, and not who looks at the screen, has to know this of the error. */
  admin?: string;
  /** Its database had it: from here on, one that is not there was taken away, and is not made again. */
  met?: boolean;
  /** What the store looked like before the last reading; null: it cannot be told without reading. */
  signature?: string | null;
}
/** `lost`: since when its store cannot be reached (ISO). With `ok`, it is answered from the last reading; without, there is none. */
export type BaseStatus = { id: string; name: string } & (
  | { ok: true; lost?: string; loading?: undefined; error?: undefined }
  | { ok: false; loading: true; lost?: undefined; error?: undefined }
  | { ok: false; lost?: string; loading?: undefined; error?: string });
export type Registry = ReturnType<typeof createBaseRegistry>;
export interface RegistryOptions {
  /** How old the last check of a base may be when somebody uses it: a local one, and a remote one (gbrain). */
  checkMs?: number; remoteCheckMs?: number;
  /** How long who uses a local base waits for its check; a remote one is not waited for. */
  waitMs?: number;
  /** When a base that could not be read is tried again, by itself: at first, and at most. */
  retryMs?: number; retryMaxMs?: number;
  /** How long a base nobody uses stays in memory. */
  parkMs?: number;
  /** See createBaseHost; the bases of a registry share the slots. */
  idleMs?: number; worker?: URL; slots?: WorkerSlots;
  reach?: (path: string) => Promise<void>;
  /** Of the connections to a database. */
  times?: DatabaseTimes;
}

/** 404, and nothing else: who may not open a base is told the same. */
export const unknownBase = (id: string) => Object.assign(new Error(`base desconhecida: ${id}`), { code: 'E_GUI_BASE', status: 404 });
const guiError = (message: string) => Object.assign(new Error(message), { code: 'E_GUI_BASE' });
export const LOST = 'Sem contato com a base; ela abre sozinha quando o contato voltar';
export const LOST_WRITE = 'Sem contato com a base; nada foi gravado';
/** `since` goes as it is: only who reads it knows its own time zone. */
const lostError = (slot: Slot, message: string) => Object.assign(new Error(message), { code: 'E_GUI_UNREACHABLE', status: 503, extra: { since: slot.lost } });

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

type Failure = Pick<PlainError, 'code' | 'message' | 'admin' | 'sqlstate'>;
// Shown in the GUI (GET /api/bases): which file, never where the server keeps it.
const describe = (e: Pick<CodedError, 'code' | 'message'>) => hideMachinePaths(e.code && !e.message.startsWith(`${e.code}: `) ? `${e.code}: ${e.message}` : e.message);

/** Makes the base of an entry that asks for it, where there is nothing: a folder with anything in it is never touched. */
function createMissing({ id, name, path, create }: BaseEntry): void {
  if (!create || path === undefined) return;
  try {
    if (!existsSync(path) || !readdirSync(path).length) initBase(path, { name: name ?? id, store: { kind: create } });
  } catch (e) { log.error(`archlens: não consegui criar a base "${id}":`, { error: e, base: id }); }
}

/** Until a reading ends, the model in memory goes on answering. */
export function createBaseRegistry(config: Pick<GuiConfig, 'bases' | 'databases' | 'env'>, {
  checkMs = 2000, remoteCheckMs = 30_000, waitMs = 1000, retryMs = 5000, retryMaxMs = 300_000, parkMs = 1_800_000, idleMs, worker, slots: places = createWorkerSlots(), reach = createReach(), times,
}: RegistryOptions = {}) {
  const slots = new Map<string, Slot>(); // by id
  const onPark: ((id: string) => void)[] = [];
  let closed = false;
  const connection = (database: string) => connectionOf(config.databases!, database, config.env ?? {});
  const { findMs: _, ...probing } = times ?? {};
  const probes = createProbes(connection, probing);
  const placeOf = ({ path, at }: BaseEntry): BasePlace => (at ? { at, connection: connection(at.database), ...(times ? { times } : {}) } : { path });

  const slotOf = (id: string): Slot => {
    const slot = slots.get(id);
    if (!slot) throw unknownBase(id);
    return slot;
  };
  const contextOf = (slot: Slot): BaseContext => {
    if (!slot.ctx && slot.lost) throw lostError(slot, LOST);
    if (!slot.ctx) throw guiError(slot.loading || slot.parked ? `base "${slot.entry.id}" ainda carregando` : `base "${slot.entry.id}" com erro: ${slot.error}`);
    return slot.ctx;
  };
  /** The base for somebody who uses it: once its first load ended, and checked if it is time to. */
  const context = async (id: string): Promise<BaseContext> => {
    const slot = slotOf(id);
    await slot.first;
    stay(slot);
    await slot.fresh.use({ whole: slot.parked });
    return contextOf(slot);
  };
  /** Somebody uses the base: the time it stays in memory starts again. Without contact it does not leave, as it could not come back. */
  function stay(slot: Slot): void {
    clearTimeout(slot.leave);
    if (closed) return;
    slot.leave = setTimeout(() => {
      if (!slot.ctx) return;
      if (slot.held || slot.lost || !slot.host.rest()) { stay(slot); return; }
      slot.ctx = slot.copy = slot.signature = undefined;
      slot.parked = true;
      for (const fn of onPark) fn(slot.entry.id);
    }, parkMs);
    slot.leave.unref();
  }
  /** Keeps the base in memory until what it returns is called. */
  function hold(slot: Slot): () => void {
    slot.held++;
    return () => { slot.held--; stay(slot); };
  }
  /** Only the code: the message may quote what the base holds. */
  const codeOf = (e: string | undefined) => /^E\w+/.exec(e ?? '')?.[0] ?? 'erro';
  const tell = ({ entry: { id, at }, error, lost, admin }: Slot, what: string) => {
    if (!lost) log.error(`archlens: a base "${id}" ${what} (${codeOf(error)}); ela volta sozinha quando puder ser aberta, e até lá não é copiada. ${admin ?? (at ? '"archlens db check" diz o que há' : '"archlens validate" diz o que há')}`, { base: id });
  };
  /** No contact: what was read stays, and it is said once, until it is back. */
  const lose = (slot: Slot, { code, message, sqlstate }: Failure) => {
    if (!slot.ctx) { slot.error = LOST; slot.parked = false; }
    if (slot.lost) return;
    slot.lost = new Date().toISOString();
    slot.fresh.failed();
    if (!closed) log.error(`archlens: sem contato com a base "${slot.entry.id}" (${sqlstate ?? code ?? codeOf(message)}); ${slot.ctx ? 'ela responde pela última leitura, sem gravar, e' : 'ela'} volta sozinha quando o contato voltar. Uma ${slot.entry.at ? 'senha' : 'chave'} vencida ou um endereço errado aparecem assim também: "archlens ${slot.entry.at ? 'db check' : 'validate'}" diz o motivo`, { base: slot.entry.id });
  };
  const back = (slot: Slot) => {
    if (slot.error || slot.lost) log.info(`a base "${slot.entry.id}" voltou`, { base: slot.entry.id });
    slot.error = slot.lost = slot.admin = undefined;
  };
  /** Every failure of a base comes here: either its store was not reached, or what it answered does not serve. */
  const fail = (slot: Slot, e: Failure) => {
    if (isUnreachable(e)) { lose(slot, e); return; }
    const before = slot.error && !slot.lost;
    slot.lost = undefined;
    slot.parked = false;
    slot.ctx = slot.copy = undefined;
    slot.error = describe(e);
    slot.admin = e.admin;
    slot.fresh.failed();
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
      slot.name = slot.ctx.name;
      if (slot.parked || !slot.leave) stay(slot);
      slot.parked = false;
      back(slot);
    } catch (e) { fail(slot, e as CodedError); }
  }
  for (const entry of config.bases) {
    createMissing(entry);
    const slot: Slot = {
      entry, loading: true, held: 0,
      host: createBaseHost({ id: entry.id, place: placeOf(entry) }, { onBase: u => onBase(slot, u), copy: () => slot.copy, worker, idleMs, slots: places }),
      fresh: createFreshness({
        check: () => check(slot), waitMs, retryMs, retryMaxMs,
        intervalMs: () => (slot.store?.remote ? remoteCheckMs : checkMs),
        waits: () => !slot.ctx || (!slot.store?.remote && !slot.lost), // without a copy there is nothing to answer with
        failing: () => !!slot.error || !!slot.lost,
      }),
    };
    slots.set(entry.id, slot);
  }

  /** Where the files of the base are, before its worker has told. */
  const folderOf = (slot: Slot): string => {
    if (slot.store) return slot.store.locator.path;
    try { return resolveBase(slot.entry.path).path; } catch { return slot.entry.path!; }
  };
  /** What the store of the base looks like, out of its line; null: only reading tells. */
  async function lookAt(slot: Slot): Promise<string | null> {
    const { at, create, name, id } = slot.entry;
    if (at) {
      try {
        let stamp = await probes.stamp(at);
        if (stamp === null && create && !slot.met) {
          await probes.create(at, name ?? id);
          stamp = await probes.stamp(at);
        }
        slot.met ||= stamp !== null;
        return stamp;
      } catch (e) {
        if (isUnreachable(e)) throw e;
        return null; // as below
      }
    }
    await reach(slot.entry.path!);
    if (slot.store?.mcp) return null;
    const folder = folderOf(slot);
    try { return await probeStore(folder) ?? await signatureOf(folder); } catch (e) {
      if (isUnreachable(e)) throw e;
      return null; // what is wrong with it is for the reading to say
    }
  }
  async function check(slot: Slot): Promise<void> {
    try {
      // Taken before the read, so that what changes during it is seen in the next check, and out of the line of the base: a
      // write under way keeps nobody waiting. If it crosses a write of the GUI, the base is only read once more.
      const signature = await lookAt(slot);
      if (slot.ctx && (closed || (signature !== null && signature === (slot.entry.at ? slot.ctx.stamp : slot.signature)))) { if (slot.lost) back(slot); return; }
      await slot.host.run('refresh', null);
      slot.signature = signature;
      if (slot.ctx && slot.lost) back(slot); // the same base as before: the worker had nothing to send
    } catch (e) { fail(slot, e as CodedError); }
  }
  const refresh = () => Promise.all([...slots.values()].map(s => s.fresh.check())).then(() => {});
  for (const slot of slots.values()) slot.first = slot.fresh.check().then(() => { slot.loading = false; });
  const ready = Promise.all([...slots.values()].map(s => s.first)).then(() => {
    const all = [...slots.values()];
    if (!closed) for (const s of all) if (s.error && (s.admin || all.some(o => !o.error))) tell(s, 'não abriu'); // none at all: whoever started the server says it, but not what is only for the log
  });

  /** Runs a job of base-jobs.ts in the line of the base; `ctx` is the context the job ran over. */
  async function run<J extends JobName>(id: string, job: J, input: Jobs[J]['input'], opts?: JobOptions): Promise<{ ctx: BaseContext; out: Jobs[J]['output'] }> {
    const slot = slotOf(id);
    await context(id);
    return slot.host.run(job, input, opts).finally(hold(slot)).then(out => ({ ctx: contextOf(slot), out }), e => {
      if (isUnreachable(e)) { lose(slot, e); throw lostError(slot, slot.ctx ? LOST_WRITE : LOST); } // over a copy, only who is about to write goes to the store
      contextOf(slot); // a base that can no longer be read says so in the words of the registry
      throw e;
    });
  }
  /**
   * The same for a job that writes. What it did is told whatever became of the base meanwhile: `store` instead of a
   * context, which a base that cannot be read after the write does not have. Without contact it is refused, once a check
   * made now says the same; and it waits for what a check has to say, as one sent to a disk or a remote that hangs would
   * keep every draft of the base waiting behind it. A remote is always asked first: its last check may be 30 s old.
   */
  async function write<J extends WriteJob>(id: string, job: J, input: Jobs[J]['input'], opts?: JobOptions): Promise<{ store: StoreView; out: Jobs[J]['output'] }> {
    const slot = slotOf(id);
    await context(id);
    await (slot.lost || (slot.store?.remote && !slot.store.mcp) ? slot.fresh.check() : slot.fresh.settled());
    if (slot.lost) throw lostError(slot, LOST_WRITE);
    try {
      const out = await slot.host.run(job, input, opts).finally(hold(slot));
      return { store: slot.store!, out };
    } catch (e) {
      if (isUnreachable(e)) { lose(slot, e as CodedError); throw lostError(slot, LOST_WRITE); } // never after the swap of the files, nor of a push: those have errors of their own
      if ((e as CodedError).code !== 'E_GUI_APPLY_WORKER' && !(e as PlainError).uncertain) contextOf(slot);
      throw e;
    }
  }

  return {
    /** Every base loaded, or with its error; never rejects. */
    ready,
    context, run, write,
    /** Checks all of them now. */
    refresh,
    /** One at a time for each base, out of its line: who writes the diagrams, which take longer than anybody should wait. */
    async building<T>(id: string, fn: () => Promise<T>): Promise<T> {
      const slot = slotOf(id);
      const mine = (slot.built ?? Promise.resolve()).then(fn, fn).finally(hold(slot));
      slot.built = mine;
      return mine;
    },
    /** Reads one base again now (after the GUI wrote it), after any check already under way. */
    async reload(id: string) {
      const slot = slotOf(id);
      await slot.fresh.settled();
      slot.signature = undefined; // reads even if nothing seems to have changed
      await slot.fresh.check();
    },
    /** Since when a base is answered from its last reading, without contact (ISO); undefined: it is not. */
    staleSince(id: string): string | undefined { const s = slots.get(id); return s?.ctx && s.lost; },
    /** Calls `fn` when a base leaves the memory. */
    onPark(fn: (id: string) => void): void { onPark.push(fn); },
    list: (): BaseStatus[] => [...slots.values()].map(({ entry, ctx, name, parked, loading, error, lost }) => {
      if (ctx || parked) return { id: entry.id, name: name!, ok: true, ...(lost ? { lost } : {}) };
      return { id: entry.id, name: entry.name ?? (lost ? name : undefined) ?? entry.id, ok: false, ...(loading ? { loading } : { error, ...(lost ? { lost } : {}) }) };
    }),
    /** What is known of the connector of a base, without using it. */
    storeOf: (id: string): StoreView | undefined => slotOf(id).store,
    /** The base as it is in memory, for who knows it has loaded: while it has not, throws. Not a use of it. */
    get: (id: string): BaseContext => contextOf(slotOf(id)),
    async close(): Promise<void> {
      closed = true;
      for (const s of slots.values()) { s.fresh.close(); clearTimeout(s.leave); }
      await Promise.all([...slots.values()].map(s => s.host.close()).concat(probes.close()));
    },
  };
}
