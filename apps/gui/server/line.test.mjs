// What the screen reads to link and to look into a line, over a base and a draft in memory.
import test from 'node:test';
import assert from 'node:assert/strict';
import { modelOf } from './base-jobs.ts';
import { newDraft } from './plan/draft.ts';
import { planJobs } from './plan/jobs.ts';
import { lineRels } from './plan/line.ts';
import { changesOf } from './plan/preview.ts';
import { openStore, resolveBase } from '../../../scripts/lib/store/index.ts';

const store = openStore(resolveBase(new URL('../../../tests/fixtures/loja-online/architecture', import.meta.url).pathname));
const el = (id, name, more = {}) => ({ id, name, type: 'application-component', ...more });
const system = { c4: { kind: 'softwareSystem' } };
const rel = (from, to, type = 'serving', more = {}) => ({ from, to, type, ...more });
const chat = (relationships = [], extra = {}) => ({ 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'chat' }, summary: 'x', model: { elements: [], relationships }, ...extra });
const ID = 'pagamentos-serving-checkout', R = rel('pagamentos', 'checkout');
function world(relationships = [], more = {}) {
  const raw = { archlens: '2.0', name: 'T', views: [], model: { relationships, elements: [el('vendas', 'Vendas', { type: 'grouping' }), el('checkout', 'Checkout', system), el('checkout.api', 'API', { parent: 'checkout', c4: { kind: 'container' } }),
    el('pagamentos', 'Pagamentos', system), el('crm', 'CRM', system), el('pedido', 'Pedido', { type: 'data-object' })] }, ...more };
  const base = { id: 't', version: 'v', model: modelOf(raw), store, snapshot: { raw, notes: {}, version: 'v' } };
  const w = { base, draft: newDraft(base), do(edit) { w.draft = planJobs.edit(base, { draft: w.draft, edit }).draft; return w; },
    say(delta) { w.draft = planJobs.open(base, { draft: { ...w.draft, delta } }).draft; return w; },
    previewed: () => (w.draft.plan ? planJobs.preview(base, { draft: w.draft }) : null),
    options: (from, to) => planJobs.link(base, { draft: w.draft, from, to }),
    line: (rels, path) => lineRels(base.model, w.draft, w.previewed(), rels, path),
    changes: () => changesOf(w.previewed(), w.draft) };
  return w;
}
const brief = c => [c.sign, c.origin, c.link, c.with];

test('as opções: frases, tudo o que se aceita, o que já existe, quem está dentro de quem', () => {
  const w = world([R]), before = JSON.stringify(w.draft);
  const o = w.options('checkout', 'pagamentos');
  assert.deepEqual([o.from, o.now.map(n => [n.type, n.from, n.to])], [{ id: 'checkout', name: 'Checkout', type: 'application-component' }, [['serving', 'pagamentos', 'checkout']]]);
  assert.match(o.now[0].sentence, /Pagamentos/);
  assert.equal(JSON.stringify(w.draft), before);
  assert.deepEqual([w.options('checkout', 'checkout.api').inside, w.options('checkout.api', 'checkout').inside, o.inside], ['to', 'from', null]);
  assert.match(w.options('checkout', 'vendas').refused, /unidade não recebe ligações/);
  assert.match(w.options('checkout', 'sumiu').refused, /não existe/);
  assert.match(w.options('crm', 'crm').refused, /ele mesmo/);
  w.do({ op: 'unlink', rels: [{ id: ID, ...R }] });
  assert.deepEqual(w.options('checkout', 'pagamentos').now, [], 'a excluída não está mais lá');
  w.do({ op: 'remove', id: 'crm' });
  assert.match(w.options('checkout', 'crm').refused, /desfaça a exclusão/);
});

test('uma linha: cada relação com a sua origem, e quantas cada ponta tem', () => {
  const w = world([{ ...R, description: 'cobra' }, rel('crm', 'checkout', 'flow')]);
  const only = w.line([ID]);
  assert.deepEqual([only.rels.map(r => [r.origin, r.ref, r.leaving, r.locked]), only.links], [[['base', { id: ID, ...R, description: 'cobra' }, undefined, undefined]], { pagamentos: { name: 'Pagamentos', n: 1 }, checkout: { name: 'Checkout', n: 2 } }]);
  assert.match(only.rels[0].sentence, /Checkout/);
  w.do({ op: 'link', from: 'crm', to: 'pagamentos', type: 'flow' }).say(chat([rel('pagamentos', 'crm', 'triggering')])).do({ op: 'unlink', rels: [{ id: ID, ...R, description: 'cobra' }] });
  const all = w.line([ID, 'crm-flow-pagamentos', 'pagamentos-triggering-crm', 'crm-flow-checkout', 'nada']);
  assert.deepEqual(all.rels.map(r => [r.origin, r.ref.id, r.leaving]), [['base', 'crm-flow-checkout', undefined], ['chat', undefined, undefined], ['tela', undefined, undefined], ['base', ID, true]]);
  assert.deepEqual([all.links.pagamentos.n, all.links.checkout.n, all.links.crm.n], [2, 1, 3]);
});

