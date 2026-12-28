// Pieces of SVG every shape and line uses: escaping, numbers, line tips, text, and the marks of status and of a change.
import { sketchOutline, sketchStrike } from '../sketch.ts';
import type { LaidNode, Point } from '../layout.ts';
import type { ChangeKind } from '../preview.ts';

export const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const f = (n: number) => Math.round(n * 10) / 10;
const MARKERS: Record<string, { w: number; ref: number; d: string; fill: boolean | 'bg'; h?: number }> = {
  arrow: { w: 14, ref: 13, d: 'M0,1 L14,7 L0,13 z', fill: true },
  open: { w: 14, ref: 13, d: 'M1,1 L13,7 L1,13', fill: false },
  'open-s': { w: 11, ref: 10, d: 'M1,1.5 L10,5.5 L1,9.5', fill: false, h: 11 },
  'tri-o': { w: 16, ref: 15, d: 'M1,1 L15,8 L1,15 z', fill: 'bg' },
  diamond: { w: 18, ref: 17, d: 'M1,7 L9,1 L17,7 L9,13 z', fill: true, h: 14 },
  'diamond-o': { w: 18, ref: 17, d: 'M1,7 L9,1 L17,7 L9,13 z', fill: 'bg', h: 14 },
  dot: { w: 10, ref: 5, d: 'M5,0 a5,5 0 1,0 0.01,0 z', fill: true, h: 10 },
};
const TONES = { base: 'var(--edge)', up: 'var(--up)', down: 'var(--down)' };

export function markerDefs(prefix: string): string {
  let out = '';
  for (const [tone, color] of Object.entries(TONES)) {
    for (const [name, m] of Object.entries(MARKERS)) {
      const h = m.h ?? m.w;
      const fill = m.fill === true ? color : m.fill === 'bg' ? 'var(--bg)' : 'none';
      out += `<marker id="${prefix}-${name}-${tone}" viewBox="0 0 ${m.w} ${h}" refX="${m.ref}" refY="${h / 2}" markerWidth="${m.w}" markerHeight="${h}" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="${m.d}" fill="${fill}" stroke="${color}" stroke-width="1.8" stroke-linejoin="round"/></marker>`;
    }
  }
  return `<defs>${out}</defs>`;
}

export function roundedPolyline(pts: Point[], r = 12): string {
  if (pts.length < 2) return '';
  let d = `M${f(pts[0].x)},${f(pts[0].y)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i], a = pts[i - 1], b = pts[i + 1];
    const la = Math.hypot(p.x - a.x, p.y - a.y), lb = Math.hypot(b.x - p.x, b.y - p.y);
    const k = Math.min(r, la / 2, lb / 2);
    const p1 = { x: p.x + (a.x - p.x) * k / la, y: p.y + (a.y - p.y) * k / la };
    const p2 = { x: p.x + (b.x - p.x) * k / lb, y: p.y + (b.y - p.y) * k / lb };
    d += ` L${f(p1.x)},${f(p1.y)} Q${f(p.x)},${f(p.y)} ${f(p2.x)},${f(p2.y)}`;
  }
  const last = pts[pts.length - 1];
  return d + ` L${f(last.x)},${f(last.y)}`;
}

export function textLines(lines: string[], cx: number, y: number, size: number, lh: number, cls: string, weight?: number): string {
  return lines.map((l, i) => `<text class="${cls}" x="${f(cx)}" y="${f(y + i * lh)}" font-size="${size}"${weight ? ` font-weight="${weight}"` : ''} text-anchor="middle" dominant-baseline="hanging">${esc(l)}</text>`).join('');
}

export const statusClass = (n: LaidNode) => (n.status && n.status !== 'active' ? ` st-${n.status}` : '');
export const sketchy = (n: LaidNode) => n.status === 'draft' || n.change === 'added';
export const INFERRED = '⚠︎';
export const MARK: Record<ChangeKind, string> = { added: '+', changed: '~', removed: '−', retired: '−' };
export const changeClass = (n: LaidNode) => `${n.change ? ` ch-${n.change}` : ''}${n.pending?.length ? ' pending' : ''}`;

/** Marks a nesting box shows in a row before its title (26px each; `amNodeBox` in layout/archimate-nodes.ts makes the same room). */
export const rowMarks = (n: LaidNode) => (n.change ? 1 : 0) + (n.pending?.length ? 1 : 0) + (n.inferred ? 1 : 0);

/** Decorations over a node: sketch outline (changed), sketch strike (removed/retired), corner markers. */
export function decorations(n: LaidNode, prefix: string, side = 'right'): string {
  const { x, y, w, h } = n;
  let out = '';
  if (n.change === 'changed') {
    out += sketchOutline(x - 7, y - 7, w + 14, h + 14, 16, n.id);
  }
  if (n.change === 'removed' || n.change === 'retired') {
    out += `<g class="strike">${sketchStrike(x, y, w, h, n.id)}</g>`;
  }
  const mark = (cls: string, cx: number, glyph: string, cy = y + 15) => `<g class="mark ${cls}"><circle cx="${f(cx)}" cy="${f(cy)}" r="11"/>`
    + `<text x="${f(cx)}" y="${f(cy + 1)}" font-size="${glyph === '?' ? 15 : glyph === INFERRED ? 14 : 16}" font-weight="700" text-anchor="middle" dominant-baseline="middle">${glyph}</text></g>`;
  const at = (k: number) => (side === 'left' ? x + 15 + 26 * k : x + w - 15 - 26 * k);
  if (n.change) out += mark(`m-${n.change}`, at(0), MARK[n.change]);
  if (n.pending?.length) out += mark('m-pending', at(n.change ? 1 : 0), '?');
  // The bottom right corner is free on every shape; a nesting box has children there, so its mark joins the row.
  if (n.inferred) out += n.isParent ? mark('m-inferred', at(rowMarks(n) - 1), INFERRED) : mark('m-inferred', x + w - 15, INFERRED, y + h - 15);
  return out;
}
