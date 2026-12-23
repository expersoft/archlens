import { resolveView } from './query.mjs';
import { emptyViewMessage } from './query-where.mjs';
import { layoutView, legibility } from './layout.mjs';
import { renderHtml, viewData } from './render.mjs';
import { fitsView } from './view-size.mjs';
import { summarizeView } from './view-summary.mjs';

const since = t0 => Math.round(performance.now() - t0);

const sizeAlerts = (key, nodes) => (nodes > 40 ? [{ kind: 'size', text: `visão "${key}" tem ${nodes} nós; considere focus/depth, collapse ou layers`, nodes }] : []);

/** Structured warnings for a laid-out view; `text` is what the CLI prints. */
export function viewAlertInfo(view, laid) {
  const key = view.key ?? laid.key;
  const nodes = view.nodes.length;
  const out = sizeAlerts(key, nodes);
  if (laid.layoutNote) out.push({ kind: 'layout', text: `"${key}": ${laid.layoutNote}` });
  const leg = legibility(laid, 1920, 1080 - 56);
  if (!leg.ok) out.push({ kind: 'legibility', text: `"${key}": ${leg.suggestion}`, nodes, minFontPx: leg.minFontPx });
  return out;
}

/** Warnings for a laid-out view; the same text the CLI prints. */
export function viewAlerts(view, laid) {
  return viewAlertInfo(view, laid).map(a => a.text);
}

/**
 * The single spec -> view path. Takes an already normalized model. A view too large to draw comes back as its summary map,
 * with `summary` (view-summary.mjs, without `view`), unless `full`; with no units to map (`summary.kind` 'list'), `html` and
 * `data` are null. `nodes` are the ones drawn, so in a map they are the units; the size alert is always about the whole view.
 * `limits` is for tests.
 */
export async function buildView(model, spec, { embed = true, title, subtitle, full = false, limits } = {}) {
  let t = performance.now();
  const view = resolveView(model, spec);
  const resolve = since(t);
  if (!view.nodes.length) {
    throw Object.assign(new Error(emptyViewMessage(model, spec, view)), { code: 'E_VIEW_EMPTY' });
  }
  t = performance.now();
  const { view: map, ...summary } = full || fitsView(view, limits) ? { view: null } : summarizeView(model, view, spec);
  if (summary.kind === 'list') {
    const alertInfo = sizeAlerts(view.key, view.nodes.length);
    return { html: null, data: null, alerts: alertInfo.map(a => a.text), alertInfo, nodes: [], layoutStyle: null, ms: { resolve, layout: since(t), render: 0 }, summary };
  }
  const shown = map ?? view;
  const laid = await layoutView(shown);
  const layout = since(t);
  t = performance.now();
  const html = renderHtml({ title: title ?? model.name, subtitle: subtitle ?? 'archlens', views: [laid], embed });
  const render = since(t);
  const alertInfo = map
    ? [...sizeAlerts(view.key, view.nodes.length), ...viewAlertInfo(map, laid).filter(a => a.kind !== 'size')]
    : viewAlertInfo(view, laid);
  const alerts = alertInfo.map(a => a.text);
  return {
    html,
    data: viewData(laid),
    alerts,
    alertInfo,
    nodes: shown.nodes.map(n => n.id),
    layoutStyle: laid.layoutStyle ?? null,
    ms: { resolve, layout, render },
    ...(map ? { summary } : {}),
  };
}
