import test from 'node:test';
import assert from 'node:assert/strict';
import { modelOf } from './base-jobs.ts';
import { changeDraft, isWayOut } from './plan/change.ts';
import { checkDraft, conflictsOf, draftOpsHash, newDraft, replanDraft } from './plan/draft.ts';
import { planJobs } from './plan/jobs.ts';
import { openStore, resolveBase } from '../../../scripts/lib/store/index.ts';

const store = openStore(resolveBase(new URL('../../../tests/fixtures/loja-online/architecture', import.meta.url).pathname));
const el = (id, name, type = 'application-component', more = {}) => ({ id, name, type, ...more });
const system = { c4: { kind: 'softwareSystem' } };
const rel = (from, to, type = 'serving', more = {}) => ({ from, to, type, ...more });
const rawOf = (relationships = [], more = {}) => ({ archlens: '2.0', name: 'T', views: [], model: { relationships, elements: [el('vendas', 'Vendas', 'grouping'),
  el('checkout', 'Checkout', 'application-component', system), el('pagamentos', 'Pagamentos', 'application-component', system), el('crm', 'CRM', 'application-component', { ...system, aliases: ['Relacionamento'] }), el('pedido', 'Pedido', 'data-object')] }, ...more });
const baseOf = raw => ({ id: 't', version: 'v', model: modelOf(raw), store, snapshot: { raw, notes: {}, version: 'v' } });
const chat = (relationships = [], extra = {}) => ({ 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'chat' }, summary: 'x', model: { elements: [], relationships }, ...extra });
const world = (relationships, more) => {
  const raw = rawOf(relationships, more), base = baseOf(raw);
  const w = { raw, base, draft: newDraft(base),
    plan(draft) { return replanDraft(base, checkDraft(JSON.parse(JSON.stringify(draft)), base, base.snapshot), base.snapshot).draft; },
    /** As the job does it: over the draft, planned again. */
    do(edit) { const out = planJobs.edit(base, { draft: JSON.parse(JSON.stringify(w.draft)), edit }); w.draft = out.draft; return out; },
    refuses(edit, re) { const was = JSON.stringify(w.draft); assert.throws(() => planJobs.edit(base, { draft: JSON.parse(was), edit }), e => e.status === 400 && re.test(e.message) || assert.fail(e.message)); assert.equal(JSON.stringify(w.draft), was); } };
  return w;
};
const link = (from, to, type = 'serving', more = {}) => ({ op: 'link', from, to, type, ...more });
const ID = 'pagamentos-serving-checkout', R = rel('pagamentos', 'checkout');

test('liga: aparada, sem os campos vazios, e só isso muda', () => {
  const w = world();
  w.do(link('pagamentos', 'checkout', 'serving', { description: '  cobra ', technology: ' ' }));
  assert.deepEqual(w.draft.links, { add: [{ ...R, description: 'cobra' }], remove: [] });
  assert.deepEqual(w.draft.edits, {});
  w.do(link('checkout', 'pedido', 'access', { accessType: 'read' }));
  w.do(link('checkout', 'pagamentos'));
  assert.equal(w.draft.links.add.length, 3, 'a contrária do mesmo tipo é outra ligação');
  assert.ok(draftOpsHash(w.draft));
});

test('o que não se liga, e por quê', () => {
  const w = world([R, rel('checkout', 'pedido', 'access', { accessType: 'read' })]);
  w.refuses(link('checkout', 'checkout'), /^um elemento não se liga a ele mesmo$/);
  w.refuses(link('checkout', 'vendas'), /uma unidade não recebe ligações/);
  w.refuses(link('pagamentos', 'checkout', 'serving', { description: 'outra' }), /^essa ligação já existe: Pagamentos/);
  w.refuses(link('checkout', 'pedido', 'access', { accessType: 'write' }), /já existe.*Para mudar o acesso, peça na Conversa$/);
  w.refuses(link('checkout', 'pedido'), /serving/);
  w.refuses(link('checkout', 'sumiu'), /não existe na base nem no rascunho/);
  for (const bad of [link('checkout', 'crm', 'uses'), link('checkout', 'crm', 'flow', { accessType: 'read' }), link('checkout', 'crm', 'flow', { description: 1 }), link('checkout', 3), link('checkout', 'pedido', 'access', { accessType: 'x' })]) w.refuses(bad, /./);
  w.do({ op: 'remove', id: 'crm' });
  w.refuses(link('checkout', 'crm'), /desfaça a exclusão de "CRM"/);
});

