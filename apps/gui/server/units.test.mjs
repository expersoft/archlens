import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeModel } from '../../../scripts/lib/model.mjs';
import { navHelpers } from './bases.mjs';
import { catalog } from './catalog.mjs';
import { actionsFor, crossing } from './navigation.mjs';
import { resolveView } from '../../../scripts/lib/query.mjs';
import { unitsOf } from './units.mjs';

const el = (id, type, extra = {}) => ({ id, type, name: id, ...extra });
const rel = (from, type, to, extra = {}) => ({ id: `${from}-${type}-${to}`, from, type, to, ...extra });
const system = (id, extra) => el(id, 'application-component', { c4: { kind: 'softwareSystem' }, ...extra });
const container = (id, parent, extra) => el(id, 'application-component', { parent, c4: { kind: 'container' }, ...extra });

function contextFor(elements, relationships = []) {
  const model = normalizeModel({ archlens: '2.0', name: 't', model: { elements, relationships } });
  assert.deepEqual(model.issues.filter(i => i.level === 'error'), []);
  return { id: 't', name: 't', model, ...navHelpers(model) };
}

const UNITS = [['ec', 'E-commerce'], ['pg', 'Pagamentos'], ['lg', 'Logística']].map(([id, name]) => el(id, 'grouping', { name }));

const comUnidades = () => contextFor([
  ...UNITS,
  el('of', 'product', { group: 'ec' }),
  el('f1', 'business-function', { group: 'pg' }),
  el('f2', 'business-function', { group: 'lg' }),
  system('s', { group: 'pg' }),
  container('s.c', 's'),
  el('solto', 'business-function'),
], [rel('f1', 'serving', 'of'), rel('f2', 'serving', 'of'), rel('s.c', 'serving', 'f2'), rel('solto', 'serving', 'of')]);

test('unitsOf: cada unidade usa o que as outras sustentam diretamente', () => {
  const { model } = comUnidades();
  assert.deepEqual(unitsOf(model).uses, { ec: ['f1', 'f2'], pg: [], lg: ['s.c'] });
  assert.deepEqual([...unitsOf(model).supports.get('of')].sort(), ['f1', 'f2', 'solto']);
});

test('unitsOf é memorizado por modelo', () => {
  const { model } = comUnidades();
  assert.strictEqual(unitsOf(model), unitsOf(model));
});

test('unitsOf: a direção é a de supportDirection, cada id uma vez, na ordem do modelo', () => {
  const { model } = contextFor([
    ...UNITS,
    el('a', 'business-process', { group: 'ec' }),
    el('b', 'business-process', { group: 'ec' }),
    el('parte', 'business-process', { group: 'pg' }),
    el('dado', 'business-object', { group: 'pg' }),
    el('antes', 'business-process', { group: 'pg' }),
    el('gatilho', 'business-process', { group: 'lg' }),
    el('vizinho', 'business-process', { group: 'lg' }),
    el('velho', 'business-process', { group: 'lg' }),
  ], [
    rel('gatilho', 'triggering', 'b'),
    rel('antes', 'flow', 'a'),
    rel('a', 'composition', 'parte'),
    rel('a', 'access', 'dado'),
    rel('b', 'access', 'dado'),
    rel('vizinho', 'association', 'a'),
    rel('velho', 'serving', 'a', { status: 'retired' }),
  ]);
  assert.deepEqual(unitsOf(model).uses, { ec: ['parte', 'dado', 'antes', 'gatilho'], pg: [], lg: [] });
});

test('catálogo: unidade efetiva, status, externo e o que cada unidade usa', () => {
  const ctx = contextFor([
    ...UNITS,
    system('s', { group: 'pg' }),
    container('s.c', 's'),
    system('fora', { external: true, status: 'retired' }),
  ]);
  const c = catalog(ctx);
  const entry = id => c.elements.find(e => e.id === id);
  assert.equal(entry('s.c').unit, 'pg'); // herdada do pai
  assert.equal(entry('s.c').group, null);
  assert.equal(entry('ec').unit, null);
  assert.equal(entry('s').status, 'active');
  assert.equal(entry('s').external, false);
  assert.equal(entry('fora').unit, null);
  assert.equal(entry('fora').status, 'retired');
  assert.equal(entry('fora').external, true);
  assert.deepEqual(c.uses, { ec: [], pg: [], lg: [] });
});

