// ArchiMate, style "bands-flow".
// Horizontal bands with the flow ordering: inside each band ELK (RIGHT) lays out the band's own nodes and
// edges, so dependency chains read left → right. Bands are stacked, shifted to line up with their
// neighbours, spaced by the number of edges crossing them, and cross-band edges go through a grid router.
import { LAYER_LABELS } from '../registry.ts';
import { AM_FRAME_PAD, BAND_PAD, PAD_X, STRIP, amElkNode, amFrames, amNodeBox, nestedKids, placeLayers } from './archimate-nodes.ts';
import { FONT, MIN_FONT, edgeLabel, wrap } from './text.ts';
import { elkEngine } from './elk.ts';
import { frameMin } from './frames.ts';
import { GRID, MIX_TRACK, gridRouter } from './grid-router.ts';
import type { ArchimateEdge, ArchimateView } from '../query-archimate.ts';
import type { Layer } from '../registry.ts';
import type { Box, LaidEdge, LaidView } from './types.ts';
import type { PlacedLabel, PlacedNode } from './elk.ts';
import type { AmFrame } from './archimate-nodes.ts';
import type { Port, PortSide } from './grid-router.ts';
import type { LongRun } from './archimate-bands.ts';

// Custo a partir do qual o "auto" desiste do bands-flow: linhas entre camadas × células da grade. O roteador percorre
// a grade a cada linha; medido, 98 linhas × 1,7 milhão de células levam ~130 s, logo 12 milhões são de 5 a 10 s.
export const MAX_ROUTING = 12_000_000;

