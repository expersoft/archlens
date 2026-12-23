// Estimador: diz, só pelo tamanho da visão resolvida, se o desenho sai em tempo razoável.
import { isLargeC4 } from './layout.mjs';

/**
 * Maior visão que ainda cabe, por notação. `archimateFlat` é a ArchiMate de duas ou mais camadas sem molduras nem
 * aninhamento: no mesmo tamanho o ELK leva muito mais tempo nela (docs/desempenho/comparacao-archimate.md).
 */
export const LIMITS = {
  c4: { nodes: 150, edges: 350 },
  archimate: { nodes: 900, edges: 1300 },
  archimateFlat: { nodes: 350, edges: 450 },
};
const HEAVY_ARCHIMATE = 150;

function limitOf(view, limits) {
  if (view.notation === 'c4') return limits.c4;
  const flat = view.layers?.length >= 2 && !view.groups?.length && !view.nodes.some(n => n.nestedIn);
  return flat ? limits.archimateFlat : limits.archimate;
}

/** A visão cabe: caixas e linhas dentro do limite. */
export function fitsView(view, limits = LIMITS) {
  const { nodes, edges } = limitOf(view, limits);
  return view.nodes.length <= nodes && view.edges.length <= edges;
}

/** O desenho pode passar de alguns segundos (ou nem cabe): vale mostrar o mapa enquanto ele é calculado. */
export function isHeavy(view, limits = LIMITS) {
  const large = view.notation === 'c4' ? isLargeC4(view) : view.nodes.length > HEAVY_ARCHIMATE;
  return large || !fitsView(view, limits);
}