const allSpec = (ctx, id, label) => actionsFor(ctx, id).find(a => a.label.startsWith(`${label} (`)).sub[0].spec;

test('perguntas prontas: a oferta e o sistema com mais relações diretas, fora externos e aposentados', () => {
  const ctx = contextFor([
    el('p1', 'product', { name: 'Conta' }),
    el('p2', 'product', { name: 'Cartão' }),
    el('velha', 'product', { name: 'Antiga', status: 'retired' }),
    el('serv', 'business-service', { name: 'Serviço' }),
    ...['f1', 'f2', 'f3'].map(id => el(id, 'business-function')),
    system('sa', { name: 'App' }),
    container('sa.c', 'sa'),
    container('sa.d', 'sa'),
    system('sb', { name: 'Bureau' }),
    system('ext', { name: 'Externo', external: true }),
    system('old', { name: 'Legado', status: 'retired' }),
  ], [
    rel('f1', 'serving', 'p1'), rel('f2', 'serving', 'p2'),
    ...['f1', 'f2', 'f3'].map(f => rel(f, 'serving', 'velha')),
    rel('serv', 'serving', 'f1'), rel('serv', 'serving', 'f2'), rel('serv', 'serving', 'f3'),
    rel('sa.c', 'serving', 'f1'), rel('sa.d', 'serving', 'f2'), // contam para o sistema
    rel('sb', 'serving', 'f3'),
    ...['f1', 'f2', 'f3'].map(f => rel('ext', 'serving', f)),
    ...['f1', 'f2', 'f3'].map(f => rel('old', 'serving', f)),
  ]);
  assert.deepEqual(catalog(ctx).starters, [
    { title: 'O que sustenta Cartão?', spec: allSpec(ctx, 'p2', 'Do que depende') }, // empate: ordem alfabética
    { title: 'Quem depende de App?', spec: allSpec(ctx, 'sa', 'Quem depende') },
  ]);
});

test('perguntas prontas: sem produto vale o serviço de negócio; sem a ação a pergunta some', () => {
  const ctx = contextFor([
    el('serv', 'business-service', { name: 'Cobrança' }),
    el('f', 'business-function'),
    system('s', { name: 'Ilha' }),
  ], [rel('f', 'serving', 'serv')]);
  assert.deepEqual(catalog(ctx).starters.map(s => s.title), ['O que sustenta Cobrança?']);
});

test('perguntas prontas: relação aposentada ou com uma ponta aposentada não conta', () => {
  const ctx = contextFor([
    el('p1', 'product', { name: 'Conta' }),
    el('p2', 'product', { name: 'Cartão' }),
    el('f1', 'business-function'), el('f2', 'business-function'),
    el('v1', 'business-function', { status: 'retired' }), el('v2', 'business-function', { status: 'retired' }),
    system('sa', { name: 'App' }), system('sb', { name: 'Bureau' }), system('sc', { name: 'Cadastro' }),
    system('morto', { status: 'retired' }), container('morto.c', 'morto'), // oculto junto com o pai
  ], [
    // Conta e Bureau têm mais relações vivas; Cartão, App e Cadastro só ganhariam com as que não contam
    rel('f1', 'serving', 'p1'), rel('f2', 'serving', 'p1'),
    rel('f1', 'serving', 'p2'), rel('v1', 'serving', 'p2'), rel('v2', 'serving', 'p2'),
    rel('sb', 'serving', 'f1'), rel('sb', 'serving', 'f2'),
    rel('sa', 'serving', 'f1'), rel('sa', 'serving', 'f2', { status: 'retired' }), rel('sa', 'flow', 'f2', { status: 'retired' }),
    rel('sc', 'serving', 'f1'), rel('sc', 'serving', 'v1'), rel('sc', 'serving', 'morto.c'),
  ]);
  assert.deepEqual(catalog(ctx).starters.map(s => s.title), ['O que sustenta Conta?', 'Quem depende de Bureau?']);
});

