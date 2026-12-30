import test from 'node:test';
import assert from 'node:assert/strict';
import { modelOf } from './base-jobs.ts';
import { proposed, reach, sceneOf, shapeOf } from './plan/reach.ts';

const el = (id, more = {}) => ({ id, name: id.toUpperCase(), type: 'application-component', ...more });
const raw = {
  archlens: '2.0', name: 'T', views: [], model: {
    elements: [el('u', { type: 'grouping', name: 'Vendas' }), el('loja', { group: 'u', c4: { kind: 'softwareSystem' }, name: 'Loja' }),
      el('loja.api', { parent: 'loja', c4: { kind: 'container' } }), el('loja.api.x', { parent: 'loja.api', c4: { kind: 'component' } }),
      el('crm', { c4: { kind: 'softwareSystem' }, name: 'CRM', aliases: ['Relacionamento'], description: 'antiga' })],
    relationships: [{ id: 'r1', from: 'crm', to: 'loja', type: 'serving' }],
  },
};
const base = shapeOf(modelOf(raw));
const chat = (elements = [], extra = {}) => ({ 'archlens-delta': '1.0', model: { elements, relationships: [] }, ...extra });
const rel = (from, to) => ({ from, to, type: 'flow' });
const run = (delta, edits, kept = [], refused = []) => reach(base, delta, edits, kept, new Set(refused));
const ids = s => [...s].sort();

test('subtree: um sistema leva os de dentro, os que o chat propõe e os criados na tela; uma unidade, só ela', () => {
  const delta = chat([{ id: 'loja', children: [{ id: 'fila', name: 'Fila', type: 'application-component' }] }, el('outro', { parent: 'fila' })]);
  const scene = sceneOf(base, delta, { novo: { name: 'Novo', create: { type: 'application-component', parent: 'loja.api' } } });
  assert.deepEqual(ids(scene.subtree('loja')), ['fila', 'loja', 'loja.api', 'loja.api.x', 'novo', 'outro']);
  assert.deepEqual(ids(scene.subtree('u')), ['u']);
});

test('subtree: segue a mudança de lugar que o chat propõe, e um ciclo de pais não trava', () => {
  assert.deepEqual(ids(sceneOf(base, chat([{ id: 'loja.api', parent: 'crm' }]), {}).subtree('loja')), ['loja']);
  const loop = sceneOf(base, chat([el('a', { parent: 'b' }), el('b', { parent: 'a' })]), {});
  assert.deepEqual(ids(loop.subtree('a')), ['a', 'b']);
});

test('conflito de nome, descrição e ciclo de vida: pelo elemento ou pela operação, e não quando é o que a base já diz', () => {
  const edits = { crm: { name: 'Meu', description: 'minha', status: 'planned' } };
  const delta = chat([{ id: 'crm', name: 'CRM', description: 'do chat' }], { ops: [{ op: 'status', id: 'crm', status: 'retired' }] });
  assert.deepEqual(run(delta, edits).conflicts, [
    { id: 'crm', field: 'description', mine: 'minha', theirs: 'do chat' }, { id: 'crm', field: 'status', mine: 'planned', theirs: 'retired' }]);
  const renames = chat([], { ops: [{ op: 'rename', id: 'Relacionamento', name: 'Deles' }] });
  assert.deepEqual(run(renames, edits).conflicts, [{ id: 'crm', field: 'name', mine: 'Meu', theirs: 'Deles' }]);
  assert.deepEqual(run(renames, edits, [{ id: 'crm', field: 'name', value: 'Deles' }]).conflicts, []);
  assert.equal(run(renames, edits, [{ id: 'crm', field: 'name', value: 'Outro' }]).conflicts.length, 1);
  assert.deepEqual(run(renames, { crm: { name: 'Deles' } }).conflicts, []);
});

test('a tela excluiu e o chat mexe dentro: um conflito só, com o que ele quer fazer', () => {
  const delta = chat([el('fila', { parent: 'loja', name: 'Fila' }), { id: 'loja.api', description: 'nova', properties: { a: '1' } }]);
  delta.model.relationships.push(rel('crm', 'loja'));
  const edits = { loja: { remove: true }, 'loja.api': { properties: { a: '2' } } };
  const { conflicts, composition } = run(delta, edits);
  assert.deepEqual(conflicts, [{ kind: 'removed-here', id: 'loja', field: 'remove', touches: [
    { id: 'fila', name: 'Fila', what: 'create' }, { id: 'loja.api', name: 'LOJA.API', what: 'change' }, { id: 'crm', name: 'CRM → Loja', what: 'link' }] }]);
  assert.deepEqual(composition.removed.map(r => [r.root, ids(r.ids)]), [['loja', ['fila', 'loja', 'loja.api', 'loja.api.x']]]);
  const value = proposed(sceneOf(base, delta, edits), delta, composition.removed[0].ids).digests;
  assert.deepEqual(run(delta, edits, [{ id: 'loja', field: 'remove', value }]).conflicts, []);
  delta.model.elements[1].description = 'outra';
  assert.deepEqual(run(delta, edits, [{ id: 'loja', field: 'remove', value }]).conflicts[0].touches.map(t => t.id), ['loja.api'], 'só o que mudou');
  delta.model.elements.pop();
  assert.deepEqual(run(delta, edits, [{ id: 'loja', field: 'remove', value }]).conflicts, [], 'retirar uma proposta não reabre');
});

