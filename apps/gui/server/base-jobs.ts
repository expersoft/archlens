// What runs in the worker of one base (see base-host.ts): the connector, the base as last read, and the table of jobs. The
// thread that answers requests has no connector: it sends a job, one at a time, and gets the result, together with the base
// when that is not the one it already has.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { baseVersions, isUnreachable, MANIFEST, normalizeModel, objectVersionsOf, openStore, readJson, resolveBase, storeError } from '../../../scripts/lib/index.ts';
import { planJobs, writeJobs } from './plan/jobs.ts';
import type { MessagePort } from 'node:worker_threads';
import type { CodedError, Docs, Locator, Model, OpenedStore, RawModel, StoredSnapshot, StoreInfo, Versioning } from '../../../scripts/lib/index.ts';
import type { DatabaseOptions } from './database/connect.ts';
import type { Connection, DatabaseRef } from './database/settings.ts';
import type { JobStep, PlanJobs, WriteJobs } from './plan/jobs.ts';

/** What the thread that answers knows of the connector: data, no method at all. `remote`: it goes to a remote on every read;
 * `mcp`: a gbrain only the agent can write (planning is off). */
export interface StoreView { kind: string; locator: Locator; supportsDocs: boolean; versioning: Versioning; remote: boolean; mcp: boolean }
/** An error as plain data, with what the routes answer (`status`, `extra`); `unreachable`: the store could not be reached; `uncertain`: nobody knows whether a write went in; `admin` and `sqlstate`: of a database, for the log; `stack`: only of an unexpected one, for the log. */
export interface PlainError { message: string; code?: string; unreachable?: true; uncertain?: true; admin?: string; sqlstate?: string; status?: number; extra?: object; stack?: string }
/** The base as last read, whole: what the thread that answers keeps, and what a worker that opens starts from. `settings`: the "store" of the manifest. */
export interface BaseCopy { store: StoreView; settings?: string; snapshot: StoredSnapshot | null }
/** The base as the worker has it, sent when it is not the one the thread got before; with an `unreachable` error, the worker still has the one it had. */
export type BaseUpdate = (BaseCopy & { error?: undefined }) | { store?: StoreView; error: PlainError };

/** Each job: what goes in and what comes out. */
export interface Jobs extends PlanJobs, WriteJobs {
  /** Reads the base again if it changed. */
  refresh: { input: null; output: null };
  /** The documentation, as in the base last read. */
  docs: { input: null; output: Docs };
}
export type JobName = keyof Jobs;
export type WriteJob = keyof WriteJobs;
/** Where a base is: in a folder, or in a database (`times`: other than the usual, for the tests). */
export type BasePlace = { path: string } | { at: DatabaseRef; connection: Connection; times?: DatabaseTimes };
export type DatabaseTimes = DatabaseOptions & { findMs?: number };
/** `copy`: the base the thread already has, when a worker is opened again. */
export interface WorkerData { id: string; place: BasePlace; copy?: BaseCopy }
export interface HostMessage { job: JobName; input: unknown }
/** `started` comes first in every job; a job that ended without it never reached the worker. */
export type WorkerMessage = { started: true } | { step: JobStep } | { base?: BaseUpdate; result: unknown } | { base?: BaseUpdate; error: PlainError };

/** What a job that only calculates gets: the base as last read and what is known of the connector. The type leaves no way to read or write. */
export interface BaseView { id: string; version: string | null; model: Model; snapshot: StoredSnapshot; store: StoreInfo }
export type SnapshotJob<J extends JobName> = (base: BaseView, input: Jobs[J]['input']) => Jobs[J]['output'];
/** What a job that uses the connector gets; only these depend on where it lives. */
export interface BaseAccess {
  /** The one the manifest names now. */
  store(): OpenedStore;
  /** The base as last read, reading it only if it never was. */
  view(): Promise<BaseView>;
  /** The base as it is now. */
  refresh(): Promise<BaseView>;
}
export type ConnectorJob<J extends JobName> = (base: BaseAccess, input: Jobs[J]['input'], onStep: (step: JobStep) => void) => Promise<Jobs[J]['output']>;

const baseError = (message: string) => Object.assign(new Error(message), { code: 'E_GUI_BASE' });

/** The model the GUI uses of a base, or why it cannot show it. */
export function modelOf(raw: RawModel | null | undefined): Model {
  if (!raw) throw baseError('a base está vazia ou não existe');
  const model = normalizeModel(raw);
  const fmt = (model.issues ?? []).find(i => i.code === 'E_STORE_FORMAT');
  if (fmt) throw Object.assign(new Error(fmt.message), { code: 'E_STORE_FORMAT' });
  return model;
}

const plainError = (e: unknown): PlainError => {
  const { message, code, status, extra, stack, uncertain, admin, sqlstate } = e as CodedError & Partial<PlainError>;
  return { message: message ?? String(e), code, status, extra, ...(isUnreachable(e) ? { unreachable: true } : {}), ...(uncertain ? { uncertain } : {}), ...(admin ? { admin } : {}), ...(sqlstate ? { sqlstate } : {}), ...(code || status ? {} : { stack }) };
};

