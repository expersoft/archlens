// C4: boxes with their texts, boundaries and frames, placed by ELK.
import { DEFAULT_RATIO, FONT, MIN_FONT, edgeLabel, wrap } from './text.ts';
import { frameMin } from './frames.ts';
import { elkEngine } from './elk.ts';
import type { C4Boundary, C4Node, C4View } from '../query-c4.ts';
import type { BoxText, LaidNode, LaidView } from './types.ts';
import type { ElkNode } from 'elkjs';
import type { PlacedNode } from './elk.ts';

const C4_W = 280;
export interface C4Box { w: number; h: number; lines: Required<BoxText>; headH: number; topH: number }

// Acima destes limites o NETWORK_SIMPLEX leva dezenas de segundos por chamada ao ELK; o BRANDES_KOEPF,
// várias vezes mais rápido, só entra aí: até os limites o desenho não muda.
export const C4_FAST = { nodes: 60, edges: 120 };
export const isLargeC4 = (view: { nodes: unknown[]; edges: unknown[] }): boolean => view.nodes.length > C4_FAST.nodes || view.edges.length > C4_FAST.edges;

export function c4NodeBox(n: Pick<LaidNode, 'name' | 'c4Label' | 'c4Kind' | 'technology' | 'description' | 'queue' | 'database'>, width = C4_W): C4Box {
  const inner = width - 32 - (n.queue ? 24 : 0);
  const title = wrap(n.name, FONT.title, inner, 3);
  const metaText = n.c4Label === '' ? '' : `[${n.c4Label}${n.technology ? `: ${n.technology}` : ''}]`;
  const meta = wrap(metaText, FONT.meta, inner, 2);
  const desc = wrap(n.description, FONT.desc, inner, 3);
  const head = n.c4Kind === 'person' ? 56 : 0;
  const top = n.database ? 22 : 0;
  const h = Math.max(n.c4Kind === 'person' ? 170 : 130,
    head + top + 22 + title.length * 25 + 6 + meta.length * 19 + (desc.length ? 10 + desc.length * 19 : 0) + 20);
  return { w: width, h, lines: { title, meta, desc }, headH: head, topH: top };
}

async function runElk(view: C4View, direction: string, ratio: number, layerGap = 120) {
  const boxes = new Map(view.nodes.map(n => [n.id, c4NodeBox(n)]));
  const toElkNode = (n: C4Node): ElkNode => ({ id: n.id, width: boxes.get(n.id)!.w, height: boxes.get(n.id)!.h });

  // Create boundary nodes wrapped with their members.
  const boundaryNode = (b: C4Boundary): ElkNode => ({
    id: `boundary:${b.id}`,
    layoutOptions: { 'elk.padding': '[top=64,left=36,bottom=36,right=36]' },
    children: view.nodes.filter(n => n.boundary === b.id).map(toElkNode),
  });

  // Group frames (compound nodes): loose members and opened boundaries go inside the frame of their group.
  const frames = view.groups ?? [];
  const inFrame = new Map(frames.map((g): [string, ElkNode[]] => [g.id, []]));
  const top: ElkNode[] = [];
  for (const b of view.boundaries) (inFrame.get(b.group!) ?? top).push(boundaryNode(b));
  for (const n of view.nodes.filter(n => !n.boundary)) (inFrame.get(n.group!) ?? top).push(toElkNode(n));
  const children = [
    ...frames.filter(g => inFrame.get(g.id)!.length).map(g => ({
      id: `frame:${g.id}`, layoutOptions: { 'elk.padding': '[top=84,left=32,bottom=32,right=32]', ...frameMin(g.name, false, !!g.change) }, children: inFrame.get(g.id),
    })),
    ...top,
  ];

  const labels = new Map(view.edges.map(e => [e.id, edgeLabel(e)]));
  const graph = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': direction,
      'elk.aspectRatio': String(ratio),
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.padding': '[top=32,left=12,bottom=32,right=12]',
      'elk.spacing.nodeNode': '70',
      'elk.layered.spacing.nodeNodeBetweenLayers': String(layerGap),
      'elk.spacing.edgeNode': '30',
      'elk.spacing.edgeEdge': '24',
      'elk.spacing.edgeLabel': '6',
      'elk.layered.spacing.edgeNodeBetweenLayers': '30',
      'elk.edgeLabels.placement': 'CENTER',
      'elk.layered.edgeLabels.centerLabelPlacementStrategy': 'MEDIAN_LAYER',
      'elk.layered.nodePlacement.strategy': isLargeC4(view) ? 'BRANDES_KOEPF' : 'NETWORK_SIMPLEX',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      'elk.json.edgeCoords': 'ROOT',
      'elk.json.shapeCoords': 'ROOT',
    },
    children,
    edges: view.edges.map(e => ({
      id: e.id, sources: [e.from], targets: [e.to],
      labels: [{ id: `${e.id}:label`, text: labels.get(e.id)!.lines.join(' ') || ' ', width: labels.get(e.id)!.w, height: labels.get(e.id)!.h }],
    })),
  };
  const res = await elkEngine().layout(graph);
  return { res, boxes, labels };
}