test('já existe: também a que o chat propõe e a que a tela fez; a da base fica como estava', () => {
  const w = world();
  w.draft = w.plan({ ...w.draft, delta: chat([{ from: 'checkout', to: 'pagamentos', type: 'uses' }]) });
  w.refuses(link('pagamentos', 'checkout'), /já existe/);
  w.do(link('crm', 'checkout'));
  w.refuses(link('crm', 'checkout'), /já existe/);
  const b = world([{ ...R, description: 'cobra' }]);
  b.draft = b.plan({ ...b.draft, delta: chat([], { ops: [{ op: 'remove', id: ID }] }) });
  b.refuses(link('pagamentos', 'checkout'), /a Conversa quer excluir essa ligação: responda em Mudanças/);
});

test('exclui, desfaz e religa: a de antes volta como estava', () => {
  const w = world([{ ...R, description: 'cobra' }]);
  const unlink = { op: 'unlink', rels: [{ id: ID, ...R, description: 'cobra' }] };
  w.do(unlink);
  assert.deepEqual(w.draft.links.remove, [{ id: ID, ...R, description: 'cobra', alone: true }]);
  assert.ok(draftOpsHash(w.draft));
  w.do(unlink);
  assert.equal(w.draft.links.remove.length, 1, 'de novo não faz nada');
  const again = w.do(link('pagamentos', 'checkout'));
  assert.deepEqual([again.restored, w.draft.links, w.draft.plan], [true, undefined, null]);
  w.do(unlink);
  w.do({ op: 'undo-link', rel: { id: ID, ...R } });
  assert.equal(w.draft.links, undefined);
  w.refuses({ op: 'undo-link', rel: { id: ID, ...R } }, /a tela não/);
  assert.equal(isWayOut({ op: 'undo-link' }), true);
});

test('religar com outro acesso ou outro texto é trocar: sai a de antes, entra a que se leu', () => {
  const A = rel('checkout', 'pedido', 'access'), id = 'checkout-access-pedido', grava = { ...A, accessType: 'write' };
  const kinds = w => [w.draft.plan.items.filter(i => i.kind === 'relationship').map(i => i.class), w.draft.plan.items.filter(i => i.class === 'op').map(i => [i.target, i.resolution]), !!draftOpsHash(w.draft)];
  for (const [was, now] of [[grava, { ...A, accessType: 'read' }], [{ ...grava, description: 'x', technology: 't' }, { ...A, accessType: 'read', description: 'x', technology: 't' }],
    [{ ...grava, description: 'x' }, { ...grava, description: 'y' }], [grava, { ...grava, technology: 'SQL' }], [{ ...grava, description: 'x' }, { ...grava, technology: 'SQL' }]]) {
    const w = world([was]);
    w.do({ op: 'unlink', rels: [{ id, ...was }] });
    const out = w.do({ op: 'link', ...now });
    assert.equal(out.restored, undefined);
    assert.deepEqual([w.draft.links.add, w.draft.links.remove.map(c => c.id)], [[now], [id]]);
    assert.deepEqual(kinds(w), [['new'], [[id, 'yes']], true], JSON.stringify(now));
    w.refuses({ op: 'link', ...now }, /já existe/);
    w.do({ op: 'undo-link', rel: now });
    assert.equal(w.do({ op: 'link', ...grava }).restored, true, 'a mesma, sem texto escrito: volta');
    assert.equal(w.draft.links, undefined);
  }
});

