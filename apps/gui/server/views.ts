// Spec → ViewResult, calculated in the worker pool, with a small LRU cache keyed by base version and canonical spec. A
// drawing that is too large, too slow or too heavy comes back as its summary map.
import { buildView, resolveFilled, sizeAlerts, fitsView, summarizeView } from '../../../scripts/lib/index.ts';
import { titleFor } from './navigation.ts';
import { nestState } from './nesting.ts';
import { abortError, raceAbort } from './ask/abort.ts';
import { log } from './log.ts';
import type { BuiltView, CodedError, DrawnSummary, Model, SpecInput, View } from '../../../scripts/lib/index.ts';
import type { BaseContext } from './bases.ts';
import type { NavContext } from './navigation.ts';
import type { NestState } from './nesting.ts';
import type { ViewJob, ViewPool } from './view-pool.ts';

export type ViewMode = 'auto' | 'full' | 'force';
/** What stopped a drawing. */
export type StopReason = 'tempo' | 'memoria';
/** A drawing of the core; when the map stands for a view that was stopped, the summary says why. */
export type Drawing = Omit<BuiltView, 'summary'> & { summary?: DrawnSummary & { reason?: StopReason } };
/** What the server adds to a drawing. `spec` is the one asked for. */
interface Extras { spec: SpecInput; title: string; nest: NestState | null }
/** The answer of a view. `pending`: this is the map, and the whole view is still being calculated. */
export type ViewResult = Drawing & Extras & { cached: boolean; pending?: boolean };
/** The map's entry in the cache; with `final`, `result` or `error` is the last word on this view. */
interface MapEntry { result?: ViewResult; error?: unknown; final?: boolean }
/** Holds a ViewResult by the key of the whole view, and a MapEntry by the key of its map. */
export interface ViewCache { get(key: string): unknown; set(key: string, v: unknown): void; readonly size: number }
export interface Titles { title: string; subtitle?: string }
export type DrawView = ViewPool['draw'];
/** A resolved view drawn, or its map (then with `summary`). */
export type ResolvedDrawing = Pick<Drawing, 'html' | 'data' | 'alertInfo' | 'summary'>;
export type Views = ReturnType<typeof createViews>;
/** One calculation, as those who share it see it: what is needed to give up on it. */
interface Attempt { ctx: BaseContext; spec: SpecInput; map: Promise<ViewResult | null>; mapKey: string; dress: (built: Drawing) => ViewResult }

export const CACHE_MAX = 200;
/** How long `auto` waits for the whole view before answering with the map. */
export const WAIT_MS = 2000;
export const MODES: readonly ViewMode[] = ['auto', 'full', 'force'];

/** JSON with object keys sorted recursively, so equivalent specs share a cache key. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).sort().filter(k => (v as Record<string, unknown>)[k] !== undefined).map(k => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

export function createViewCache(max = CACHE_MAX): ViewCache {
  const map = new Map<string, unknown>();
  return {
    get(key) {
      if (!map.has(key)) return undefined;
      const v = map.get(key);
      map.delete(key); map.set(key, v);
      return v;
    },
    set(key, v) {
      map.delete(key); map.set(key, v);
      if (map.size > max) map.delete(map.keys().next().value!);
    },
    get size() { return map.size; },
  };
}

/** What the server adds to a drawing, whole or summarized. */
const extrasOf = (ctx: NavContext, spec: SpecInput): Extras => ({ spec, title: spec.title ?? titleFor(ctx, spec), nest: nestState(ctx, spec) });

/** The view calculated on this thread, without the pool: for the evaluation and the tests, never for a route. */
export async function renderSpec(ctx: NavContext & Pick<BaseContext, 'version'>, spec: SpecInput, cache: ViewCache): Promise<ViewResult> {
  const key = `${ctx.version}\n${canonical(spec)}`;
  const hit = cache.get(key) as ViewResult | undefined;
  if (hit) return { ...hit, cached: true };
  const built = await buildView(ctx.model, spec);
  const result = { ...built, ...extrasOf(ctx, spec), cached: false };
  cache.set(key, result);
  return result;
}

const REASONS: Record<string, StopReason | undefined> = { E_VIEW_TIMEOUT: 'tempo', E_VIEW_MEMORY: 'memoria' };
/** 'tempo' or 'memoria' when the drawing was stopped by that; undefined for any other error. */
export const stopReason = (e: unknown) => REASONS[(e as CodedError | undefined)?.code as string];

/** The original error of a pool failure goes to the log: it may name paths of this machine. */
export function logCause(e: unknown): void {
  if ((e as Error | undefined)?.cause) log.error('archlens: o desenho de uma visão falhou:', { error: (e as Error).cause });
}

/** The summary map of a resolved view, drawn by `draw` (the pool's), in the shape of buildView's. Every caller gives the titles. */
async function drawMap(draw: DrawView, model: Model, view: View, spec: SpecInput, { reason, ...titles }: Titles & { reason?: StopReason } = {} as Titles): Promise<Drawing> {
  const t = performance.now();
  const { view: map, ...summary } = summarizeView(model, view, spec);
  const drawn = map ? await draw({ view: map, ...titles }) : { html: null, data: null, alertInfo: [] };
  const alertInfo = [...sizeAlerts(view.key, view.nodes.length), ...drawn.alertInfo.filter(a => a.kind !== 'size')];
  return {
    html: drawn.html, data: drawn.data, alerts: alertInfo.map(a => a.text), alertInfo, nodes: map ? map.nodes.map(n => n.id) : [],
    layoutStyle: null, ms: { resolve: 0, layout: Math.round(performance.now() - t), render: 0 }, summary: { ...summary, ...(reason ? { reason } : {}) },
  };
}

