// Estimador de tamanho e mapa resumido por unidade de negócio.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeModel } from '../scripts/lib/model.mjs';
import { resolveView } from '../scripts/lib/query.mjs';
import { layoutView } from '../scripts/lib/layout.mjs';
import { renderHtml, viewData } from '../scripts/lib/render.mjs';
import { LIMITS, fitsView, isHeavy } from '../scripts/lib/view-size.mjs';
import { NO_UNIT, summarizeView, cutSpec } from '../scripts/lib/view-summary.mjs';
import { asBase } from './helpers.mjs';

const unit = (id, name) => ({ id, type: 'grouping', name });
const system = (id, name, group) => ({ id, type: 'application-component', name, c4: { kind: 'softwareSystem' }, ...(group ? { group } : {}) });
const uses = (from, to) => ({ id: `${from}-${to}`, from: to, to: from, type: 'serving' });

const base = (elements, relationships) => normalizeModel(asBase({ name: 'Mini', model: { elements, relationships } }));
const mini = () => base(
  [unit('vendas', 'Vendas'), unit('logistica', 'Logística'),
    system('v1', 'Loja', 'vendas'), system('v2', 'CRM', 'vendas'), system('l1', 'Frete', 'logistica'), system('l2', 'Estoque', 'logistica'),
    system('solto', 'Legado')],
  [uses('v1', 'l1'), uses('v2', 'l2'), uses('l2', 'v1'), uses('v1', 'v2'), uses('solto', 'l1')],
);
const PANORAMA = { key: 'p', title: 'Panorama', notation: 'c4', level: 'landscape' };
const summary = (model, spec = PANORAMA) => { const view = resolveView(model, spec); return { full: view, s: summarizeView(model, view, spec) }; };

test('mapa: uma caixa por unidade e uma linha por par, com os dois sentidos somados', () => {
  const { s } = summary(mini());
  assert.equal(s.kind, 'map');
  assert.equal(s.note, 'Mapa resumido: a visão completa tem 5 caixas e 5 ligações');
  assert.deepEqual(s.view.nodes.map(n => [n.id, n.name, n.c4Label, n.description]), [
    ['vendas', 'Vendas', 'Agrupamento', '2 sistemas'],
    ['logistica', 'Logística', 'Agrupamento', '2 sistemas'],
    [NO_UNIT, 'Sem unidade', '', '1 sistema'],
  ]);
  assert.deepEqual(s.view.edges.map(e => [e.from, e.to, e.label, e.undirected]), [
    ['vendas', 'logistica', '3 ligações', true],
    ['logistica', NO_UNIT, '1 ligação', true],
  ]);
  assert.equal(s.view.key, 'p');
  assert.equal(s.view.notation, 'c4');
  assert.deepEqual(s.view.layout, { direction: 'auto' });
  assert.deepEqual(s.view.summary, { nodes: 5, edges: 5 });
  assert.deepEqual(structuredClone(s), s, 'atravessa um worker sem perder nada');
});

test('mapa: a soma das unidades bate com os sistemas da visão completa', () => {
  const { full, s } = summary(mini());
  assert.equal(s.units.reduce((t, u) => t + u.count, 0), full.nodes.filter(n => n.c4Kind === 'softwareSystem').length);
  assert.ok(s.units.every(u => u.what === 'sistemas'));
  assert.deepEqual(s.full, { nodes: full.nodes.length, edges: full.edges.length });
});

test('sem unidade vira caixa própria, sem recorte', () => {
  const { s } = summary(mini());
  const none = s.units.find(u => u.id === NO_UNIT);
  assert.deepEqual(none, { id: NO_UNIT, name: 'Sem unidade', count: 1, what: 'sistemas', spec: null });
  assert.deepEqual(s.units.find(u => u.id === 'vendas').spec.groups, { only: ['vendas'] });
});

