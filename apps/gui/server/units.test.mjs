import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeModel } from '../../../scripts/lib/model.mjs';
import { navHelpers } from './bases.mjs';
import { catalog } from './catalog.mjs';
import { actionsFor } from './navigation.mjs';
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

const UNITS = ['ec', 'pg', 'lg'].map(id => el(id, 'grouping'));

const crossing = () => contextFor([
  ...UNITS,
  el('of', 'product', { group: 'ec' }),
  el('f1', 'business-function', { group: 'pg' }),
  el('f2', 'business-function', { group: 'lg' }),
  system('s', { group: 'pg' }),
  container('s.c', 's'),
  el('solto', 'business-function'),
], [rel('f1', 'serving', 'of'), rel('f2', 'serving', 'of'), rel('s.c', 'serving', 'f2'), rel('solto', 'serving', 'of')]);

test('unitsOf: cada unidade usa o que as outras sustentam diretamente', () => {
  const { model } = crossing();
  assert.deepEqual(unitsOf(model).uses, { ec: ['f1', 'f2'], pg: [], lg: ['s.c'] });
  assert.deepEqual([...unitsOf(model).supports.get('of')].sort(), ['f1', 'f2', 'solto']);
});

test('unitsOf é memorizado por modelo', () => {
  const { model } = crossing();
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