test('o cartão aberto, e as paralelas de acesso trocam de lugar: confere de novo', () => {
  const A = rel('checkout', 'pedido', 'access'), id = 'checkout-access-pedido';
  const w = world([{ ...A, accessType: 'write' }, { ...A, accessType: 'read' }]);
  w.refuses({ op: 'unlink', rels: [{ id: `${id}#2`, ...A, accessType: 'write' }] }, /confira de novo/);
  w.refuses({ op: 'unlink', rels: [{ id: `${id}#2`, ...A, accessType: 'tudo' }] }, /acesso/);
  w.do({ op: 'unlink', rels: [{ id: `${id}#2`, ...A, accessType: 'read' }] });
  assert.deepEqual(w.draft.links.remove, [{ id: `${id}#2`, ...A, accessType: 'read' }]);
});

test('exclui o que a tela fez, o que o chat propôs, e o que os dois disseram', () => {
  const w = world();
  w.do(link('crm', 'checkout'));
  w.do({ op: 'unlink', rels: [rel('crm', 'checkout')] });
  assert.equal(w.draft.links, undefined);
  w.draft = w.plan({ ...w.draft, delta: chat([{ from: 'checkout', to: 'pagamentos', type: 'uses', description: 'a' }, { from: 'checkout', to: 'pagamentos', type: 'uses', description: 'b' }]) });
  w.do({ op: 'unlink', rels: [{ ...R, description: 'a' }] });
  assert.deepEqual([w.draft.links.remove.map(({ seen, ...c }) => [c, seen.length]), conflictsOf(w.draft)], [[[{ ...R, description: 'a' }, 1]], []]);
  assert.deepEqual(w.draft.plan.delta.model.relationships.map(r => r.description), ['b']);
  w.do({ op: 'undo-link', rel: { ...R, description: 'a' } });
  assert.equal(w.draft.plan.delta.model.relationships.length, 2);
  // the screen made it, and then the chat proposed the same
  const both = world();
  both.do(link('pagamentos', 'checkout'));
  both.draft = both.plan({ ...both.draft, delta: chat([R]) });
  both.do({ op: 'unlink', rels: [R] });
  assert.deepEqual([both.draft.links.add, both.draft.links.remove.length, conflictsOf(both.draft)], [[], 1, []]);
});

test('várias de uma vez: todas ou nenhuma', () => {
  const w = world([R, rel('crm', 'checkout')]);
  const crm = { id: 'crm-serving-checkout', ...rel('crm', 'checkout') };
  w.refuses({ op: 'unlink', rels: [{ id: ID, ...R }, { ...crm, description: 'era outra' }] }, /essa ligação mudou desde que você abriu o cartão: confira de novo/);
  w.refuses({ op: 'unlink', rels: [rel('crm', 'pagamentos')] }, /mudou desde/);
  for (const rels of [[], undefined, [null], [{ from: 'a' }], Array(101).fill(crm)]) w.refuses({ op: 'unlink', rels }, /./);
  w.do({ op: 'unlink', rels: [{ id: ID, ...R }, crm] });
  assert.equal(w.draft.links.remove.length, 2);
});

test('citada como passo: não sai, nem ela nem uma paralela que mudaria o número da citada', () => {
  const view = steps => ({ views: [{ key: 'v', title: 'Compra', notation: 'c4', level: 'dynamic', steps }] });
  const x = { ...R, description: 'x' }, y = { ...R, description: 'y' };
  const w = world([x, y], view([{ rel: `${ID}#2` }]));
  for (const r of [{ id: ID, ...x }, { id: `${ID}#2`, ...y }]) w.refuses({ op: 'unlink', rels: [r] }, /a visão "Compra" usa essa ligação como passo/);
  const first = world([x, y], view([{ rel: ID }]));
  first.do({ op: 'unlink', rels: [{ id: `${ID}#2`, ...y }] });
  first.refuses({ op: 'unlink', rels: [{ id: ID, ...x }] }, /como passo/);
  world([R], view([{ from: 'checkout', to: 'pagamentos' }])).do({ op: 'unlink', rels: [{ id: ID, ...R }] });
});

test('desfazer uma exclusão devolve ao chat a pergunta dele sobre a mesma ligação', () => {
  const w = world([R]);
  w.do({ op: 'unlink', rels: [{ id: ID, ...R }] });
  w.draft = w.plan({ ...w.draft, delta: chat([], { ops: [{ op: 'remove', id: ID }] }) });
  assert.ok(draftOpsHash(w.draft));
  w.do({ op: 'undo-link', rel: { id: ID, ...R } });
  assert.deepEqual(w.draft.plan.items.filter(i => i.class === 'op').map(i => i.resolution ?? null), [null]);
});