test('base sem grouping, com uma unidade só ou com unidade vazia vira lista', () => {
  for (const [name, m] of Object.entries({
    'sem grouping': base([system('x', 'X'), system('y', 'Y')], [uses('x', 'y')]),
    'uma unidade': base([unit('a', 'A'), system('x', 'X', 'a'), system('y', 'Y')], [uses('x', 'y')]),
    'unidade vazia': base([unit('a', 'A'), unit('b', 'B'), system('x', 'X', 'a'), system('y', 'Y', 'a')], [uses('x', 'y')]),
  })) {
    const { s } = summary(m);
    assert.equal(s.kind, 'list', name);
    assert.equal(s.view, null, name);
    assert.equal(s.note, 'Visão grande demais para desenhar: 2 caixas e 1 ligação', name);
    assert.equal(s.systems.length, 2, name);
  }
});

test('systems: do mais ligado para o menos, empate por nome, cada um com o seu contexto C4', () => {
  const { s } = summary(mini());
  assert.deepEqual(s.systems.map(x => [x.name, x.links]), [['Loja', 3], ['CRM', 2], ['Estoque', 2], ['Frete', 2], ['Legado', 1]]);
  assert.deepEqual(s.systems[0].spec, { notation: 'c4', level: 'context', scope: 'v1' });
});

test('systems: cada item diz as unidades dele; sem nenhuma, summary:none', () => {
  const { s } = summary(mini());
  assert.deepEqual(Object.fromEntries(s.systems.map(x => [x.id, x.units])), { v1: ['vendas'], v2: ['vendas'], l1: ['logistica'], l2: ['logistica'], solto: [NO_UNIT] });
  for (const u of s.units) assert.equal(s.systems.filter(x => x.units.includes(u.id)).length, u.count, u.name);
  assert.deepEqual(structuredClone(s.systems), s.systems);
});

test('systems: um sistema com containers em duas unidades está nas duas', () => {
  const m = base([unit('a', 'A'), unit('b', 'B'), system('x', 'X', 'a'), { ...child('x.1', 'x'), group: 'b' }, child('x.2', 'x'), system('y', 'Y', 'b')], [uses('x.1', 'x.2'), uses('y', 'x.1'), uses('y', 'x.2')]);
  const { s } = summary(m, { key: 'c', notation: 'c4', level: 'container', scope: 'x' });
  assert.deepEqual(s.systems.find(x => x.id === 'x').units, ['a', 'b']);
});

test('systems: no empate, nomes em ordem natural', () => {
  const { s } = summary(base(['10', '2', '1'].map(n => system(`s${n}`, `Sistema ${n}`)), []));
  assert.deepEqual(s.systems.map(x => x.name), ['Sistema 1', 'Sistema 2', 'Sistema 10']);
});

test('systems: o contexto herda o filtro de status da visão, senão um sistema desativado não abriria', () => {
  const m = base([system('x', 'X'), { ...system('y', 'Y'), status: 'retired' }], [uses('x', 'y')]);
  const { s } = summary(m, { ...PANORAMA, status: ['active', 'retired'] });
  assert.equal(resolveView(m, { key: 'y', ...s.systems.find(x => x.id === 'y').spec }).scope, 'y');
});

test('visão sem sistemas conta e lista elementos', () => {
  const proc = (id, group) => ({ id, type: 'business-process', name: id, group });
  const m = base([unit('a', 'A'), unit('b', 'B'), proc('p1', 'a'), proc('p2', 'b'), proc('p3', 'b')], [{ id: 'r', from: 'p1', to: 'p2', type: 'triggering' }]);
  const { s } = summary(m, { key: 'n', notation: 'archimate', viewpoint: 'business' });
  assert.deepEqual(s.units.map(u => [u.id, u.count, u.what]), [['a', 1, 'elementos'], ['b', 2, 'elementos']]);
  assert.deepEqual(s.view.nodes.map(n => n.description), ['1 elemento', '2 elementos']);
  assert.deepEqual(s.systems[0].spec, { notation: 'archimate', viewpoint: 'layered', anchor: 'p1', traverse: { mode: 'both', maxDepth: 2 } });
});

