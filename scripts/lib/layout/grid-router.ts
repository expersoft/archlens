// The router of the style "bands-flow".
import { STRIP } from './archimate-nodes.ts';
import type { Box, Point } from './types.ts';

export const MIX_TRACK = 16, GRID = 10;
export type PortSide = 'top' | 'bottom';
export interface Port extends Point { side: PortSide }

// Orthogonal A* on a GRID-sized lattice: boxes are obstacles, bends cost, reusing a cell in the same
// direction as an earlier edge costs a lot (edges keep apart), crossing one costs a little.
export function gridRouter(width: number, height: number, rects: Box[]): { route(p0: Port, p1: Port): Point[]; occupy(pts: Point[]): void } {
  const W = Math.ceil(width / GRID) + 1, H = Math.ceil(height / GRID) + 1;
  const blocked = new Uint8Array(W * H), used = new Uint8Array(W * H * 2); // [h, v]
  const cellX = (x: number) => Math.max(0, Math.min(W - 1, Math.round(x / GRID))), cellY = (y: number) => Math.max(0, Math.min(H - 1, Math.round(y / GRID)));
  for (const r of rects) {
    for (let cy = cellY(r.y - 12); cy <= cellY(r.y + r.h + 12); cy++) for (let cx = cellX(r.x - 12); cx <= cellX(r.x + r.w + 12); cx++) blocked[cy * W + cx] = 1;
  }
  for (let cy = 0; cy < H; cy++) for (let cx = 0; cx <= cellX(STRIP); cx++) blocked[cy * W + cx] = 1;
  const mark = (x0: number, y0: number, x1: number, y1: number) => {
    const [a, b] = [cellX(x0), cellX(x1)].sort((p, q) => p - q), [c, d] = [cellY(y0), cellY(y1)].sort((p, q) => p - q);
    const o = a === b ? 1 : 0;
    for (let cy = c; cy <= d; cy++) for (let cx = a; cx <= b; cx++) { const k = cy * W + cx; used[k * 2 + o] = 1; if (o === 0) { if (cy > 0) used[(k - W) * 2] = 1; if (cy < H - 1) used[(k + W) * 2] = 1; } else { if (cx > 0) used[(k - 1) * 2 + 1] = 1; if (cx < W - 1) used[(k + 1) * 2 + 1] = 1; } }
  };
  const occupy = (pts: Point[]) => { for (let i = 1; i < pts.length; i++) mark(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y); };
  const DX = [1, -1, 0, 0], DY = [0, 0, 1, -1];
  function route(p0: Port, p1: Port): Point[] {
    // leave / enter the box through a short straight stub outside the obstacle margin
    const out = (s: PortSide) => s === 'top' ? -1 : 1;
    const sx = cellX(p0.x), sy = cellY(p0.y + out(p0.side) * 24), tx = cellX(p1.x), ty = cellY(p1.y + out(p1.side) * 24);
    const N = W * H, g = new Float64Array(N * 4).fill(Infinity), prev = new Int32Array(N * 4).fill(-1);
    const heap: [number, number][] = [];
    const push = (f: number, s: number) => { heap.push([f, s]); let i = heap.length - 1; while (i) { const q = (i - 1) >> 1; if (heap[q][0] <= heap[i][0]) break; [heap[q], heap[i]] = [heap[i], heap[q]]; i = q; } };
    const pop = () => { const top = heap[0], last = heap.pop()!; if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    const startDir = p0.side === 'top' ? 3 : 2;
    const s0 = (sy * W + sx) * 4 + startDir;
    g[s0] = 0; push(0, s0);
    const free = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && (!blocked[y * W + x] || (x === tx && y === ty) || (x === sx && y === sy));
    let goal = -1;
    while (heap.length) {
      const [, st] = pop();
      const c = st >> 2, d = st & 3, x = c % W, y = (c / W) | 0;
      if (x === tx && y === ty) { goal = st; break; }
      for (let nd = 0; nd < 4; nd++) {
        if ((d ^ nd) === 1 && d >> 1 === nd >> 1) continue; // no U-turn
        const nx = x + DX[nd], ny = y + DY[nd];
        if (!free(nx, ny)) continue;
        const k = ny * W + nx, o = nd >> 1; // 0 horizontal, 1 vertical
        const cost = 1 + (nd !== d ? 6 : 0) + (used[k * 2 + o] ? 40 : 0) + (used[k * 2 + (1 - o)] ? 1.5 : 0);
        const ns = k * 4 + nd, ng = g[st] + cost;
        if (ng < g[ns]) { g[ns] = ng; prev[ns] = st; push(ng + Math.abs(nx - tx) + Math.abs(ny - ty), ns); }
      }
    }
    if (goal < 0) return [p0, p1];
    const cells = [];
    for (let st = goal; st >= 0; st = prev[st]) cells.push(st >> 2);
    cells.reverse();
    let pts: Point[] = [{ x: p0.x, y: p0.y }, { x: p0.x, y: sy * GRID }];
    for (const c of cells) pts.push({ x: (c % W) * GRID, y: ((c / W) | 0) * GRID });
    pts.push({ x: p1.x, y: ty * GRID }, { x: p1.x, y: p1.y });
    // snap the stubs: the first/last grid columns are the port columns
    pts[2].x = p0.x; pts[pts.length - 3].x = p1.x;
    for (let i = 2; i < pts.length - 2 && Math.abs(pts[i].x - sx * GRID) < 0.5; i++) pts[i].x = p0.x;
    for (let i = pts.length - 3; i > 1 && Math.abs(pts[i].x - tx * GRID) < 0.5; i--) pts[i].x = p1.x;
    // drop collinear points
    const simple = [pts[0]];
    for (let i = 1; i < pts.length - 1; i++) {
      const a = simple[simple.length - 1], b = pts[i], c = pts[i + 1];
      if ((Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - c.x) < 0.5) || (Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - c.y) < 0.5)) continue;
      simple.push(b);
    }
    simple.push(pts[pts.length - 1]);
    occupy(simple);
    return simple;
  }
  return { route, occupy };
}
