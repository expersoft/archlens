// What a write changes, object by object, checked before anybody writes: what a connector with a row for each object needs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareWrite } from '../scripts/lib/store/prepare.ts';
import { applyOps, contentVersion, manifestOf, relationshipsById } from '../scripts/lib/store/ops.ts';
import { objectVersionsOf } from '../scripts/lib/store/versions.ts';
import { memoryConnector } from './memory-connector.mjs';
import { sample } from './contract-suite.mjs';
import { randomOps, seeded } from './random-ops.mjs';

const withDocs = () => ({ ...sample(), docs: { loja: 'texto' } });
const el = (base, id) => base.raw.model.elements.find(e => e.id === id);
const at = base => ({ baseVersion: contentVersion(base) });

/** `changes` put over `base`, by somebody who knows nothing of the ops. */
function put(base, { changes, rounds }) {
  const { raw } = base;
  const maps = {
    element: new Map(raw.model.elements.map(e => [e.id, e])), relationship: relationshipsById(raw),
    view: new Map((raw.views ?? []).map(v => [v.key, v])), note: new Map(Object.entries(base.notes)), doc: new Map(Object.entries(base.docs ?? {})),
  };
  let manifest = manifestOf(raw);
  for (const c of changes) {
    if (c.kind === 'manifest') manifest = c.after;
    else if (c.op === 'delete') maps[c.kind].delete(c.id);
    else maps[c.kind].set(c.id, c.after);
  }
  return { raw: { ...manifest, model: { elements: [...maps.element.values()], relationships: [...maps.relationship.values()] }, views: [...maps.view.values()],
    changelog: [...(raw.changelog ?? []), ...rounds] }, notes: Object.fromEntries(maps.note), docs: Object.fromEntries(maps.doc) };
}

test('só o que mudou, com antes e depois', () => {
  const base = withDocs();
  const loja = el(base, 'loja');
  const w = prepareWrite(base, [{ op: 'upsertElement', element: { ...loja, name: 'Nova' } }, { op: 'upsertElement', element: structuredClone(el(base, 'loja.api')) }], at(base));
  assert.deepEqual(w.changes.map(c => [c.ref, c.op, c.before.name, c.after.name]), [['element:loja', 'update', loja.name, 'Nova']]);
  assert.equal(w.changes[0].version, objectVersionsOf(w.next, ['element:loja']).get('element:loja'));
  assert.equal(w.version, contentVersion(w.next));
  assert.equal(w.entry, null);
});

test('remover um elemento leva a documentação, que fica no antes', () => {
  const base = withDocs();
  const w = prepareWrite(base, [{ op: 'removeElement', id: 'loja' }], at(base));
  assert.deepEqual(w.changes.find(c => c.ref === 'doc:loja'), { ref: 'doc:loja', kind: 'doc', id: 'loja', op: 'delete', before: 'texto', after: null, version: null });
});

test('mexer numa relação não repete o elemento de origem em changes', () => {
  const base = withDocs();
  const w = prepareWrite(base, [{ op: 'upsertRelationship', relationship: { id: 'nova', from: 'loja', to: 'pagamentos', type: 'association' } }], at(base));
  assert.deepEqual(w.changes.map(c => [c.ref, c.op]), [['relationship:nova', 'insert']]);
});

test('uma rodada sai como foi escrita, e sozinha não muda objeto nenhum', () => {
  const base = withDocs();
  const entry = { ...base.raw.changelog[0], summary: 'outra' }; // the id is taken: it gets the next
  const w = prepareWrite(base, [{ op: 'appendHistory', entry }], at(base));
  assert.deepEqual(w.changes, []);
  assert.deepEqual(w.rounds.map(r => [r.id, r.summary]), [['2026-10-01-02', 'outra']]);
  assert.deepEqual(w.entry, w.rounds[0]);
});

test('uma base nova: tudo é criado', () => {
  const { raw } = sample();
  const w = prepareWrite(null, [{ op: 'setManifest', manifest: manifestOf(raw) }, ...raw.model.elements.map(element => ({ op: 'upsertElement', element }))], { baseVersion: null });
  assert.ok(w.changes.every(c => c.op === 'insert' && c.before === null));
  assert.equal(w.changes.length, raw.model.elements.length + 1);
});

test('pôr changes sobre a base dá o mesmo que as operações', () => {
  const random = seeded(7);
  for (let n = 0; n < 200; n++) {
    const base = withDocs();
    base.raw.model.relationships = [...relationshipsById(base.raw).values()]; // randomOps names them by id
    const w = prepareWrite(base, randomOps(base, random, 1 + Math.floor(random() * 12), n), at(base));
    const got = put(base, w);
    assert.equal(contentVersion(got), w.version, `sequência ${n}`);
    assert.deepEqual(got.docs, w.next.docs, `sequência ${n}`);
  }
});

test('recusa como os outros conectores: expect, baseVersion, check e operação ruim', async () => {
  const base = withDocs();
  const change = [{ op: 'upsertElement', element: { ...el(base, 'loja'), name: 'X' } }];
  const both = async (ops, opts) => {
    const mine = (() => { try { prepareWrite(base, ops, opts); } catch (e) { return e; } })();
    const theirs = await memoryConnector(base).apply(ops, opts).then(() => null, e => e);
    assert.ok(mine && theirs);
    assert.deepEqual([mine.code, mine.message, mine.conflicts, mine.now], [theirs.code, theirs.message, theirs.conflicts, theirs.now]);
    return mine;
  };
  assert.equal((await both(change, { expect: { 'element:loja': 'sha256:velha' } })).code, 'E_STORE_CONFLICT');
  assert.equal((await both(change, { baseVersion: 'sha256:velha' })).code, 'E_STORE_CONFLICT');
  assert.equal((await both(change, { ...at(base), check: () => [{ ref: 'note:notes', planned: null, current: null }] })).code, 'E_STORE_CONFLICT');
  assert.equal((await both([{ op: 'nada' }], at(base))).code, 'E_STORE_OP');
});

test('não muda a base recebida', () => {
  const base = withDocs();
  const before = structuredClone(base);
  prepareWrite(base, [{ op: 'removeElement', id: 'loja' }, { op: 'putNote', name: 'notes', text: 'x' }], at(base));
  assert.deepEqual(base, before);
  assert.equal(contentVersion(applyOps(base, [])), contentVersion(before));
});