// Containers nas visões: o sistema some, mas continua contado por eles.
const child = (id, parent, kind = 'container') => ({ id, type: 'application-component', name: id, parent, c4: { kind } });
const businessProcess = (id, group) => ({ id, type: 'business-process', name: id, ...(group ? { group } : {}) });
const deep = () => base(
  [unit('vendas', 'Vendas'), unit('logistica', 'Logística'), unit('fiscal', 'Fiscal'), unit('vazia', 'Vazia'),
    system('loja', 'Loja', 'vendas'), child('loja.web', 'loja'), child('loja.api', 'loja'), child('loja.api.k', 'loja.api', 'component'),
    system('crm', 'CRM', 'vendas'), system('frete', 'Frete', 'logistica'), child('frete.api', 'frete'),
    businessProcess('apurar', 'fiscal'), businessProcess('avulso')],
  [uses('loja.web', 'loja.api'), uses('loja.api', 'frete.api'), uses('crm', 'loja.api'), uses('apurar', 'frete.api'), uses('apurar', 'loja.api'), uses('avulso', 'frete.api')],
);
const crossUnit = v => { const g = new Map(v.nodes.map(n => [n.id, n.group])); return v.edges.filter(e => g.get(e.from) !== g.get(e.to)).length; };
const drawn = s => s.view.edges.reduce((t, e) => t + e.count, 0);

test('impact com containers: toda unidade da visão tem caixa e nenhuma ligação entre unidades se perde', () => {
  const { full, s } = summary(deep(), { key: 'i', notation: 'archimate', viewpoint: 'impact', anchor: 'frete.api' });
  assert.ok(full.nodes.some(n => n.c4Kind === 'container'));
  assert.ok(!full.nodes.some(n => n.id === 'loja'), 'o sistema aberto não é nó');
  assert.deepEqual(new Set(s.units.map(u => u.id)), new Set(full.nodes.map(n => n.group ?? NO_UNIT)));
  assert.deepEqual(s.units.map(u => [u.id, u.count, u.what]), [
    ['vendas', 2, 'sistemas'], ['logistica', 1, 'sistemas'], ['fiscal', 1, 'elementos'], [NO_UNIT, 1, 'elementos'],
  ]);
  assert.ok(crossUnit(full) > 0);
  assert.equal(drawn(s), crossUnit(full));
  const inside = new Set(['loja.web', 'loja.api', 'loja.api.k']);
  const loja = s.systems.find(x => x.id === 'loja');
  assert.equal(loja.links, full.edges.filter(e => inside.has(e.from) !== inside.has(e.to)).length);
  assert.deepEqual(loja.spec, { notation: 'c4', level: 'context', scope: 'loja' });
  assert.deepEqual(new Set(s.systems.map(x => x.id)), new Set(['loja', 'crm', 'frete']));
});

test('visão C4 de containers: o sistema aberto conta uma vez, e as ligações internas a ele não', () => {
  const { full, s } = summary(deep(), { key: 'c', notation: 'c4', level: 'container', scope: 'loja' });
  assert.deepEqual(full.nodes.map(n => n.id), ['loja.web', 'loja.api', 'crm', 'frete']);
  assert.deepEqual(s.units.map(u => [u.id, u.count, u.what]), [['vendas', 2, 'sistemas'], ['logistica', 1, 'sistemas']]);
  assert.deepEqual(s.systems.map(x => [x.id, x.links]), [['loja', 2], ['crm', 1], ['frete', 1]]);
  assert.equal(drawn(s), crossUnit(full));
});

test('cutSpec preserva scope/anchor/viewpoint e troca o only existente', () => {
  const spec = { key: 'k', title: 'Antes', notation: 'archimate', viewpoint: 'impact', anchor: 'v1', scope: 'v2', groups: { only: ['x', 'y'], crossOnly: true, frames: false } };
  const before = structuredClone(spec);
  assert.deepEqual(cutSpec(spec, ['vendas'], 'Depois'), {
    key: 'k', title: 'Depois', notation: 'archimate', viewpoint: 'impact', anchor: 'v1', scope: 'v2', groups: { only: ['vendas'], frames: false },
  });
  assert.deepEqual(spec, before, 'não muda o original');
});

