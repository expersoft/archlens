// Renderer: laid-out views → one self-contained, animated HTML page (inline SVG + CSS + JS, no network).
import { createHash } from 'node:crypto';
import { ELEMENT_TYPES, LAYER_LABELS, RELATIONSHIP_TYPES } from './registry.ts';
import { MIN_SCREEN_PX, frameChipWidth } from './layout.ts';
import { ICONS } from './icons.ts';
import { explainEdge, GLOSSARY } from './explain.ts';
import { summaryNote } from './view-summary.ts';
import { sketchShape as handDrawn, sketchOutline, seedOf, sketchStrike, sketchEdge } from './sketch.ts';
import { CLIENT } from './render/client.gen.ts';
import type { ElementType, Layer, Status } from './registry.ts';
import type { Explanation } from './explain.ts';
import type { Band, LaidBoundary, LaidEdge, LaidFrame, LaidNode, LaidView, Point } from './layout.ts';
import type { Properties } from './model.ts';
import type { ChangeKind, FieldChange, PendingQuestion } from './preview.ts';
import type { MatrixRow } from './query-archimate.ts';
import type { MapView } from './view-summary.ts';

type EdgeType = LaidEdge['type'];
type C4Shape = LaidNode & { lines: Required<LaidNode['lines']>; headH: number; topH: number };
type AmShape = LaidNode & { type: ElementType; layer: Layer };

export interface ViewDataNode {
  name: string; typeLabel?: string; c4Label: string | null; layer?: Layer; technology: string; description: string; tags: string[]; properties: Properties;
  distance: number | null; role: string | null; isAnchor: boolean; inferred: boolean; status: Status; statusReason: string;
  change: ChangeKind | null; changeFields: FieldChange[]; pending: PendingQuestion[];
  /** The box it is drawn in, and the band of the outermost one. */
  nestedIn: string | null; band?: Layer; whereFrame?: true;
  x: number; y: number; w: number; h: number;
}
export interface ViewDataEdge {
  id: string; from: string; to: string; type: EdgeType; label: string; technology: string; derived: boolean; via: string[];
  step: number | null; change: ChangeKind | null; pending: PendingQuestion[]; help: Explanation;
}
/** What the script of the page and the GUI know of a view, as plain data. */
export interface ViewData {
  key: string; title: string; description: string; notation: LaidView['notation']; animation: LaidView['animation'];
  level: string | null; viewpoint: string | null; anchor: string | null; scope: string | null; mode: string | null;
  width: number; height: number; minFont: number;
  frames: Record<string, { name: string; description: string; status: Status; change: ChangeKind | null; members: string[] }>;
  nodes: Record<string, ViewDataNode>; edges: ViewDataEdge[];
  matrix: MatrixRow[] | null; pending: PendingQuestion[];
  /** Only in the summary map. */
  summary?: MapView['summary'];
}

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const f = (n: number) => Math.round(n * 10) / 10;
const LAYER_VAR: Record<Layer, string> = { business: 'biz', application: 'app', technology: 'tech', physical: 'tech', motivation: 'mot', strategy: 'str', implementation: 'impl', other: 'oth' };

