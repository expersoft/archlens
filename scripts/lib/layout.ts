// Layout: ELK (layered, compound boundaries) for C4; for ArchiMate one of three styles (flow, bands,
// bands-flow), picked per view by layout.style or scored automatically. This is the entry; the engines are in layout/.
// All sizes are SVG user units; the page scales them with the viewBox.
import { layoutMap } from './layout/map.ts';
import { frameMargin } from './layout/frames.ts';
import { layoutC4 } from './layout/c4.ts';
import { MIN_FONT, MIN_SCREEN_PX } from './layout/text.ts';
import { layoutArchimateElk } from './layout/archimate-flow.ts';
import { layoutArchimateRouted } from './layout/archimate-bands.ts';
import { MAX_ROUTING, layoutArchimateMix } from './layout/archimate-mix.ts';
import type { AmStyle, Drawable, LaidView, LayoutQuality, Point } from './layout/types.ts';
import type { MapView } from './view-summary.ts';
import type { C4View } from './query-c4.ts';
import type { ArchimateView } from './query-archimate.ts';

export { FONT, MIN_FONT, MIN_SCREEN_PX, wrap } from './layout/text.ts';
export { frameChipWidth } from './layout/frames.ts';
export { C4_FAST, isLargeC4 } from './layout/c4.ts';
export { MAX_ROUTING } from './layout/archimate-mix.ts';
export type { Point, Box, Drawable, LaidNode, LaidEdge, LaidBoundary, LaidFrame, Band, LayoutQuality, LaidView, AmStyle } from './layout/types.ts';

export async function layoutView(view: Drawable): Promise<LaidView> {
  if ((view as MapView).summary) return layoutMap(view as MapView);
  return frameMargin(view.notation === 'c4' ? await layoutC4(view as C4View) : await layoutArchimateStyled(view));
}

interface Legibility { scale: number; minFontPx: number; fill: number; ok: boolean; suggestion: string }
/** On-screen legibility of a laid-out view in a viewport of vw × vh pixels. */
export function legibility(laid: Pick<LaidView, 'width' | 'height'>, vw: number, vh: number): Legibility {
  const scale = Math.min(vw / laid.width, vh / laid.height);
  const minFontPx = +(MIN_FONT * scale).toFixed(1);
  const fill = +((laid.width * scale) / vw).toFixed(3);
  const ok = minFontPx >= MIN_SCREEN_PX;
  return {
    scale: +scale.toFixed(3), minFontPx, fill, ok,
    suggestion: ok ? '' : `em ${vw}×${vh} o texto fica com ~${minFontPx}px (< ${MIN_SCREEN_PX}px): divida a visão (focus + depth, exclude, collapse ou layers) ou apresente com zoom`,
  };
}

// layout.style: "flow" (ELK, dependency flow; layers become bands or columns), "bands" (horizontal
// bands, rows by aspect, routed channels), "bands-flow" (horizontal bands, dependency flow inside each
// band) or "auto" (default): lay out all three and keep the best score (see layoutQuality); bands-flow leaves
// the contest when routing it would be too expensive (see MAX_ROUTING).
export const AM_STYLES: AmStyle[] = ['flow', 'bands', 'bands-flow'];
const AM_ENGINES: Record<AmStyle, (view: ArchimateView, limit?: { maxRouting?: number }) => LaidView | null | Promise<LaidView | null>> = { flow: layoutArchimateElk, bands: layoutArchimateRouted, 'bands-flow': layoutArchimateMix };

