// A tabela "Dependências por aplicação" do ARCHITECTURE.md percorre as relações com índices montados uma vez por documento, sem
// resolver uma visão por aplicação. Aqui ela é conferida contra a visão, aplicação por aplicação: a regra é uma só.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appDependencies } from '../scripts/lib/doc.mjs';
import { normalizeModel } from '../scripts/lib/model.mjs';
import { resolveView } from '../scripts/lib/query.mjs';
import { asBase } from './helpers.mjs';

/** O que a visão em camadas diz da aplicação, como a tabela mostra. */
function byView(model, id) {
  const { nodes } = resolveView(model, { key: `imp-${id}`, notation: 'archimate', viewpoint: 'layered', anchor: id, traverse: { mode: 'both' } });
  const pick = (roles, layers) => nodes.filter(n => roles.includes(n.role) && layers.includes(n.layer)).map(n => n.name);
  return { business: pick(['dependent', 'both'], ['business', 'strategy']), technology: pick(['supporter', 'both'], ['technology', 'physical']) };
}
const attempt = run => { try { return run(); } catch (e) { return `${e.code}: ${e.message}`; } };
const appsOf = model => [...model.elements.values()].filter(e => e.type === 'application-component');

/** Confere todas as aplicações; devolve quantas linhas têm algum nome e quantas aplicações estão ocultas pelo status. */
function assertSame(raw, label) {
  const model = normalizeModel(asBase(raw));
  const of = appDependencies(model);
  const seen = { filled: 0, hidden: 0 };
  for (const { id } of appsOf(model)) {
    const expected = attempt(() => byView(model, id));
    assert.deepEqual(attempt(() => of(id)), expected, `${label}: ${id}`);
    if (typeof expected === 'string') seen.hidden++;
    else if (expected.business.length || expected.technology.length) seen.filled++;
  }
  return seen;
}

const app = (id, extra) => ({ id, type: 'application-component', name: `App ${id}`, c4: { kind: 'softwareSystem' }, ...extra });
const el = (id, type, extra) => ({ id, type, name: `Nó ${id}`, ...extra });
const rel = (from, type, to, extra) => ({ from, type, to, ...extra });

test('ciclo, relação repetida e nos dois sentidos, elemento sem unidade, substituído e desativado', () => {
  const raw = { name: 'Casos', model: {
    elements: [
      el('u', 'grouping'),
      app('a', { group: 'u' }), app('b', { group: 'u' }), app('c'), // c não tem unidade
      app('velho', { status: 'deprecated', statusReason: 'trocado por a', group: 'u' }),
      app('fim', { status: 'retired', statusReason: 'desligado' }),
      el('proc', 'business-process'), el('serv', 'business-service'), el('cap', 'capability'),
      el('proc-fim', 'business-process', { status: 'retired' }),
      el('no', 'node'), el('no2', 'node'), el('no-fim', 'node', { status: 'retired' }), el('fabrica', 'facility'),
    ],
    relationships: [
      rel('a', 'serving', 'b'), rel('b', 'serving', 'c'), rel('c', 'serving', 'a'), // ciclo
      rel('a', 'serving', 'b', { id: 'repetida' }), rel('b', 'serving', 'a'), // repetida e de volta
      rel('b', 'serving', 'proc'), rel('proc', 'realization', 'serv'), rel('serv', 'serving', 'cap'), rel('cap', 'influence', 'b'),
      rel('no', 'serving', 'a'), rel('no2', 'serving', 'no'), rel('no', 'serving', 'no2'), rel('fabrica', 'composition', 'no'),
      rel('velho', 'serving', 'proc'), rel('no2', 'serving', 'velho'), rel('velho', 'flow', 'a'), rel('a', 'association', 'proc'),
      rel('no-fim', 'serving', 'a'), rel('a', 'serving', 'proc-fim'), rel('fim', 'serving', 'proc'), rel('no', 'serving', 'fim'),
      rel('no2', 'serving', 'c', { status: 'retired' }),
    ],
  } };
  const seen = assertSame(raw, 'casos');
  assert.deepEqual(seen, { filled: 4, hidden: 1 });
  const { business, technology } = appDependencies(normalizeModel(asBase(raw)))('a');
  assert.deepEqual(business, ['Nó proc', 'Nó serv', 'Nó cap']);
  assert.ok(technology.includes('Nó no') && !technology.includes('Nó no-fim'), technology.join());
});

