import { resolveView } from './query.ts';
import { emptyViewMessage } from './query-where.ts';
import { layoutView, legibility } from './layout.ts';
import { renderHtml, viewData } from './render.ts';
import { fitsView } from './view-size.ts';
import { summarizeView } from './view-summary.ts';
import type { Model } from './model.ts';
import type { View } from './query.ts';
import type { SpecInput } from './view-ir.ts';
import type { Limits } from './view-size.ts';
import type { MapView, ViewSummary } from './view-summary.ts';

/** A warning about a view; `text` is what the CLI prints. */
export interface ViewAlert { kind: 'size' | 'layout' | 'legibility'; text: string; nodes?: number; minFontPx?: number }
export interface DrawOptions { embed?: boolean; title?: string; subtitle?: string }
/** The summary that comes with a view too large to draw, without the map itself: that is what `html` shows. */
export type DrawnSummary = Omit<ViewSummary, 'view'>;
export interface BuiltView {
  /** null only when `summary.kind` is 'list': there is nothing to draw. */
  html: string | null; data: unknown; alerts: string[]; alertInfo: ViewAlert[];
  nodes: string[]; layoutStyle: string | null; ms: { resolve?: number; layout: number; render: number }; summary?: DrawnSummary;
}
type Drawable = View | MapView;
// `laid` is `any` until layout.ts has types.
type Drawn = Awaited<ReturnType<typeof draw>>;

const since = (t0: number) => Math.round(performance.now() - t0);

/** The size alert of a view with that many nodes, or none. */
export const sizeAlerts = (key: string, nodes: number): ViewAlert[] => (nodes > 40 ? [{ kind: 'size', text: `visão "${key}" tem ${nodes} nós; considere focus/depth, collapse ou layers`, nodes }] : []);

/** Structured warnings for a laid-out view; `text` is what the CLI prints. */
export function viewAlertInfo(view: Pick<Drawable, 'key'> & { nodes: unknown[] }, laid: Drawn['laid']): ViewAlert[] {
  const key = view.key ?? laid.key;
  const nodes = view.nodes.length;
  const out = sizeAlerts(key, nodes);
  if (laid.layoutNote) out.push({ kind: 'layout', text: `"${key}": ${laid.layoutNote}` });
  const leg = legibility(laid, 1920, 1080 - 56);
  if (!leg.ok) out.push({ kind: 'legibility', text: `"${key}": ${leg.suggestion}`, nodes, minFontPx: leg.minFontPx });
  return out;
}

/** Warnings for a laid-out view; the same text the CLI prints. */
export function viewAlerts(view: Pick<Drawable, 'key'> & { nodes: unknown[] }, laid: Drawn['laid']): string[] {
  return viewAlertInfo(view, laid).map(a => a.text);
}

/** `spec` resolved over a normalized model; E_VIEW_EMPTY when there is nothing to draw. */
export function resolveFilled(model: Model, spec: SpecInput): View {
  const view = resolveView(model, spec);
  if (!view.nodes.length) {
    throw Object.assign(new Error(emptyViewMessage(model, spec as SpecInput & { key: string }, view)), { code: 'E_VIEW_EMPTY' });
  }
  return view;
}

async function draw(model: Model, view: Drawable, { embed = true, title, subtitle }: DrawOptions, t0 = performance.now()) {
  const laid = await layoutView(view);
  const layout = since(t0);
  const t = performance.now();
  const html = renderHtml({ title: title ?? model.name, subtitle: subtitle ?? 'archlens', views: [laid], embed });
  return { html, laid, ms: { layout, render: since(t) } };
}

const drawn = ({ html, laid, ms }: Drawn, view: Drawable, alertInfo: ViewAlert[]): BuiltView => ({
  html, data: viewData(laid), alerts: alertInfo.map(a => a.text), alertInfo, nodes: view.nodes.map(n => n.id), layoutStyle: laid.layoutStyle ?? null, ms,
});

/** The whole resolved view drawn, whatever its size: the result of buildView, without `ms.resolve`. */
export async function drawWhole(model: Model, view: View, opts: DrawOptions = {}): Promise<BuiltView> {
  const d = await draw(model, view, opts);
  return drawn(d, view, viewAlertInfo(view, d.laid));
}

/** The summary map of the resolved `view` (of `spec`), whatever its size: the result of buildView with `summary`, without `ms.resolve`. */
export async function drawSummary(model: Model, view: View, spec: SpecInput, opts: DrawOptions = {}): Promise<BuiltView> {
  const t = performance.now();
  const { view: map, ...summary } = summarizeView(model, view, spec);
  const size = sizeAlerts(view.key, view.nodes.length);
  if (!map) {
    return { html: null, data: null, alerts: size.map(a => a.text), alertInfo: size, nodes: [], layoutStyle: null, ms: { layout: since(t), render: 0 }, summary };
  }
  const d = await draw(model, map, opts, t);
  return { ...drawn(d, map, [...size, ...viewAlertInfo(map, d.laid).filter(a => a.kind !== 'size')]), summary };
}

/**
 * The single spec -> view path. Takes an already normalized model. A view too large to draw comes back as its summary map,
 * with `summary` (view-summary.ts, without `view`), unless `full`; with no units to map (`summary.kind` 'list'), `html` and
 * `data` are null. `nodes` are the ones drawn, so in a map they are the units; the size alert is always about the whole view.
 * `limits` is for tests.
 */
export async function buildView(model: Model, spec: SpecInput, { full = false, limits, ...opts }: DrawOptions & { full?: boolean; limits?: Limits } = {}): Promise<BuiltView> {
  const t = performance.now();
  const view = resolveFilled(model, spec);
  const resolve = since(t);
  const built = full || fitsView(view, limits) ? await drawWhole(model, view, opts) : await drawSummary(model, view, spec, opts);
  return { ...built, ms: { resolve, ...built.ms } };
}
