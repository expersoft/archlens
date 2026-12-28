// The lines: the style of each relationship type, the path and the label.
import { sketchEdge } from '../sketch.ts';
import { esc, f, roundedPolyline, textLines } from './svg.ts';
import type { LaidEdge, Point } from '../layout.ts';

export type EdgeType = LaidEdge['type'];

// Edge styles per relationship type: dash pattern + markers (start/end).
export const EDGE_STYLE: Record<EdgeType, { dash?: string; start?: string; end?: string }> = {
  uses: { dash: '10 6', end: 'arrow' },
  composition: { start: 'diamond' },
  aggregation: { start: 'diamond-o' },
  assignment: { start: 'dot', end: 'arrow' },
  realization: { dash: '8 5', end: 'tri-o' },
  serving: { end: 'open' },
  access: { dash: '2 5', end: 'open-s' },
  influence: { dash: '8 5', end: 'open' },
  triggering: { end: 'arrow' },
  flow: { dash: '9 5', end: 'arrow' },
  specialization: { end: 'tri-o' },
  association: {},
};
/** The point half-way along an edge (by length for polylines, t=.5 for curves). */
function pathMiddle(e: LaidEdge): Point {
  const p = e.points;
  if (e.curve) {
    const b = (a: number, c1: number, c2: number, z: number) => (a + 3 * c1 + 3 * c2 + z) / 8;
    return { x: b(p[0].x, p[1].x, p[2].x, p[3].x), y: b(p[0].y, p[1].y, p[2].y, p[3].y) };
  }
  const seg = p.slice(1).map((q, i) => Math.hypot(q.x - p[i].x, q.y - p[i].y));
  let left = seg.reduce((a, b) => a + b, 0) / 2;
  for (let i = 0; i < seg.length; i++) {
    if (left <= seg[i] && seg[i] > 0) {
      const k = left / seg[i];
      return { x: p[i].x + (p[i + 1].x - p[i].x) * k, y: p[i].y + (p[i + 1].y - p[i].y) * k };
    }
    left -= seg[i];
  }
  return p[0];
}
const edgePath = (e: LaidEdge) => e.curve
  ? `M${f(e.points[0].x)},${f(e.points[0].y)} C${f(e.points[1].x)},${f(e.points[1].y)} ${f(e.points[2].x)},${f(e.points[2].y)} ${f(e.points[3].x)},${f(e.points[3].y)}`
  : roundedPolyline(e.points);

export function edge(e: LaidEdge, prefix: string, showLabel: boolean): string {
  const st = e.undirected ? { dash: EDGE_STYLE[e.type]?.dash } : EDGE_STYLE[e.type] ?? {};
  let start = st.start, end = st.end;
  if (e.type === 'access') {
    if (e.accessType === 'read') { start = 'open-s'; end = undefined; }
    else if (e.accessType === 'readwrite') start = 'open-s';
    else if (e.accessType === 'access') end = undefined;
  }
  const d = edgePath(e);
  if (!d) return '';
  const dash = e.derived ? '12 7' : st.dash;
  const m = (which: string, name: string | undefined) => name ? ` marker-${which}="url(#${prefix}-${name}-base)" data-m${which[0]}="${name}"` : '';
  const title = e.undirected ? e.label : `${e.derived ? 'derivado: ' : ''}${e.type}${e.label ? ` — ${e.label}` : ''}${e.technology ? ` [${e.technology}]` : ''}${e.via?.length ? `\nvia ${e.via.join(' → ')}` : ''}`;
  let label = '';
  let badgeAt = null;
  if (e.labelBox && e.labelLines?.length) {
    const lh = 19;
    const w = Math.max(...e.labelLines.map(l => l.length)) * 15 * 0.56 + 14;
    const h = e.labelLines.length * lh + 8;
    const cx = e.curve ? e.labelBox.x : e.labelBox.x + e.labelBox.w / 2;
    const cy = e.curve ? e.labelBox.y - h / 2 : e.labelBox.y;
    badgeAt = { x: cx, y: cy + h / 2 };
    label = `<g class="elabel${showLabel ? '' : ' on-demand'}"><rect x="${f(cx - w / 2)}" y="${f(cy)}" width="${f(w)}" height="${f(h)}" rx="6"/>`
      + textLines(e.labelLines, cx, cy + 5, 15, lh, 'etext') + '</g>';
  }
  // An open question on the relationship: a "?" badge on the label, or mid-way along the line.
  const at = e.pending?.length ? badgeAt ?? pathMiddle(e) : null;
  const badge = at ? `<g class="mark m-pending"><circle cx="${f(at.x)}" cy="${f(at.y)}" r="10"/>`
    + `<text x="${f(at.x)}" y="${f(at.y + 1)}" font-size="14" font-weight="700" text-anchor="middle" dominant-baseline="middle">?</text></g>` : '';
  const sketchLine = e.status === 'draft' || e.change === 'added' || e.change === 'changed';
  return `<g class="edge t-${e.type}${e.undirected ? ' undirected' : ''}${e.derived ? ' derived' : ''}${e.implicit ? ' implicit' : ''}${e.status === 'draft' || e.change === 'added' ? ' sketchy' : ''}${e.change ? ` ch-${e.change}` : ''}" data-edge="${esc(e.id)}" data-from="${esc(e.from)}" data-to="${esc(e.to)}"${e.step ? ` data-step="${e.step}"` : ''} aria-label="${esc(title)}">`
    + `<path class="hit" d="${d}"/>`
    // Hand-drawn edges keep the plain line (invisible) for its arrowheads, with the sketch stroke on top.
    + `<path class="line${sketchLine ? ' sk-under' : ''}" d="${d}"${dash ? ` stroke-dasharray="${dash}"` : ''}${m('start', start)}${m('end', end)}/>`
    + (sketchLine ? sketchEdge(d, e.id) : '')
    + `<path class="flow" d="${d}"/>${label}${badge}</g>`;
}
