// Estimador: diz, só pelo tamanho da visão resolvida, se o desenho sai em tempo razoável.
import { isLargeC4 } from './layout.ts';

/** O que o estimador lê de uma visão. */
export interface SizedView {
  notation: 'c4' | 'archimate'; nodes: { id: string; group?: string }[]; edges: { from: string; to: string }[];
  groups?: unknown[]; layers?: unknown[];
}
interface Limit {
  nodes: number; edges?: number; base?: number; perNode?: number; crossing?: number; skipHub?: boolean; sparse?: { nodes: number; perNode: number };
}
export type Limits = Record<'c4' | 'c4Framed' | 'archimate' | 'archimateLayered' | 'archimateFramed', Limit>;

/**
 * Maior visão que ainda cabe: a que, medida, sai em até 20 s (docs/desempenho/calibracao-limites.md). Na dúvida, deixa
 * passar. Pesam as linhas para o número de caixas (`base + perNode × caixas`) e, com molduras, as que saem de uma moldura
 * (`crossing`). Acima de `nodes` só cabe a visão com poucas linhas por caixa (`sparse`), até onde o navegador ainda responde. Em `archimateLayered` as linhas do elemento mais ligado não contam: uma
 * estrela, como a matriz de impacto, é barata.
 */
export const LIMITS: Limits = {
  c4: { nodes: 1000, edges: 700, base: 200, perNode: 1 },
  c4Framed: { nodes: 1000, edges: 900, base: 500, perNode: 1, crossing: 250 },
  archimate: { nodes: 900, base: 150, perNode: 0.6, sparse: { nodes: 2100, perNode: 0.15 } },
  archimateLayered: { nodes: 400, base: 130, perNode: 0.4, skipHub: true },
  archimateFramed: { nodes: 900, edges: 1200, base: 400, perNode: 1, crossing: 250, sparse: { nodes: 2100, perNode: 0.75 } },
};
/** ArchiMate que passa disto pode levar mais de 2 s. */
const HEAVY_ARCHIMATE = { nodes: 60, edges: 80 };

function limitOf(view: SizedView, limits: Limits): Limit {
  const framed = (view.groups?.length as number) > 0;
  if (view.notation === 'c4') return framed ? limits.c4Framed : limits.c4;
  if (framed) return limits.archimateFramed;
  return (view.layers?.length as number) >= 2 ? limits.archimateLayered : limits.archimate;
}

/** Linhas entre molduras diferentes, ou entre uma moldura e o que está fora de todas. */
function crossingEdges(view: SizedView): number {
  const group = new Map(view.nodes.map(n => [n.id, n.group]));
  return view.edges.filter(e => group.get(e.from) !== group.get(e.to)).length;
}

/** Quantas linhas tem o elemento mais ligado. */
function hubEdges(view: SizedView): number {
  const count = new Map<string, number>();
  for (const { from, to } of view.edges) for (const id of new Set([from, to])) count.set(id, (count.get(id) ?? 0) + 1);
  return Math.max(0, ...count.values());
}

/** A visão cabe: tamanho e linhas dentro do limite. */
export function fitsView(view: SizedView, limits: Limits = LIMITS): boolean {
  const { nodes, edges = Infinity, crossing = Infinity, base = Infinity, perNode = 0, skipHub, sparse } = limitOf(view, limits);
  const n = view.nodes.length, e = view.edges.length;
  if (n > nodes) {
    if (!sparse || n > sparse.nodes || e > sparse.perNode * n) return false;
  } else if (e > edges || e - (skipHub ? hubEdges(view) : 0) > base + perNode * n) return false;
  return crossing === Infinity || crossingEdges(view) <= crossing;
}

/** O desenho pode passar de alguns segundos (ou nem cabe): vale mostrar o mapa enquanto ele é calculado. */
export function isHeavy(view: SizedView, limits: Limits = LIMITS): boolean {
  const large = view.notation === 'c4' ? isLargeC4(view)
    : view.nodes.length > HEAVY_ARCHIMATE.nodes || view.edges.length > HEAVY_ARCHIMATE.edges;
  return large || !fitsView(view, limits);
}