// ---------- recorte de uma visão com foco

/** O que cada unidade do mapa abre. */
const opened = (m, s) => s.units.filter(u => u.spec).map(u => ({ u, v: resolveView(m, u.spec) }));
const inUnit = (v, id) => v.nodes.filter(n => n.group === id).map(n => n.id);
/** Cada unidade abre com todos os elementos que a visão tinha dela, e com nenhum a mais. */
const assertKeepsPromise = (m, full, s) => {
  for (const { u, v } of opened(m, s)) assert.deepEqual(inUnit(v, u.id), inUnit(full, u.id), u.name);
};
const FOCUS = { ...PANORAMA, focus: ['hub'], depth: 1 };
const star = (hubGroup, extra = []) => base(
  [unit('plat', 'Plataforma'), unit('a', 'A'), unit('b', 'B'), unit('c', 'C'),
    system('hub', 'Hub', hubGroup), system('a1', 'A1', 'a'), system('a2', 'A2', 'a'), system('b1', 'B1', 'b'), system('c1', 'C1', 'c'), system('longe', 'Longe', 'a')],
  [uses('a1', 'hub'), uses('hub', 'a2'), uses('b1', 'hub'), uses('c1', 'hub'), uses('longe', 'a1'), ...extra],
);

test('foco: a unidade do elemento em foco vem junto no recorte, e o mapa diz isso', () => {
  const m = star('plat');
  const { full, s } = summary(m, FOCUS);
  assert.deepEqual(Object.fromEntries(s.units.map(u => [u.id, u.spec.groups.only])), { plat: ['plat'], a: ['a', 'plat'], b: ['b', 'plat'], c: ['c', 'plat'] });
  assert.ok(s.units.every(u => u.spec.focus[0] === 'hub' && u.spec.depth === 1));
  assert.equal(s.along, 'Cada unidade abre junto com a do elemento em foco: Plataforma.');
  assertKeepsPromise(m, full, s);
  assert.ok(opened(m, s).every(({ v }) => v.nodes.some(n => n.id === 'hub' && n.isFocus)));
});

test('foco sem unidade: abre os elementos da unidade e o que está em foco', () => {
  const m = star(undefined);
  const { full, s } = summary(m, FOCUS);
  assert.deepEqual(opened(m, s).map(({ u, v }) => [u.id, v.nodes.map(n => n.id)]), [['a', ['hub', 'a1', 'a2']], ['b', ['hub', 'b1']], ['c', ['hub', 'c1']]]);
  assert.ok(opened(m, s).every(({ v }) => v.edges.length > 0));
  assert.equal(s.along, 'Cada unidade abre junto com o que está em foco.');
  assertKeepsPromise(m, full, s);
});

test('foco em várias unidades ou a mais de um passo: nenhum elemento da unidade se perde, e o recorte não é a visão inteira', () => {
  for (const spec of [{ ...FOCUS, focus: ['hub', 'b1', 'c1'] }, { ...FOCUS, depth: 2 }, { ...FOCUS, focus: ['b1'], depth: 3 }]) {
    const m = star('plat');
    const { full, s } = summary(m, spec);
    assertKeepsPromise(m, full, s);
    for (const { u, v } of opened(m, s)) assert.ok(v.nodes.length < full.nodes.length, `${JSON.stringify(spec)}: ${u.name}`);
  }
});

test('foco: o recorte de um recorte continua menor, até a unidade sozinha', () => {
  for (const hub of ['plat', 'b', undefined]) {
    const m = star(hub);
    let spec = FOCUS, size = Infinity;
    for (let i = 0; ; i++) {
      assert.ok(i < 6, 'não termina');
      const { full, s } = summary(m, spec);
      assert.ok(full.nodes.length < size, `${hub}: ${full.nodes.length} caixas de novo`);
      size = full.nodes.length;
      const a = s.units.find(u => u.id === 'a');
      if (s.kind === 'list' || !a) break;
      spec = a.spec;
    }
  }
});

