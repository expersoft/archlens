// Calculates views in worker threads: the layout engine is synchronous and may take minutes, or never end. It cannot be
// interrupted, so a time limit or a cancellation ends the worker, and the next job that needs one creates another.
import { Worker } from 'node:worker_threads';
import { CORE_WORKER_ARGV } from '../../../scripts/lib/index.ts';
import { canonical } from './views.ts';
import { log } from './log.ts';
import type { BuiltView, CodedError, LaidView, MapView, RawModel, SpecInput, View } from '../../../scripts/lib/index.ts';

/** An already resolved view, or the map of one. */
export type DrawableView = View | MapView;
/** What `draw` gives: less than a BuiltView, which knows its model. */
export type DrawnView = Pick<BuiltView, 'data' | 'alertInfo'> & { html: string };
// What crosses to view-worker.ts and back.
export interface ViewRequest { kind: 'view'; baseId: string; version: string | null; raw?: RawModel; spec: SpecInput; force: boolean }
export interface DrawRequest { kind: 'draw'; view: DrawableView; title: string; subtitle?: string }
export interface LayoutRequest { kind: 'layout'; view: DrawableView }
/** Without an answer. */
export interface ForgetMessage { forget: string }
export type JobRequest = ViewRequest | DrawRequest | LayoutRequest;
/** An error as plain data. */
export interface PlainError { name?: string; message: string; code?: string; hint?: string; stack?: string }
export interface MapMessage { map: BuiltView | null; mapError?: PlainError }
export type JobMessage = { id: number } & (MapMessage | { result?: JobResult; error?: PlainError });

/** A request of `view`. */
export interface ViewJob { map: Promise<BuiltView | null>; full: Promise<BuiltView>; release(): void }
export type ViewPool = ReturnType<typeof createViewPool>;
export interface PoolOptions {
  interactive?: number; heavy?: number; timeoutMs?: number; fullTimeoutMs?: number; graceMs?: number; memoryMb?: number;
  workerUrl?: URL; onMapError?: (e: Error) => void;
}
interface Deferred<T> { promise: Promise<T>; resolve: (value: T) => void; reject: (e: unknown) => void }
/** `key`: only a 'view' has one, by which equal requests find it. `waiting`: how many requests still want it. */
interface Job {
  id: number; key?: string; lane: Lane; limitMs: number; data: JobRequest; waiting: number;
  map: Deferred<BuiltView | null>; full: Deferred<JobResult>;
  slot?: Slot; done?: boolean; limit?: NodeJS.Timeout; grace?: NodeJS.Timeout;
}
export type JobResult = BuiltView | DrawnView | LaidView | undefined;
interface Slot { worker: Worker; job: Job | null; versions: Map<string, string | null> }
interface Lane { size: number; slots: Set<Slot>; queue: Job[] }

// The sentences the user reads. The original error, which may name paths of this machine, goes in `cause`, for the log.
const MESSAGES = {
  E_VIEW_TIMEOUT: 'o desenho passou do tempo limite e foi interrompido',
  E_VIEW_MEMORY: 'o desenho passou da memória disponível e foi interrompido',
  E_VIEW_CANCELLED: 'o desenho foi cancelado',
  E_VIEW_CRASH: 'o desenho parou por um erro inesperado; tente de novo',
};
const poolError = (code: keyof typeof MESSAGES, cause?: unknown): CodedError => Object.assign(new Error(MESSAGES[code], cause ? { cause } : undefined), { code });

/** The calculation ran out of stack or memory: the worker that caught this error must not go on. */
export const ranOut = (message: string) => /call stack|allocation failed/i.test(message);

const originalError = ({ name, message, code, stack }: PlainError): CodedError => Object.assign(new Error(message), { name, code, stack });

/** The error of a job as its caller gets it, from what the worker posted: the refusals of the core pass as they are (no code does not match). */
function jobError(e: PlainError): CodedError {
  if (/^E_/.test(e.code!)) return Object.assign(new Error(e.message), { code: e.code, hint: e.hint });
  return poolError(ranOut(e.message) ? 'E_VIEW_MEMORY' : 'E_VIEW_CRASH', originalError(e));
}

const downError = (cause: CodedError) => poolError(cause.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'E_VIEW_MEMORY' : 'E_VIEW_CRASH', cause);