test('a corrente mais longa que o limite para no 12º elemento, nos dois sentidos', () => {
  // A tabela e a visão usam a mesma travessia: só a lista escrita à mão percebe uma mudança no limite.
  const LONG = 15, LIMIT = 12;
  const names = (id, n) => Array.from({ length: n }, (_, i) => `Nó ${id}${i + 1}`);
  const chain = (id, type) => Array.from({ length: LONG }, (_, i) => el(`${id}${i + 1}`, type));
  const raw = { name: 'Corrente', model: {
    elements: [app('a'), ...chain('proc', 'business-process'), ...chain('no', 'node')],
    relationships: Array.from({ length: LONG }, (_, i) => [
      rel(i ? `proc${i}` : 'a', 'serving', `proc${i + 1}`), // a → proc1 → … → proc15: quem depende de a
      rel(`no${i + 1}`, 'serving', i ? `no${i}` : 'a'), // no15 → … → no1 → a: o que sustenta a
    ]).flat(),
  } };
  assertSame(raw, 'corrente');
  assert.deepEqual(appDependencies(normalizeModel(asBase(raw)))('a'), { business: names('proc', LIMIT), technology: names('no', LIMIT) });
});

test('bases sorteadas: a tabela diz o mesmo que a visão de cada aplicação', () => {
  const TYPES = ['application-component', 'application-component', 'business-process', 'business-service', 'capability', 'node', 'facility', 'data-object', 'goal'];
  const RELS = ['serving', 'serving', 'realization', 'assignment', 'access', 'composition', 'aggregation', 'influence', 'flow', 'association'];
  const STATUS = ['active', 'active', 'active', 'planned', 'deprecated', 'retired'];
  let seed = 1;
  const random = n => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const total = { filled: 0, hidden: 0 };
  for (let round = 0; round < 60; round++) {
    const n = 6 + random(20);
    const elements = [el('u0', 'grouping'), el('u1', 'grouping', random(4) ? {} : { status: 'retired' })];
    for (let i = 0; i < n; i++) {
      const type = TYPES[random(TYPES.length)];
      const e = { ...(type === 'application-component' ? app(`e${i}`) : el(`e${i}`, type)), status: STATUS[random(STATUS.length)] };
      if (random(3)) e.group = `u${random(2)}`;
      if (e.c4 && random(2)) e.children = [{ id: `e${i}.k`, type: 'application-component', name: `Parte ${i}`, c4: { kind: 'container' }, children: [{ id: `e${i}.k.p`, type: 'application-component', name: `Peça ${i}`, c4: { kind: 'component' } }] }];
      elements.push(e);
    }
    const ids = elements.slice(2).flatMap(e => [e.id, ...(e.children ? [`${e.id}.k`, `${e.id}.k.p`] : [])]);
    const relationships = [];
    for (let i = 0; i < n * 2; i++) {
      const r = rel(ids[random(ids.length)], RELS[random(RELS.length)], ids[random(ids.length)], { id: `r${i}`, status: STATUS[random(STATUS.length)] });
      if (r.from === r.to) continue;
      relationships.push(r);
      if (!random(4)) relationships.push({ ...r, id: `r${i}-repetida` });
      if (!random(4)) relationships.push({ ...r, id: `r${i}-volta`, from: r.to, to: r.from });
    }
    const seen = assertSame({ name: 'S', model: { elements, relationships } }, `rodada ${round}`);
    total.filled += seen.filled;
    total.hidden += seen.hidden;
  }
  assert.ok(total.filled > 100 && total.hidden > 20, JSON.stringify(total));
});
