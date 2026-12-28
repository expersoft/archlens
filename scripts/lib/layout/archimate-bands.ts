// ArchiMate, style "bands".
import { LAYER_LABELS } from '../registry.ts';
import { DEFAULT_RATIO, FONT, MIN_FONT, wrap } from './text.ts';
import { AM_W, BAND_PAD, COL_GAP, PAD_X, STRIP, amGroup, amNodeBox } from './archimate-nodes.ts';
import type { ArchimateEdge, ArchimateView } from '../query-archimate.ts';
import type { Layer } from '../registry.ts';
import type { Band, Box, LaidView, Point } from './types.ts';

// Same horizontal bands and rows as the band placer, but: edges are orthogonal, every horizontal run gets
// its own track in the gap ("channel") it uses, channels grow with their track count, and edges that skip
// rows go down a vertical lane through free space between the boxes of the rows in between.
const TRACK = 20, LANE = 14, MIN_ROW_GAP = 72, EDGE_CLEAR = 14;

/** The longest horizontal stretch of a route: where its label goes. */
export interface LongRun { len: number; x: number; y: number }
type Side = 'top' | 'bottom' | 'left' | 'right';
/** How an edge goes: straight from side to side, under its row (channel `ch`), or from row `ru` down to `rl` (by `lane` when it skips rows). */
type Plan = { e: ArchimateEdge; sa: Side; sb: Side; lane?: number } & ({ kind: 'side' } | { kind: 'under'; ch: number } | { kind: 'cross'; ru: number; rl: number });

