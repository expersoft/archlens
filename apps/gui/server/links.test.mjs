import test from 'node:test';
import assert from 'node:assert/strict';
import { modelOf } from './base-jobs.ts';
import { checkDraft, conflictsOf, draftOpsHash, isTouched, newDraft, replanDraft } from './plan/draft.ts';
import { checkLinks, LINKS_MAX, NO_LINKS } from './plan/links.ts';
import { openStore, resolveBase } from '../../../scripts/lib/store/index.ts';

const store = openStore(resolveBase(new URL('../../../tests/fixtures/loja-online/architecture', import.meta.url).pathname));
const one = { from: 'a', to: 'b', type: 'serving' };

test('a camada das ligações: ausente é vazia, e o que não presta é recusado', () => {
  assert.deepEqual(checkLinks(undefined), NO_LINKS);
  const good = { add: [{ ...one, description: 'x', technology: 'y', seen: ['1'] }, { from: 'a', to: 'd', type: 'access', accessType: 'read' }], remove: [{ ...one, id: 'r1' }] };
  assert.deepEqual(checkLinks(good), good);
  const bad = [[], 'x', { add: [], remove: [], more: 1 }, { add: {}, remove: [] }, { add: [null], remove: [] }, { add: [{ ...one, tags: [] }], remove: [] }, { add: [{ ...one, id: 'r' }], remove: [] },
    { add: [{ ...one, type: 'uses' }], remove: [] }, { add: [{ ...one, type: 'constructor' }], remove: [] }, { add: [{ ...one, accessType: 'read' }], remove: [] }, { add: [{ ...one, type: 'access', accessType: 'all' }], remove: [] },
    { add: [{ ...one, from: ' ' }], remove: [] }, { add: [{ from: 'a', type: 'flow' }], remove: [] }, { add: [one, { ...one, description: 'outra' }], remove: [] }, { add: [{ ...one, description: 1 }], remove: [] },
    { add: [{ ...one, seen: 'x' }], remove: [] }, { add: [], remove: [{ ...one, id: '' }] }, { add: [], remove: [{ ...one, accessType: 'read' }] }, { add: [], remove: [{ ...one, technology: null }] },
    { add: Array.from({ length: LINKS_MAX + 1 }, (_, i) => ({ ...one, from: `a${i}` })), remove: [] }];
  for (const x of bad) assert.throws(() => checkLinks(x), { code: 'E_GUI_DRAFT' }, JSON.stringify(x).slice(0, 90));
});

test('só com uma ligação já há o que planejar, e o rascunho abre com o plano dela', () => {
  const raw = { archlens: '2.0', name: 'T', views: [], model: { relationships: [], elements: [] } };
  const ctx = { id: 't', version: 'v', model: modelOf(raw), store }, base = { raw, notes: {}, version: 'v' };
  const draft = { ...newDraft(ctx), links: { add: [one], remove: [] } };
  assert.equal(isTouched(newDraft(ctx)), false);
  assert.equal(isTouched({ ...newDraft(ctx), links: NO_LINKS }), false);
  assert.equal(isTouched(draft), true);
  const plan = { items: [], errors: [], summary: {} };
  assert.doesNotThrow(() => checkDraft({ ...draft }, ctx, base));
  assert.throws(() => checkDraft({ ...newDraft(ctx), plan }, ctx, base), /plano sem delta/);
  assert.throws(() => checkDraft({ ...draft, plan }, ctx, base), e => !/plano sem delta/.test(e.message), 'o plano é lido, e recusado só pelo que tem dentro');
  assert.throws(() => checkDraft({ ...draft, links: { add: 1 } }, ctx, base), { code: 'E_GUI_DRAFT' });
});

// --- in the plan
const el = (id, name, type = 'application-component', more = {}) => ({ id, name, type, ...more });
const system = { c4: { kind: 'softwareSystem' } };
const ELEMENTS = [el('vendas', 'Vendas', 'grouping'), el('checkout', 'Checkout', 'application-component', system), el('pagamentos', 'Pagamentos', 'application-component', system),
  el('crm', 'CRM', 'application-component', system), el('pedido', 'Pedido', 'data-object')];
const rawOf = (relationships = [], more = {}) => ({ archlens: '2.0', name: 'T', views: [], model: { elements: structuredClone(ELEMENTS), relationships }, ...more });
const ctxOf = raw => ({ id: 't', version: 'v', model: modelOf(raw), store });
const chat = (relationships = [], extra = {}) => ({ 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'chat' }, summary: 'x', model: { elements: [], relationships }, ...extra });
const start = (raw, more = {}) => ({ ...newDraft(ctxOf(raw)), ...more });
const plan = (raw, draft) => { const ctx = ctxOf(raw), base = { raw, notes: {}, version: 'v' }; return replanDraft(ctx, checkDraft(JSON.parse(JSON.stringify(draft)), ctx, base), base).draft; };
const rel = (from, to, type = 'serving', more = {}) => ({ from, to, type, ...more });
const layer = (add = [], remove = []) => ({ add, remove });
const errors = d => d.plan?.errors ?? [];
const removals = d => d.plan.items.filter(i => i.class === 'op' && i.op === 'remove');

