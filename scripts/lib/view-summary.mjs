// Resumo de uma visão grande demais para desenhar: o mapa por unidade de negócio (agrupamento) e a lista de sistemas.
// Funções puras; tudo que devolvem são dados simples, que atravessam um worker.
import { ELEMENT_TYPES } from './registry.mjs';

/** Caixa do que não está em nenhuma unidade. */
export const NO_UNIT = 'summary:none';

const counted = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** O aviso do resumo, com os números da visão completa ({ nodes, edges }). */
export const summaryNote = full =>
  `Mapa resumido: a visão completa tem ${counted(full.nodes, 'caixa', 'caixas')} e ${counted(full.edges, 'ligação', 'ligações')}`;

/** A mesma visão recortada nas unidades dadas. Sem `crossOnly`: o recorte mostra a unidade inteira. */
export function cutSpec(spec, unitIds, title) {
  const { crossOnly, ...groups } = spec.groups ?? {};
  return { ...spec, title, groups: { ...groups, only: unitIds } };
}

/** O que abrir ao escolher um item da lista. O filtro de status vai junto, senão um sistema desativado não abriria. */
function itemSpec(id, isSystem, spec) {
  const target = isSystem
    ? { notation: 'c4', level: 'context', scope: id }
    : { notation: 'archimate', viewpoint: 'layered', anchor: id, traverse: { mode: 'both', maxDepth: 2 } };
  return spec.status ? { ...target, status: spec.status } : target;
}

/** Resume a visão resolvida `view` (de `spec`, sobre `model`). `kind: 'list'` quando não há duas unidades para mapear. */
export function summarizeView(model, view, spec) {
  const unitOf = new Map(view.nodes.map(n => [n.id, n.group ?? NO_UNIT]));
  const systems = view.nodes.filter(n => n.c4Kind === 'softwareSystem');
  const hasSystems = systems.length > 0;
  const items = hasSystems ? systems : view.nodes;
  const what = hasSystems ? 'sistemas' : 'elementos';

  const counts = new Map();
  for (const n of items) counts.set(unitOf.get(n.id), (counts.get(unitOf.get(n.id)) ?? 0) + 1);
  const unitIds = [...model.elements.keys()].filter(id => counts.has(id));
  const isMap = unitIds.length >= 2;
  if (counts.has(NO_UNIT)) unitIds.push(NO_UNIT);
  const units = unitIds.map(id => {
    const name = id === NO_UNIT ? 'Sem unidade' : model.elements.get(id).name;
    return { id, name, count: counts.get(id), what, spec: id === NO_UNIT ? null : cutSpec(spec, [id], `${view.title} — ${name}`) };
  });

  const links = new Map();
  for (const e of view.edges) for (const id of new Set([e.from, e.to])) links.set(id, (links.get(id) ?? 0) + 1);
  const full = { nodes: view.nodes.length, edges: view.edges.length };
  return {
    kind: isMap ? 'map' : 'list',
    note: summaryNote(full),
    full,
    units,
    systems: items.map(n => ({ id: n.id, name: n.name, links: links.get(n.id) ?? 0, spec: itemSpec(n.id, hasSystems, spec) }))
      .sort((a, b) => b.links - a.links || a.name.localeCompare(b.name, 'pt-BR')),
    view: isMap ? mapView(model, view, units, unitOf, full) : null,
  };
}

/** O mapa como visão: uma caixa por unidade e uma linha por par, que `layoutView` e `renderHtml` desenham. */
function mapView(model, view, units, unitOf, full) {
  const order = new Map(units.map((u, i) => [u.id, i]));
  const pairs = new Map();
  for (const e of view.edges) {
    const [a, b] = [order.get(unitOf.get(e.from)), order.get(unitOf.get(e.to))].sort((x, y) => x - y);
    if (a === undefined || b === undefined || a === b) continue; // interna, ou de quem não está em nenhuma caixa
    const key = a * units.length + b;
    pairs.set(key, (pairs.get(key) ?? 0) + 1);
  }
  return {
    key: view.key, notation: 'c4', level: 'landscape', title: view.title, description: view.description ?? '',
    scope: null, animation: 'trace', direction: 'RIGHT', layout: { direction: 'auto' },
    nodes: units.map(u => ({
      id: u.id, name: u.name, type: 'grouping', layer: ELEMENT_TYPES.grouping.layer, c4Kind: 'softwareSystem', c4Label: 'Unidade de negócio',
      technology: '', description: counted(u.count, u.what.slice(0, -1), u.what), tags: [], properties: {},
      boundary: null, status: model.elements.get(u.id)?.status ?? 'active',
    })),
    edges: [...pairs].sort(([a], [b]) => a - b).map(([key, n]) => {
      const from = units[Math.floor(key / units.length)].id, to = units[key % units.length].id;
      return { id: `${from}--${to}`, from, to, type: 'uses', label: counted(n, 'ligação', 'ligações'), technology: '', status: 'active', count: n, undirected: true };
    }),
    boundaries: [],
    matrix: view.matrix ?? null,
    summary: full,
  };
}