export async function layoutC4(view: C4View): Promise<LaidView> {
  const ratio = view.layout?.aspectRatio ?? DEFAULT_RATIO;
  const explicit = view.layout?.direction;
  const direction = explicit ?? view.direction ?? 'RIGHT';
  const score = (r: Awaited<ReturnType<typeof runElk>>) => Math.abs(Math.log((r.res.width / r.res.height) / ratio));
  let best!: Awaited<ReturnType<typeof runElk>> & { dir: string }; // the loop always runs
  for (const dir of direction === 'auto' ? ['RIGHT', 'DOWN'] : [direction]) {
    const r = { ...(await runElk(view, dir, ratio)), dir };
    if (!best || score(r) < score(best) - 0.15) best = r;
  }
  // Landscape by default, but never a tall, narrow strip: fall back to DOWN when RIGHT is much too tall.
  if (!explicit && best.dir === 'RIGHT' && best.res.width / best.res.height < ratio * 0.8) {
    const r = { ...(await runElk(view, 'DOWN', ratio)), dir: 'DOWN' };
    if (score(r) < score(best) - 0.15) best = r;
  }
  // Still narrower than the target? Widen the gaps between layers (never the boxes) to fill the width.
  if (best.dir === 'RIGHT' && best.res.width / best.res.height < ratio) {
    const layers = new Set();
    const walkX = (n: PlacedNode) => { if (!n.id.startsWith('boundary:') && !n.id.startsWith('frame:')) layers.add(Math.round(n.x / 20)); (n.children || []).forEach(walkX); };
    (best.res.children || []).forEach(walkX);
    const gaps = Math.max(1, layers.size - 1);
    const extra = (best.res.height * ratio - best.res.width) / gaps;
    if (extra > 10) best = { ...(await runElk(view, 'RIGHT', ratio, Math.min(420, 120 + extra))), dir: 'RIGHT' };
  }
  const { res, boxes, labels } = best;
  const pos = new Map<string, PlacedNode>();
  const visit = (n: PlacedNode) => { pos.set(n.id, n); (n.children || []).forEach(visit); };
  (res.children || []).forEach(visit);

  const nodes = view.nodes.map(n => {
    const p = pos.get(n.id)!, b = boxes.get(n.id)!;
    return { ...n, x: p.x, y: p.y, w: b.w, h: b.h, lines: b.lines, headH: b.headH, topH: b.topH };
  });
  const boundaries = view.boundaries.map(b => {
    const p = pos.get(`boundary:${b.id}`)!;
    return { ...b, x: p.x, y: p.y, w: p.width, h: p.height };
  });
  const edges = view.edges.map(e => {
    const le = (res.edges || []).find(x => x.id === e.id);
    const s = le?.sections?.[0];
    const points = s ? [s.startPoint, ...(s.bendPoints || []), s.endPoint] : [];
    const l = le?.labels?.[0];
    const lab = labels.get(e.id)!;
    return { ...e, points, labelBox: l ? { x: l.x, y: l.y, w: l.width, h: l.height } : null, labelLines: lab.lines };
  });
  const frames = (view.groups ?? []).filter(g => pos.has(`frame:${g.id}`)).map(g => {
    const p = pos.get(`frame:${g.id}`)!;
    return { ...g, x: p.x, y: p.y, w: p.width, h: p.height };
  });
  return { ...view, direction: best.dir, width: Math.ceil(res.width), height: Math.ceil(res.height), nodes, edges, boundaries, frames, bands: [], minFont: MIN_FONT, fonts: FONT };
}