test('sem foco, o mapa não fala de foco e o recorte é só a unidade', () => {
  const { s } = summary(star('plat'));
  assert.equal('along' in s, false);
  assert.ok(s.units.every(u => u.spec.groups.only.length === 1));
});

test('todo recorte do mapa abre com alguma coisa, em C4 e ArchiMate, com foco, escopo, âncora e grupos', () => {
  const m = deep();
  const c4 = { key: 'g', notation: 'c4' }, am = { key: 'g', notation: 'archimate' };
  const land = { ...c4, level: 'landscape' }, inside = { ...c4, level: 'container', scope: 'loja' };
  const groups = [undefined, { only: ['vendas', 'logistica'] }, { only: ['vendas', 'logistica'], crossOnly: true }, { frames: true }];
  const specs = [
    land, inside, { ...inside, expand: ['frete'] }, { ...c4, level: 'context', scope: 'frete' }, { ...c4, level: 'component', scope: 'loja.api' },
    ...['loja', 'crm', 'frete.api'].flatMap(f => [0, 1, 2].flatMap(depth => [{ ...land, focus: [f], depth }, { ...inside, focus: [f], depth }, { ...inside, expand: ['frete'], focus: [f], depth }])),
    { ...land, focus: ['crm', 'frete'] }, { ...c4, level: 'context', scope: 'frete', focus: ['crm'], depth: 2 },
    { ...am, viewpoint: 'layered' }, { ...am, viewpoint: 'layered', focus: ['crm'] }, { ...am, viewpoint: 'application', granularity: 'container' },
    ...['frete.api', 'loja', 'avulso', 'apurar'].flatMap(anchor => [{ ...am, viewpoint: 'impact', anchor }, { ...am, viewpoint: 'layered', anchor, traverse: { mode: 'both' } }]),
  ];
  let cuts = 0;
  for (const spec of specs) for (const g of groups) {
    const full = { ...spec, ...(g ? { groups: g } : {}) };
    const { s } = summary(m, full);
    for (const { u, v } of opened(m, s)) {
      cuts++;
      assert.ok(inUnit(v, u.id).length > 0, `${u.name} vazia em ${JSON.stringify(full)}`);
    }
  }
  assert.ok(cuts > 100, `${cuts} recortes`);
});

test('a matriz da visão continua no mapa', () => {
  const { full, s } = summary(mini(), { key: 'i', notation: 'archimate', viewpoint: 'impact', anchor: 'l1' });
  assert.equal(s.kind, 'map');
  assert.ok(full.matrix.length);
  assert.deepEqual(s.view.matrix, full.matrix);
  assert.equal(s.view.summary.anchor, 'Frete', 'a matriz ainda diz de quem é');
});

test('o recorte de duas unidades resolve e traz as ligações entre elas', () => {
  const m = mini();
  const v = resolveView(m, cutSpec(PANORAMA, ['vendas', 'logistica'], 'Vendas e Logística'));
  assert.deepEqual(v.nodes.map(n => n.id), ['v1', 'v2', 'l1', 'l2']);
  assert.deepEqual(v.edges.map(e => e.id).sort(), ['l2->v1', 'v1->l1', 'v1->v2', 'v2->l2']);
});

// `edges` ligações entre caixas vizinhas e, à parte, `hub` ligações do primeiro elemento. `extra.group` diz a moldura de cada caixa.
const sized = (nodes, edges, { hub = 0, group = () => undefined, ...extra } = {}) => ({
  notation: 'c4',
  nodes: Array.from({ length: nodes }, (_, i) => ({ id: `n${i}`, group: group(i) })),
  edges: [
    ...Array.from({ length: edges }, (_, i) => ({ from: `n${1 + (i % (nodes - 1))}`, to: `n${1 + ((i + 1) % (nodes - 1))}` })),
    ...Array.from({ length: hub }, (_, i) => ({ from: 'n0', to: `n${1 + (i % (nodes - 1))}` })),
  ],
  ...extra,
});
const am = { notation: 'archimate', layers: ['application'] };
const layered = { notation: 'archimate', layers: ['business', 'application'] };
const framed = { groups: [{ id: 'a' }, { id: 'b' }] };

