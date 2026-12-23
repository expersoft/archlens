// Calculates views off the GUI's main thread, one job at a time (view-pool.mjs is the other side).
// Receives { id, kind: 'view', baseId, version, raw?, spec, force } (`raw` only when this worker does not have that version of
// the base yet), { id, kind: 'draw', view, title, subtitle } or { id, kind: 'layout', view }.
// Posts { id, result } or { id, error }; a 'view' posts { id, map, mapError? } before drawing (null when the view is not heavy,
// or when the map failed, with the error).
import { parentPort } from 'node:worker_threads';
import { normalizeModel } from '../../../scripts/lib/model.mjs';
import { layoutView } from '../../../scripts/lib/layout.mjs';
import { renderHtml, viewData } from '../../../scripts/lib/render.mjs';
import { drawSummary, drawWhole, resolveFilled, viewAlertInfo } from '../../../scripts/lib/view-build.mjs';
import { fitsView, isHeavy } from '../../../scripts/lib/view-size.mjs';
import { tooLargeNote } from '../../../scripts/lib/view-summary.mjs';
import { ranOut } from './view-pool.mjs';

const bases = new Map(); // baseId → { raw } until the first use, then { model }: only the last version received

function modelOf({ baseId, raw }) {
  if (raw !== undefined) bases.set(baseId, { raw });
  const base = bases.get(baseId);
  if (!base.model) {
    base.model = normalizeModel(base.raw);
    delete base.raw;
  }
  return base.model;
}

/** An error as plain data, which crosses to the other thread. */
const plain = e => ({ name: e?.name, message: e?.message ?? String(e), code: e?.code, hint: e?.hint, stack: e?.stack });

const RUN = {
  async view(job, sendMap) {
    const model = modelOf(job);
    const t = performance.now();
    const view = resolveFilled(model, job.spec);
    const resolve = Math.round(performance.now() - t);
    const timed = r => ({ ...r, ms: { resolve, ...r.ms } });
    let map = null, mapError;
    if (isHeavy(view)) {
      try { map = timed(await drawSummary(model, view, job.spec)); } catch (e) {
        mapError = plain(e);
        if (ranOut(mapError.message)) throw e;
      }
    }
    sendMap({ map, mapError });
    if (!job.force && !fitsView(view)) {
      throw Object.assign(new Error(tooLargeNote({ nodes: view.nodes.length, edges: view.edges.length })), { code: 'E_VIEW_TOO_LARGE' });
    }
    return timed(await drawWhole(model, view));
  },
  async draw({ view, title, subtitle }) {
    const laid = await layoutView(view);
    return { html: renderHtml({ title, subtitle, views: [laid], embed: true }), data: viewData(laid), alertInfo: viewAlertInfo(view, laid) };
  },
  layout: ({ view }) => layoutView(view),
};

parentPort.on('message', async job => {
  const { id } = job;
  try {
    parentPort.postMessage({ id, result: await RUN[job.kind](job, message => parentPort.postMessage({ id, ...message })) });
  } catch (e) {
    parentPort.postMessage({ id, error: plain(e) });
  }
});
