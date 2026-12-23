import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gerarModelo, FAIXAS } from '../bench/gerar.mjs';

const TRIPLAS = new Set([
  'softwareSystem serving softwareSystem', 'container serving container', 'container serving component',
  'component serving container', 'softwareSystem serving person', 'container serving person',
  'container realization application-service', 'component realization application-service',
  'application-service serving business-process', 'business-process realization business-service',
  'business-process access business-object', 'person assignment business-process',
  'component access data-object', 'data-object realization business-object',
  'system-software serving container', 'node serving softwareSystem',
]);

test('mesma faixa e semente geram o mesmo modelo', () => {
  assert.deepEqual(JSON.stringify(gerarModelo('pequena')), JSON.stringify(gerarModelo('pequena')));
  assert.notDeepEqual(JSON.stringify(gerarModelo('pequena', 1)), JSON.stringify(gerarModelo('pequena', 2)));
});

test('tamanho da faixa dentro de 25% do perfil do spec', () => {
  const m = gerarModelo('pequena');
  const sistemas = m.elementos.filter((e) => e.c4?.kind === 'softwareSystem');
  assert.equal(sistemas.length, 50 + 3);
  assert.ok(m.elementos.length > 700 * 0.75 && m.elementos.length < 700 * 1.25, `elementos: ${m.elementos.length}`);
  const razao = m.relacoes.length / m.elementos.length;
  assert.ok(razao > 1.1 && razao < 1.6, `relações por elemento: ${razao}`);
});

test('unidades, centrais e relações seguem a forma do spec', () => {
  const m = gerarModelo('pequena');
  const porId = new Map(m.elementos.map((e) => [e.id, e]));
  const grupos = m.elementos.filter((e) => e.type === 'grouping');
  assert.equal(grupos.length, 3 + 1);
  assert.ok(porId.has('plataforma'));
  const grupoDe = (e) => e.group ?? (e.parent ? grupoDe(porId.get(e.parent)) : undefined);
  const sistemas = m.elementos.filter((e) => e.c4?.kind === 'softwareSystem');
  for (const s of sistemas) assert.equal(porId.get(s.group)?.type, 'grouping', `sem grupo: ${s.id}`);
  const centrais = ['erp', 'identidade', 'barramento'];
  for (const c of centrais) assert.equal(porId.get(c).group, 'plataforma');
  assert.equal(sistemas.filter((s) => s.group === 'plataforma').length, 3);
  for (const e of m.elementos.filter((x) => x.parent)) assert.equal(e.group, undefined, 'filho herda o grupo');
  const filhos = (id) => m.elementos.filter((e) => e.parent === id).map((e) => e.c4.kind);
  assert.deepEqual(filhos('sis-0'), ['container', 'container', 'container']);
  assert.deepEqual([...filhos('sis-0.c0'), ...filhos('sis-0.c2')], ['component', 'component']);

  const kind = (e) => e.c4?.kind ?? e.type;
  const ids = new Set();
  for (const r of m.relacoes) {
    assert.ok(!ids.has(r.id), `id repetido ${r.id}`);
    ids.add(r.id);
    const de = porId.get(r.from), para = porId.get(r.to);
    assert.ok(de && para, `ponta inexistente em ${r.id}`);
    assert.ok(TRIPLAS.has(`${kind(de)} ${r.type} ${kind(para)}`), `tripla fora da lista: ${kind(de)} ${r.type} ${kind(para)}`);
  }

  const entreSistemas = m.relacoes.filter((r) => porId.get(r.from).c4?.kind === 'softwareSystem' && porId.get(r.to).c4?.kind === 'softwareSystem');
  const comuns = entreSistemas.filter((r) => !centrais.includes(r.from));
  const cruzam = comuns.filter((r) => grupoDe(porId.get(r.from)) !== grupoDe(porId.get(r.to)));
  const fracao = cruzam.length / comuns.length;
  assert.ok(fracao >= 0.1 && fracao <= 0.25, `fração que cruza unidades: ${fracao}`);

  for (const c of centrais) {
    const servidos = entreSistemas.filter((r) => r.from === c).map((r) => porId.get(r.to));
    assert.ok(servidos.length >= 15 && servidos.length <= 40, `${c} serve ${servidos.length}`);
    for (const g of grupos.filter((x) => x.id !== 'plataforma')) assert.ok(servidos.some((s) => s.group === g.id), `${c} não serve ${g.id}`);
  }

  const { alvos, visoes, delta } = m;
  for (const id of [alvos.sistemaComum, alvos.sistemaCentral, alvos.noEdicao, ...alvos.unidades]) assert.ok(porId.has(id), `alvo inexistente: ${id}`);
  assert.ok(centrais.includes(alvos.sistemaCentral));
  assert.notEqual(porId.get(alvos.sistemaComum).group, 'plataforma');
  assert.ok(m.elementos.filter((e) => e.name.includes(alvos.termoBusca)).length > 3);

  const chaves = visoes.map((v) => v.key);
  assert.equal(new Set(chaves).size, chaves.length);
  const esperadas = ['paisagem', 'interseccao', 'contexto-comum', 'contexto-central', 'contexto-extra',
    ...grupos.filter((g) => g.id !== 'plataforma').flatMap((g) => [`unidade-${g.id}`, `aplicacao-${g.id}`])];
  assert.deepEqual([...chaves].sort(), [...esperadas].sort());
  for (const v of visoes) assert.ok(v.title);
  const inter = visoes.find((v) => v.key === 'interseccao');
  assert.deepEqual(inter.groups, { only: alvos.unidades, crossOnly: true });
  assert.equal(visoes.find((v) => v.key === 'contexto-central').scope, alvos.sistemaCentral);
  assert.ok(porId.has(visoes.find((v) => v.key === 'contexto-extra').scope));

  assert.equal(delta['archlens-delta'], '1.0');
  assert.deepEqual(delta.source, { kind: 'prompt', ref: 'bench' });
  assert.equal(delta.ops[0].id, alvos.noEdicao);
  const nova = delta.model.relationships[0];
  assert.equal(grupoDe(porId.get(nova.from)), grupoDe(porId.get(nova.to)));
  assert.ok(!m.relacoes.some((r) => r.from === nova.from && r.to === nova.to && r.type === 'serving'));
});

test('grande tem 1 000 sistemas e 10 unidades', () => {
  const m = gerarModelo('grande');
  assert.equal(m.elementos.filter((e) => e.c4?.kind === 'softwareSystem').length, FAIXAS.grande.sistemas + 3);
  assert.equal(m.elementos.filter((e) => e.type === 'grouping').length, 10 + 1);
});