test('a tela excluiu e o chat só cita, ou exclui também: sem conflito', () => {
  assert.deepEqual(run(chat([{ id: 'loja', name: 'Loja', children: [] }]), { loja: { remove: true } }).conflicts, []);
  const both = run(chat([], { ops: [{ op: 'remove', id: 'loja' }] }), { loja: { remove: true } });
  assert.deepEqual(both.conflicts, []);
  assert.deepEqual(both.composition.removed.map(r => r.root), ['loja']);
  const inside = run(chat([], { ops: [{ op: 'remove', id: 'loja' }] }), { 'loja.api': { remove: true } });
  assert.deepEqual([inside.conflicts, inside.composition.removed], [[], []], 'a do chat já o leva');
});

test('o chat exclui o que a tela editou ou onde criou: conflito no que ele exclui', () => {
  const delta = chat([], { ops: [{ op: 'remove', id: 'loja' }] });
  const edits = { 'loja.api': { name: 'API' }, novo: { name: 'Novo', create: { type: 'application-component', parent: 'loja' } }, crm: { name: 'X' } };
  const { conflicts, composition } = run(delta, edits);
  assert.deepEqual(conflicts, [{ kind: 'removed-there', id: 'loja', field: 'remove-chat', touches: [
    { id: 'loja.api', name: 'API', what: 'change' }, { id: 'novo', name: 'Novo', what: 'create' }] }]);
  assert.deepEqual(ids(composition.skip), ['loja.api', 'novo']);
  const mine = run(delta, edits, [{ id: 'loja', field: 'remove-chat', value: true }]);
  assert.deepEqual([mine.conflicts, ids(mine.composition.overruled), ids(mine.composition.skip)], [[], ['loja'], []]);
  const no = run(delta, edits, [], ['loja']);
  assert.deepEqual([no.conflicts, ids(no.composition.skip)], [[], []], 'respondida com não');
  assert.deepEqual(ids(run(delta, {}, [{ id: 'loja', field: 'remove-chat', value: true }]).composition.overruled), [], 'sem edições, nada a segurar');
});

test('exclusões da tela uma dentro da outra: só a de fora', () => {
  assert.deepEqual(run(null, { 'loja.api': { remove: true }, loja: { remove: true } }).composition.removed.map(r => r.root), ['loja']);
  assert.deepEqual(run(null, { sumiu: { remove: true } }).composition.removed, []);
});

test('nome ou identificador que passou a ser de outro, e lugar que sumiu', () => {
  const novo = (name, more = {}) => ({ name, create: { type: 'application-component', ...more } });
  const edits = { a: novo('Relacionamento'), 'a.x': novo('X', { parent: 'a' }), crm: novo('CRM novo'), b: novo('B', { parent: 'foi-se' }), c: novo('C', { group: 'foi-se' }) };
  const { conflicts, composition } = run(null, edits);
  assert.deepEqual(conflicts, [
    { kind: 'taken', id: 'a', field: 'create', name: 'Relacionamento', by: { id: 'crm', name: 'CRM' }, sameId: false },
    { kind: 'taken', id: 'crm', field: 'create', name: 'CRM novo', by: { id: 'crm', name: 'CRM' }, sameId: true },
    { kind: 'orphan', id: 'b', field: 'create', name: 'B', missing: 'foi-se' }]);
  assert.deepEqual(ids(composition.skip), ['a', 'a.x', 'b', 'crm']);
  const given = run(chat([el('z', { aliases: ['Relacionado'], name: 'Zeta' })]), { d: novo('relacionado') });
  assert.deepEqual(given.conflicts.map(c => c.by), [{ id: 'z', name: 'Zeta' }], 'um apelido que o chat propõe também o tomaria');
  assert.deepEqual(run(null, { a: novo('Relacionamento'), crm: { remove: true } }).conflicts, [], 'o dono do apelido sai');
});