/** A base its database says it does not have. */
const notThere = ({ database, base }: DatabaseRef) => {
  const message = `a base "${base}" não existe no banco "${database}"`;
  return storeError('E_STORE_NOT_FOUND', message, { admin: `${message.slice(2)}; crie com "create": true ou traga com "archlens store copy"` });
};

const connectorJobs: { [J in JobName]?: ConnectorJob<J> } = {
  // only that the base was read: whether it can be shown is for who builds the context to say
  refresh: async base => { await base.refresh().catch(e => { if (!isUnusable(e)) throw e; }); return null; },
  ...writeJobs,
};
const snapshotJobs: { [J in JobName]?: SnapshotJob<J> } = {
  docs: base => base.snapshot.docs ?? {},
  ...planJobs,
};

/** The refusals of modelOf: the base was read, and is sent as it is. */
const unusable = new WeakSet<object>();
const isUnusable = (e: unknown) => unusable.has(e as object);

/** Answers the jobs that come through `port` about the base in `data.place`; `connector`: of one in a database, the same until the end. */
export function serveBase(port: MessagePort, { id, place, copy }: WorkerData, { open = openStore, connector }: { open?: (locator: Locator) => OpenedStore; connector?: OpenedStore } = {}): void {
  let locator: Locator | undefined;
  let store: OpenedStore | undefined;
  let settings = copy?.settings;
  let snapshot: StoredSnapshot | null | undefined = copy?.snapshot; // undefined: not read yet
  let model: Model | undefined;
  let sent = copy && { stamp: copy.snapshot?.stamp ?? null, settings };
  let update: BaseUpdate | undefined; // of the job under way

  const describeStore = (s: OpenedStore): StoreView => ({ kind: s.kind, locator: s.locator, supportsDocs: s.supportsDocs, versioning: s.versioning, remote: s.kind === 'gbrain', mcp: !!s.remote });
  /** The "store" the manifest names now: with another one, the same content needs another connector, or a plan would be written to the old place. */
  const settingsNow = (at: Locator) => {
    const manifest = join(at.path, MANIFEST);
    return existsSync(manifest) ? JSON.stringify((readJson(manifest) as { store?: unknown }).store) : undefined;
  };
  const connect = () => {
    if ('path' in place) locator ??= resolveBase(place.path);
    const now = 'path' in place ? settingsNow(locator!) : JSON.stringify(place.at);
    if (store && now === settings) return store;
    store = connector ?? open(locator!);
    if (now !== settings) [settings, snapshot, model] = [now, undefined, undefined];
    return store;
  };
  /** What a job that only calculates knows of the connector: from the copy until something has to open it, which may be out of reach. */
  const info = (): StoreInfo => {
    if (store) return store;
    const { locator: at, supportsDocs, versioning } = copy!.store;
    return { locator: at, supportsDocs, objectVersions: (refs, s) => (versioning === 'object' ? objectVersionsOf(s, refs) : baseVersions(refs, s)) };
  };

  async function readBase(): Promise<void> {
    try {
      const from = connect();
      if (snapshot === undefined) snapshot = await from.read();
      else {
        const change = await from.readIfChanged(snapshot?.stamp ?? null);
        if (change.changed) [snapshot, model] = [change.snapshot, undefined];
      }
      if (!snapshot && 'at' in place) throw notThere(place.at); // a folder that is empty is another matter: it is shown as such
      const stamp = snapshot?.stamp ?? null;
      if (!sent || stamp !== sent.stamp || settings !== sent.settings) {
        update = { store: describeStore(from), settings, snapshot };
        sent = { stamp, settings };
      }
    } catch (e) {
      const error = plainError(e);
      update = { store: store && describeStore(store), error };
      if (!error.unreachable) [store, snapshot, model, sent] = [undefined, undefined, undefined, undefined]; // the next job starts over
      throw e;
    }
  }
  const view = (): BaseView => {
    try { model ??= modelOf(snapshot?.raw); } catch (e) { unusable.add(e as object); throw e; }
    return { id, version: snapshot!.version, model, snapshot: snapshot!, store: info() };
  };
  const access: BaseAccess = {
    store: connect,
    async view() { if (snapshot === undefined) await readBase(); return view(); },
    async refresh() { await readBase(); return view(); },
  };

  async function answer({ job, input }: HostMessage): Promise<unknown> {
    const io = connectorJobs[job] as ConnectorJob<JobName> | undefined;
    if (io) return io(access, input as never, step => port.postMessage({ step } satisfies WorkerMessage));
    return (snapshotJobs[job] as SnapshotJob<JobName>)(await access.view(), input as never);
  }
  port.on('message', async (m: HostMessage) => {
    port.postMessage({ started: true } satisfies WorkerMessage);
    update = undefined;
    let reply: { result: unknown } | { error: PlainError };
    try { reply = { result: await answer(m) }; } catch (e) { reply = { error: plainError(e) }; }
    port.postMessage({ ...(update ? { base: update } : {}), ...reply } satisfies WorkerMessage);
  });
}
