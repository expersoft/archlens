// The side of the thread that answers requests: the queue of one base, and the worker that does its jobs (base-jobs.ts). Only
// this file knows where a job runs: a large base takes seconds to read, and a remote connector runs git synchronously, so
// neither may be here. One job at a time, in the order they come; so a crash loses only the one under way.
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import { CORE_WORKER_ARGV } from '../../../scripts/lib/index.ts';
import type { ApplyStep } from '../../../scripts/lib/index.ts';
import type { BaseUpdate, HostMessage, JobName, Jobs, WorkerData, WorkerMessage } from './base-jobs.ts';

export interface JobOptions { onStep?: (step: ApplyStep) => void }
export interface BaseHost {
  run<J extends JobName>(job: J, input: Jobs[J]['input'], opts?: JobOptions): Promise<Jobs[J]['output']>;
  /** Runs `fn` on this thread, in the line of the base. */
  exclusive<T>(fn: () => T | Promise<T>): Promise<T>;
  /** Refuses what is queued and ends the worker. */
  close(): Promise<void>;
}
export interface BaseHostOptions {
  /** Gets the base whenever it is not the one `known` tells of, before the promise of the job settles. */
  onBase(update: BaseUpdate): void; known(): WorkerData['known'];
  worker?: URL; idleMs?: number; slots?: WorkerSlots;
}

/** An open worker, as the slots see it: `evict` ends it, and `left` is called when it has ended. */
interface Seat { evict(): void }

/** A line of who waits for one of `size` places. */
function places(size: number) {
  let used = 0;
  const line: (() => void)[] = [];
  const leave = () => { const next = line.shift(); if (next) next(); else used--; }; // the place goes straight to the next one
  return async (): Promise<() => void> => {
    if (used < size) used++;
    else await new Promise<void>(go => line.push(go));
    return leave;
  };
}

/**
 * The places all the bases of a server share: `open` workers at once, each with a whole base in memory, and `loading` of them
 * reading one from scratch. Without a free one, the worker idle for longer is ended; when all of them work, who asks waits, in order.
 */
export function createWorkerSlots({ open = 8, loading = Math.max(1, availableParallelism() - 1) }: { open?: number; loading?: number } = {}) {
  const seats = new Set<Seat>();
  const idle = new Set<Seat>(); // the first is the one idle for longer
  const line: { seat: Seat; go: () => void }[] = [];
  const leaving = new Set<Seat>();
  const pump = () => {
    while (line.length && seats.size < open) {
      const { seat, go } = line.shift()!;
      seats.add(seat);
      go();
    }
    while (line.length > leaving.size && idle.size) {
      const [oldest] = idle;
      idle.delete(oldest);
      leaving.add(oldest);
      oldest.evict();
    }
  };
  return {
    loading: places(loading),
    /** Resolves when `seat` has its place. */
    take: (seat: Seat) => new Promise<void>(go => { line.push({ seat, go }); pump(); }),
    working(seat: Seat) { idle.delete(seat); },
    parked(seat: Seat) { idle.add(seat); pump(); },
    left(seat: Seat) {
      seats.delete(seat);
      idle.delete(seat);
      leaving.delete(seat);
      pump();
    },
  };
}
/** The places of workers, shared by all the bases of the server. */
export type WorkerSlots = ReturnType<typeof createWorkerSlots>;

interface Item {
  message: HostMessage; local?: () => unknown; onStep?: (step: ApplyStep) => void; retried?: boolean;
  resolve(value: unknown): void; reject(e: Error): void;
}
interface Opened { worker: Worker; seat: Seat; started: boolean; loaded: boolean; exit: Promise<void> }

const closedError = () => Object.assign(new Error('o servidor foi encerrado'), { code: 'E_GUI_CLOSED', status: 503 });
const crashError = (code: number, cause: unknown) => Object.assign(new Error(`a leitura da base parou (código ${code})`, { cause }), { code: 'E_GUI_BASE' });