/** Uma base com uma unidade de cada jeito que muda o que há para abrir. */
const deTodoJeito = () => contextFor([
  ...['sistemas', 'pessoas', 'negocio', 'tecnologia', 'containers', 'lugar', 'vazia', 'so-velhos'].map(id => el(id, 'grouping')),
  el('aposentada', 'grouping', { status: 'retired' }),
  system('s', { group: 'sistemas' }), el('f', 'business-function', { group: 'sistemas' }),
  el('cliente', 'business-actor', { group: 'pessoas', c4: { kind: 'person' } }),
  el('of', 'product', { group: 'negocio' }), el('fn', 'business-function', { group: 'negocio' }),
  el('no', 'node', { group: 'tecnologia' }),
  container('s.c', 's', { group: 'containers' }), // o sistema é de outra unidade
  el('predio', 'location', { group: 'lugar' }),
  system('velho', { group: 'so-velhos', status: 'retired' }), container('velho.c', 'velho'),
  system('sobrou', { group: 'aposentada' }),
], [rel('fn', 'serving', 'of')]);
const NOTACOES = [undefined, { spec: { notation: 'c4', level: 'landscape' } }, { spec: { notation: 'archimate', viewpoint: 'layered' } }];
const CAMADAS = id => ({ notation: 'archimate', viewpoint: 'layered', groups: { only: [id], frames: true } });

test('unidade: toda ação com visão que ela oferece mostra alguma coisa, nas duas notações', () => {
  const ctx = deTodoJeito();
  for (const unit of [...ctx.model.elements.values()].filter(e => e.type === 'grouping')) {
    for (const current of NOTACOES) {
      const acts = actionsFor(ctx, unit.id, current);
      const where = `${unit.id} em ${current?.spec.notation ?? 'nenhuma visão'}`;
      for (const a of acts) assert.ok(nodesOf(ctx, a.spec).length, `${where}: "${a.label}" ficou vazia`);
      assert.equal(acts.filter(a => a.main).length, acts.length ? 1 : 0, where);
      assert.equal(acts.length === 0, ['vazia', 'so-velhos', 'aposentada'].includes(unit.id), where);
    }
  }
});

test('unidade sem sistema nem pessoa: abre em camadas, com tudo o que é dela', () => {
  const ctx = deTodoJeito();
  for (const id of ['negocio', 'tecnologia', 'containers', 'lugar']) for (const current of NOTACOES) {
    assert.deepEqual(actionsFor(ctx, id, current), [{ label: 'Abrir grupo em camadas', primary: true, main: true, spec: CAMADAS(id) }]);
  }
  assert.deepEqual(nodesOf(ctx, CAMADAS('negocio')), ['fn', 'of']);
  assert.equal(actionsFor(ctx, 'pessoas')[0].label, 'Abrir grupo');
  // só com pessoas a visão aninhada da camada de aplicação ficaria vazia
  assert.deepEqual(actionsFor(ctx, 'pessoas', NOTACOES[2]).map(a => a.label), ['Abrir grupo em camadas', 'Abrir grupo (C4)']);
  assert.deepEqual(actionsFor(ctx, 'sistemas', NOTACOES[2]).map(a => a.label), ['Abrir grupo em camadas (aninhado)', 'Abrir grupo (C4)']);
});

test('catálogo: diz quais unidades não têm nada que as visões mostrem', () => {
  const empty = catalog(deTodoJeito()).elements.filter(e => e.empty).map(e => e.id);
  assert.deepEqual(empty, ['vazia', 'so-velhos']);
});

const nodesOf = (ctx, spec) => resolveView(ctx.model, { key: 't', ...spec }).nodes.map(n => n.id).sort();

