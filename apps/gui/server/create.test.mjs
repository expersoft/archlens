import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import { modelOf } from './base-jobs.ts';
import { createElements, nameHeld } from './plan/create.ts';
import { conflictsOf, draftOpsHash, newDraft, replanDraft } from './plan/draft.ts';
import { palette } from './plan/palette.ts';
import { openStore, resolveBase } from '../../../scripts/lib/store/index.ts';
import { ELEMENT_TYPES } from '../../../scripts/lib/registry.ts';
import { openQuestions } from '../../../scripts/lib/merge.ts';

const el = (id, name, type, more = {}) => ({ id, name, type, ...more });
const raw = {
  archlens: '2.0', name: 'T', views: [], model: { relationships: [], elements: [
    el('vendas', 'Vendas', 'grouping'), el('loja', 'Loja', 'application-component', { group: 'vendas', c4: { kind: 'softwareSystem' } }),
    el('loja.web', 'Site', 'application-component', { parent: 'loja', c4: { kind: 'container' } }),
    el('cliente', 'Cliente', 'business-actor', { aliases: ['Comprador'] }), el('checkout', 'Checkout', 'application-service'),
    el('pedidos', 'API de Pedidos', 'application-component', { c4: { kind: 'softwareSystem' } })] },
};
const store = openStore(resolveBase(new URL('../../../tests/fixtures/loja-online/architecture', import.meta.url).pathname));
const ctxOf = r => ({ id: 't', version: 'v', model: modelOf(r), store });
const ctx = ctxOf(raw);
const plan = (draft, r = raw) => replanDraft(ctxOf(r), draft, { raw: r, notes: {}, version: 'v' }).draft;
const start = (more = {}) => ({ ...newDraft(ctx), ...more });
const make = (draft, op) => createElements(draft, { op: 'create', type: 'business-process', ...op }, ctx.model);
const rejects = (fn, re) => assert.throws(fn, e => e.code === 'E_GUI_DRAFT' && re.test(e.message));

test('cria vários, com identificadores livres, e o plano sai final', () => {
  const draft = start();
  const r = make(draft, { names: ['Troca e devolução', 'Constructor', '日本', ' '], group: 'vendas' });
  assert.deepEqual(r.created, ['troca-e-devolucao', 'constructor-2', 'elemento']);
  assert.deepEqual(r.held, []);
  assert.deepEqual(r.draft.edits['troca-e-devolucao'], { name: 'Troca e devolução', create: { type: 'business-process', group: 'vendas' } });
  assert.deepEqual(draft.edits, {}, 'o rascunho recebido não muda');
  const out = plan(r.draft);
  assert.deepEqual([out.plan.errors, openQuestions(out.plan)], [[], []]);
  assert.ok(draftOpsHash(out));
});

test('dentro de um sistema e de um container: o identificador leva o pai, e o papel vem do lugar', () => {
  let r = make(start(), { names: ['Fila'], type: 'application-component', parent: 'loja' });
  r = make(r.draft, { names: ['Dados'], type: 'application-component', tags: ['database'], parent: 'loja' });
  r = make(r.draft, { names: ['Leitor'], type: 'application-component', parent: 'loja.fila', description: 'lê' });
  assert.deepEqual(r.created, ['loja.fila.leitor']);
  const put = Object.fromEntries(plan(r.draft).plan.ops.filter(o => o.op === 'upsertElement').map(o => [o.element.id, o.element]));
  assert.deepEqual([put['loja.fila'].c4.kind, put['loja.dados'].c4.kind, put['loja.fila.leitor'].c4.kind], ['container', 'container', 'component']);
  assert.deepEqual([put['loja.dados'].tags, put['loja.fila.leitor'].description], [['database'], 'lê']);
});