export function createBaseHost({ id, path }: { id: string; path: string }, {
  onBase, known, worker: url = new URL('./base-worker.ts', import.meta.url), idleMs = 600_000, slots = createWorkerSlots(),
}: BaseHostOptions): BaseHost {
  const queue: Item[] = [];
  const alive = new Set<Opened>(); // the ones being ended included
  let current: Item | null = null;
  let opened: Opened | null = null;
  /** The job out of the queue, sent or still waiting for a place. */
  let pending: Item | null = null;
  let draining = false, closed = false;
  let idleTimer: NodeJS.Timeout | undefined;
  /** Ends the wait of `drain` for the job under way. */
  let settled = () => {};

  function finish(error: Error | null, value?: unknown) {
    const item = current;
    if (!item) return;
    current = null;
    if (error) item.reject(error); else item.resolve(value);
    settled();
  }

  /** Puts a job that never started back at the front, once. */
  function again(item: Item): boolean {
    if (item.retried) return false;
    item.retried = true;
    queue.unshift(item);
    return true;
  }

  function spawn(seat: Seat): Opened {
    const worker = new Worker(url, { workerData: { id, path, known: known() } satisfies WorkerData, execArgv: CORE_WORKER_ARGV });
    let cause: unknown;
    let ended = () => {};
    const o: Opened = { worker, seat, started: false, loaded: false, exit: new Promise<void>(done => { ended = done; }) };
    alive.add(o);
    worker.on('message', (m: WorkerMessage) => {
      if (opened !== o || !current) return;
      if ('started' in m) { o.started = true; return; }
      if ('step' in m) { current.onStep?.(m.step); return; }
      if (m.base) onBase(m.base);
      if (m.base?.error) o.loaded = false;
      else if (current.message.job !== 'doc') o.loaded = true;
      if ('error' in m) {
        const { message, ...rest } = m.error;
        finish(Object.assign(new Error(message), rest));
      } else finish(null, m.result);
    });
    worker.on('error', e => { cause = e; });
    worker.on('exit', code => {
      alive.delete(o);
      slots.left(seat);
      ended();
      if (opened !== o) return;
      opened = null;
      clearTimeout(idleTimer);
      if (!current) return;
      // It had ended before the job got to it: whoever asked has nothing to do with that.
      if (!o.started && again(current)) {
        current = null;
        settled();
      } else finish(crashError(code, cause));
    });
    return o;
  }

  function end() {
    clearTimeout(idleTimer);
    const o = opened;
    opened = null;
    if (o) void o.worker.terminate();
  }

  async function open(): Promise<Opened | null> {
    const seat: Seat = { evict: end };
    await slots.take(seat);
    if (closed) { slots.left(seat); return null; }
    try { return spawn(seat); } catch (e) { slots.left(seat); throw e; }
  }

  async function perform(item: Item): Promise<void> {
    if (item.local) return item.resolve(await item.local());
    opened ??= await open();
    if (!opened) return; // closed meanwhile: the job was refused already
    const o = opened;
    slots.working(o.seat);
    clearTimeout(idleTimer);
    o.worker.ref(); // holds the process only while there is something to do
    const loaded = o.loaded ? null : await slots.loading();
    try {
      if (closed) return;
      if (opened !== o) { // it ended while waiting
        if (!again(item)) throw crashError(1, null);
        return;
      }
      current = item;
      o.started = false;
      const done = new Promise<void>(resolve => { settled = resolve; });
      o.worker.postMessage(item.message);
      await done;
    } finally { loaded?.(); }
  }

  async function drain() {
    if (draining) return;
    draining = true;
    while (queue.length) {
      const item = queue.shift()!;
      pending = item;
      try { await perform(item); } catch (e) { current = null; item.reject(e as Error); }
      pending = null;
    }
    draining = false;
    if (!opened) return;
    opened.worker.unref();
    clearTimeout(idleTimer);
    idleTimer = setTimeout(end, idleMs);
    idleTimer.unref();
    slots.parked(opened.seat);
  }

  return {
    run<J extends JobName>(job: J, input: Jobs[J]['input'], { onStep }: JobOptions = {}) {
      if (closed) return Promise.reject(closedError());
      return new Promise<Jobs[J]['output']>((resolve, reject) => {
        queue.push({ message: { job, input }, onStep, resolve: resolve as (value: unknown) => void, reject });
        void drain();
      });
    },
    exclusive<T>(fn: () => T | Promise<T>) {
      if (closed) return Promise.reject(closedError());
      return new Promise<T>((resolve, reject) => {
        queue.push({ message: { job: 'refresh', input: null }, local: fn, resolve: resolve as (value: unknown) => void, reject });
        void drain();
      });
    },
    async close() {
      closed = true;
      for (const item of queue.splice(0)) item.reject(closedError());
      pending?.reject(closedError());
      end();
      current = null;
      settled();
      await Promise.all([...alive].map(o => o.exit));
    },
  };
}