/**
 * An already resolved view (of `spec`, over `model`) drawn by `draw`: { html, data, alertInfo }. One that does not fit is not
 * calculated, and one stopped by time or memory is given up: both come back as the map, with `summary`.
 */
export async function drawResolved(draw: DrawView, model: Model, view: View, spec: SpecInput, titles: Titles): Promise<ResolvedDrawing> {
  let reason: StopReason | undefined;
  if (fitsView(view)) {
    try { return await draw({ view, ...titles }); } catch (e) {
      logCause(e);
      reason = stopReason(e);
      if (!reason) throw e;
    }
  }
  try { return await drawMap(draw, model, view, spec, { ...titles, reason }); } catch (e) {
    logCause(e);
    throw e;
  }
}

const LATE: unique symbol = Symbol('late');

/**
 * The views of the server's routes. In the cache, by base, version and spec, the whole view and its map are apart; the
 * map's entry is `final` when `auto` and `full` must not calculate again: the view is too large, or time or memory stopped it.
 */
export function createViews({ pool, cache = createViewCache(), waitMs = WAIT_MS }: { pool: Pick<ViewPool, 'view' | 'draw'>; cache?: ViewCache; waitMs?: number }) {
  /** The map (or the error) that stands for a whole view that was not drawn; any other error is thrown again. */
  async function giveUp(e: unknown, { ctx, spec, map, mapKey, dress }: Attempt): Promise<ViewResult> {
    logCause(e);
    const reason = stopReason(e);
    if (!reason && (e as CodedError).code !== 'E_VIEW_TOO_LARGE') throw e;
    let result = await map;
    if (!result && reason) {
      // not heavy, so the worker drew no map, or it stopped before the map was ready
      try { result = dress(await drawMap(pool.draw, ctx.model, resolveFilled(ctx.model, spec), spec, { title: ctx.model.name, subtitle: 'archlens' })); } catch (e2) { logCause(e2); }
    }
    if (result) {
      if (reason) result = { ...result, summary: { ...result.summary!, reason } };
      cache.set(mapKey, { result, final: true });
      return result;
    }
    if (reason) cache.set(mapKey, { error: e, final: true });
    throw e;
  }

  const calculations = new WeakMap<ViewJob['full'], { map: Promise<ViewResult | null>; whole: Promise<ViewResult> }>(); // the pool's `full` promise, the same for all who share a calculation → { map, whole }

  /** What comes out of a calculation, dressed and cached once, however many requests share it. */
  function outcomeOf(job: ViewJob, ctx: BaseContext, spec: SpecInput, { wholeKey, mapKey }: { wholeKey: string; mapKey: string }) {
    const shared = calculations.get(job.full);
    if (shared) return shared;
    let extras: Extras | undefined;
    const dress = (built: Drawing): ViewResult => ({ ...built, ...(extras ??= extrasOf(ctx, spec)), cached: false });
    const map = job.map.then(built => {
      if (!built) return null;
      const result = dress(built);
      if (!(cache.get(mapKey) as MapEntry | undefined)?.final) cache.set(mapKey, { result });
      return result;
    }).catch(() => null); // the failure of the calculation is told by `full`
    const whole = job.full.then(built => {
      const result = dress(built);
      cache.set(wholeKey, result);
      return result;
    }, e => giveUp(e, { ctx, spec, map, mapKey, dress }));
    whole.catch(() => {}); // it may end after the answer
    const outcome = { map, whole };
    calculations.set(job.full, outcome);
    return outcome;
  }

  return {
    /**
     * `auto`: the whole view if it is ready within `waitMs`, else the map with `pending: true` (then `full` joins the same
     * calculation). `full`: waits for the whole view. `force`: always calculates, whatever the size, with the long limit.
     * A view that cannot be drawn comes back as its map, with `summary` and, if time or memory stopped it, `summary.reason`.
     * What ends after the answer still goes to the cache. `signal`: the client gave up.
     */
    async view(ctx: BaseContext, spec: SpecInput, { mode = 'auto', signal }: { mode?: ViewMode; signal?: AbortSignal } = {}): Promise<ViewResult> {
      if (signal?.aborted) throw abortError();
      const key = `${ctx.id}\n${ctx.version}\n${canonical(spec)}`;
      const wholeKey = `${key}\nwhole`, mapKey = `${key}\nmap`;
      const known = mode === 'force' ? undefined : cache.get(mapKey) as MapEntry | undefined;
      if (mode !== 'force') {
        const hit = (cache.get(wholeKey) as ViewResult | undefined) ?? (known?.final ? known.result : undefined);
        if (hit) return { ...hit, cached: true };
        if (known?.error) throw known.error;
      }

      const job = pool.view({ baseId: ctx.id, version: ctx.version, raw: ctx.raw, spec, force: mode === 'force' });
      const { map, whole } = outcomeOf(job, ctx, spec, { wholeKey, mapKey });
      let timer: NodeJS.Timeout | undefined;
      const auto = async (): Promise<ViewResult> => {
        const late = new Promise<typeof LATE>(done => { timer = setTimeout(done, waitMs, LATE); });
        const first = await Promise.race([whole, late]);
        if (first !== LATE) return first;
        if (known) return { ...known.result!, cached: true, pending: true };
        return Promise.race([whole, map.then(m => (m ? { ...m, pending: true } : whole))]);
      };
      try { return await raceAbort(mode === 'auto' ? auto() : whole, signal); } finally {
        clearTimeout(timer);
        job.release();
      }
    },
  };
}