test('uma ligação nova vai para a base com a fonte da tela, sem pergunta', () => {
  const raw = rawOf(), d = plan(raw, start(raw, { links: layer([rel('pagamentos', 'checkout', 'serving', { description: 'cobra' })]) }));
  assert.ok(draftOpsHash(d));
  assert.deepEqual(d.plan.delta.model.relationships, [{ from: 'pagamentos', to: 'checkout', type: 'serving', description: 'cobra', sources: [{ kind: 'prompt', ref: 'gui' }] }]);
  assert.equal(d.plan.items.filter(i => i.kind === 'relationship' && i.class === 'new').length, 1);
});

test('excluir na tela já é a resposta; a exclusão que o chat propõe continua perguntando', () => {
  const raw = rawOf([rel('pagamentos', 'checkout'), rel('crm', 'checkout')]);
  const mine = start(raw, { links: layer([], [{ ...rel('pagamentos', 'checkout'), id: 'pagamentos-serving-checkout' }]) });
  assert.ok(draftOpsHash(plan(raw, mine)), 'só a exclusão da tela');
  const both = plan(raw, { ...mine, delta: chat([], { ops: [{ op: 'remove', id: 'crm-serving-checkout' }] }) });
  assert.deepEqual(removals(both).map(i => [i.target, i.resolution ?? null]).sort(), [['crm-serving-checkout', null], ['pagamentos-serving-checkout', 'yes']]);
  const same = plan(raw, { ...mine, delta: chat([], { ops: [{ op: 'remove', id: 'pagamentos-serving-checkout' }] }) });
  assert.deepEqual([removals(same).length, errors(same)], [1, []], 'a mesma, pelos dois: uma vez só');
  assert.ok(draftOpsHash(same));
});

test('paralelas: sai a que foi escolhida, onde quer que ela esteja agora, ou nenhuma', () => {
  const x = rel('pagamentos', 'checkout', 'serving', { description: 'x' }), y = { ...x, description: 'y' }, id = 'pagamentos-serving-checkout';
  const cut = { ...y, id: `${id}#2` };
  const targets = rels => { const d = plan(rawOf(rels), start(rawOf(rels), { links: layer([], [cut]) })); return [d.plan ? removals(d).map(i => i.target) : [], d.links?.remove.map(c => c.id) ?? []]; };
  assert.deepEqual(targets([x, y]), [[`${id}#2`], [`${id}#2`]]);
  assert.deepEqual(targets([y, x]), [[id], [id]], 'trocaram de lugar');
  assert.deepEqual(targets([x]), [[], []], 'alguém já a excluiu: a que sobrou não paga por ela');
  assert.deepEqual(targets([x, { ...y, description: 'z' }]), [[], []], 'nenhuma é a de antes');
  const two = plan(rawOf([x, y, { ...x, description: 'w' }]), start(rawOf(), { links: layer([], [{ ...x, id }, cut]) }));
  assert.deepEqual([removals(two).map(i => i.target).sort(), errors(two), !!draftOpsHash(two)], [[id, `${id}#2`], [], true]);
  const before = { ...rel('crm', 'checkout'), id: 'crm-serving-checkout', alone: true };
  const changed = plan(rawOf([rel('crm', 'checkout', 'serving', { description: 'nova' })]), start(rawOf(), { links: layer([], [before]) }));
  assert.deepEqual(removals(changed).map(i => i.target), ['crm-serving-checkout'], 'a única das duas pontas é ela, mesmo com outro texto');
  assert.equal(plan(rawOf([y]), start(rawOf(), { links: layer([], [{ ...x, id }]) })).plan, null, 'havia duas: a que ficou é a outra');
});

test('paralelas de acesso, sem texto: ler e gravar são ligações diferentes', () => {
  const lê = rel('checkout', 'pedido', 'access', { accessType: 'read' }), grava = { ...lê, accessType: 'write' }, id = 'checkout-access-pedido';
  const targets = rels => { const d = plan(rawOf(rels), start(rawOf(), { links: layer([], [{ ...grava, id: `${id}#2` }]) })); return d.plan ? removals(d).map(i => i.target) : []; };
  assert.deepEqual(targets([lê, grava]), [`${id}#2`]);
  assert.deepEqual(targets([grava, lê]), [id], 'trocaram de lugar');
  assert.deepEqual(targets([lê]), [], 'alguém já a excluiu: a que sobrou não paga por ela');
});