test('nome antigo de outro: não cria, mesmo de outro tipo e mudando acento e caixa', () => {
  const r = make(start(), { names: ['COMPRADÔR', 'Livre'] });
  assert.deepEqual(r.held, [{ name: 'COMPRADÔR', why: 'alias', same: false, of: { id: 'cliente', name: 'Cliente', type: 'business-actor' } }]);
  assert.deepEqual(r.created, ['livre']);
  assert.equal(make(start(), { names: ['Comprador'], distinct: true }).held.length, 1, 'não há como insistir');
  const renamed = start({ edits: { cliente: { name: 'Freguês' } } });
  assert.equal(make(renamed, { names: ['Cliente'], type: 'business-actor' }).held[0].why, 'alias', 'o nome que a tela acabou de trocar');
});

test('igual ou parecido do mesmo tipo: pergunta; com distinct cria, e o plano não pergunta', () => {
  const app = { type: 'application-component' };
  assert.deepEqual(make(start(), { ...app, names: ['api de pedidos'] }).held.map(h => [h.why, h.same, h.of.id]), [['alike', true, 'pedidos']]);
  assert.deepEqual(make(start(), { ...app, names: ['API Pedido'] }).held.map(h => [h.why, h.same]), [['alike', false]]);
  const r = make(start(), { ...app, names: ['API de Pedidos'], distinct: true });
  assert.deepEqual(r.created, ['api-de-pedidos']);
  assert.ok(r.draft.edits['api-de-pedidos'].distinct.includes('pedidos'));
  assert.deepEqual(openQuestions(plan(r.draft).plan), []);
});

test('parecido só pelo identificador não incomoda: nem aqui nem no plano', () => {
  const long = structuredClone(raw);
  long.model.elements.push(el('plataforma-de-vendas', 'PV', 'application-component', { c4: { kind: 'softwareSystem' } }),
    el('plataforma-de-vendas.web', 'Portal', 'application-component', { parent: 'plataforma-de-vendas', c4: { kind: 'container' } }));
  const r = createElements(start(), { op: 'create', names: ['App'], type: 'application-component', parent: 'plataforma-de-vendas' }, ctxOf(long).model);
  assert.deepEqual(r.created, ['plataforma-de-vendas.app']);
  assert.deepEqual(openQuestions(plan(r.draft, long).plan), []);
});

test('igual de outro tipo: cria e diz qual é o outro; igual ao identificador de outro: cria com outro', () => {
  const r = make(start(), { names: ['Checkout', 'Cliente'] });
  assert.deepEqual(r.created, ['checkout-2', 'cliente-2']);
  assert.deepEqual(r.also, [{ id: 'checkout', name: 'Checkout', type: 'application-service' }, { id: 'cliente', name: 'Cliente', type: 'business-actor' }]);
  assert.deepEqual(plan(r.draft).plan.errors, []);
});

test('repetido na lista, no que o chat propõe e no que a tela criou: fica de fora; no que sai, não', () => {
  assert.deepEqual(make(start(), { names: ['Estorno', 'estorno'] }).held.map(h => [h.name, h.of.id]), [['estorno', 'estorno']]);
  const chat = { 'archlens-delta': '1.0', model: { elements: [el('dev', 'Devolução', 'archimate:business-process', { aliases: ['Retorno'] })] } };
  assert.deepEqual(make(start({ delta: chat }), { names: ['Devolução', 'Retorno'] }).held.map(h => h.why), ['alike', 'alias']);
  const gone = start({ edits: { pedidos: { remove: true } } });
  const r = make(gone, { names: ['API de Pedidos'], type: 'application-component' });
  assert.equal(r.created.length, 1);
  assert.deepEqual(openQuestions(plan(r.draft).plan), []);
});

