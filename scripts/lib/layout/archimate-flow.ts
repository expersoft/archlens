// ArchiMate, style "flow" (ELK).
import { LAYER_LABELS } from '../registry.ts';
import { DEFAULT_RATIO, FONT, MIN_FONT, edgeLabel } from './text.ts';
import { AM_FRAME_PAD, BAND_PAD, PAD_X, STRIP, amElkNode, amFrames, amGroup, amNodeBox, nestedKids } from './archimate-nodes.ts';
import { frameMin } from './frames.ts';
import { elkEngine } from './elk.ts';
import type { ArchimateView } from '../query-archimate.ts';
import type { Layer } from '../registry.ts';
import type { LaidView } from './types.ts';
import type { PlacedNode } from './elk.ts';

// Each (layer × aspect group) is an ELK partition, so layers keep their order while ELK layers, orders and
// routes (orthogonal) exactly as in C4. Direction: DOWN = horizontal bands, RIGHT = layer columns;
// "auto" (default) keeps whichever canvas renders larger (more legible) on a screen of the target ratio.
export async function layoutArchimateElk(view: ArchimateView): Promise<LaidView> {
  const ratio = view.layout?.aspectRatio ?? DEFAULT_RATIO;
  const want = view.layout?.direction;
  const dirs: ('DOWN' | 'RIGHT')[] = want === 'DOWN' || want === 'RIGHT' ? [want] : ['DOWN', 'RIGHT'];
  const scale = (l: LaidView) => Math.min(ratio / l.width, 1 / l.height);
  let best!: LaidView; // the loop always runs
  for (const d of dirs) { const l = await runAmElk(view, d); if (!best || scale(l) > scale(best)) best = l; }
  return best;
}

async function runAmElk(view: ArchimateView, DIR: 'DOWN' | 'RIGHT'): Promise<LaidView> {
  const frames = amFrames(view);
  const framed = new Set(frames.flatMap(f => f.members));
  const boxes = new Map(view.nodes.map(n => [n.id, amNodeBox(n)]));
  const kids = nestedKids(view);
  const part = new Map(view.nodes.map(n => [n.id, Math.max(0, view.layers.indexOf(n.layer)) * 3 + amGroup(n)]));
  const labels = new Map(view.edges.map(e => [e.id, edgeLabel(e)]));
  const edges = view.edges.filter(e => part.has(e.from) && part.has(e.to));
  // Feed ELK every edge pointing "forward" in the partition order; flip the route back afterwards.
  const flipped = new Set(edges.filter(e => part.get(e.from)! > part.get(e.to)!).map(e => e.id));
  const H = DIR === 'RIGHT';
  const graph = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': DIR,
      'elk.partitioning.activate': 'true',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.padding': H ? `[top=${STRIP + 8},left=${PAD_X},bottom=${PAD_X},right=${PAD_X}]` : `[top=${BAND_PAD},left=${STRIP + PAD_X},bottom=${BAND_PAD},right=${PAD_X}]`,
      'elk.spacing.nodeNode': '60',
      'elk.layered.spacing.nodeNodeBetweenLayers': '90',
      'elk.spacing.edgeNode': '30',
      'elk.spacing.edgeEdge': '22',
      'elk.spacing.edgeLabel': '6',
      'elk.layered.spacing.edgeNodeBetweenLayers': '30',
      'elk.layered.spacing.edgeEdgeBetweenLayers': '18',
      'elk.edgeLabels.placement': 'CENTER',
      'elk.layered.edgeLabels.centerLabelPlacementStrategy': 'MEDIAN_LAYER',
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      'elk.json.edgeCoords': 'ROOT',
      'elk.json.shapeCoords': 'ROOT',
      ...(frames.length || kids.size ? { 'elk.hierarchyHandling': 'INCLUDE_CHILDREN' } : {}),
    },
    children: [
      ...frames.map(f => ({
        id: f.key,
        layoutOptions: { 'elk.partitioning.partition': String(Math.max(0, view.layers.indexOf(f.layer)) * 3 + 1), 'elk.padding': AM_FRAME_PAD, ...frameMin(f.name, true, !!f.change) },
        children: f.members.map(id => amElkNode(id, boxes, kids)),
      })),
      ...view.nodes.filter(n => !n.nestedIn && !framed.has(n.id)).map(n => amElkNode(n.id, boxes, kids, { 'elk.partitioning.partition': String(part.get(n.id)) })),
    ],
    edges: edges.map(e => {
      const [src, dst] = flipped.has(e.id) ? [e.to, e.from] : [e.from, e.to];
      const lab = labels.get(e.id)!;
      return { id: e.id, sources: [src], targets: [dst],
        labels: e.label ? [{ id: `${e.id}:label`, text: lab.lines.join(' '), width: lab.w, height: lab.h }] : [] };
    }),
  };
  const res = await elkEngine().layout(graph);
  const pos = new Map<string, PlacedNode>();
  const visit = (c: PlacedNode) => { pos.set(c.id, c); (c.children || []).forEach(visit); };
  (res.children || []).forEach(visit);
  const width = Math.ceil(res.width), height = Math.ceil(res.height);

  // Bands (or columns): split halfway between the last node of a layer and the first node of the next.
  const Y = H ? 'x' : 'y', S = H ? 'width' : 'height';
  const extent = view.layers.map(layer => {
    const ps = [...view.nodes.filter(n => !n.nestedIn && n.layer === layer).map(n => pos.get(n.id)!), ...frames.filter(f => f.layer === layer).map(f => pos.get(f.key)!)];
    return ps.length ? { layer, top: Math.min(...ps.map(p => p[Y])), bottom: Math.max(...ps.map(p => p[Y] + p[S])) } : null;
  }).filter(Boolean) as { layer: Layer; top: number; bottom: number }[];
  const bands = extent.map((b, i) => {
    const top = i ? (extent[i - 1].bottom + b.top) / 2 : 0;
    const bottom = i < extent.length - 1 ? (b.bottom + extent[i + 1].top) / 2 : (H ? width : height);
    return H ? { layer: b.layer, label: LAYER_LABELS[b.layer], x: top, y: 0, width: bottom - top, height, vertical: true }
      : { layer: b.layer, label: LAYER_LABELS[b.layer], x: 0, y: top, width, height: bottom - top };
  });
  const nodes = view.nodes.map(n => {
    const p = pos.get(n.id)!, b = boxes.get(n.id)!, parent = kids.has(n.id);
    return { ...n, x: p.x, y: p.y, w: parent ? p.width : b.w, h: parent ? p.height : b.h, lines: b.lines, ...(parent ? { isParent: true } : {}) };
  });
  const outEdges = edges.map(e => {
    const le = (res.edges || []).find(x => x.id === e.id);
    const sec = le?.sections?.[0];
    let points = sec ? [sec.startPoint, ...(sec.bendPoints || []), sec.endPoint] : [];
    if (flipped.has(e.id)) points = points.reverse();
    const l = le?.labels?.[0];
    return { ...e, points, labelBox: l ? { x: l.x, y: l.y, w: l.width, h: l.height } : null, labelLines: e.label ? labels.get(e.id)!.lines : [] };
  });
  const outFrames = frames.map(({ members, ...f }) => { const p = pos.get(f.key)!; return { ...f, x: p.x, y: p.y, w: p.width, h: p.height }; });
  return { ...view, direction: DIR, width, height, nodes, edges: outEdges, boundaries: [], bands, frames: outFrames, minFont: MIN_FONT, fonts: FONT };
}