test('a ligação acompanha o elemento criado na tela: conta na exclusão dele, muda de identificador e sai com ele', () => {
  const w = world();
  w.do({ op: 'create', names: ['Fila'], type: 'application-component' });
  w.do(link('fila', 'checkout', 'flow'));
  assert.deepEqual(planJobs.impact(w.base, { draft: w.draft, id: 'fila', action: 'remove' }).relationships.map(r => [r.from, r.type, r.to, r.fromName]), [['fila', 'flow', 'checkout', 'Fila']]);
  // the name of the created one becomes an old name in the base: with another name, it changes id
  const raw = rawOf(); raw.model.elements.find(e => e.id === 'crm').aliases.push('Fila');
  const later = baseOf(raw);
  const moved = changeDraft(w.draft, { op: 'rename', id: 'fila', name: 'Fila de avisos' }, later.model).draft;
  const id = Object.keys(moved.edits)[0];
  assert.notEqual(id, 'fila');
  assert.deepEqual(moved.links.add.map(l => l.from), [id]);
  w.do({ op: 'undo', id: 'fila', field: 'create' });
  assert.deepEqual([w.draft.links, w.draft.plan], [undefined, null]);
});

test('responder um conflito: manter o meu cala a mesma proposta; usar o do chat desfaz ou adota', () => {
  const w = world([R]);
  w.do({ op: 'unlink', rels: [{ id: ID, ...R }] });
  const said = text => { w.draft = w.plan({ ...w.draft, delta: chat([{ ...R, description: text }]) }); return conflictsOf(w.draft); };
  const answer = (c, choice) => w.do({ op: 'resolve', id: c.id, field: c.field, choice });
  const [c] = said('nova');
  answer(c, 'mine');
  assert.deepEqual([conflictsOf(w.draft), said('nova')], [[], []]);
  const [again] = said('outra');
  assert.equal(again.kind, 'link-removed');
  answer(again, 'theirs');
  assert.deepEqual([w.draft.links, conflictsOf(w.draft)], [undefined, []]);

  const b = world();
  b.do(link('crm', 'checkout', 'serving', { description: 'meu' }));
  b.draft = b.plan({ ...b.draft, delta: chat([rel('crm', 'checkout', 'serving', { description: 'dele' })]) });
  const [d] = conflictsOf(b.draft);
  const kept = planJobs.edit(b.base, { draft: b.draft, edit: { op: 'resolve', id: d.id, field: d.field, choice: 'mine' } }).draft;
  assert.deepEqual([conflictsOf(kept), kept.plan.delta.model.relationships.map(r => r.description)], [[], ['meu']]);
  b.do({ op: 'resolve', id: d.id, field: d.field, choice: 'theirs' });
  assert.deepEqual([conflictsOf(b.draft), b.draft.plan.delta.model.relationships.map(r => r.description)], [[], ['dele']]);
  b.refuses({ op: 'resolve', id: d.id, field: d.field, choice: 'theirs' }, /não há conflito/);
});

test('o chat exclui a ponta: usar o do chat tira a ligação; a que não vale mais só se desfaz', () => {
  const w = world();
  w.do(link('crm', 'checkout'));
  w.draft = w.plan({ ...w.draft, delta: chat([], { ops: [{ op: 'remove', id: 'crm' }] }) });
  w.do({ op: 'resolve', id: 'crm', field: 'remove-chat', choice: 'theirs' });
  assert.equal(w.draft.links, undefined);
  assert.ok(draftOpsHash(w.draft));
  const b = world();
  b.draft = b.plan({ ...b.draft, links: { add: [rel('sumiu', 'checkout')], remove: [] } });
  const [c] = conflictsOf(b.draft);
  b.refuses({ op: 'resolve', id: c.id, field: c.field, choice: 'mine' }, /só dá para desfazer/);
  b.do({ op: 'resolve', id: c.id, field: c.field, choice: 'theirs' });
  assert.equal(b.draft.links, undefined);
});