test('fitsView sem molduras: o limite de linhas cresce com as caixas; exatamente nele cabe, uma a mais não', () => {
  for (const [name, extra] of Object.entries({ c4: {}, archimate: am })) {
    const { nodes, base, perNode, edges = Infinity } = LIMITS[name];
    const room = n => Math.floor(base + perNode * n);
    assert.equal(fitsView(sized(200, room(200), extra)), true, name);
    assert.equal(fitsView(sized(200, room(200) + 1, extra)), false, `${name}: linhas`);
    assert.equal(fitsView(sized(nodes, 200, extra)), true, name);
    assert.equal(fitsView(sized(nodes + 1, 200, extra)), false, `${name}: caixas`);
    if (edges < room(nodes)) assert.equal(fitsView(sized(nodes, edges + 1, extra)), false, `${name}: total de linhas`);
  }
});

test('fitsView: em camadas sem molduras o limite é menor, e as linhas do elemento mais ligado não contam; aninhar não muda', () => {
  const { nodes, base, perNode } = LIMITS.archimateLayered;
  const room = Math.floor(base + perNode * 200);
  const view = (edges, extra) => sized(200, edges, { hub: 199, ...layered, ...extra });
  assert.equal(fitsView(view(room)), true);
  assert.equal(fitsView(view(room + 1)), false);
  assert.equal(fitsView(view(room + 1, { groups: [] })), false, 'lista vazia não é moldura');
  assert.equal(fitsView(view(room + 1, am)), false, 'numa camada só, a estrela conta');
  assert.equal(fitsView(sized(200, room + 30, am)), true, 'e o limite é maior');
  assert.equal(fitsView(sized(nodes + 1, 10, layered)), false);
  const nested = view(room + 1);
  nested.nodes[1].nestedIn = 'n0';
  assert.equal(fitsView(nested), false);
  assert.equal(fitsView({ ...nested, ...framed }), true, 'as molduras tiram a visão do limite menor');
});

test('fitsView com molduras: contam o total e as linhas que saem de uma moldura', () => {
  for (const [name, extra] of Object.entries({ c4Framed: framed, archimateFramed: { ...layered, ...framed } })) {
    const { nodes, edges, crossing, base, perNode } = LIMITS[name];
    const inside = (n, e) => sized(n, e, { ...extra, group: () => 'a' });
    assert.equal(fitsView(inside(nodes, edges)), true, name);
    assert.equal(fitsView(inside(nodes + 1, edges)), false, `${name}: caixas`);
    assert.equal(fitsView(inside(nodes, edges + 1)), false, `${name}: linhas`);
    assert.equal(fitsView(inside(200, base + perNode * 200)), true, name);
    assert.equal(fitsView(inside(200, base + perNode * 200 + 1)), false, `${name}: linhas por caixa`);
    // n0 é a única caixa de b: só as linhas dela cruzam
    const across = hub => sized(300, 100, { ...extra, hub, group: i => (i ? 'a' : 'b') });
    assert.equal(fitsView(across(crossing)), true, name);
    assert.equal(fitsView(across(crossing + 1)), false, `${name}: linhas entre molduras`);
  }
});

test('fitsView: em ArchiMate, a visão com poucas linhas por caixa cabe acima do limite de caixas, até o limite dela', () => {
  for (const [name, extra] of Object.entries({ archimate: am, archimateFramed: { ...am, ...framed, group: () => 'a' } })) {
    const { nodes, sparse } = LIMITS[name];
    const room = n => Math.floor(sparse.perNode * n);
    for (const n of [nodes + 1, sparse.nodes]) {
      assert.equal(fitsView(sized(n, room(n), extra)), true, `${name}: ${n}`);
      assert.equal(fitsView(sized(n, room(n) + 1, extra)), false, `${name}: ${n}, linhas`);
    }
    assert.equal(fitsView(sized(sparse.nodes + 1, 0, extra)), false, `${name}: caixas`);
  }
  const { nodes, crossing } = LIMITS.archimateFramed;
  const across = hub => sized(nodes + 1, 0, { ...am, ...framed, hub, group: i => (i ? 'a' : 'b') });
  assert.equal(fitsView(across(crossing)), true);
  assert.equal(fitsView(across(crossing + 1)), false, 'as linhas entre molduras contam também aqui');
});

