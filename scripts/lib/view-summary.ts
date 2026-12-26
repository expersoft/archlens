// @ts-nocheck
// Resumo de uma visão grande demais para desenhar: o mapa por unidade de negócio (agrupamento) e a lista de sistemas.
// Funções puras; tudo que devolvem são dados simples, que atravessam um worker.
import { ELEMENT_TYPES } from './registry.ts';
import { ancestors, c4KindOf } from './model.ts';

/** Caixa do que não está em nenhuma unidade. */
export const NO_UNIT = 'summary:none';

const counted = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const numbers = full => `${counted(full.nodes, 'caixa', 'caixas')} e ${counted(full.edges, 'ligação', 'ligações')}`;

/** O aviso do mapa, com os números da visão completa ({ nodes, edges }). */
export const summaryNote = full => `Mapa resumido: a visão completa tem ${numbers(full)}`;
/** O aviso da visão que não cabe, com os números dela. */
export const tooLargeNote = full => `Visão grande demais para desenhar: ${numbers(full)}`;

/** A mesma visão recortada nas unidades dadas. Sem `crossOnly`: o recorte mostra a unidade inteira. */
export function cutSpec(spec, unitIds, title) {
  const { crossOnly, ...groups } = spec.groups ?? {};
  return { ...spec, title, groups: { ...groups, only: unitIds } };
}

/**
 * Os recortes por unidade de uma visão: `cut(unidade, título)` e `along`, o que abre junto com qualquer uma ({ home }: a
 * unidade do foco, ou null para só os elementos em foco). Sem foco, é o `cutSpec`. Com foco, ele abriria vazio, porque a
 * visão corta por unidade antes de procurar os vizinhos do foco. Então:
 * - o foco está todo numa unidade e só interessam os vizinhos diretos: a unidade dele entra no recorte;
 * - senão (foco sem unidade ou em várias, vizinhos de vizinhos, ou só duas unidades, em que esse recorte seria a visão
 *   inteira): o recorte lista os elementos que a visão tem da unidade e os que estão em foco, sem procurar vizinhos. Os em
 *   foco ficam de fora quando tudo o mais é de uma unidade só: com eles, abrir a unidade daria a mesma visão.
 * Quando tudo já está em foco, como num recorte que lista elementos, não há vizinhos a perder e basta o `cutSpec`.
 */
function unitCuts(view, spec) {
  const unitOf = n => n.group ?? NO_UNIT;
  const unitsOf = nodes => new Set(nodes.map(unitOf));
  const focused = view.nodes.filter(n => n.isFocus), others = view.nodes.filter(n => !n.isFocus);
  if (!focused.length || !others.length) return { cut: (id, title) => cutSpec(spec, [id], title), along: null };
  const [home, ...more] = unitsOf(focused);
  if (!more.length && home !== NO_UNIT && (spec.depth ?? 1) === 1 && unitsOf(view.nodes).size > 2) {
    return { cut: (id, title) => cutSpec(spec, [...new Set([id, home])], title), along: { home } };
  }
  const withFocus = unitsOf(others).size > 1;
  const { only, crossOnly, ...groups } = spec.groups ?? {};
  const listed = id => view.nodes.filter(n => unitOf(n) === id || (withFocus && n.isFocus)).map(n => n.id);
  return {
    cut: (id, title) => ({ ...spec, title, focus: listed(id), depth: 0, groups: { frames: true, ...groups } }),
    along: withFocus ? { home: null } : null,
  };
}

/** O que abrir ao escolher um item da lista. O filtro de status vai junto, senão um sistema desativado não abriria. */
function itemSpec(id, isSystem, spec) {
  const target = isSystem
    ? { notation: 'c4', level: 'context', scope: id }
    : { notation: 'archimate', viewpoint: 'layered', anchor: id, traverse: { mode: 'both', maxDepth: 2 } };
  return spec.status ? { ...target, status: spec.status } : target;
}

/** O sistema que um nó representa: ele mesmo ou, se é container ou componente, o sistema que o contém. */
function systemOf(model, node) {
  if (node.c4Kind === 'softwareSystem') return node.id;
  if (node.c4Kind !== 'container' && node.c4Kind !== 'component') return null;
  return ancestors(model, node.id).find(id => c4KindOf(model, model.elements.get(id)) === 'softwareSystem') ?? null;
}

/**
 * Resume a visão resolvida `view` (de `spec`, sobre `model`). Toda unidade com nó na visão entra, contada em sistemas
 * representados (os containers contam pelo sistema deles) ou, se não há nenhum, em elementos. Um sistema com containers
 * em duas unidades conta nas duas. `kind: 'list'` quando não há duas unidades para mapear. `along` (só com foco): a frase que
 * diz o que abre junto com qualquer unidade.
 */