test('uma ponta que sai leva a ligação da tela, que volta com ela', () => {
  const raw = rawOf([rel('pagamentos', 'checkout')]);
  const links = layer([rel('crm', 'checkout')], [{ ...rel('pagamentos', 'checkout'), id: 'pagamentos-serving-checkout' }]);
  const out = plan(raw, start(raw, { edits: { checkout: { remove: true } }, links }));
  assert.deepEqual([errors(out), removals(out).map(i => i.target), out.plan.delta.model?.relationships ?? [], !!draftOpsHash(out)], [[], ['checkout'], [], true]);
  assert.deepEqual(out.links, links, 'as duas esperam no rascunho');
  const back = plan(raw, { ...out, edits: {} });
  assert.deepEqual([back.plan.delta.model.relationships.length, removals(back).map(i => i.target)], [1, ['pagamentos-serving-checkout']]);
});

test('a mesma ligação pela tela e pelo chat é uma só, escreva ele como escrever', () => {
  const raw = rawOf(), mine = rel('pagamentos', 'checkout');
  for (const theirs of [rel('checkout', 'pagamentos', 'uses'), { from: 'checkout', to: 'pagamentos' }, rel('pagamentos', 'checkout', 'archimate:serving')]) {
    const d = plan(raw, start(raw, { delta: chat([{ ...theirs, technology: 'REST' }]), links: layer([mine]) }));
    assert.deepEqual([conflictsOf(d), d.plan.items.filter(i => i.kind === 'relationship').length], [[], 1]);
    assert.equal(d.plan.delta.model.relationships[0].technology, 'REST', 'o que só ele diz fica');
  }
});

// --- conflicts
const cutOf = (l, more = {}) => ({ ...l, id: `${l.from}-${l.type}-${l.to}`, ...more });
test('o chat propõe a ligação que a tela excluiu: conflito, e fora do plano até responder', () => {
  const r = rel('pagamentos', 'checkout'), raw = rawOf([r]);
  const d = plan(raw, start(raw, { delta: chat([{ ...r, description: 'nova' }]), links: layer([], [cutOf(r)]) }));
  const [c, ...more] = conflictsOf(d);
  assert.deepEqual([c.kind, c.id, c.name, more], ['link-removed', 'pagamentos', 'Pagamentos → Checkout', []]);
  assert.match(c.field, /^link:/);
  assert.deepEqual([draftOpsHash(d), errors(d)], [null, []]);
  // of two parallels, what the chat says of the one that stays is no conflict
  const x = { ...r, description: 'x' }, y = { ...r, description: 'y' }, two = rawOf([x, y]);
  assert.deepEqual(conflictsOf(plan(two, start(two, { delta: chat([x]), links: layer([], [{ ...y, id: 'pagamentos-serving-checkout#2' }]) }))), []);
});

test('a mesma ligação com outro texto: um conflito por campo', () => {
  const raw = rawOf(), mine = rel('checkout', 'pedido', 'access', { accessType: 'read', description: 'consulta' });
  const d = plan(raw, start(raw, { delta: chat([rel('checkout', 'pedido', 'access', { accessType: 'write', description: 'altera' })]), links: layer([mine]) }));
  assert.deepEqual(conflictsOf(d).map(c => [c.kind, c.part, c.mine, c.theirs]), [['link-differs', 'description', 'consulta', 'altera'], ['link-differs', 'accessType', 'read', 'write']]);
  assert.equal(new Set(conflictsOf(d).map(c => c.field)).size, 2);
});

test('o chat exclui um elemento que a tela ligou: a ligação conta no conflito', () => {
  const raw = rawOf(), d = plan(raw, start(raw, { delta: chat([], { ops: [{ op: 'remove', id: 'crm' }] }), links: layer([rel('crm', 'checkout')]) }));
  assert.deepEqual(conflictsOf(d), [{ kind: 'removed-there', id: 'crm', field: 'remove-chat', touches: [{ id: 'checkout', name: 'CRM → Checkout', what: 'link' }] }]);
  const kept = plan(raw, { ...d, kept: [{ id: 'crm', field: 'remove-chat', value: true }] });
  assert.deepEqual([conflictsOf(kept), removals(kept), kept.plan.delta.model.relationships.length], [[], [], 1]);
});

test('uma ligação que a base não aceita mais pede para ser desfeita, e não estraga o plano', () => {
  const kinds = (raw, links, more = {}) => { const d = plan(raw, start(raw, { links, ...more })); assert.deepEqual(errors(d), []); assert.equal(draftOpsHash(d), null); return conflictsOf(d).map(c => [c.kind, c.why]); };
  const changed = rawOf(); changed.model.elements.find(e => e.id === 'crm').type = 'data-object'; delete changed.model.elements.find(e => e.id === 'crm').c4;
  assert.match(kinds(changed, layer([rel('crm', 'checkout')]))[0].join(), /^link-refused,.*serving/);
  assert.deepEqual(kinds(rawOf(), layer([rel('sumiu', 'checkout')])), [['link-refused', '"sumiu" não existe mais na base']]);
  const r = rel('pagamentos', 'checkout'), cited = rawOf([r], { views: [{ key: 'v', title: 'Compra', notation: 'c4', level: 'dynamic', steps: [{ rel: 'pagamentos-serving-checkout' }] }] });
  assert.match(kinds(cited, layer([], [cutOf(r)]))[0][1], /a visão "Compra"/);
});