export function layoutArchimateRouted(view: ArchimateView): LaidView {
  const ratio = view.layout?.aspectRatio ?? DEFAULT_RATIO;
  const boxes = new Map(view.nodes.map(n => [n.id, amNodeBox(n)]));
  const adj = new Map(view.nodes.map((n): [string, string[]] => [n.id, []]));
  for (const e of view.edges) { adj.get(e.from)?.push(e.to); adj.get(e.to)?.push(e.from); }
  const groups: { layer: Layer; g: number; members: string[] }[] = [];
  for (const layer of view.layers) for (const g of [0, 1, 2]) {
    const members = view.nodes.filter(n => n.layer === layer && amGroup(n) === g).map(n => n.id);
    if (members.length) groups.push({ layer, g, members });
  }
  const maxGroup = Math.max(1, ...groups.map(g => g.members.length));
  const rowH = (members: string[]) => Math.max(...members.map(id => boxes.get(id)!.h));
  const colGap = COL_GAP + 3 * LANE;
  const measure = (C: number) => {
    let h = 0;
    for (const layer of view.layers) {
      let first = true; h += 2 * BAND_PAD;
      for (const g of groups.filter(x => x.layer === layer)) for (let i = 0; i < g.members.length; i += C) {
        h += rowH(g.members.slice(i, i + C)) + (first ? 0 : MIN_ROW_GAP + 3 * TRACK); first = false;
      }
    }
    return { w: STRIP + 2 * PAD_X + C * AM_W + (C - 1) * colGap, h };
  };
  let C = maxGroup;
  for (let c = 1; c <= maxGroup; c++) { const m = measure(c); if (m.w / m.h >= ratio) { C = c; break; } }

  // Barycenter ordering inside each group (same as the band placer).
  const rank = new Map<string, { gi: number; x: number }>();
  groups.forEach((g, gi) => g.members.forEach((id, i) => rank.set(id, { gi, x: (i + 0.5) / g.members.length })));
  for (let it = 0; it < 8; it++) for (const g of it % 2 ? [...groups].reverse() : groups) {
    const bary = (id: string) => { const ns = adj.get(id)!.filter(o => rank.get(o)?.gi !== rank.get(id)!.gi); return ns.length ? ns.reduce((s, o) => s + rank.get(o)!.x, 0) / ns.length : rank.get(id)!.x; };
    g.members = g.members.map((id): [string, number] => [id, bary(id)]).sort((a, b) => a[1] - b[1]).map(s => s[0]);
    g.members.forEach((id, i) => { rank.get(id)!.x = (i + 0.5) / g.members.length; });
  }
  const rows: { layer: Layer; members: string[]; h: number; first: boolean }[] = []; // { layer, members, h, first (of band) }
  for (const layer of view.layers) {
    let first = true;
    for (const g of groups.filter(x => x.layer === layer)) for (let i = 0; i < g.members.length; i += C) {
      const members = g.members.slice(i, i + C);
      rows.push({ layer, members, h: rowH(members), first }); first = false;
    }
  }
  const rowOf = new Map<string, number>(); rows.forEach((r, ri) => r.members.forEach(id => rowOf.set(id, ri)));

  const attempt = (width: number): LaidView => {
    // x: justified slots pulled toward neighbours (same as the band placer), min distance keeps lane room.
    const left = STRIP + PAD_X, right = width - PAD_X, usable = right - left;
    const cx = new Map<string, number>();
    rows.forEach(r => { const slot = usable / r.members.length; r.members.forEach((id, k) => cx.set(id, left + slot * (k + 0.5))); });
    for (let pass = 0; pass < 3; pass++) {
      const c = new Map(cx);
      for (const r of rows) {
        const slot = usable / r.members.length;
        const items = r.members.map((id, k) => {
          const ns = adj.get(id)!.filter(o => rowOf.get(o) !== rowOf.get(id));
          const bc = ns.length ? ns.reduce((s, o) => s + c.get(o)!, 0) / ns.length : null;
          const base = left + slot * (k + 0.5);
          return { id, x: bc === null ? base : 0.5 * base + 0.5 * bc };
        }).sort((a, b) => a.x - b.x);
        const min = AM_W + colGap;
        for (let k = 0; k < items.length; k++) items[k].x = Math.max(items[k].x, k ? items[k - 1].x + min : left + AM_W / 2);
        for (let k = items.length - 1; k >= 0; k--) items[k].x = Math.min(items[k].x, k < items.length - 1 ? items[k + 1].x - min : right - AM_W / 2);
        r.members = items.map(i => i.id);
        items.forEach(i => cx.set(i.id, i.x));
      }
    }
    const xr = (id: string) => ({ x0: cx.get(id)! - boxes.get(id)!.w / 2, x1: cx.get(id)! + boxes.get(id)!.w / 2 });

    // Plan: which sides, which channel(s), which vertical lane.
    const lanes: { x: number; r0: number; r1: number }[] = []; // { x, r0, r1 } vertical runs through rows r0..r1
    const freeX = (r0: number, r1: number, want: number): number => {
      const blocked: [number, number][] = [];
      for (let r = r0; r <= r1; r++) for (const id of rows[r].members) { const { x0, x1 } = xr(id); blocked.push([x0 - EDGE_CLEAR, x1 + EDGE_CLEAR]); }
      for (const l of lanes) if (l.r0 <= r1 && l.r1 >= r0) blocked.push([l.x - LANE, l.x + LANE]);
      blocked.sort((a, b) => a[0] - b[0]);
      const cands = [want, left - PAD_X / 2 + 4, right + PAD_X / 2 - 4];
      for (const [a, b] of blocked) cands.push(a - 1, b + 1);
      let best: number | null = null;
      for (const x of cands) {
        if (x < STRIP + 8 || x > width - 8) continue;
        if (blocked.some(([a, b]) => x > a && x < b)) continue;
        if (best === null || Math.abs(x - want) < Math.abs(best - want)) best = x;
      }
      return best ?? want;
    };
    const plan = view.edges.map((e): Plan | null => {
      if (!rowOf.has(e.from) || !rowOf.has(e.to)) return null;
      const ra = rowOf.get(e.from)!, rb = rowOf.get(e.to)!;
      if (ra === rb) {
        const [a, b] = [xr(e.from), xr(e.to)];
        const lo = Math.min(a.x1, b.x1), hi = Math.max(a.x0, b.x0);
        const between = rows[ra].members.some(id => id !== e.from && id !== e.to && xr(id).x0 < hi && xr(id).x1 > lo);
        if (!between) return { e, kind: 'side', sa: cx.get(e.from)! < cx.get(e.to)! ? 'right' : 'left', sb: cx.get(e.from)! < cx.get(e.to)! ? 'left' : 'right' };
        return { e, kind: 'under', sa: 'bottom', sb: 'bottom', ch: ra + 1 };
      }
      const down = ra < rb, ru = Math.min(ra, rb), rl = Math.max(ra, rb);
      const p: Plan = { e, kind: 'cross', sa: down ? 'bottom' : 'top', sb: down ? 'top' : 'bottom', ru, rl };
      if (rl > ru + 1) {
        const [u, l] = down ? [e.from, e.to] : [e.to, e.from];
        const want = (cx.get(u)! + cx.get(l)!) / 2;
        p.lane = freeX(ru + 1, rl - 1, want);
        lanes.push({ x: p.lane, r0: ru + 1, r1: rl - 1 });
      }
      return p;
    }).filter(Boolean) as Plan[];

    // Ports: spread along each side, ordered by where the edge heads to.
    const ends = new Map<string, { key: string; toward: number }[]>();
    const reg = (id: string, side: Side, key: string, toward: number) => { const k = id + '\u0000' + side; if (!ends.has(k)) ends.set(k, []); ends.get(k)!.push({ key, toward }); };
    for (const p of plan) {
      const ta = p.lane ?? cx.get(p.e.to)!, tb = p.lane ?? cx.get(p.e.from)!;
      reg(p.e.from, p.sa, p.e.id + ':from', ta); reg(p.e.to, p.sb, p.e.id + ':to', tb);
    }
    const portX = new Map<string, number>(), portT = new Map<string, number>(); // x on top/bottom, fraction t on left/right
    for (const [k, list] of ends) {
      const [id, side] = k.split('\u0000');
      list.sort((a, b) => a.toward - b.toward);
      const { x0 } = xr(id), w = boxes.get(id)!.w;
      list.forEach((q, i) => {
        const t = (i + 1) / (list.length + 1);
        if (side === 'top' || side === 'bottom') portX.set(q.key, x0 + w * (0.12 + 0.76 * t)); else portT.set(q.key, 0.25 + 0.5 * t);
      });
    }

    // Horizontal runs per channel → tracks (greedy interval colouring).
    const runs = new Map<number, { key: string; a: number; b: number }[]>(); // ch → [{ key, a, b }]
    const run = (ch: number, key: string, x1: number, x2: number) => { if (!runs.has(ch)) runs.set(ch, []); runs.get(ch)!.push({ key, a: Math.min(x1, x2), b: Math.max(x1, x2) }); };
    for (const p of plan) {
      const id = p.e.id, fx = portX.get(id + ':from')!, tx = portX.get(id + ':to')!;
      if (p.kind === 'under') run(p.ch, id, fx, tx);
      if (p.kind === 'cross') {
        const [ux, lx] = p.sa === 'bottom' ? [fx, tx] : [tx, fx];
        if (p.lane === undefined) run(p.ru + 1, id, ux, lx);
        else { run(p.ru + 1, id + '#1', ux, p.lane); run(p.rl, id + '#2', p.lane, lx); }
      }
    }
    const track = new Map<string, number>(), tracks = new Map<number, number>();
    for (const [ch, list] of runs) {
      list.sort((p, q) => p.a - q.a);
      const ends: number[] = [];
      for (const r of list) {
        let k = ends.findIndex(end => end < r.a - 10);
        if (k < 0) { k = ends.length; ends.push(0); }
        ends[k] = r.b; track.set(r.key, k);
      }
      tracks.set(ch, ends.length);
    }

    // y: channel c sits above row c (c = rows.length is below the last row).
    const chH = (c: number) => {
      const base = c === 0 || c === rows.length ? BAND_PAD : rows[c].first ? 2 * BAND_PAD : MIN_ROW_GAP;
      return Math.max(base, ((tracks.get(c) || 0) + 1) * TRACK + 8);
    };
    const chTop: number[] = [], rowTop: number[] = [];
    let y = 0;
    for (let c = 0; c <= rows.length; c++) { chTop[c] = y; y += chH(c); if (c < rows.length) { rowTop[c] = y; y += rows[c].h; } }
    const height = y;
    const trackY = (ch: number, key: string) => chTop[ch] + chH(ch) * ((track.get(key) ?? 0) + 1) / ((tracks.get(ch) || 0) + 1);
    const node = (id: string): Box => { const b = boxes.get(id)!, r = rowOf.get(id)!; return { x: cx.get(id)! - b.w / 2, y: rowTop[r] + (rows[r].h - b.h) / 2, w: b.w, h: b.h }; };

    const edges = plan.map(p => {
      const e = p.e, a = node(e.from), b = node(e.to), id = e.id;
      let pts: Point[];
      if (p.kind === 'side') {
        const y0 = a.y + a.h * portT.get(id + ':from')!, y1 = b.y + b.h * portT.get(id + ':to')!;
        const x0 = p.sa === 'right' ? a.x + a.w : a.x, x1 = p.sb === 'right' ? b.x + b.w : b.x, mx = (x0 + x1) / 2;
        pts = Math.abs(y0 - y1) < 1 ? [{ x: x0, y: y0 }, { x: x1, y: y0 }] : [{ x: x0, y: y0 }, { x: mx, y: y0 }, { x: mx, y: y1 }, { x: x1, y: y1 }];
      } else if (p.kind === 'under') {
        const fx = portX.get(id + ':from')!, tx = portX.get(id + ':to')!, ty = trackY(p.ch, id);
        pts = [{ x: fx, y: a.y + a.h }, { x: fx, y: ty }, { x: tx, y: ty }, { x: tx, y: b.y + b.h }];
      } else {
        const fx = portX.get(id + ':from')!, tx = portX.get(id + ':to')!;
        const down = p.sa === 'bottom';
        const [u, l, ux, lx] = down ? [a, b, fx, tx] : [b, a, tx, fx];
        let path: Point[];
        if (p.lane === undefined) {
          const ty = trackY(p.ru + 1, id);
          path = [{ x: ux, y: u.y + u.h }, { x: ux, y: ty }, { x: lx, y: ty }, { x: lx, y: l.y }];
        } else {
          const t1 = trackY(p.ru + 1, id + '#1'), t2 = trackY(p.rl, id + '#2');
          path = [{ x: ux, y: u.y + u.h }, { x: ux, y: t1 }, { x: p.lane, y: t1 }, { x: p.lane, y: t2 }, { x: lx, y: t2 }, { x: lx, y: l.y }];
        }
        pts = down ? path : path.reverse();
      }
      pts = pts.filter((q, i) => i === 0 || Math.abs(q.x - pts[i - 1].x) + Math.abs(q.y - pts[i - 1].y) > 0.5);
      let lb = null;
      if (e.label) {
        let best: LongRun | null = null;
        for (let i = 1; i < pts.length; i++) { const len = Math.abs(pts[i].x - pts[i - 1].x); if (Math.abs(pts[i].y - pts[i - 1].y) < 1 && (!best || len > best.len)) best = { len, x: (pts[i].x + pts[i - 1].x) / 2, y: pts[i].y }; }
        const m = best ?? { x: (pts[0].x + pts.at(-1)!.x) / 2, y: (pts[0].y + pts.at(-1)!.y) / 2 };
        lb = { x: m.x, y: m.y - 14, w: 0, h: 0 };
      }
      return { ...e, points: pts, labelBox: lb, labelLines: wrap(e.label, FONT.edge, 200, 2) };
    });
    const bands: Band[] = [];
    for (const layer of view.layers) {
      const rs = rows.map((r, i) => i).filter(i => rows[i].layer === layer);
      if (!rs.length) continue;
      const top = rs[0] === 0 ? 0 : chTop[rs[0]] + chH(rs[0]) / 2;
      const last = rs.at(-1)!, bottom = last === rows.length - 1 ? height : chTop[last + 1] + chH(last + 1) / 2;
      bands.push({ layer, label: LAYER_LABELS[layer], x: 0, y: top, width, height: bottom - top });
    }
    const nodes = view.nodes.map(n => ({ ...n, ...node(n.id), lines: boxes.get(n.id)!.lines }));
    return { ...view, direction: 'DOWN', width, height: Math.ceil(height), nodes, edges, boundaries: [], bands, frames: [], columns: C, minFont: MIN_FONT, fonts: FONT };
  };
  // Channels grow with the edges, so re-run once with a canvas wide enough for the final height.
  let laid = attempt(Math.ceil(Math.max(measure(C).w, measure(C).h * ratio)));
  if (laid.width < laid.height * ratio * 0.95) laid = attempt(Math.ceil(laid.height * ratio));
  return laid;
}