test('uma linha que passa por outros: as relações de cada trecho, sem repetir', () => {
  const w = world([R, rel('checkout', 'crm', 'flow'), rel('pagamentos', 'crm', 'flow')]);
  assert.deepEqual(w.line([], ['pagamentos', 'checkout', 'crm']).rels.map(r => r.ref.id), [ID, 'checkout-flow-crm']);
  assert.deepEqual(w.line([ID], ['pagamentos', 'checkout']).rels.length, 1);
});

test('paralelas: a referência é a da base, mesmo com a prévia numerada de outro jeito', () => {
  const x = { ...R, description: 'x' }, y = { ...R, description: 'y' };
  const w = world([x, y]).do({ op: 'unlink', rels: [{ id: ID, ...x }] });
  const seen = w.line([ID, `${ID}#2`, `${ID}#removed`]).rels.map(r => [r.ref.id, r.ref.description, r.leaving]);
  assert.deepEqual(seen, [[`${ID}#2`, 'y', undefined], [ID, 'x', true]]);
  assert.deepEqual(w.changes().map(brief), [['−', 'tela', { id: ID, ...x }, undefined]]);
});

test('paralelas de acesso se distinguem na linha e em Mudanças', () => {
  const lê = rel('checkout', 'pedido', 'access', { accessType: 'read', technology: 'SQL' }), grava = rel('checkout', 'pedido', 'access', { accessType: 'write' }), id = 'checkout-access-pedido';
  const w = world([lê, grava]).do({ op: 'unlink', rels: [{ id: `${id}#2`, ...grava }] });
  const c = w.changes()[0];
  assert.deepEqual([c.sign, c.type, c.description, c.link], ['−', 'access (write)', undefined, { id: `${id}#2`, ...grava }]);
  w.do({ op: 'undo-link', rel: c.link }).do({ op: 'unlink', rels: [{ id, ...lê }] });
  const [d] = w.changes();
  assert.deepEqual([d.type, d.description, d.link], ['access (read)', 'SQL', { id, ...lê }]);
});

test('uma relação usada como passo diz por que não sai', () => {
  const w = world([R], { views: [{ key: 'v', title: 'Compra', notation: 'c4', level: 'dynamic', steps: [{ rel: ID }] }] });
  assert.match(w.line([ID]).rels[0].locked, /a visão "Compra"/);
});

test('a lista de mudanças: de quem é cada ligação, e o que se desfaz', () => {
  const w = world([R, rel('crm', 'checkout', 'flow')]).do({ op: 'link', from: 'crm', to: 'pagamentos', type: 'serving' }).say(chat([rel('pagamentos', 'crm', 'triggering')]));
  w.do({ op: 'unlink', rels: [{ id: ID, ...R }] });
  const by = id => brief(w.changes().find(c => c.id === id));
  assert.deepEqual(by('crm-serving-pagamentos'), ['+', 'tela', rel('crm', 'pagamentos'), undefined]);
  assert.deepEqual(by('pagamentos-triggering-crm'), ['+', 'chat', undefined, undefined]);
  assert.deepEqual(by(ID), ['−', 'tela', { id: ID, ...R }, undefined]);
  // only the chat proposed it, and the screen took it out: it never gets to the plan, and is told all the same
  w.do({ op: 'unlink', rels: [rel('pagamentos', 'crm', 'triggering')] });
  const out = w.changes().find(c => c.type === 'triggering');
  assert.deepEqual([out.kind, out.name, out.ends, ...brief(out)], ['relationship', 'Pagamentos → CRM', ['pagamentos', 'crm'], '−', 'tela', rel('pagamentos', 'crm', 'triggering'), undefined]);
  w.do({ op: 'remove', id: 'crm' });
  assert.deepEqual(by('crm-flow-checkout'), ['−', 'tela', undefined, 'crm']);
  // proposed by both
  const both = world().do({ op: 'link', from: 'crm', to: 'pagamentos', type: 'serving' }).say(chat([rel('crm', 'pagamentos')]));
  assert.deepEqual(brief(both.changes()[0]), ['+', 'ambos', rel('crm', 'pagamentos'), undefined]);
});