async function layoutArchimateStyled(view: ArchimateView): Promise<LaidView> {
  const framed = (view.groups?.length ?? 0) > 0 || view.nodes.some(n => n.nestedIn);
  const want = view.layout?.style ?? 'auto';
  // Without maxRouting, bands-flow always comes back laid out.
  if (framed && want === 'bands') {
    return { ...(await AM_ENGINES['bands-flow'](view) as LaidView), layoutStyle: 'bands-flow', layoutAuto: false,
      layoutNote: 'o estilo "bands" não desenha molduras de agrupamento nem aninhamento; usei "bands-flow"' };
  }
  // 'auto', or a style that does not exist, has no engine
  if (AM_ENGINES[want as AmStyle]) return { ...(await AM_ENGINES[want as AmStyle](view) as LaidView), layoutStyle: want as AmStyle, layoutAuto: false };
  const tried: { style: AmStyle; laid: LaidView; q: LayoutQuality }[] = [];
  for (const style of AM_STYLES.filter(s => !(framed && s === 'bands'))) {
    const laid = await AM_ENGINES[style](view, { maxRouting: MAX_ROUTING });
    if (!laid) continue;
    tried.push({ style, laid, q: layoutQuality(laid) });
  }
  tried.sort((a, b) => a.q.score - b.q.score);
  const best = tried[0];
  return { ...best.laid, layoutStyle: best.style, layoutAuto: true, layoutScores: Object.fromEntries(tried.map(t => [t.style, t.q])) };
}

/** Lower is better: how easy the edges are to follow (crossings, edges through boxes and bends, per
 *  edge) plus a soft penalty for small text at the initial fit on a 1920×1024 stage. */
export function layoutQuality(laid: LaidView, vw = 1920, vh = 1024): LayoutQuality {
  const segs: { e: string; a: Point; b: Point }[] = [];
  for (const e of laid.edges) for (let i = 1; i < e.points.length; i++) segs.push({ e: e.id, a: e.points[i - 1], b: e.points[i] });
  const hs = segs.filter(s => Math.abs(s.a.y - s.b.y) < 0.5), vs = segs.filter(s => Math.abs(s.a.x - s.b.x) < 0.5);
  let crossings = 0;
  for (const h of hs) for (const v of vs) {
    if (h.e === v.e) continue;
    const [x0, x1] = [h.a.x, h.b.x].sort((p, q) => p - q), [y0, y1] = [v.a.y, v.b.y].sort((p, q) => p - q);
    if (v.a.x > x0 + 1 && v.a.x < x1 - 1 && h.a.y > y0 + 1 && h.a.y < y1 - 1) crossings++;
  }
  const holder = new Map(laid.nodes.filter(n => n.nestedIn).map((n): [string, string] => [n.id, n.nestedIn!]));
  const holds = (box: string, id: string) => { for (let c = holder.get(id); c; c = holder.get(c)) if (c === box) return true; return false; };
  let through = 0;
  for (const s of segs) {
    const e = laid.edges.find(x => x.id === s.e)!;
    for (const n of laid.nodes) {
      if (n.id === e.from || n.id === e.to || holds(n.id, e.from) || holds(n.id, e.to)) continue;
      const [x0, x1] = [s.a.x, s.b.x].sort((p, q) => p - q), [y0, y1] = [s.a.y, s.b.y].sort((p, q) => p - q);
      if (x1 > n.x + 2 && x0 < n.x + n.w - 2 && y1 > n.y + 2 && y0 < n.y + n.h - 2) through++;
    }
  }
  const bends = laid.edges.reduce((t, e) => t + Math.max(0, e.points.length - 2), 0);
  const scale = Math.min(vw / laid.width, vh / laid.height);
  const textPx = MIN_FONT * scale;
  const E = Math.max(1, laid.edges.length);
  // Legibility is soft (zoom recovers detail, as in C4); edges that are hard to follow are not.
  // Layer columns (flow → RIGHT) pay a small toll: horizontal bands are the ArchiMate convention.
  const score = 3 * Math.max(0, MIN_SCREEN_PX - textPx) + Math.max(0, 18 - textPx)
    + 40 * crossings / E + 40 * through / E + 2 * bends / E + (laid.bands.some(b => b.vertical) ? 4 : 0);
  return { score: +score.toFixed(2), textPx: +textPx.toFixed(1), crossings, through, bends };
}