/** Devolve `null`, antes de rotear, quando o roteamento custaria mais que `maxRouting` (só o "auto" impõe limite). */
export async function layoutArchimateMix(view: ArchimateView, { maxRouting = Infinity }: { maxRouting?: number } = {}): Promise<LaidView | null> {
  const boxes = new Map(view.nodes.map(n => [n.id, amNodeBox(n)]));
  const kids = nestedKids(view), place = placeLayers(view);
  const labels = new Map(view.edges.map(e => [e.id, edgeLabel(e)]));
  const layerOf = place;
  const edges = view.edges.filter(e => layerOf.has(e.from) && layerOf.has(e.to));
  const layers = view.layers.filter(l => view.nodes.some(n => place.get(n.id) === l));
  const bandIx = new Map(layers.map((l, i) => [l, i]));

  // 1. each band on its own
  const bandsLaid: { layer: Layer; ids: string[]; inner: ArchimateEdge[]; res: PlacedNode; bandFrames: AmFrame[]; w: number; h: number }[] = [];
  for (const layer of layers) {
    const ids = view.nodes.filter(n => !n.nestedIn && place.get(n.id) === layer).map(n => n.id);
    const set = new Set(view.nodes.filter(n => place.get(n.id) === layer).map(n => n.id));
    const bandFrames = amFrames(view).filter(f => f.layer === layer);
    const framed = new Set(bandFrames.flatMap(f => f.members));
    const inner = edges.filter(e => set.has(e.from) && set.has(e.to));
    const res = await elkEngine().layout({
      id: 'band',
      layoutOptions: {
        'elk.algorithm': 'layered', 'elk.direction': 'RIGHT', 'elk.edgeRouting': 'ORTHOGONAL',
        'elk.aspectRatio': '5', 'elk.padding': '[top=0,left=0,bottom=0,right=0]',
        'elk.spacing.nodeNode': '50', 'elk.layered.spacing.nodeNodeBetweenLayers': '80',
        'elk.spacing.componentComponent': '60',
        'elk.spacing.edgeNode': '26', 'elk.spacing.edgeEdge': '18', 'elk.spacing.edgeLabel': '6',
        'elk.layered.spacing.edgeNodeBetweenLayers': '26', 'elk.layered.spacing.edgeEdgeBetweenLayers': '16',
        'elk.edgeLabels.placement': 'CENTER', 'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
        'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
        'elk.json.edgeCoords': 'ROOT', 'elk.json.shapeCoords': 'ROOT',
        ...(bandFrames.length || ids.some(id => kids.has(id)) ? { 'elk.hierarchyHandling': 'INCLUDE_CHILDREN' } : {}),
      },
      children: [
        ...bandFrames.map(f => ({ id: f.key, layoutOptions: { 'elk.padding': AM_FRAME_PAD, ...frameMin(f.name, true, !!f.change) },
          children: f.members.map(id => amElkNode(id, boxes, kids)) })),
        ...ids.filter(id => !framed.has(id)).map(id => amElkNode(id, boxes, kids)),
      ],
      edges: inner.map(e => ({ id: e.id, sources: [e.from], targets: [e.to],
        labels: e.label ? [{ id: e.id + ':label', text: labels.get(e.id)!.lines.join(' '), width: labels.get(e.id)!.w, height: labels.get(e.id)!.h }] : [] })),
    });
    bandsLaid.push({ layer, ids, inner, res, bandFrames, w: res.width, h: res.height });
  }

  // 2. horizontal alignment: shift each band toward the median offset of its cross-band neighbours
  const contentW = Math.max(...bandsLaid.map(b => b.w));
  const left = STRIP + PAD_X, width = Math.ceil(left + contentW + PAD_X);
  const local = new Map<string, PlacedLabel>();
  for (const b of bandsLaid) {
    const visit = (c: PlacedNode) => { local.set(c.id, { x: c.x, y: c.y, width: c.width, height: c.height }); (c.children || []).forEach(visit); };
    (b.res.children || []).forEach(visit);
  }
  const off = bandsLaid.map(b => left + (contentW - b.w) / 2);
  const cross = edges.filter(e => layerOf.get(e.from) !== layerOf.get(e.to));
  for (let pass = 0; pass < 4; pass++) {
    bandsLaid.forEach((b, i) => {
      const d: number[] = [];
      for (const e of cross) {
        const [mine, other] = bandIx.get(layerOf.get(e.from)!) === i ? [e.from, e.to] : bandIx.get(layerOf.get(e.to)!) === i ? [e.to, e.from] : [];
        if (!mine) continue;
        const oi = bandIx.get(layerOf.get(other!)!)!;
        d.push((off[oi] + local.get(other!)!.x + local.get(other!)!.width / 2) - (off[i] + local.get(mine)!.x + local.get(mine)!.width / 2));
      }
      if (!d.length) return;
      d.sort((a, c) => a - c);
      off[i] = Math.min(Math.max(off[i] + d[Math.floor(d.length / 2)] * 0.8, left), left + contentW - b.w);
    });
  }

  // 3. vertical stacking: gap between bands grows with the edges crossing that boundary
  const crossing = (k: number) => cross.filter(e => { const a = bandIx.get(layerOf.get(e.from)!)!, c = bandIx.get(layerOf.get(e.to)!)!; return Math.min(a, c) <= k && Math.max(a, c) > k; }).length;
  const top: number[] = [];
  let y = BAND_PAD;
  const gaps: number[] = [];
  bandsLaid.forEach((b, i) => {
    top[i] = y; y += b.h;
    if (i < bandsLaid.length - 1) { gaps[i] = Math.max(2 * BAND_PAD, (crossing(i) + 1) * MIX_TRACK + 40); y += gaps[i]; }
  });
  const height = Math.ceil(y + BAND_PAD);
  if (cross.length * (Math.ceil(width / GRID) + 1) * (Math.ceil(height / GRID) + 1) > maxRouting) return null;
  const node = (id: string): Box => { const i = bandIx.get(place.get(id)!)!, p = local.get(id)!; return { x: off[i] + p.x, y: top[i] + p.y, w: p.width, h: p.height }; };
  const bands = bandsLaid.map((b, i) => {
    const y0 = i ? top[i] - gaps[i - 1] / 2 : 0, y1 = i < bandsLaid.length - 1 ? top[i] + b.h + gaps[i] / 2 : height;
    return { layer: b.layer, label: LAYER_LABELS[b.layer], x: 0, y: y0, width, height: y1 - y0 };
  });

  // 4. edges: intra-band routes from ELK (shifted), cross-band routes from the grid router
  const out = new Map<string, LaidEdge>();
  bandsLaid.forEach((b, i) => {
    for (const e of b.inner) {
      const le = (b.res.edges || []).find(x => x.id === e.id), sec = le?.sections?.[0];
      const pts = sec ? [sec.startPoint, ...(sec.bendPoints || []), sec.endPoint].map(p => ({ x: p.x + off[i], y: p.y + top[i] })) : [];
      const l = le?.labels?.[0];
      out.set(e.id, { ...e, points: pts, labelBox: l ? { x: l.x + off[i], y: l.y + top[i], w: l.width, h: l.height } : null, labelLines: e.label ? labels.get(e.id)!.lines : [] });
    }
  });
  // only leaves are obstacles: a nesting box must let the edges of its children out
  const router = gridRouter(width, height, view.nodes.filter(n => !kids.has(n.id)).map(n => node(n.id)));
  for (const e of out.values()) router.occupy(e.points);
  // ports: spread along the facing side, ordered by the other end's x
  const sideOf = (e: ArchimateEdge): [PortSide, PortSide] => bandIx.get(layerOf.get(e.from)!)! < bandIx.get(layerOf.get(e.to)!)! ? ['bottom', 'top'] : ['top', 'bottom'];
  const ends = new Map<string, { key: string; ox: number }[]>();
  for (const e of cross) {
    const [sa, sb] = sideOf(e), a = node(e.from), b = node(e.to);
    for (const [id, side, key, ox] of [[e.from, sa, e.id + ':from', b.x + b.w / 2], [e.to, sb, e.id + ':to', a.x + a.w / 2]] as [string, PortSide, string, number][]) {
      const k = id + '\u0000' + side; if (!ends.has(k)) ends.set(k, []); ends.get(k)!.push({ key, ox });
    }
  }
  const port = new Map<string, Port>();
  for (const [k, list] of ends) {
    const [id, side] = k.split('\u0000') as [string, PortSide], n = node(id);
    list.sort((p, q) => p.ox - q.ox);
    // ports on grid columns, so the router's stubs stay straight
    list.forEach((q, i) => port.set(q.key, { x: Math.round((n.x + n.w * (0.15 + 0.7 * (i + 1) / (list.length + 1))) / GRID) * GRID, y: side === 'top' ? n.y : n.y + n.h, side }));
  }
  // shortest first, so long edges bend around the short ones
  const order = [...cross].sort((p, q) => Math.abs(port.get(p.id + ':from')!.y - port.get(p.id + ':to')!.y) - Math.abs(port.get(q.id + ':from')!.y - port.get(q.id + ':to')!.y));
  for (const e of order) {
    const pts = router.route(port.get(e.id + ':from')!, port.get(e.id + ':to')!);
    let lb = null;
    if (e.label) {
      let best: LongRun | null = null;
      for (let i = 1; i < pts.length; i++) if (Math.abs(pts[i].y - pts[i - 1].y) < 1) { const len = Math.abs(pts[i].x - pts[i - 1].x); if (!best || len > best.len) best = { len, x: (pts[i].x + pts[i - 1].x) / 2, y: pts[i].y }; }
      if (best) lb = { x: best.x, y: best.y - 14, w: 0, h: 0 };
    }
    out.set(e.id, { ...e, points: pts, labelBox: lb, labelLines: wrap(e.label, FONT.edge, 200, 2) });
  }
  const nodes = view.nodes.map(n => ({ ...n, ...node(n.id), lines: boxes.get(n.id)!.lines, ...(kids.has(n.id) ? { isParent: true } : {}) }));
  const outFrames = bandsLaid.flatMap((b, i) => b.bandFrames.map(({ members, ...f }) => {
    const p = local.get(f.key)!;
    return { ...f, x: off[i] + p.x, y: top[i] + p.y, w: p.width, h: p.height };
  }));
  return { ...view, direction: 'DOWN', width, height, nodes, edges: edges.map(e => out.get(e.id)).filter(Boolean) as LaidEdge[], boundaries: [], bands, frames: outFrames, minFont: MIN_FONT, fonts: FONT };
}