test('fitsView: o tamanho das visões reais da calibração', () => {
  assert.equal(fitsView(sized(106, 232)), true, 'panorama da pequena');
  assert.equal(fitsView(sized(406, 865)), false, 'panorama da média');
  assert.equal(fitsView(sized(200, 264, { ...framed, group: () => 'a' })), true, 'uma unidade da grande');
  assert.equal(fitsView(sized(400, 545, { ...framed, group: i => (i < 200 ? 'a' : 'b') })), true, 'duas unidades da grande');
  assert.equal(fitsView(sized(340, 242, { ...layered, hub: 193 })), true, 'matriz de impacto da pequena');
  assert.equal(fitsView(sized(800, 1164, { ...am, ...framed, group: () => 'a' })), true, 'aplicação de uma unidade da grande');
  assert.equal(fitsView(sized(2006, 0, am)), true, 'tecnologia da grande');
  assert.equal(fitsView(sized(1200, 900, { ...am, ...framed, group: () => 'a' })), true, 'negócio de três unidades da grande');
  assert.equal(fitsView(sized(1200, 900, am)), false, 'negócio de três unidades da grande, sem molduras');
  assert.equal(fitsView(sized(882, 1343, { ...layered, ...framed, group: () => 'a' })), false, 'camadas de uma base de 60 sistemas');
  assert.equal(fitsView(sized(1400, 1564, { ...layered, ...framed, group: () => 'a' })), false, 'camadas de uma unidade da grande');
});

test('fitsView: C4 de até 60 caixas e 120 linhas sempre cabe, com ou sem molduras', () => {
  assert.equal(fitsView(sized(2, 120)), true);
  assert.equal(fitsView(sized(60, 120)), true);
  assert.equal(fitsView(sized(60, 0, { ...framed, hub: 120, group: i => (i ? 'a' : 'b') })), true);
});

test('os limites podem ser trocados por quem chama', () => {
  const tight = { ...LIMITS, c4: { nodes: 1, edges: 1 } };
  assert.equal(fitsView(sized(2, 1), tight), false);
  assert.equal(isHeavy(sized(2, 1), tight), true);
  assert.equal(isHeavy(sized(2, 1)), false);
});

test('isHeavy: C4 grande, ArchiMate com mais de 60 caixas ou 80 linhas, ou visão que não cabe', () => {
  assert.equal(isHeavy(sized(60, 120)), false);
  assert.equal(isHeavy(sized(61, 0)), true);
  assert.equal(isHeavy(sized(2, 121)), true);
  assert.equal(isHeavy(sized(60, 80, layered)), false);
  assert.equal(isHeavy(sized(61, 0, layered)), true);
  assert.equal(isHeavy(sized(60, 81, layered)), true);
  assert.equal(isHeavy(sized(2, 2, layered), { ...LIMITS, archimateLayered: { nodes: 1 } }), true);
});