/** Who asked may look at only one of the promises: the rejection of the other is not an unhandled one. */
function deferred<T>(): Deferred<T> {
  const d = {} as Deferred<T>;
  d.promise = new Promise<T>((resolve, reject) => { Object.assign(d, { resolve, reject }); });
  d.promise.catch(() => {});
  return d;
}

/**
 * Three lanes of persistent workers, created when needed, so that none waits for another: `interactive` for what the user is
 * waiting for, `heavy` for `force`, which may take minutes, and one worker for `layout`, used to apply a plan. `timeoutMs` and
 * `fullTimeoutMs` (of `force`) count from the start of the calculation, not from the queue. `memoryMb` limits the JavaScript
 * heap of each worker. `onMapError` gets the original error of a summary map that failed without stopping its drawing.
 */
export function createViewPool({
  interactive = 2, heavy = 1, timeoutMs = 30_000, fullTimeoutMs = 300_000, graceMs = 10_000, memoryMb = 2048,
  workerUrl = new URL('./view-worker.ts', import.meta.url), onMapError = (e: Error) => log.error('archlens: o mapa resumido falhou:', { error: e }),
}: PoolOptions = {}) {
  const lane = (size: number): Lane => ({ size, slots: new Set(), queue: [] });
  const lanes = { interactive: lane(interactive), heavy: lane(heavy), layout: lane(1) };
  const shared = new Map<string, Job>(); // key → the 'view' job queued or running
  const workers = new Set<Worker>(); // every thread still alive, the ones being terminated included
  let lastId = 0, closed = false;

  /** Ends a job once: from here on nothing about it arrives, and its slot is free. */
  function finish(job: Job, error?: Error, result?: JobResult) {
    job.done = true;
    clearTimeout(job.limit);
    clearTimeout(job.grace);
    if (shared.get(job.key!) === job) shared.delete(job.key!);
    if (job.slot) job.slot.job = null;
    if (error) { job.map.reject(error); job.full.reject(error); } else { job.map.resolve(null); job.full.resolve(result); }
  }

  /** Ends a job that did not end by itself, together with its worker if it has already started. */
  function stop(job: Job, error: Error) {
    const { slot, lane: { slots, queue } } = job;
    finish(job, error);
    if (slot) {
      slots.delete(slot);
      void slot.worker.terminate();
    } else queue.splice(queue.indexOf(job), 1);
    pump(job.lane);
  }

  function onMessage(slot: Slot, m: JobMessage) {
    const { job } = slot;
    if (job?.id !== m.id) return; // it was stopped with this message on the way
    if ('map' in m) {
      job.map.resolve(m.map);
      if (m.mapError) onMapError(originalError(m.mapError));
      return;
    }
    const error = m.error && jobError(m.error);
    // an overflow or an unexpected error may leave the layout engine half way: its worker is not used again
    if (error?.cause) { stop(job, error); return; }
    finish(job, error, m.result);
    pump(job.lane);
  }

  /** The thread ended on its own, working or idle. */
  function onDown(into: Lane, slot: Slot, cause: Error) {
    if (!into.slots.delete(slot)) return;
    if (slot.job) finish(slot.job, downError(cause));
    pump(into);
  }

  function spawn(into: Lane) {
    const worker = new Worker(workerUrl, { execArgv: CORE_WORKER_ARGV, resourceLimits: { maxOldGenerationSizeMb: memoryMb } });
    const slot: Slot = { worker, job: null, versions: new Map() }; // versions: baseId → the one this worker has
    workers.add(worker);
    into.slots.add(slot);
    worker.on('message', m => onMessage(slot, m));
    worker.on('error', e => onDown(into, slot, e instanceof Error ? e : new Error(String(e))));
    worker.on('exit', code => { workers.delete(worker); onDown(into, slot, new Error(`o worker terminou com código ${code}`)); });
    return slot;
  }

  const hasBase = (slot: Slot, { baseId, version }: ViewRequest) => slot.versions.has(baseId) && slot.versions.get(baseId) === version;

  function start(slot: Slot, job: Job) {
    const { baseId, version, raw, ...rest } = job.data as ViewRequest; // in the others these three are undefined, and `rest` is all
    if (job.key === undefined) slot.worker.postMessage({ id: job.id, ...rest });
    else {
      const known = hasBase(slot, job.data as ViewRequest);
      if (!known && !raw) throw new Error(`pedido sem "raw": o worker não tem esta versão da base "${baseId}"`);
      slot.worker.postMessage({ id: job.id, baseId, version, ...(known ? {} : { raw }), ...rest });
      slot.versions.set(baseId, version);
    }
    slot.job = job;
    job.slot = slot;
    job.limit = setTimeout(() => stop(job, poolError('E_VIEW_TIMEOUT')), job.limitMs);
  }

  function pump(on: Lane) {
    while (on.queue.length) {
      const idle = [...on.slots].filter(s => !s.job);
      if (!idle.length && on.slots.size >= on.size) return;
      const job = on.queue.shift()!;
      // creating the thread or sending it the job may throw: that is a failure of this job only
      try { start(idle.find(s => hasBase(s, job.data as ViewRequest)) ?? idle[0] ?? spawn(on), job); } catch (e) { finish(job, poolError('E_VIEW_CRASH', e)); }
    }
  }

  function add(on: Lane, limitMs: number, data: JobRequest, key?: string): Job {
    const job: Job = { id: ++lastId, key, lane: on, limitMs, data, waiting: 0, map: deferred(), full: deferred() };
    if (closed) { finish(job, poolError('E_VIEW_CANCELLED')); return job; }
    if (key !== undefined) shared.set(key, job);
    on.queue.push(job);
    pump(on);
    return job;
  }

  return {
    /** Nobody uses this base for now: its model leaves the workers, which get it again with the next request. */
    forget(baseId: string): void {
      for (const { slots } of Object.values(lanes)) for (const { worker, versions } of slots) if (versions.delete(baseId)) worker.postMessage({ forget: baseId } satisfies ForgetMessage);
    },
    /**
     * Always pass `raw`: only the pool knows whether the worker that gets the job has this version. Equal requests share one
     * calculation, and get the same promises. `map`: the summary map, as soon as it is ready (null when the view is not heavy or the map failed); it
     * stays valid when `full` rejects later. `release()` says this request no longer waits: with nobody waiting, a queued
     * calculation is cancelled and a running one gets `graceMs` for somebody to come back. The promises follow the
     * calculation, not the request: one that ends within the grace period still delivers its result.
     */
    view({ baseId, version, raw, spec, force = false }: Omit<ViewRequest, 'kind' | 'force'> & { force?: boolean }): ViewJob {
      const key = JSON.stringify([baseId, version, !!force, canonical(spec)]);
      const job = shared.get(key)
        ?? add(force ? lanes.heavy : lanes.interactive, force ? fullTimeoutMs : timeoutMs, { kind: 'view', baseId, version, raw, spec, force }, key);
      (job.data as ViewRequest).raw ??= raw;
      clearTimeout(job.grace);
      job.waiting++;
      let held = true;
      return {
        map: job.map.promise,
        full: job.full.promise as Promise<BuiltView>,
        release() {
          if (!held) return;
          held = false;
          if (--job.waiting || job.done) return;
          const cancel = () => stop(job, poolError('E_VIEW_CANCELLED'));
          if (job.slot) job.grace = setTimeout(cancel, graceMs);
          else cancel();
        },
      };
    },
    /** An already resolved view (the preview's), drawn: { html, data, alertInfo }. */
    draw: ({ view, title, subtitle }: Omit<DrawRequest, 'kind'>) => add(lanes.interactive, timeoutMs, { kind: 'draw', view, title, subtitle }).full.promise as Promise<DrawnView>,
    /** An already resolved view, laid out: the `draw` of renderViews. */
    layout: (view: DrawableView) => add(lanes.layout, timeoutMs, { kind: 'layout', view }).full.promise as Promise<LaidView>,
    /** Rejects whoever waits with E_VIEW_CANCELLED; resolves when every thread has ended. */
    async close(): Promise<void> {
      closed = true;
      for (const { slots, queue } of Object.values(lanes)) {
        const jobs = [...[...slots].map(s => s.job).filter(Boolean) as Job[], ...queue.splice(0)];
        slots.clear();
        for (const job of jobs) finish(job, poolError('E_VIEW_CANCELLED'));
      }
      await Promise.all([...workers].map(w => w.terminate()));
    },
  };
}