test('o que cruza: ligações entre as marcadas e o que de fora depende de duas delas', () => {
  const ctx = comUnidades();
  const r = crossing(ctx, ['pg', 'lg']);
  assert.equal(r.title, 'Pagamentos e Logística: o que cruza');
  assert.deepEqual([...r.archimate.include].sort(), ['f1', 'f2', 'of', 's.c']); // `of` é de uma terceira unidade
  assert.deepEqual({ ...r.archimate, include: 0 }, { notation: 'archimate', viewpoint: 'custom', layers: [], include: 0, derive: false,
    groups: { frames: true }, title: r.title });
  assert.deepEqual(r.c4, { notation: 'c4', level: 'landscape', focus: ['s'], depth: 0, groups: { frames: true }, title: r.title });
  assert.deepEqual(nodesOf(ctx, r.archimate), ['f1', 'f2', 'of', 's.c']);
  assert.deepEqual(nodesOf(ctx, r.c4), ['s']);
});

test('o que cruza: três unidades no título; unidade repetida conta uma vez', () => {
  const ctx = comUnidades();
  assert.equal(crossing(ctx, ['ec', 'pg', 'lg']).title, 'E-commerce, Pagamentos e Logística: o que cruza');
  assert.equal(crossing(ctx, ['pg', 'lg', 'pg']).title, 'Pagamentos e Logística: o que cruza');
});

test('o que cruza: sustentado por só uma das marcadas não entra; relação sem direção entre elas entra', () => {
  const ctx = contextFor([
    ...UNITS,
    el('a', 'business-function', { group: 'pg' }),
    el('b', 'business-function', { group: 'lg' }),
    el('so-de-um', 'product', { group: 'ec' }),
    el('sem-unidade', 'business-function'),
    el('pessoa', 'business-actor', { group: 'pg', c4: { kind: 'person' } }),
    system('s', { group: 'lg' }),
    container('s.c', 's'),
    container('s.d', 's'),
  ], [
    rel('a', 'serving', 'so-de-um'),
    rel('a', 'association', 'b'),
    rel('a', 'serving', 'sem-unidade'), rel('b', 'serving', 'sem-unidade'),
    rel('pessoa', 'association', 's.c'), rel('pessoa', 'association', 's.d'),
  ]);
  const r = crossing(ctx, ['pg', 'lg']);
  assert.deepEqual([...r.archimate.include].sort(), ['a', 'b', 'pessoa', 's.c', 's.d', 'sem-unidade']);
  assert.deepEqual([...r.c4.focus].sort(), ['pessoa', 's']); // o sistema uma vez só
  assert.deepEqual(nodesOf(ctx, r.archimate), [...r.archimate.include].sort());
  assert.deepEqual(nodesOf(ctx, r.c4), ['pessoa', 's']);
});

test('o que cruza: aposentados não contam, como nas visões', () => {
  const ctx = contextFor([
    ...UNITS,
    el('a', 'business-function', { group: 'pg' }),
    el('b', 'business-function', { group: 'lg' }),
    el('velho', 'business-function', { group: 'lg', status: 'retired' }),
    system('s', { group: 'lg', status: 'retired' }),
    container('s.c', 's'), // oculto junto com o pai
    el('of', 'product'),
  ], [
    rel('a', 'serving', 'b', { status: 'retired' }),
    rel('a', 'serving', 'velho'),
    rel('a', 'serving', 's.c'),
    rel('a', 'serving', 'of'), rel('velho', 'serving', 'of'),
  ]);
  assert.deepEqual(crossing(ctx, ['pg', 'lg']), { title: 'Pagamentos e Logística: o que cruza', archimate: null, c4: null });
});

test('o que cruza: sem sistema nem pessoa não há visão C4', () => {
  const ctx = contextFor([...UNITS, el('a', 'business-function', { group: 'pg' }), el('b', 'business-function', { group: 'lg' })],
    [rel('a', 'serving', 'b')]);
  const r = crossing(ctx, ['pg', 'lg']);
  assert.ok(r.archimate);
  assert.equal(r.c4, null);
});
