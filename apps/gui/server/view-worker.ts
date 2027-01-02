// Calculates views off the GUI's main thread, one job at a time (view-pool.ts is the other side).
// Receives { id, kind: 'view', baseId, version, raw?, spec, force } (`raw` only when this worker does not have that version of
// the base yet), { id, kind: 'draw', view, title, subtitle } or { id, kind: 'layout', view }.
// { forget } drops a base.
// Posts { id, result } or { id, error }; a 'view' posts { id, map, mapError? } before drawing (null when the view is not heavy,
// or when the map failed, with the error).
import { parentPort } from 'node:worker_threads';
import {
  normalizeModel, layoutView, renderHtml, hostData, drawSummary, drawWhole, resolveFilled, viewAlertInfo, fitsView,
  isHeavy, tooLargeNote,
} from '../../../scripts/lib/index.ts';
import { ranOut } from './view-pool.ts';
import type { BuiltView, CodedError, Model, RawModel } from '../../../scripts/lib/index.ts';
import type { DrawnView, DrawRequest, ForgetMessage, JobMessage, JobRequest, JobResult, LayoutRequest, MapMessage, PlainError, ViewRequest } from './view-pool.ts';

type SendMap = (message: MapMessage) => void;

const bases = new Map<string, { raw?: RawModel; model?: Model }>(); // baseId → { raw } until the first use, then { model }: only the last version received

function modelOf({ baseId, raw }: ViewRequest): Model {
  if (raw !== undefined) bases.set(baseId, { raw });
  const base = bases.get(baseId)!;
  if (!base.model) {
    base.model = normalizeModel(base.raw);
    delete base.raw;
  }
  return base.model;
}

/** An error as plain data, which crosses to the other thread. */
const plain = (e: Partial<CodedError> | null | undefined): PlainError => ({ name: e?.name, message: e?.message ?? String(e), code: e?.code, hint: e?.hint, stack: e?.stack });

const RUN = {
  async view(job: ViewRequest, sendMap: SendMap): Promise<BuiltView> {
    const model = modelOf(job);
    const t = performance.now();
    const view = resolveFilled(model, job.spec);
    const resolve = Math.round(performance.now() - t);
    const timed = (r: BuiltView): BuiltView => ({ ...r, ms: { resolve, ...r.ms } });
    let map: BuiltView | null = null, mapError: PlainError | undefined;
    if (isHeavy(view)) {
      try { map = timed(await drawSummary(model, view, job.spec)); } catch (e) {
        mapError = plain(e as CodedError);
        if (ranOut(mapError.message)) throw e;
      }
    }
    sendMap({ map, mapError });
    if (!job.force && !fitsView(view)) {
      throw Object.assign(new Error(tooLargeNote({ nodes: view.nodes.length, edges: view.edges.length })), { code: 'E_VIEW_TOO_LARGE' });
    }
    return timed(await drawWhole(model, view));
  },
  async draw({ view, title, subtitle }: DrawRequest): Promise<DrawnView> {
    const laid = await layoutView(view);
    return { html: renderHtml({ title, subtitle, views: [laid], embed: true }), data: hostData(laid), alertInfo: viewAlertInfo(view, laid) };
  },
  layout: ({ view }: LayoutRequest) => layoutView(view),
};

parentPort!.on('message', async (job: (JobRequest & { id: number }) | ForgetMessage) => {
  if ('forget' in job) { bases.delete(job.forget); return; }
  const { id } = job;
  try {
    // the compiler does not see that the function picked by `kind` takes the job of that kind
    parentPort!.postMessage({ id, result: await (RUN[job.kind] as (job: JobRequest, sendMap: SendMap) => Promise<JobResult>)(job, message => parentPort!.postMessage({ id, ...message } satisfies JobMessage)) } satisfies JobMessage);
  } catch (e) {
    parentPort!.postMessage({ id, error: plain(e as CodedError) } satisfies JobMessage);
  }
});