// Edge styles per relationship type: dash pattern + markers (start/end).
const EDGE_STYLE: Record<EdgeType, { dash?: string; start?: string; end?: string }> = {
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

function markerDefs(prefix: string): string {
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

function roundedPolyline(pts: Point[], r = 12): string {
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

function textLines(lines: string[], cx: number, y: number, size: number, lh: number, cls: string, weight?: number): string {
  return lines.map((l, i) => `<text class="${cls}" x="${f(cx)}" y="${f(y + i * lh)}" font-size="${size}"${weight ? ` font-weight="${weight}"` : ''} text-anchor="middle" dominant-baseline="hanging">${esc(l)}</text>`).join('');
}

// ------------------------------------------------------------------ C4 shapes

const statusClass = (n: LaidNode) => (n.status && n.status !== 'active' ? ` st-${n.status}` : '');
const sketchy = (n: LaidNode) => n.status === 'draft' || n.change === 'added';
const INFERRED = '⚠︎';
const MARK: Record<ChangeKind, string> = { added: '+', changed: '~', removed: '−', retired: '−' };
const changeClass = (n: LaidNode) => `${n.change ? ` ch-${n.change}` : ''}${n.pending?.length ? ' pending' : ''}`;

/** Marks a nesting box shows in a row before its title (26px each; `amNodeBox` in layout.ts makes the same room). */
const rowMarks = (n: LaidNode) => (n.change ? 1 : 0) + (n.pending?.length ? 1 : 0) + (n.inferred ? 1 : 0);

/** Decorations over a node: sketch outline (changed), sketch strike (removed/retired), corner markers. */
function decorations(n: LaidNode, prefix: string, side = 'right'): string {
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

function c4Node(n: C4Shape, i: number, prefix: string): string {
  const { x, y, w, h } = n;
  const kind = n.external ? 'external' : n.c4Kind === 'softwareSystem' ? 'system' : n.c4Kind;
  const cls = `node c4 k-${kind}${n.isFocus ? ' focus' : ''}${n.isScope ? ' scope' : ''}${n.inferred ? ' inferred' : ''}${statusClass(n)}${sketchy(n) ? ' sketchy' : ''}${changeClass(n)}`;
  let shape: string;
  if (n.c4Kind === 'person') {
    shape = `<circle class="shape" cx="${f(x + w / 2)}" cy="${f(y + 30)}" r="28"/><rect class="shape" x="${f(x)}" y="${f(y + 50)}" width="${f(w)}" height="${f(h - 50)}" rx="34"/>`;
  } else if (n.queue) {
    // Message queue/topic: horizontal cylinder (C4-PlantUML ContainerQueue).
    const rx = 16, ry = h / 2;
    shape = `<path class="shape" d="M${f(x + rx)},${f(y)} h${f(w - 2 * rx)} a${rx},${f(ry)} 0 0,1 0,${f(h)} h${f(-(w - 2 * rx))} a${rx},${f(ry)} 0 0,1 0,${f(-h)} z"/>`
      + `<path class="rim" d="M${f(x + w - rx)},${f(y)} a${rx},${f(ry)} 0 0,0 0,${f(h)}"/>`;
  } else if (n.database) {
    const ry = 13;
    shape = `<path class="shape" d="M${f(x)},${f(y + ry)} a${f(w / 2)},${ry} 0 0,0 ${f(w)},0 a${f(w / 2)},${ry} 0 0,0 ${f(-w)},0 v${f(h - 2 * ry)} a${f(w / 2)},${ry} 0 0,0 ${f(w)},0 v${f(-(h - 2 * ry))}"/>`
      + `<path class="rim" d="M${f(x)},${f(y + ry)} a${f(w / 2)},${ry} 0 0,0 ${f(w)},0"/>`;
  } else {
    shape = `<rect class="shape" x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="12"/>`;
  }
  if (sketchy(n)) shape = handDrawn(shape, n.id, { w, h });
  const L = n.lines;
  const content = L.title.length * 25 + 6 + L.meta.length * 19 + (L.desc.length ? 10 + L.desc.length * 19 : 0);
  const top = y + n.headH + n.topH + (h - n.headH - n.topH - content) / 2 + (n.c4Kind === 'person' ? 4 : 0);
  const cx = x + w / 2;
  let t = textLines(L.title, cx, top, 20, 25, 'title', 700);
  t += textLines(L.meta, cx, top + L.title.length * 25 + 6, 15, 19, 'meta');
  if (L.desc.length) t += textLines(L.desc, cx, top + L.title.length * 25 + 6 + L.meta.length * 19 + 10, 15, 19, 'desc');
  const tip = `${n.name}${n.c4Label === '' ? '' : ` [${n.c4Label}${n.technology ? `: ${n.technology}` : ''}]`}${n.description ? `\n${n.description}` : ''}`;
  return `<g class="${cls}" data-node="${esc(n.id)}" style="--i:${i}" tabindex="0" role="button" aria-label="${esc(tip)}">${shape}${t}${decorations(n, prefix)}</g>`;
}

function c4Boundary(b: LaidBoundary): string {
  return `<g class="boundary" data-boundary="${esc(b.id)}"><rect x="${f(b.x)}" y="${f(b.y)}" width="${f(b.w)}" height="${f(b.h)}" rx="16"/>`
    + `<text class="b-title" x="${f(b.x + 22)}" y="${f(b.y + 16)}" font-size="20" font-weight="700" dominant-baseline="hanging">${esc(b.name)}</text>`
    + `<text class="b-meta" x="${f(b.x + 22)}" y="${f(b.y + 40)}" font-size="15" dominant-baseline="hanging">[${esc(b.c4Label)}]</text></g>`;
}

const GROUP_COLORS = 8;

/** A grouping frame: tinted box, chip with the name (C4 also says "AGRUPAMENTO"), preview mark on the chip. */
function groupFrame(fr: LaidFrame, compact: boolean): string {
  const c = seedOf(fr.id) % GROUP_COLORS;
  const sketchy = fr.status === 'draft' || fr.change === 'added';
  const cls = `gframe gc-${c}${sketchy ? ' sketchy' : ''}${fr.change ? ` ch-${fr.change}` : ''}`;
  const chipH = compact ? 36 : 56;
  const chipW = frameChipWidth(fr.name, compact, !!fr.change);
  const cx = fr.x + 14, cy = fr.y + 12;
  const mark = fr.change
    ? `<g class="mark m-${fr.change}"><circle cx="${f(cx + chipW - 18)}" cy="${f(cy + 18)}" r="11"/><text x="${f(cx + chipW - 18)}" y="${f(cy + 19)}" font-size="16" font-weight="700" text-anchor="middle" dominant-baseline="middle">${MARK[fr.change]}</text></g>`
    : '';
  return `<g class="${cls}" data-frame="${esc(fr.id)}">`
    + `<rect class="f-box" x="${f(fr.x)}" y="${f(fr.y)}" width="${f(fr.w)}" height="${f(fr.h)}" rx="18"/>`
    + (sketchy ? sketchOutline(fr.x, fr.y, fr.w, fr.h, 18, `frame:${fr.key ?? fr.id}`) : '')
    + `<g class="f-chip" tabindex="0" role="button" aria-label="Agrupamento ${esc(fr.name)}">`
    + `<rect x="${f(cx)}" y="${f(cy)}" width="${f(chipW)}" height="${chipH}" rx="10"/>`
    + `<circle class="f-dot" cx="${f(cx + 18)}" cy="${f(cy + 18)}" r="6"/>`
    + `<text class="f-name" x="${f(cx + 32)}" y="${f(cy + 19)}" font-size="17" dominant-baseline="middle">${esc(fr.name)}</text>`
    + (compact ? '' : `<text class="f-kind" x="${f(cx + 16)}" y="${f(cy + 42)}" font-size="15" dominant-baseline="middle">AGRUPAMENTO</text>`)
    + `${mark}</g></g>`;
}

// ------------------------------------------------------------------ ArchiMate shapes

function amNode(n: AmShape, i: number, prefix: string): string {
  const { x, y, w, h } = n;
  const spec = ELEMENT_TYPES[n.type];
  const lv = LAYER_VAR[n.layer];
  const rx = spec.icon === 'service' ? h / 2 : spec.aspect === 'behavior' ? 14 : spec.icon === 'value-stream' ? 4 : 3;
  const cls = `node am${n.isParent ? ' parent' : ''} l-${lv}${n.whereFrame ? ' where-frame' : ''}${n.isAnchor ? ' anchor' : ''}${n.role ? ` r-${n.role}` : ''}${n.inferred ? ' inferred' : ''}${statusClass(n)}${sketchy(n) ? ' sketchy' : ''}${changeClass(n)}`;
  const icon = ICONS[spec.icon] ?? '';
  const nameTop = y + (h - n.lines.title.length * 22) / 2;
  const tip = `${n.name} — ${spec.label}${n.technology ? ` [${n.technology}]` : ''}${n.description ? `\n${n.description}` : ''}${n.nestTip ? `\n${n.nestTip}` : ''}`;
  let shape = `<rect class="shape" x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${f(rx)}"/>`;
  if (sketchy(n)) shape = handDrawn(shape, n.id, { w, h });
  if (n.isParent) {
    // A nesting box: the element's own shape (lighter), name at the top left, icon at the top right; children on top.
    const shift = 26 * rowMarks(n);
    return `<g class="${cls}" data-node="${esc(n.id)}" data-distance="${n.distance ?? ''}" style="--i:${i}" tabindex="0" role="button" aria-label="${esc(tip)}">`
      + shape
      + (icon ? `<g class="icon" transform="translate(${f(x + w - 36)},${f(y + 8)})">${icon}</g>` : '')
      + `<text class="title" x="${f(x + 14 + shift)}" y="${f(y + 28)}" font-size="17" font-weight="650">${esc(n.name)}</text>`
      + decorations(n, prefix, 'left') + '</g>';
  }
  return `<g class="${cls}" data-node="${esc(n.id)}" data-distance="${n.distance ?? ''}" style="--i:${i}" tabindex="0" role="button" aria-label="${esc(tip)}">`
    + shape
    + (icon ? `<g class="icon" transform="translate(${f(x + w - 36)},${f(y + 8)})">${icon}</g>` : '')
    + textLines(n.lines.title, x + w / 2 - 6, nameTop, 17, 22, 'title', 650)
    + (n.distance !== null && n.distance !== undefined && !n.isAnchor ? `<text class="dist" x="${f(x + 10)}" y="${f(y + h - 8)}" font-size="15">${n.role === 'dependent' ? '↑' : n.role === 'supporter' ? '↓' : '↕'}${n.distance}</text>` : '')
    + decorations(n, prefix, 'left') + '</g>';
}

function band(b: Band, layers: Layer[]): string {
  const lv = LAYER_VAR[b.layer];
  const cy = b.y + b.height / 2;
  return `<g class="band b-${lv}" data-layer="${b.layer}" style="--b:${layers.indexOf(b.layer)}"><rect x="${f(b.x)}" y="${f(b.y)}" width="${f(b.width)}" height="${f(b.height)}"/>`
    + (b.vertical ? `<text x="${f(b.x + b.width / 2)}" y="28" font-size="16" font-weight="700" text-anchor="middle" dominant-baseline="middle">${esc(b.label.toUpperCase())}</text></g>` : `<text x="28" y="${f(cy)}" font-size="16" font-weight="700" text-anchor="middle" dominant-baseline="middle" transform="rotate(-90 28 ${f(cy)})">${esc(b.label.toUpperCase())}</text></g>`);
}

// ------------------------------------------------------------------ edges

function edge(e: LaidEdge, prefix: string, showLabel: boolean): string {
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

// ------------------------------------------------------------------ legend

// A tiny inline SVG line drawn with the same markers/dashes as the diagram (markers from the global "lg" defs).
function relSample(type: EdgeType, { derived = false, accessType }: { derived?: boolean; accessType?: string } = {}): string {
  const st = EDGE_STYLE[type] ?? {};
  let start = st.start, end = st.end;
  if (type === 'access' && accessType === 'readwrite') start = 'open-s';
  const dash = derived ? '12 7' : st.dash;
  return `<svg class="sample" viewBox="0 0 64 20" width="64" height="20" aria-hidden="true"><line x1="${start ? 20 : 4}" y1="10" x2="${end ? 44 : 60}" y2="10" stroke="var(--edge)" stroke-width="2.4"${dash ? ` stroke-dasharray="${dash}"` : ''}${derived ? ' opacity=".75"' : ''}${start ? ` marker-start="url(#lg-${start}-base)"` : ''}${end ? ` marker-end="url(#lg-${end}-base)"` : ''}/></svg>`;
}

function legend(v: LaidView): string {
  const items: string[] = [];
  if (v.notation === 'c4') {
    const kinds = new Map<string | null | undefined, string | null | undefined>();
    for (const n of v.nodes) if (n.c4Label !== '') kinds.set(n.external ? 'external' : n.c4Kind, n.external ? 'Externo' : n.c4Label);
    for (const [k, l] of kinds) items.push(`<li><i class="sw c4-${k === 'softwareSystem' ? 'system' : k}"></i>${esc(l)}</li>`);
    if (v.nodes.some(n => n.queue)) items.push(`<li><svg class="sample" viewBox="0 0 64 20" width="64" height="20" aria-hidden="true"><path d="M8,2 h48 a6,8 0 0,1 0,16 h-48 a6,8 0 0,1 0,-16 z M56,2 a6,8 0 0,0 0,16" fill="var(--c4-container)" stroke="var(--edge)" stroke-width="1.4"/></svg><span><b>fila / tópico</b> — mensageria (publica → tópico ← consome)</span></li>`);
    items.push(v.summary
      ? '<li><i class="ln dash"></i><span><b>ligações</b> — entre as duas unidades, somados os dois sentidos</span></li>'
      : `<li>${relSample('uses')}<span><b>usa</b> — consumidor → provedor</span></li>`);
  } else {
    for (const l of v.layers!) items.push(`<li><i class="sw am-${LAYER_VAR[l]}"></i>${esc(LAYER_LABELS[l])}</li>`);
    for (const t of [...new Set(v.edges.map(e => e.type))]) {
      const g = GLOSSARY.types[t];
      items.push(`<li>${relSample(t)}<span><b>${esc(g?.label ?? t)}</b> — ${esc(g?.reading.split(':')[1]?.split('.')[0]?.trim() ?? '')}</span></li>`);
    }
    if (v.edges.some(e => e.derived)) items.push(`<li>${relSample('serving', { derived: true })}<span><b>derivada</b> — via elementos ocultos</span></li>`);
  }
  if (v.frames?.length) {
    items.push(`<li><svg class="sample" viewBox="0 0 64 20" width="64" height="20" aria-hidden="true"><g class="gframe gc-${seedOf(v.frames[0].id) % GROUP_COLORS}"><rect class="f-box" x="3" y="2" width="58" height="16" rx="5"/></g></svg><span><b>agrupamento</b> — moldura dos membros de uma plataforma ou grupo</span></li>`);
  }
  if (v.nodes.some(n => n.status === 'draft') || v.edges.some(e => e.status === 'draft')) {
    items.push(`<li><svg class="sample sketch-sample" viewBox="0 0 64 20" width="64" height="20" aria-hidden="true">${handDrawn('<rect class="shape" x="4" y="3" width="56" height="14" rx="3"/>', 'legend', { w: 56, h: 14 })}</svg><span><b>rascunho</b> — em discussão (draft)</span></li>`);
  }
  const markSample = (cls: string, glyph: string) => `<svg class="sample" viewBox="0 0 64 20" width="64" height="20" aria-hidden="true"><g class="mark ${cls}"><circle cx="32" cy="10" r="9"/><text x="32" y="11" font-size="13" font-weight="700" text-anchor="middle" dominant-baseline="middle">${glyph}</text></g></svg>`;
  if (v.nodes.some(n => n.status === 'planned')) {
    items.push('<li><svg class="sample" viewBox="0 0 64 20" width="64" height="20" aria-hidden="true"><rect x="4" y="3" width="56" height="14" rx="3" fill="none" stroke="var(--edge)" stroke-width="2" stroke-dasharray="9 4"/></svg><span><b>planejado</b> — ainda não existe</span></li>');
  }
  if (v.nodes.some(n => n.inferred)) items.push(`<li>${markSample('m-inferred', INFERRED)}<span><b>inferido</b> — deduzido, falta confirmar</span></li>`);
  if (v.pending?.length || [...v.nodes, ...v.edges].some(x => x.change || x.pending?.length)) {
    items.push('<li><b>mudanças da prévia</b></li>',
      `<li>${markSample('m-added', '+')}<span>novo neste delta (em esboço)</span></li>`,
      `<li>${markSample('m-changed', '~')}<span>alterado (contorno em esboço)</span></li>`,
      `<li>${markSample('m-removed', '−')}<span>removido ou desativado (riscado)</span></li>`,
      `<li>${markSample('m-pending', '?')}<span>decisão pendente no plano</span></li>`);
  }
  if (v.summary) return `<ul>${items.join('')}</ul>`;
  return `<ul>${items.join('')}</ul><button class="linkish" data-act="glossary">Como ler as relações?</button>`;
}

function glossaryHtml(types: Set<EdgeType>): string {
  const order: EdgeType[] = ['uses', 'serving', 'realization', 'assignment', 'access', 'composition', 'aggregation', 'triggering', 'flow', 'influence', 'specialization', 'association'];
  const shown = order.filter(t => types.has(t));
  const rest = order.filter(t => !types.has(t));
  const entry = (t: EdgeType) => {
    const g = GLOSSARY.types[t];
    return `<article id="gl-${t}" class="gl-entry"><header>${relSample(t, { accessType: t === 'access' ? 'readwrite' : undefined })}<h4>${esc(g.label)}</h4></header>`
      + `<p>${esc(g.meaning)}</p><p class="gl-read">${esc(g.reading)}</p><p class="gl-ex">Ex.: ${esc(g.example)}</p><p class="gl-not">${esc(g.notation)}</p></article>`;
  };
  return `<section id="glossary"><h3>Como ler as relações</h3>`
    + `<div class="gl-grid">${shown.map(entry).join('')}</div>`
    + (rest.length ? `<details><summary>Outras relações ArchiMate</summary><div class="gl-grid">${rest.map(entry).join('')}</div></details>` : '')
    + `<article class="gl-entry gl-derived"><header>${relSample('serving', { derived: true })}<h4>relação derivada</h4></header><p>${esc(GLOSSARY.derived)}</p></article>`
    + `<h3>Confusões comuns</h3><dl class="gl-faq">${GLOSSARY.confusions.map(c => `<dt>${esc(c.q)}</dt><dd>${esc(c.a)}</dd>`).join('')}</dl></section>`;
}

// ------------------------------------------------------------------ page

/** The questions about the view itself (they have no box to sit on): a label in the corner that opens the list. */
function viewPending(v: LaidView): string {
  if (!v.pending?.length) return '';
  const n = v.pending.length;
  return `<div class="view-pending"><details><summary><i aria-hidden="true">?</i>${n === 1 ? '1 decisão pendente nesta visão' : `${n} decisões pendentes nesta visão`}</summary></details>`
    + `<ul>${v.pending.map(q => `<li>${esc(q.question)}</li>`).join('')}</ul></div>`;
}

function viewSvg(v: LaidView, idx: number): string {
  const prefix = `v${idx}`;
  const W = Math.ceil(v.width), H = Math.ceil(v.height);
  const showLabels = v.edgeLabels ?? v.notation === 'c4';
  const parts: string[] = [];
  const frames = (v.frames ?? []).map(fr => groupFrame(fr, v.notation === 'archimate'));
  if (v.notation === 'c4') parts.push(...frames, ...v.boundaries.map(c4Boundary));
  else parts.push(...v.bands.map(b => band(b, v.layers!)), ...frames);
  const edges = v.edges.map(e => edge(e, prefix, showLabels)).join('');
  // nesting boxes before their descendants, so children are drawn on top
  const depthOf = new Map<string, number>();
  const byId = new Map(v.nodes.map(n => [n.id, n]));
  const depth = (n: LaidNode): number => (depthOf.has(n.id) ? depthOf.get(n.id)! : (depthOf.set(n.id, n.nestedIn && byId.has(n.nestedIn) ? depth(byId.get(n.nestedIn)!) + 1 : 0), depthOf.get(n.id)!));
  const ordered = [...v.nodes].sort((a, b) => depth(a) - depth(b));
  // nesting boxes go under the edges (an edge inside a box is not covered by its fill); one --i sequence for both groups
  // the layout of each notation fills in what its shapes read
  const draw = (n: LaidNode, i: number) => v.notation === 'c4' ? c4Node(n as C4Shape, i, prefix) : amNode(n as AmShape, i, prefix);
  const parents = ordered.map((n, i) => n.isParent ? draw(n, i) : '').join('');
  const nodes = ordered.map((n, i) => n.isParent ? '' : draw(n, i)).join('');
  return `<svg class="diagram n-${v.notation}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" data-w="${W}" data-h="${H}" role="img" aria-label="${esc(v.title)}" xmlns="http://www.w3.org/2000/svg">`
    + markerDefs(prefix)
    + `<rect class="bgrect" x="0" y="0" width="${W}" height="${H}"/>`
    + `<g class="content">${parts.join('')}${parents ? `<g class="nodes parents">${parents}</g>` : ''}<g class="edges">${edges}</g><g class="nodes">${nodes}</g></g></svg>`;
}

export function viewData(v: LaidView): ViewData {
  // layer of the outermost nesting box: a nested child is shown with that box's band
  const byId = new Map(v.nodes.map(n => [n.id, n]));
  const band = (n: LaidNode): Layer | undefined => (n.nestedIn && byId.has(n.nestedIn) ? band(byId.get(n.nestedIn)!) : n.layer);
  return {
    key: v.key, title: v.title, description: v.description, notation: v.notation, animation: v.animation,
    level: v.level ?? null, viewpoint: v.viewpoint ?? null, anchor: v.anchor ?? null, scope: v.scope ?? null, mode: v.mode ?? null,
    width: Math.ceil(v.width), height: Math.ceil(v.height), minFont: v.minFont,
    frames: Object.fromEntries((v.frames ?? []).map(fr => [fr.id, {
      name: fr.name, description: fr.description ?? '', status: fr.status ?? 'active', change: fr.change ?? null,
      members: v.nodes.filter(n => n.group === fr.id).map(n => n.id),
    }])),
    nodes: Object.fromEntries(v.nodes.map(n => [n.id, {
      name: n.name, typeLabel: ELEMENT_TYPES[n.type as ElementType]?.label, c4Label: n.c4Label ?? null, layer: n.layer,
      technology: n.technology ?? '', description: n.description ?? '', tags: n.tags ?? [], properties: n.properties ?? {},
      distance: n.distance ?? null, role: n.role ?? null, isAnchor: !!n.isAnchor, inferred: !!n.inferred, status: n.status ?? 'active', statusReason: n.statusReason ?? '', change: n.change ?? null, changeFields: n.changeFields ?? [], pending: n.pending ?? [],
      nestedIn: n.nestedIn ?? null, band: band(n), ...(n.whereFrame ? { whereFrame: true } : {}),
      x: n.x, y: n.y, w: n.w, h: n.h,
    }])),
    edges: v.edges.map(e => ({
      id: e.id, from: e.from, to: e.to, type: e.type, label: e.label ?? '', technology: e.technology ?? '', derived: !!e.derived, via: e.via ?? [], step: e.step ?? null, change: e.change ?? null, pending: e.pending ?? [],
      help: explainEdge(e, Object.fromEntries(v.nodes.map(n => [n.id, { name: n.name, type: n.type }])), v.notation),
    })),
    matrix: v.matrix ?? null, pending: v.pending ?? [],
    ...(v.summary ? { summary: v.summary } : {}),
  };
}

/** The saved base a page came from: its revision and date (shown), and the hash of what the page depends on (see outputs.ts). */
export interface PageSource { revision: number; updated?: string; version: string }

// `docs`: id -> safe HTML (node-doc.docToHtml). Kept once per node, in a block of its own after the page script (the browser
// reaches it with the diagram already up) that is parsed only when a drawer opens, and only for nodes in some view; the
// embed has no drawer, so it never carries them.
// `failed` ({ title, reason }): the views left out of the page, listed in a fixed notice.
// `source`: shown and stamped only on a page of a saved base, never on an embed or a preview.
export function renderHtml({ title, subtitle = '', views, preview, embed = false, docs, failed = [], source }: {
  title: string; subtitle?: string; views: LaidView[]; preview?: { label: string }; embed?: boolean; docs?: Record<string, string>; failed?: { title: string; reason: string }[];
  source?: PageSource;
}): string {
  const from = embed || preview ? undefined : source;
  const about = [subtitle, ...(from ? [`revisão ${from.revision}`, from.updated] : [])].filter(Boolean).join(' · ');
  const data = views.map(viewData);
  const inViews = new Set(views.flatMap(v => v.nodes.map(n => n.id)));
  const pageDocs = embed ? {} : Object.fromEntries(Object.entries(docs ?? {}).filter(([id, h]) => inViews.has(id) && h));
  const json = JSON.stringify({ title, minScreenPx: MIN_SCREEN_PX, views: data, ...(embed ? { embed: true } : {}) }).replace(/</g, '\\u003c');
  const docsBlock = Object.keys(pageDocs).length ? `<script id="archlens-docs" type="application/json">${JSON.stringify(pageDocs).replace(/</g, '\\u003c')}</script>` : '';
  const sections = views.map((v, i) => `<section class="view" data-view="${esc(v.key)}" data-index="${i}"${i ? ' hidden' : ''}>${viewSvg(v, i)}<div class="legend" hidden>${legend(v)}</div>${v.summary && !embed ? `<div class="summary-note" role="note">${esc(summaryNote(v.summary))}</div>` : ''}${viewPending(v)}</section>`).join('');
  const options = views.map((v, i) => `<option value="${esc(v.key)}"${i ? '' : ' selected'}>${i + 1}. ${esc(v.title)}</option>`).join('');
  // Embed: the bar is gone, so its height is zero. Keep the space in ":root {": scripts/gen-ask.mjs (themeColors)
  // reads the first ":root" followed directly by "{" in this file, which must stay the theme block of CSS.
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${DIAGRAM_CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">${from ? `\n<meta name="archlens-source" content="revision=${from.revision} version=${esc(from.version)}">` : ''}
<title>${esc(title)}</title>
<style>${CSS}</style>${embed ? '\n<style>:root {--bar-h:0px}</style>' : ''}${views.some(v => v.summary) ? `\n<style>${SUMMARY_CSS}</style>` : ''}${views.some(v => v.pending?.length) ? `\n<style>${PENDING_CSS}</style>` : ''}${failed.length ? `\n<style>${FAILED_CSS}</style>` : ''}
</head>
<body${preview ? ' class="preview"' : ''}>
${embed ? '' : `<header class="bar">
  <div class="brand"><strong>${esc(title)}</strong>${about ? `<span>${esc(about)}</span>` : ''}</div>
  <nav class="views">
    <button data-act="prev" title="Visão anterior (←)">‹</button>
    <select id="viewSelect" aria-label="Visão">${options}</select>
    <button data-act="next" title="Próxima visão (→)">›</button>
  </nav>
  <div class="tools">
    <button data-act="play" title="Animar (espaço)">▶ Animar</button>
    <button data-act="flow" title="Partículas de fluxo (A)">Fluxo</button>
    <button data-act="labels" title="Rótulos das relações (R)">Rótulos</button>
    <button data-act="matrix" title="Matriz de impacto (M)" hidden>Matriz</button>
    <button data-act="legend" title="Legenda (L)">Legenda</button>
    <button data-act="fit" title="Ajustar à largura (0)">Ajustar</button>
    <button data-act="theme" title="Tema claro/escuro (T)">Tema</button>
    <button data-act="export" title="Exportar SVG / PNG (E)">Exportar</button>
    <button data-act="present" class="primary" title="Modo apresentação (P)">Apresentar</button>
  </div>
</header>
`}${preview ? `<div class="preview-banner" role="status">PRÉVIA · não é a base oficial — ${esc(preview.label)}</div>` : ''}
<svg class="defs" width="0" height="0" aria-hidden="true" focusable="false">${markerDefs('lg')}</svg>
<main class="stage">${sections}</main>
${failed.length ? failedNotice(failed) : ''}<div class="hovercard" role="tooltip" hidden></div>
<div class="caption" hidden></div>
${embed ? '' : `<div class="legibility" hidden></div>
<aside class="drawer" aria-hidden="true"><button class="close" data-act="close" aria-label="Fechar">×</button><div class="drawer-body"></div></aside>
`}<div class="sheet" hidden><div class="sheet-head"><strong>Matriz de dependência</strong><button data-act="matrix">Fechar</button></div><div class="sheet-body"></div></div>
<div class="export-menu" hidden><button data-act="svg">Baixar SVG</button><button data-act="png">Baixar PNG (2×)</button></div>
<div class="help" hidden>
  <button class="close" data-act="help" aria-label="Fechar">×</button>
  <section><h3>Atalhos</h3>
  <ul><li><kbd>←</kbd>/<kbd>→</kbd> visão anterior/próxima</li><li><kbd>P</kbd> apresentação (tela cheia)</li><li><kbd>0</kbd> ajustar à largura</li><li><kbd>F</kbd> focar o nó selecionado</li><li>roda do mouse / arrastar: zoom e pan</li><li>passar o mouse: prévia das ligações e explicação da relação</li><li>clique numa relação: fixa a explicação</li><li><kbd>Espaço</kbd> animar · <kbd>A</kbd> fluxo · <kbd>R</kbd> rótulos</li><li><kbd>M</kbd> matriz · <kbd>L</kbd> legenda · <kbd>G</kbd> glossário · <kbd>T</kbd> tema · <kbd>E</kbd> exportar</li><li><kbd>Esc</kbd> limpar seleção</li></ul></section>
  ${glossaryHtml(new Set(views.flatMap(v => v.edges.map(e => e.type))))}
</div>
<script id="archlens-data" type="application/json">${json}</script>
<script>${CLIENT}</script>${docsBlock}
</body>
</html>
`;
}

const CSS = `
:root{
  --bar-h:56px;
  --bg:#f6f7f9;--panel:#ffffff;--ink:#18202c;--muted:#5a6475;--line:#d8dce3;--edge:#535f70;--up:#1c6fd1;--down:#e0560b;--focus:#f2b705;
  --c4-person:#0b3d78;--c4-system:#1168bd;--c4-container:#3f86d0;--c4-component:#8cc0f2;--c4-external:#8791a1;--c4-ink:#ffffff;--c4-component-ink:#0b2540;--boundary:#7d8799;
  --biz:#fff5a8;--biz-s:#a89a2c;--app:#b6eef6;--app-s:#338fa0;--tech:#cbe8b9;--tech-s:#558f42;--mot:#dcd6ff;--mot-s:#6f62c9;--str:#f6dcaa;--str-s:#ae8330;--impl:#ffdfe3;--impl-s:#b85f6c;--oth:#ffffff;--oth-s:#8f8f8f;
  --band-biz:#fffbe0;--band-app:#e9fafc;--band-tech:#eef8e8;--band-mot:#f1efff;--band-str:#fdf4e3;--band-impl:#fff1f3;--band-oth:#f7f7f7;
  --am-ink:#18202c;
  --g0:#6a4bd6;--g1:#c2417a;--g2:#0d8577;--g3:#a8571c;--g4:#6b7a1e;--g5:#3949ab;--g6:#8e3fa0;--g7:#b23b3b;--g-fill:.07;
  --sketch-ink:#0b3d78;--removed:#b3261e;--pending:#f2a900;
  color-scheme:light;
}
:root[data-theme="dark"]{
  --bg:#10141b;--panel:#18202a;--ink:#e8edf4;--muted:#98a3b4;--line:#2a3340;--edge:#a9b4c4;--up:#5aa7ff;--down:#ff8a4c;--focus:#ffd24a;
  --c4-person:#1d5aa3;--c4-system:#2a78c9;--c4-container:#4a93dc;--c4-component:#9ccaf5;--c4-external:#5d6778;--boundary:#8190a6;
  --biz:#5a5220;--biz-s:#d7c44e;--app:#17454e;--app-s:#56c3d6;--tech:#28481f;--tech-s:#86c96c;--mot:#353061;--mot-s:#a79cf0;--str:#5a4520;--str-s:#e0b25a;--impl:#5a2a31;--impl-s:#ee97a3;--oth:#232b36;--oth-s:#8f98a6;
  --band-biz:#1d1b10;--band-app:#101e22;--band-tech:#121c10;--band-mot:#18162a;--band-str:#1f1910;--band-impl:#221316;--band-oth:#161b22;
  --am-ink:#eef2f7;
  --g0:#a08cff;--g1:#f07aac;--g2:#4fd1c0;--g3:#f0a060;--g4:#c3d36a;--g5:#8ea2ff;--g6:#d58cf0;--g7:#ff8a8a;--g-fill:.11;
  --sketch-ink:#9cc8f5;--removed:#ff6b5e;--pending:#ffd24a;
  color-scheme:dark;
}
*{box-sizing:border-box}
[hidden]{display:none!important}
html,body{margin:0;height:100%;background:var(--bg);color:var(--ink);font:15px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;overflow:hidden}
button,select{font:inherit;color:inherit}
.bar{position:fixed;inset:0 0 auto 0;height:var(--bar-h);display:flex;align-items:center;gap:16px;padding:0 16px;background:var(--panel);border-bottom:1px solid var(--line);z-index:20;transition:transform .25s ease}
.brand{display:flex;flex-direction:column;min-width:0;flex:0 1 auto}
.brand strong{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.brand span{font-size:12px;color:var(--muted)}
.views{display:flex;align-items:center;gap:6px;flex:1 1 auto;min-width:0}
.views select{flex:1 1 auto;min-width:0;width:100%;padding:6px 8px;border:1px solid var(--line);border-radius:8px;background:var(--bg)}
.tools{display:flex;gap:6px;flex-wrap:nowrap;overflow-x:auto}
.bar button{padding:6px 10px;border:1px solid var(--line);border-radius:8px;background:var(--bg);cursor:pointer;white-space:nowrap}
.bar button:hover{border-color:var(--muted)}
.bar button.on{background:var(--ink);color:var(--bg)}
.bar button.primary{background:var(--c4-system);border-color:var(--c4-system);color:#fff}
.stage{position:fixed;inset:var(--bar-h) 0 0 0;display:flex;align-items:center;justify-content:center}
.view{width:100%;height:100%;display:flex;align-items:center;justify-content:center;position:relative}
svg.diagram{display:block;width:100%;height:100%;cursor:grab;touch-action:none;user-select:none}
svg.diagram.panning{cursor:grabbing}
.bgrect{fill:transparent}
body.presenting .bar{transform:translateY(-100%)}
body.presenting.reveal-top .bar{transform:none}
body.presenting .stage{inset:0}
/* C4 */
.node .shape{stroke-width:2;transition:filter .2s,opacity .25s}
.k-person .shape{fill:var(--c4-person);stroke:color-mix(in srgb,var(--c4-person) 70%,#000)}
.k-system .shape{fill:var(--c4-system);stroke:color-mix(in srgb,var(--c4-system) 70%,#000)}
.k-container .shape{fill:var(--c4-container);stroke:color-mix(in srgb,var(--c4-container) 70%,#000)}
.k-component .shape{fill:var(--c4-component);stroke:color-mix(in srgb,var(--c4-component) 65%,#000)}
.k-external .shape{fill:var(--c4-external);stroke:color-mix(in srgb,var(--c4-external) 70%,#000)}
.node.c4 .rim{fill:none;stroke:rgba(255,255,255,.55);stroke-width:2}
.node.c4 text{fill:var(--c4-ink)}
.node.k-component text{fill:var(--c4-component-ink)}
.node.c4 .meta,.node.c4 .desc{opacity:.9}
.node.focus .shape,.node.anchor .shape{stroke:var(--focus);stroke-width:5}
.node.st-deprecated{opacity:.55}
.node.st-deprecated .shape{stroke-dasharray:3 4}
.node.st-planned .shape{stroke-dasharray:14 5;stroke-width:3}
.node.k-person{--sk:var(--c4-person)}.node.k-system{--sk:var(--c4-system)}.node.k-container{--sk:var(--c4-container)}.node.k-component{--sk:var(--c4-component)}.node.k-external{--sk:var(--c4-external)}
.node.l-biz{--sk:var(--biz-s)}.node.l-app{--sk:var(--app-s)}.node.l-tech{--sk:var(--tech-s)}.node.l-mot{--sk:var(--mot-s)}.node.l-str{--sk:var(--str-s)}.node.l-impl{--sk:var(--impl-s)}.node.l-oth{--sk:var(--oth-s)}
.node.sketchy .shape{fill-opacity:.05;stroke:none;stroke-dasharray:none}
.node.sketchy .rim{stroke:none}
.sk-fill,.sk-line,.sk-edge,.sk-strike,.ch-outline{fill:none;stroke-linecap:round;stroke-linejoin:round}
.node.sketchy .sk-fill{stroke:var(--sk,var(--sketch-ink));stroke-width:1;stroke-opacity:.55}
.node.sketchy .sk-line{stroke:var(--sketch-ink);stroke-width:1.8}
.node.sketchy.st-planned .sk-line{stroke-dasharray:14 7}
.node.c4.sketchy text,.node.am.sketchy text{fill:var(--sketch-ink)}
.node.sketchy text{paint-order:stroke;stroke:var(--bg);stroke-width:4px;stroke-linejoin:round}
.edge .line.sk-under{stroke-opacity:0}
.edge .sk-edge{stroke:var(--sketch-ink);stroke-width:2}
.dimming .node:not(.lit) .sk-fill,.dimming .node:not(.lit) .sk-line{opacity:.18}
.dimming .edge.lit .sk-edge{stroke:var(--down);stroke-width:3}
.sketch-sample .shape{fill:none;stroke:none}.sketch-sample .sk-fill{stroke:var(--c4-container);stroke-width:.8;stroke-opacity:.55}.sketch-sample .sk-line{stroke:var(--sketch-ink);stroke-width:1.4}
.node.sketchy.focus .shape,.node.sketchy.anchor .shape{stroke:var(--focus);stroke-width:5}
.node.ch-removed,.node.ch-retired,.edge.ch-removed{opacity:.5}
.node.where-frame{opacity:.55}
.edge.ch-changed .sk-edge{stroke-width:3}
.node .sk-strike{stroke:var(--removed);stroke-width:3}
.node .ch-outline{fill:none;stroke:var(--sketch-ink);stroke-width:2.2}
.mark circle{fill:var(--panel);stroke:var(--sketch-ink);stroke-width:1.8}
.mark text{fill:var(--sketch-ink)}
.mark.m-removed circle,.mark.m-retired circle{stroke:var(--removed)}
.mark.m-removed text,.mark.m-retired text{fill:var(--removed)}
.mark.m-pending circle{fill:var(--pending);stroke:var(--pending)}
.mark.m-pending text{fill:#1a1a1a}
.node .mark text,.node.c4 .mark text,.node.am .mark text{fill:var(--sketch-ink)}
.node .mark.m-removed text,.node .mark.m-retired text,.node.c4 .mark.m-removed text,.node.c4 .mark.m-retired text,.node.am .mark.m-removed text,.node.am .mark.m-retired text{fill:var(--removed)}
.node .mark.m-pending text,.node.c4 .mark.m-pending text,.node.am .mark.m-pending text{fill:#1a1a1a}
.preview-banner{position:fixed;inset:var(--bar-h) 0 auto 0;height:32px;display:flex;align-items:center;justify-content:center;padding:0 16px;background:var(--pending);color:#1a1a1a;font-weight:600;font-size:14px;z-index:19;text-align:center}
body.preview .stage{inset:calc(var(--bar-h) + 32px) 0 0 0}
body.presenting .preview-banner{top:0}
body.presenting.preview .stage{inset:32px 0 0 0}
body.preview .drawer{top:calc(var(--bar-h) + 44px)}
body.presenting.preview .drawer{top:44px}
.boundary rect{fill:none;stroke:var(--boundary);stroke-width:2.2;stroke-dasharray:12 7}
.boundary text{fill:var(--muted)}
.boundary .b-title{fill:var(--ink)}
/* ArchiMate */
.node.am .shape{stroke-width:1.8}
.node.am.parent .shape{fill-opacity:.55}
.node.am text{fill:var(--am-ink)}
.node.am .icon{color:var(--am-ink);opacity:.8}
.node.am .dist{fill:var(--muted)!important;font-weight:700}
.l-biz .shape{fill:var(--biz);stroke:var(--biz-s)}.l-app .shape{fill:var(--app);stroke:var(--app-s)}.l-tech .shape{fill:var(--tech);stroke:var(--tech-s)}
.l-mot .shape{fill:var(--mot);stroke:var(--mot-s)}.l-str .shape{fill:var(--str);stroke:var(--str-s)}.l-impl .shape{fill:var(--impl);stroke:var(--impl-s)}.l-oth .shape{fill:var(--oth);stroke:var(--oth-s);stroke-dasharray:6 4}
.band rect{stroke:var(--line);stroke-width:1}
.b-biz rect{fill:var(--band-biz)}.b-app rect{fill:var(--band-app)}.b-tech rect{fill:var(--band-tech)}.b-mot rect{fill:var(--band-mot)}.b-str rect{fill:var(--band-str)}.b-impl rect{fill:var(--band-impl)}.b-oth rect{fill:var(--band-oth)}
.band text{fill:var(--muted);letter-spacing:.12em}
/* edges */
.edge .line{fill:none;stroke:var(--edge);stroke-width:2.4;transition:opacity .25s,stroke .2s}
.edge.t-association .line{stroke-width:1.8}
.edge.derived .line{opacity:.75}
.edge .hit{fill:none;stroke:transparent;stroke-width:18;pointer-events:stroke}
.edge .flow{fill:none;stroke:var(--edge);stroke-width:7;stroke-linecap:round;stroke-dasharray:0 34;opacity:0;pointer-events:none}
body.flowing .edge .flow{opacity:.9;animation:march 1.1s linear infinite}
@keyframes march{to{stroke-dashoffset:-34}}
.elabel rect{fill:var(--bg);opacity:.92;stroke:var(--line)}
.elabel .etext{fill:var(--ink)}
.elabel.on-demand{display:none}
body.labels .elabel.on-demand,.edge.up .elabel.on-demand,.edge.down .elabel.on-demand{display:inline}
.edge.up .line,.edge.up .flow{stroke:var(--up);stroke-width:3.4}
.edge.down .line,.edge.down .flow{stroke:var(--down);stroke-width:3.4}
.edge.up .flow,.edge.down .flow{opacity:.9;animation:march 1.1s linear infinite}
/* dimming during trace/animation */
.dimming .node:not(.lit) .shape,.dimming .node:not(.lit) text,.dimming .node:not(.lit) .icon{opacity:.18}
.dimming .edge:not(.up):not(.down):not(.lit){opacity:.1}
.dimming .edge.lit .line{stroke:var(--down);stroke-width:3.4}
.node.sel .shape{stroke:var(--focus);stroke-width:5}
.node.pulse .shape{animation:pulse 1s ease-out}
@keyframes pulse{0%{filter:drop-shadow(0 0 0 var(--focus))}40%{filter:drop-shadow(0 0 14px var(--focus))}100%{filter:drop-shadow(0 0 0 transparent)}}
/* intro */
.intro .node{animation:pop .5s cubic-bezier(.2,.8,.2,1.2) both;animation-delay:calc(var(--i) * 45ms)}
.intro .edge{animation:fade .6s ease both;animation-delay:calc(var(--n) * 45ms + 150ms)}
.intro .band{animation:fade .5s ease both;animation-delay:calc(var(--b) * 160ms)}
.intro .boundary{animation:fade .5s ease both}
.gc-0{--gc:var(--g0)}.gc-1{--gc:var(--g1)}.gc-2{--gc:var(--g2)}.gc-3{--gc:var(--g3)}.gc-4{--gc:var(--g4)}.gc-5{--gc:var(--g5)}.gc-6{--gc:var(--g6)}.gc-7{--gc:var(--g7)}
.gframe .f-box{fill:var(--gc);fill-opacity:var(--g-fill);stroke:var(--gc);stroke-width:2}
.gframe.sketchy .f-box{stroke:none}
.gframe .ch-outline{stroke:var(--gc);stroke-width:2}
.gframe .f-chip{cursor:pointer}
.gframe .f-chip rect{fill:var(--panel);stroke:var(--gc);stroke-width:1.6}
.gframe .f-chip:focus-visible rect{stroke-width:3}
.gframe .f-dot{fill:var(--gc)}
.gframe .f-name{fill:var(--gc);font-weight:700}
.gframe .f-kind{fill:var(--muted);letter-spacing:.08em}
.intro .gframe{animation:fade .5s ease both}
@keyframes pop{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@keyframes fade{from{opacity:0}to{opacity:1}}
.hidden-step{opacity:0!important;transition:opacity .3s}
/* overlays */
.drawer{position:fixed;top:calc(var(--bar-h) + 12px);right:12px;bottom:12px;width:min(420px,calc(100vw - 24px));background:var(--panel);border:1px solid var(--line);border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,.18);transform:translateX(calc(100% + 24px));transition:transform .25s ease;z-index:30;overflow:auto;padding:20px}
.drawer.open{transform:none}
body.presenting .drawer{top:12px}
body.presenting .drawer.open:not(:hover){transform:translateX(calc(100% + 24px))}
body.presenting.reveal-right .drawer.open{transform:none}
.drawer .close{position:absolute;top:10px;right:12px;border:0;background:none;font-size:24px;cursor:pointer;color:var(--muted)}
.drawer h2{margin:0 28px 4px 0;font-size:20px}
.drawer .kind{color:var(--muted);margin-bottom:12px}
.drawer dl{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;margin:12px 0}
.drawer dt{color:var(--muted)}
.drawer dd{margin:0}
.drawer h3{font-size:14px;margin:16px 0 6px;color:var(--muted);text-transform:uppercase;letter-spacing:.06em}
.drawer ul{margin:0;padding-left:18px}
.drawer li{margin:2px 0;cursor:pointer}
.dtabs{display:flex;gap:4px;margin:0 28px 12px 0;border-bottom:1px solid var(--line)}
.dtabs button{border:0;background:none;color:var(--muted);font:inherit;padding:6px 10px;cursor:pointer;border-bottom:2px solid transparent;margin-bottom:-1px}
.dtabs button.on{color:var(--ink);border-bottom-color:var(--ink)}
.drawer .doc{overflow-wrap:anywhere}
.drawer .doc li{cursor:auto}
.drawer .doc img{max-inline-size:100%}
.drawer .doc pre{overflow:auto}
.chip{display:inline-block;padding:1px 8px;border-radius:99px;background:var(--bg);border:1px solid var(--line);font-size:13px;margin:2px 4px 2px 0}
.warn{color:var(--down)}
.caption{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:10px 18px;font-size:18px;box-shadow:0 8px 30px rgba(0,0,0,.15);z-index:25;max-width:calc(100vw - 32px)}
.legibility{position:fixed;left:12px;bottom:12px;background:var(--panel);border:1px solid var(--down);color:var(--ink);border-radius:10px;padding:8px 12px;font-size:13px;z-index:24;max-width:min(520px,calc(100vw - 24px))}
.legend{position:absolute;left:12px;top:12px;background:color-mix(in srgb,var(--panel) 92%,transparent);border:1px solid var(--line);border-radius:12px;padding:10px 14px;font-size:14px;z-index:5}
.legend ul{list-style:none;margin:0;padding:0;display:grid;gap:4px}
.legend li{display:flex;align-items:center;gap:8px}
.legend{max-height:calc(100% - 24px);overflow:auto}
.sw{display:inline-block;width:18px;height:14px;border-radius:3px;border:1px solid rgba(0,0,0,.25)}
.c4-person{background:var(--c4-person)}.c4-system{background:var(--c4-system)}.c4-container{background:var(--c4-container)}.c4-component{background:var(--c4-component)}.c4-external{background:var(--c4-external)}
.am-biz{background:var(--biz)}.am-app{background:var(--app)}.am-tech{background:var(--tech)}.am-mot{background:var(--mot)}.am-str{background:var(--str)}.am-impl{background:var(--impl)}.am-oth{background:var(--oth)}
.ln{display:inline-block;width:28px;border-top:2.4px solid var(--edge)}
.ln.dash,.ln.r-realization,.ln.r-influence,.ln.r-flow,.ln.derived{border-top-style:dashed}.ln.r-access{border-top-style:dotted}
.sheet{position:fixed;left:12px;right:12px;bottom:12px;max-height:55vh;overflow:auto;background:var(--panel);border:1px solid var(--line);border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,.2);z-index:28}
.sheet-head{position:sticky;top:0;display:flex;justify-content:space-between;align-items:center;padding:12px 16px;background:var(--panel);border-bottom:1px solid var(--line)}
.sheet-head button{border:1px solid var(--line);border-radius:8px;background:var(--bg);padding:4px 10px;cursor:pointer}
.sheet-body{padding:0 16px 16px;overflow-x:auto}
.sheet table{border-collapse:collapse;width:100%;font-size:14px}
.sheet th,.sheet td{text-align:left;padding:6px 10px;border-bottom:1px solid var(--line);vertical-align:top}
.sheet tr{cursor:pointer}
.sheet tr:hover td{background:var(--bg)}
.tag-dependent{color:var(--up);font-weight:600}.tag-supporter{color:var(--down);font-weight:600}.tag-both{font-weight:600}
.export-menu{position:fixed;top:calc(var(--bar-h) + 6px);right:12px;background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:6px;display:grid;gap:4px;z-index:40}
.export-menu button{border:0;background:none;padding:6px 12px;text-align:left;cursor:pointer;border-radius:6px}
.export-menu button:hover{background:var(--bg)}
.help{position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);width:min(980px,calc(100vw - 32px));max-height:calc(100vh - 48px);overflow:auto;background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:18px 24px;z-index:50;box-shadow:0 20px 60px rgba(0,0,0,.25)}
.help .close{position:sticky;top:0;float:right;border:0;background:none;font-size:26px;cursor:pointer;color:var(--muted)}
.help h3{margin:18px 0 8px}
.gl-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:10px}
.gl-entry{border:1px solid var(--line);border-radius:10px;padding:10px 14px;background:var(--bg)}
.gl-entry header{display:flex;align-items:center;gap:10px}
.gl-entry h4{margin:0;font-size:16px}
.gl-entry p{margin:6px 0;font-size:14px}
.gl-read{font-weight:600}
.gl-ex,.gl-not{color:var(--muted)}
.gl-derived{margin-top:10px}
.gl-faq dt{font-weight:700;margin-top:10px}
.gl-faq dd{margin:4px 0 0}
.help details{margin-top:10px}
.help summary{cursor:pointer;color:var(--muted)}
.flash{animation:flash 1.4s ease}
@keyframes flash{0%,40%{box-shadow:0 0 0 3px var(--focus)}100%{box-shadow:0 0 0 0 transparent}}
.linkish{border:0;background:none;padding:4px 0;color:var(--up);cursor:pointer;text-decoration:underline;font-size:14px}
.legend .sample,.gl-entry .sample{flex:0 0 auto;overflow:visible}
.legend li span{font-size:14px}
svg.defs{position:absolute;width:0;height:0;overflow:hidden}
/* hover preview + relation card */
.hovercard{position:fixed;z-index:45;width:max-content;max-width:min(440px,calc(100vw - 24px));background:var(--panel);color:var(--ink);border:1px solid var(--line);border-radius:12px;box-shadow:0 12px 36px rgba(0,0,0,.22);padding:12px 16px;font-size:15px;line-height:1.45;pointer-events:none}
.hovercard.pinned{pointer-events:auto;border-color:var(--focus)}
.hovercard p{margin:4px 0}
.hc-kind{font-size:14px;color:var(--muted);text-transform:uppercase;letter-spacing:.06em}
.hc-sent{font-weight:700;font-size:17px}
.hc-read{color:var(--muted)}
.hc-imp{color:var(--down);font-weight:600}
.hc-der{font-style:italic}
.hovercard ul{margin:6px 0 0;padding-left:18px}
.edge .hit{cursor:help}
.previewing .node .shape,.previewing .node text,.previewing .node .icon,.previewing .edge{transition:opacity .15s}
.previewing .node:not(.pv) .shape,.previewing .node:not(.pv) text,.previewing .node:not(.pv) .icon{opacity:.4}
.previewing .edge:not(.pv){opacity:.22}
.edge.pv .line{stroke-width:3.6}
.edge.pv .flow{opacity:.9;animation:march 1.1s linear infinite}
.edge.pv .elabel.on-demand{display:inline}
.node.pv-main .shape{filter:drop-shadow(0 0 9px var(--focus))}
.help ul{padding-left:18px;margin:8px 0 0}
kbd{border:1px solid var(--line);border-bottom-width:2px;border-radius:5px;padding:0 5px;font-size:13px}
@media (max-width:1400px){.brand{flex:0 1 22vw}.tools [data-act=flow],.tools [data-act=labels],.tools [data-act=legend],.tools [data-act=theme]{display:none}}
@media (max-width:900px){.brand span{display:none}.tools button:not(.primary):not([data-act=play]){display:none}}
@media (prefers-reduced-motion:reduce){.intro .node,.intro .edge,.intro .band,.intro .boundary,.intro .gframe{animation:none}body.flowing .edge .flow,.edge.pv .flow,.edge.up .flow,.edge.down .flow{animation:none}.edge.pv .flow{opacity:0}.flash{animation:none}}
`;

// Só nas páginas com mapa resumido: as demais ficam como sempre foram. As linhas do mapa não têm sentido, então o destaque
// usa uma cor só, no lugar do laranja de quem é usado.
const SUMMARY_CSS = `
.summary-note{position:absolute;left:50%;top:12px;transform:translateX(-50%);max-width:calc(100% - 24px);background:var(--panel);border:1px solid var(--line);border-left:4px solid var(--focus);border-radius:10px;padding:8px 14px;font-size:15px;font-weight:600;z-index:4}
.view:has(.summary-note) svg.diagram{height:calc(100% - 64px);margin-top:64px}
.view:has(.summary-note) .legend{top:64px;max-height:calc(100% - 76px)}
.edge.undirected{--down:var(--c4-system)}
`;

// Só nas páginas com pergunta sobre a própria visão (depois de SUMMARY_CSS: com mapa, a etiqueta fica abaixo da nota).
const PENDING_CSS = `
.view-pending{position:absolute;left:12px;top:12px;max-width:min(420px,calc(100% - 24px));background:var(--panel);border:1px solid var(--line);border-left:4px solid var(--pending);border-radius:10px;font-size:15px;z-index:6}
.view-pending summary{display:flex;align-items:center;gap:8px;padding:7px 12px;cursor:pointer;font-weight:600;list-style:none}
.view-pending summary::-webkit-details-marker{display:none}
.view-pending summary i{flex:0 0 auto;width:20px;height:20px;border-radius:50%;background:var(--pending);color:#1a1a1a;font-style:normal;font-weight:700;font-size:13px;display:grid;place-items:center}
.view-pending ul{display:none;margin:0;padding:0 14px 10px 32px}
.view-pending details[open]+ul,.view-pending:hover ul{display:block}
.view-pending li{margin-top:4px;overflow-wrap:anywhere}
.view:has(.view-pending) .legend{top:60px;max-height:calc(100% - 72px)}
.view:has(.summary-note) .view-pending{top:64px}
.view:has(.summary-note):has(.view-pending) .legend{top:112px;max-height:calc(100% - 124px)}
`;

// Só nas páginas em que alguma visão falhou. Fica à direita, longe do aviso de legibilidade, e a lista recolhe.
const FAILED_CSS = `
.failed-views{position:fixed;right:12px;bottom:12px;max-width:min(420px,calc(100vw - 24px));max-height:30vh;overflow:auto;background:var(--panel);color:var(--ink);border:1px solid var(--line);border-left:4px solid var(--down);border-radius:10px;padding:8px 14px;font-size:14px;z-index:23}
body.presenting .failed-views{display:none}
.failed-views summary{cursor:pointer;font-weight:600}
.failed-views ul{margin:6px 0 0;padding-left:18px}
.failed-views li{overflow-wrap:anywhere}
`;

const failedNotice = (failed: { title: string; reason: string }[]) => `<details class="failed-views" open><summary>${failed.length === 1 ? '1 visão ficou' : `${failed.length} visões ficaram`} fora desta página</summary>`
  + `<ul>${failed.map(f => `<li><b>${esc(f.title)}</b>: ${esc(f.reason)}</li>`).join('')}</ul></details>\n`;

// Second barrier behind the escaping above: only the client script of this file runs (by hash, it is the same in every
// page of a version) and the page loads nothing from the network, except https images: a node's documentation (markdown
// people write) may show them. The GUI server puts the same hash in its own policy,
// because the embedded page (iframe srcdoc) inherits the policy of the page that embeds it.
export const CLIENT_SCRIPT_HASH = `sha256-${createHash('sha256').update(CLIENT).digest('base64')}`;
export const DIAGRAM_CSP = `default-src 'none'; script-src '${CLIENT_SCRIPT_HASH}'; style-src 'unsafe-inline'; img-src data: blob: https:; base-uri 'none'; form-action 'none'`;