test('o HTML do mapa traz a nota e linhas sem ponta', async () => {
  const m = mini();
  const { s } = summary(m);
  const laid = await layoutView(s.view);
  const html = renderHtml({ title: 't', views: [laid], embed: false });
  assert.match(html, /<div class="summary-note"[^>]*>Mapa resumido: a visão completa tem 5 caixas e 5 ligações<\/div>/);
  const lines = html.match(/<path class="line"[^>]*>/g);
  assert.equal(lines.length, 2);
  for (const l of lines) assert.doesNotMatch(l, /marker-|data-m/);
  assert.doesNotMatch(html, /consumidor → provedor<\/span><\/li><\/ul><button/, 'a legenda não fala de seta');
  const embedded = renderHtml({ title: 't', views: [laid], embed: true });
  assert.doesNotMatch(embedded, /summary-note"/, 'na GUI a nota é da interface');
  const data = viewData(laid);
  assert.deepEqual(data.summary, { nodes: 5, edges: 5 });
  assert.equal(data.edges[0].help.sentence, 'Vendas e Logística: 3 ligações.');
  assert.equal(data.edges[0].help.impact, '');

  const plain = await layoutView(resolveView(m, PANORAMA));
  assert.doesNotMatch(renderHtml({ title: 't', views: [plain] }), /summary-note|undirected/, 'uma visão comum não muda');
  assert.equal('summary' in viewData(plain), false);
});

test('sem unidade não tem linha de rótulo, nem na legenda', async () => {
  const laid = await layoutView(summary(mini()).s.view);
  assert.deepEqual(laid.nodes.find(n => n.id === NO_UNIT).lines.meta, []);
  const html = renderHtml({ title: 't', views: [laid] });
  assert.doesNotMatch(html, />\[\]</);
  assert.match(html, /<div class="legend" hidden><ul><li><i class="sw c4-system"><\/i>Agrupamento<\/li>/);
});

test('oitenta unidades todas ligadas saem em menos de 1,5 s', async () => {
  const units = Array.from({ length: 80 }, (_, i) => i);
  const m = base([...units.map(i => unit(`u${i}`, `Unidade ${i}`)), ...units.map(i => system(`s${i}`, `S${i}`, `u${i}`))],
    units.flatMap(i => units.slice(i + 1).map(j => uses(`s${i}`, `s${j}`))));
  const { view } = summary(m).s;
  const t = performance.now();
  const laid = await layoutView(view);
  const ms = performance.now() - t;
  assert.equal(laid.edges.length, 3160);
  assert.equal(laid.edgeLabels, false);
  assert.ok(ms < 1500, `${Math.round(ms)} ms`);
});

const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test('o desenho do mapa usa a tela: caixas sem sobreposição e linhas que não passam sobre outras', async () => {
  for (const n of [2, 3, 4, 5, 6, 9, 13, 30]) {
    const units = Array.from({ length: n }, (_, i) => i);
    const relationships = units.flatMap(i => units.slice(i + 1).map(j => uses(`s${i}`, `s${j}`)));
    const m = base([...units.map(i => unit(`u${i}`, `Unidade ${i}`)), ...units.map(i => system(`s${i}`, `S${i}`, `u${i}`))], relationships);
    const laid = await layoutView(summary(m).s.view);
    assert.equal(laid.edges.length, n * (n - 1) / 2);
    const ratio = laid.width / laid.height;
    assert.ok(ratio > 1.3 && ratio < 2.4, `${n} unidades: proporção ${ratio.toFixed(2)}`);
    for (const a of laid.nodes) {
      assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= laid.width && a.y + a.h <= laid.height, `${n}: ${a.id} dentro da tela`);
      for (const b of laid.nodes) if (a.id < b.id) assert.ok(!overlap(a, b), `${n}: ${a.id} sobre ${b.id}`);
    }
    for (const e of laid.edges) {
      const [p0, p1, p2, p3] = e.points;
      const at = (t, k) => (1 - t) ** 3 * p0[k] + 3 * (1 - t) ** 2 * t * p1[k] + 3 * (1 - t) * t * t * p2[k] + t ** 3 * p3[k];
      for (const b of laid.nodes) {
        if (b.id === e.from || b.id === e.to) continue;
        for (let t = 0; t <= 1; t += 0.02) assert.ok(!overlap({ x: at(t, 'x'), y: at(t, 'y'), w: 0, h: 0 }, b), `${n}: ${e.id} passa sobre ${b.id}`);
      }
    }
    if (n <= 6) assert.equal(laid.edgeLabels, true, `${n}: os rótulos cabem`);
  }
});

test('mapa: leva as perguntas sobre a visão', () => {
  const model = mini(), pending = [{ n: 1, key: 'view:p', question: 'Trocar o título?' }];
  assert.deepEqual(summarizeView(model, { ...resolveView(model, PANORAMA), pending }, PANORAMA).view.pending, pending);
  assert.ok(!('pending' in summary(model).s.view));
});