export function summarizeView(model, view, spec) {
  const unitOf = new Map(view.nodes.map(n => [n.id, n.group ?? NO_UNIT]));
  const systemIn = new Map(view.nodes.map(n => [n.id, systemOf(model, n)]));
  const members = new Map(); // unidade → { systems, elements }
  for (const n of view.nodes) {
    const unit = unitOf.get(n.id);
    if (!members.has(unit)) members.set(unit, { systems: new Set(), elements: 0 });
    const m = members.get(unit);
    m.elements++;
    if (systemIn.get(n.id)) m.systems.add(systemIn.get(n.id));
  }
  const unitIds = [...model.elements.keys()].filter(id => members.has(id));
  const isMap = unitIds.length >= 2;
  if (members.has(NO_UNIT)) unitIds.push(NO_UNIT);
  const { cut, along } = unitCuts(view, spec);
  const units = unitIds.map(id => {
    const name = id === NO_UNIT ? 'Sem unidade' : model.elements.get(id).name;
    const { systems, elements } = members.get(id);
    return {
      id, name, count: systems.size || elements, what: systems.size ? 'sistemas' : 'elementos',
      spec: id === NO_UNIT ? null : cut(id, `${view.title} — ${name}`),
    };
  });

  const full = { nodes: view.nodes.length, edges: view.edges.length };
  return {
    kind: isMap ? 'map' : 'list',
    note: isMap ? summaryNote(full) : tooLargeNote(full),
    full,
    units,
    ...(along ? { along: `Cada unidade abre junto com ${along.home ? `a do elemento em foco: ${model.elements.get(along.home).name}` : 'o que está em foco'}.` } : {}),
    systems: listItems(model, view, { systemIn, unitOf, unitIds }, spec),
    view: isMap ? mapView(model, view, units, unitOf, full) : null,
  };
}

/**
 * A lista: os sistemas representados na visão (sem nenhum, os elementos), do mais ligado para o menos e, no empate, pelo
 * nome em ordem natural. `units`: as unidades em que cada um aparece, na ordem de `unitIds`.
 */
function listItems(model, view, { systemIn, unitOf, unitIds }, spec) {
  const systems = new Set([...systemIn.values()].filter(Boolean));
  const hasSystems = systems.size > 0;
  const itemOf = id => (hasSystems ? systemIn.get(id) : id);
  const links = new Map();
  const unitsOf = new Map(); // item → Set das unidades
  for (const n of view.nodes) {
    const item = itemOf(n.id);
    if (item) unitsOf.set(item, (unitsOf.get(item) ?? new Set()).add(unitOf.get(n.id)));
  }
  for (const e of view.edges) {
    const from = itemOf(e.from), to = itemOf(e.to);
    if (from === to) continue; // interna ao sistema, ou de quem não está na lista
    for (const id of [from, to]) if (id) links.set(id, (links.get(id) ?? 0) + 1);
  }
  return (hasSystems ? [...systems] : view.nodes.map(n => n.id))
    .map(id => ({ id, name: model.elements.get(id).name, links: links.get(id) ?? 0, units: unitIds.filter(u => unitsOf.get(id).has(u)), spec: itemSpec(id, hasSystems, spec) }))
    .sort((a, b) => b.links - a.links || a.name.localeCompare(b.name, 'pt-BR', { numeric: true }));
}

/** O mapa como visão: uma caixa por unidade e uma linha por par, que `layoutView` e `renderHtml` desenham. */
function mapView(model, view, units, unitOf, full) {
  const order = new Map(units.map((u, i) => [u.id, i]));
  const pairs = new Map();
  for (const e of view.edges) {
    const [a, b] = [order.get(unitOf.get(e.from)), order.get(unitOf.get(e.to))].sort((x, y) => x - y);
    if (a === b) continue; // interna à unidade
    const key = a * units.length + b;
    pairs.set(key, (pairs.get(key) ?? 0) + 1);
  }
  return {
    key: view.key, notation: 'c4', level: 'landscape', title: view.title, description: view.description ?? '',
    scope: null, animation: 'trace', direction: 'RIGHT', layout: { direction: 'auto' },
    nodes: units.map(u => ({
      id: u.id, name: u.name, c4Kind: 'softwareSystem',
      // "Sem unidade" não é um agrupamento: não tem tipo nem rótulo
      ...(u.id === NO_UNIT ? { c4Label: '' } : { type: 'grouping', layer: ELEMENT_TYPES.grouping.layer, c4Label: 'Agrupamento' }),
      technology: '', description: counted(u.count, u.what.slice(0, -1), u.what), tags: [], properties: {},
      boundary: null, status: model.elements.get(u.id)?.status ?? 'active',
    })),
    edges: [...pairs].sort(([a], [b]) => a - b).map(([key, n]) => {
      const from = units[Math.floor(key / units.length)].id, to = units[key % units.length].id;
      return { id: `${from}--${to}`, from, to, type: 'uses', label: counted(n, 'ligação', 'ligações'), technology: '', status: 'active', count: n, undirected: true };
    }),
    boundaries: [],
    ...(view.pending ? { pending: view.pending } : {}),
    matrix: view.matrix ?? null,
    // a âncora não é caixa do mapa, mas a matriz a cita pelo nome
    summary: { ...full, ...(view.anchor ? { anchor: model.elements.get(view.anchor).name } : {}) },
  };
}
