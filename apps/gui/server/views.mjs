// Spec → ViewResult, calculated in the worker pool, with a small LRU cache keyed by base version and canonical spec. A
// drawing that is too large, too slow or too heavy comes back as its summary map.
import { buildView, resolveFilled, sizeAlerts } from '../../../scripts/lib/view-build.mjs';
import { fitsView } from '../../../scripts/lib/view-size.mjs';
import { summarizeView } from '../../../scripts/lib/view-summary.mjs';
import { titleFor } from './navigation.mjs';
import { nestState } from './nesting.mjs';
import { abortError, raceAbort } from './ask/abort.mjs';

export const CACHE_MAX = 200;
/** How long `auto` waits for the whole view before answering with the map. */
export const WAIT_MS = 2000;
export const MODES = ['auto', 'full', 'force'];

/** JSON with object keys sorted recursively, so equivalent specs share a cache key. */
export function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

export function createViewCache(max = CACHE_MAX) {
  const map = new Map();
  return {
    get(key) {
      if (!map.has(key)) return undefined;
      const v = map.get(key);
      map.delete(key); map.set(key, v);
      return v;
    },
    set(key, v) {
      map.delete(key); map.set(key, v);
      if (map.size > max) map.delete(map.keys().next().value);
    },
    get size() { return map.size; },
  };
}

/** What the server adds to a drawing, whole or summarized. */
const extrasOf = (ctx, spec) => ({ spec, title: spec.title ?? titleFor(ctx, spec), nest: nestState(ctx, spec) });

/** The view calculated on this thread, without the pool: for the evaluation and the tests, never for a route. */
export async function renderSpec(ctx, spec, cache) {
  const key = `${ctx.version}\n${canonical(spec)}`;
  const hit = cache.get(key);
  if (hit) return { ...hit, cached: true };
  const built = await buildView(ctx.model, spec);
  const result = { ...built, ...extrasOf(ctx, spec), cached: false };
  cache.set(key, result);
  return result;
}

const REASONS = { E_VIEW_TIMEOUT: 'tempo', E_VIEW_MEMORY: 'memoria' };
/** 'tempo' or 'memoria' when the drawing was stopped by that; undefined for any other error. */
export const stopReason = e => REASONS[e?.code];

/** The original error of a pool failure goes to the log: it may name paths of this machine. */
export function logCause(e) {
  if (e?.cause) console.error('archlens: o desenho de uma visão falhou:', e.cause);
}

/** The summary map of a resolved view, drawn by `draw` (the pool's), in the shape of buildView's. */
async function drawMap(draw, model, view, spec, { reason, ...titles } = {}) {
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
export async function drawResolved(draw, model, view, spec, titles) {
  let reason;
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

const LATE = Symbol('late');

/**
 * The views of the server's routes. In the cache, by base, version and spec, the whole view and its map are apart; the
 * map's entry is `final` when `auto` and `full` must not calculate again: the view is too large, or time or memory stopped it.
 */
export function createViews({ pool, cache = createViewCache(), waitMs = WAIT_MS }) {
  /** The map (or the error) that stands for a whole view that was not drawn; any other error is thrown again. */
  async function giveUp(e, { ctx, spec, map, mapKey, dress }) {
    logCause(e);
    const reason = stopReason(e);
    if (!reason && e.code !== 'E_VIEW_TOO_LARGE') throw e;
    let result = await map;
    if (!result && reason) {
      // not heavy, so the worker drew no map, or it stopped before the map was ready
      try { result = dress(await drawMap(pool.draw, ctx.model, resolveFilled(ctx.model, spec), spec, { title: ctx.model.name, subtitle: 'archlens' })); } catch (e2) { logCause(e2); }
    }
    if (result) {
      if (reason) result = { ...result, summary: { ...result.summary, reason } };
      cache.set(mapKey, { result, final: true });
      return result;
    }
    if (reason) cache.set(mapKey, { error: e, final: true });
    throw e;
  }

  const calculations = new WeakMap(); // the pool's `full` promise, the same for all who share a calculation → { map, whole }

  /** What comes out of a calculation, dressed and cached once, however many requests share it. */
  function outcomeOf(job, ctx, spec, { wholeKey, mapKey }) {
    const shared = calculations.get(job.full);
    if (shared) return shared;
    let extras;
    const dress = built => ({ ...built, ...(extras ??= extrasOf(ctx, spec)), cached: false });
    const map = job.map.then(built => {
      if (!built) return null;
      const result = dress(built);
      if (!cache.get(mapKey)?.final) cache.set(mapKey, { result });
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
    async view(ctx, spec, { mode = 'auto', signal } = {}) {
      if (signal?.aborted) throw abortError();
      const key = `${ctx.id}\n${ctx.version}\n${canonical(spec)}`;
      const wholeKey = `${key}\nwhole`, mapKey = `${key}\nmap`;
      const known = mode === 'force' ? undefined : cache.get(mapKey);
      if (mode !== 'force') {
        const hit = cache.get(wholeKey) ?? (known?.final ? known.result : undefined);
        if (hit) return { ...hit, cached: true };
        if (known?.error) throw known.error;
      }

      const job = pool.view({ baseId: ctx.id, version: ctx.version, raw: ctx.raw, spec, force: mode === 'force' });
      const { map, whole } = outcomeOf(job, ctx, spec, { wholeKey, mapKey });
      let timer;
      const auto = async () => {
        const late = new Promise(done => { timer = setTimeout(done, waitMs, LATE); });
        const first = await Promise.race([whole, late]);
        if (first !== LATE) return first;
        if (known) return { ...known.result, cached: true, pending: true };
        return Promise.race([whole, map.then(m => (m ? { ...m, pending: true } : whole))]);
      };
      try { return await raceAbort(mode === 'auto' ? auto() : whole, signal); } finally {
        clearTimeout(timer);
        job.release();
      }
    },
  };
}