test('recusas: lugar, unidade, tipo e quantidade', () => {
  const app = { names: ['X'], type: 'application-component' };
  rejects(() => make(start(), { ...app, parent: 'cliente' }), /dentro de/);
  rejects(() => make(start(), { ...app, parent: 'nada' }), /não existe/);
  rejects(() => make(start(), { names: ['X'], parent: 'loja' }), /dentro de/);
  rejects(() => make(start(), { ...app, group: 'loja' }), /unidade/);
  rejects(() => make(start(), { ...app, parent: 'loja', group: 'vendas' }), /unidade/);
  rejects(() => make(start(), { names: ['X'], type: 'junction' }), /tipo/);
  rejects(() => make(start(), { names: ['X'], type: 'grouping', group: 'vendas' }), /unidade/);
  rejects(() => make(start(), { names: Array(51).fill('X') }), /50/);
  rejects(() => make(start(), { names: ['x'.repeat(201)] }), /200/);
  rejects(() => make(start(), { names: [' '] }), /nome/);
  rejects(() => make(start(), { names: 'X' }), /nome/);
  rejects(() => make(start({ edits: { loja: { remove: true } } }), { ...app, parent: 'loja' }), /desfaça/);
});

test('a base mudou e o nome ou o identificador é de outro: nada é gravado nele até resolver', () => {
  const r = make(start(), { names: ['Estorno'] });
  const other = more => { const o = structuredClone(raw); o.model.elements.push(el('novo', 'Devolução', 'business-process', more)); return o; };
  const alias = plan(r.draft, other({ aliases: ['Estorno'] }));
  assert.deepEqual(conflictsOf(alias).map(c => [c.kind, c.by.id, c.sameId]), [['taken', 'novo', false]]);
  assert.deepEqual([draftOpsHash(alias), alias.plan.ops], [null, []]);
  const same = plan(r.draft, other({ id: 'estorno' }));
  assert.deepEqual(conflictsOf(same).map(c => [c.kind, c.sameId]), [['taken', true]]);
  assert.deepEqual(same.plan.ops, []);
});

test('nameHeld: o próprio elemento não segura o nome dele', () => {
  assert.equal(nameHeld('Comprador', { id: 'cliente', type: 'business-actor' }, start(), ctx.model), null);
  assert.equal(nameHeld('Cliente', { id: 'cliente', type: 'business-actor' }, start(), ctx.model), null);
});

test('a paleta: todo tipo existe, e o papel é o que o plano dá', () => {
  const p = palette();
  assert.ok(p.types.length > 40 && p.types.every(t => ELEMENT_TYPES[t.type].layer === t.layer && t.label));
  assert.deepEqual(p.types.filter(t => ['grouping', 'location'].includes(t.type)), []);
  assert.equal(p.unit.type, 'grouping');
  assert.deepEqual(p.inside.softwareSystem.map(t => [t.type, t.tags, t.kind]), [['application-component', undefined, 'container'], ['application-component', ['database'], 'container']]);
  assert.deepEqual(p.inside.container.map(t => [t.type, t.kind]), [['application-component', 'component']]);
  let draft = start();
  for (const t of p.types) ({ draft } = createElements(draft, { op: 'create', names: [`Zq ${t.type}`], type: t.type, distinct: true }, ctx.model));
  const out = plan(draft);
  assert.deepEqual(out.plan.errors, []);
  const kinds = Object.fromEntries(out.plan.ops.filter(o => o.op === 'upsertElement').map(o => [o.element.type, o.element.c4?.kind ?? null]));
  for (const t of p.types) assert.equal(kinds[t.type], t.kind, t.type);
});

test('a paleta: cada tipo traz o símbolo que o diagrama desenha, e na mesma camada nenhum se repete', () => {
  const p = palette(), layers = Map.groupBy(p.types, t => t.layer);
  for (const [layer, types] of layers) {
    assert.ok(types.every(t => t.icon.startsWith('<g ')), layer);
    assert.equal(new Set(types.map(t => t.icon)).size, types.length, layer);
  }
});

test('a paleta que os testes da tela usam é a que o servidor manda', async () => {
  const kept = JSON.parse(await readFile(new URL('../web/src/edit/palette.fixture.json', import.meta.url), 'utf8'));
  assert.deepEqual(kept, JSON.parse(JSON.stringify(palette())), 'atualize apps/gui/web/src/edit/palette.fixture.json');
});
