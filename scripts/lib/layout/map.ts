// The summary map (view-summary.ts).
import { DEFAULT_RATIO, FONT, MIN_FONT, edgeLabel } from './text.ts';
import { c4NodeBox } from './c4.ts';
import type { MapEdge, MapNode, MapView } from '../view-summary.ts';
import type { C4Box } from './c4.ts';
import type { Box, LaidView, Point } from './types.ts';

// Quase todo par de unidades tem ligação, e em camadas (ELK) isso vira uma tira com uma caixa por camada. No mapa as caixas
// ficam em volta da tela, e as linhas se curvam para o centro, sem passar sobre outra caixa.
const MAP = { boxWidth: 230, gap: 44, radius: 330, growth: 1.05, labelRoom: 1.25, clearLabels: 60, maxLabels: 200, pull: 0.4, pad: 24, minWidth: 1100 };

// Onde tentar o rótulo ao longo da linha: do meio para as pontas.
const LABEL_SPOTS = [0.5, 0.45, 0.55, 0.4, 0.6, 0.35, 0.65, 0.3, 0.7, 0.25, 0.75, 0.2, 0.8];

type MapBox = MapNode & C4Box;
const apart = (a: Box, b: Box, gap: number) => a.x + a.w + gap <= b.x || b.x + b.w + gap <= a.x || a.y + a.h + gap <= b.y || b.y + b.h + gap <= a.y;
const centerOf = (n: Box) => ({ x: n.x + n.w / 2, y: n.y + n.h / 2 });

/** Ponto em que a reta do centro da caixa até `to` cruza a borda. */
function boxExit(n: Box, to: Point): Point {
  const c = centerOf(n), dx = to.x - c.x, dy = to.y - c.y;
  const k = Math.min(dx ? n.w / 2 / Math.abs(dx) : Infinity, dy ? n.h / 2 / Math.abs(dy) : Infinity, 1);
  return { x: c.x + dx * k, y: c.y + dy * k };
}

/**
 * Caixas em volta de (0, 0), num retângulo arredondado de meia largura `radius` com a proporção da tela, no sentido do
 * relógio a partir do alto. O espaço entre elas é medido em caixas: na horizontal cada uma ocupa mais que na vertical.
 */
function ring(boxes: MapBox[], radius: number): (MapBox & Point)[] {
  const SAMPLES = 720;
  const unitW = Math.max(...boxes.map(b => b.w)) + MAP.gap, unitH = Math.max(...boxes.map(b => b.h)) + MAP.gap;
  const at = (i: number) => {
    const a = -Math.PI / 2 + 2 * Math.PI * i / SAMPLES;
    const round = (v: number) => Math.sign(v) * Math.sqrt(Math.abs(v)); // superelipse de expoente 4
    return { x: radius * round(Math.cos(a)), y: radius / DEFAULT_RATIO * round(Math.sin(a)) };
  };
  const along = [0];
  for (let i = 1; i <= SAMPLES; i++) {
    const p = at(i - 1), q = at(i);
    along.push(along[i - 1] + Math.max(Math.abs(q.x - p.x) / unitW, Math.abs(q.y - p.y) / unitH));
  }
  const offset = boxes.length % 2 ? 0 : 0.5; // número par: nenhuma no alto do meio, e os cantos são usados
  return boxes.map((b, i) => {
    const goal = along[SAMPLES] * (i + offset) / boxes.length;
    const next = Math.max(1, along.findIndex(d => d >= goal));
    const p = at(next - 1), q = at(next), k = (goal - along[next - 1]) / (along[next] - along[next - 1]);
    return { ...b, x: p.x + (q.x - p.x) * k - b.w / 2, y: p.y + (q.y - p.y) * k - b.h / 2 };
  });
}

/** As linhas do mapa, curvas para o centro (0, 0), e se todos os rótulos couberam sem cobrir caixa nem outro rótulo. */
function mapEdges(edges: MapEdge[], nodes: (MapBox & Point)[]) {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const curves = edges.map(e => {
    const a = byId.get(e.from)!, b = byId.get(e.to)!, ca = centerOf(a), cb = centerOf(b);
    const m = { x: (ca.x + cb.x) / 2 * (1 - MAP.pull), y: (ca.y + cb.y) / 2 * (1 - MAP.pull) };
    const s = boxExit(a, m), t = boxExit(b, m);
    const toward = (p: Point) => ({ x: p.x + (m.x - p.x) * 2 / 3, y: p.y + (m.y - p.y) * 2 / 3 });
    const at = (k: number) => ({ x: (1 - k) ** 2 * s.x + 2 * k * (1 - k) * m.x + k * k * t.x, y: (1 - k) ** 2 * s.y + 2 * k * (1 - k) * m.y + k * k * t.y });
    return { points: [s, toward(s), toward(t), t], at };
  });
  // Pontos de cada linha, para o rótulo fugir das outras. Com linhas demais não há para onde fugir.
  const traces = edges.length <= MAP.clearLabels ? curves.map(c => Array.from({ length: 41 }, (_, i) => c.at(i / 40))) : [];
  const taken: Box[] = [];
  let allFit = edges.length <= MAP.maxLabels; // acima disso nem procura lugar: são linhas demais para ler, e a busca é cara
  const drawn = edges.map((e, i) => {
    const label = edgeLabel(e);
    if (!allFit) return { ...e, curve: true as const, points: curves[i].points, labelBox: { ...curves[i].at(0.5), w: label.w, h: label.h }, labelLines: label.lines };
    const spots = LABEL_SPOTS.map(k => {
      const p = curves[i].at(k);
      return { p, area: { x: p.x - label.w / 2, y: p.y - label.h / 2, w: label.w, h: label.h } };
    });
    const crossed = (a: Box) => traces.filter((t, j) => j !== i && t.some(p => p.x > a.x && p.x < a.x + a.w && p.y > a.y && p.y < a.y + a.h)).length;
    const free = spots.filter(({ area }) => [...taken, ...nodes].every(o => apart(area, o, 6)))
      .map(q => ({ ...q, crossed: crossed(q.area) })).sort((a, b) => a.crossed - b.crossed)[0];
    if (free) taken.push(free.area); else allFit = false;
    // numa curva o renderizador centra o rótulo em (x, y)
    return { ...e, curve: true as const, points: curves[i].points, labelBox: { ...(free ?? spots[0]).p, w: label.w, h: label.h }, labelLines: label.lines };
  });
  return { drawn, allFit };
}

export function layoutMap(view: MapView): LaidView {
  const sized = view.nodes.map(n => ({ ...n, ...c4NodeBox(n, MAP.boxWidth) }));
  const h = Math.max(...sized.map(b => b.h));
  const boxes = sized.map(b => ({ ...b, h }));
  let radius = MAP.radius;
  let nodes = ring(boxes, radius);
  while (nodes.some((a, i) => nodes.slice(i + 1).some(b => !apart(a, b, MAP.gap)))) nodes = ring(boxes, radius *= MAP.growth);
  let edges = mapEdges(view.edges, nodes);
  // Um mapa um pouco maior pode dar lugar a todos os rótulos. Se não der, fica o menor, e eles só aparecem ao destacar a
  // linha (como na ArchiMate).
  for (let r = radius * MAP.growth; !edges.allFit && view.edges.length <= MAP.maxLabels && r <= radius * MAP.labelRoom; r *= MAP.growth) {
    const wider = ring(boxes, r), tried = mapEdges(view.edges, wider);
    if (tried.allFit) { nodes = wider; edges = tried; }
  }

  const x0 = Math.min(...nodes.map(n => n.x)), y0 = Math.min(...nodes.map(n => n.y));
  const innerW = Math.max(...nodes.map(n => n.x + n.w)) - x0, innerH = Math.max(...nodes.map(n => n.y + n.h)) - y0;
  const width = Math.ceil(Math.max(innerW + 2 * MAP.pad, MAP.minWidth));
  const height = Math.ceil(Math.max(innerH + 2 * MAP.pad, MAP.minWidth / DEFAULT_RATIO));
  const dx = (width - innerW) / 2 - x0, dy = (height - innerH) / 2 - y0;
  const move = <T extends Point>(p: T): T => ({ ...p, x: p.x + dx, y: p.y + dy });
  return {
    ...view, width, height, nodes: nodes.map(move),
    edges: edges.drawn.map(e => ({ ...e, points: e.points.map(move), labelBox: move(e.labelBox) })),
    edgeLabels: edges.allFit, boundaries: [], frames: [], bands: [], minFont: MIN_FONT, fonts: FONT,
  };
}
