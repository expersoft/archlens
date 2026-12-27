// The `outputs` option of archlens.json: read, checked and kept by every connector, and never part of the content.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore, resolveBase } from '../scripts/lib/store/index.ts';
import { convertFolder } from '../scripts/lib/store/convert.ts';
import { apply, plan as planOf } from '../scripts/lib/api.ts';
import { pageVersion, readOutputs } from '../scripts/lib/outputs.ts';
import { setOutputs } from './helpers.mjs';

const EXAMPLES = fileURLToPath(new URL('../examples/', import.meta.url));
const copy = (ex = 'loja-online', outputs) => {
  const top = mkdtempSync(join(tmpdir(), 'archlens-outputs-'));
  cpSync(join(EXAMPLES, ex), top, { recursive: true });
  const dir = join(top, 'architecture');
  setOutputs(dir, outputs);
  return dir;
};
const storeAt = dir => openStore(resolveBase(dir));
const manifest = dir => JSON.parse(readFileSync(join(dir, 'archlens.json'), 'utf8'));
const delta = { 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'r', date: '2026-12-27' }, summary: 'xisto',
  model: { elements: [{ id: 'zz-xisto', type: 'node', name: 'Xisto Quartzo' }] } };
const finalPlan = store => {
  const { plan } = planOf(store, delta, { today: '2026-12-27' });
  assert.equal(plan.state, 'final');
  return plan;
};

test('readOutputs: ausente, vazio, repetido e fora de ordem', () => {
  const dir = copy();
  assert.deepEqual(readOutputs(dir), []);
  for (const [given, want] of [[[], []], [['diagrams', 'document', 'document'], ['document', 'diagrams']], [['diagrams'], ['diagrams']]]) {
    setOutputs(dir, given);
    assert.deepEqual(readOutputs(dir), want);
  }
  assert.deepEqual(readOutputs(join(dir, 'nao-existe')), []);
});

test('readOutputs: valor inválido é recusado, e a base continua legível', () => {
  const dir = copy();
  for (const bad of ['document', ['pdf'], [1], {}, null]) {
    setOutputs(dir, bad);
    assert.throws(() => readOutputs(dir), { code: 'E_STORE_CONFIG' }, JSON.stringify(bad));
    assert.ok(storeAt(dir).read().raw.model.elements.length);
  }
  setOutputs(dir, ['pdf']);
  assert.throws(() => readOutputs(dir), /pdf/);
});

for (const ex of ['loja-online', 'loja-online-vault']) {
  test(`${ex}: a opção não faz parte do conteúdo, e gravar a preserva`, () => {
    const dir = copy(ex);
    const store = storeAt(dir);
    const version = store.version();
    const plan = finalPlan(store);
    setOutputs(dir, ['document']);
    assert.equal(store.version(), version);
    assert.equal(store.read().raw.outputs, undefined);
    assert.ok(apply(store, plan).entry);
    assert.deepEqual(manifest(dir).outputs, ['document']);
    assert.ok(store.read().raw.model.elements.some(e => e.id === 'zz-xisto'));
  });
}

test('gravar preserva a opção numa base json com layout, mesmo inválida', () => {
  const dir = copy('loja-online', ['pdf']);
  const m = manifest(dir);
  writeFileSync(join(dir, 'archlens.json'), JSON.stringify({ ...m, layout: { model: 'model.json' } }));
  const store = storeAt(dir);
  apply(store, finalPlan(store));
  assert.deepEqual(manifest(dir).outputs, ['pdf']);
  assert.deepEqual(manifest(dir).layout, { model: 'model.json' });
});

test('convert json → markdown → json preserva a opção', () => {
  const dir = copy('loja-online', ['diagrams']);
  for (const to of ['markdown', 'json']) {
    convertFolder(resolveBase(dir), to, { force: true });
    assert.equal(storeAt(dir).kind, to);
    assert.deepEqual(manifest(dir).outputs, ['diagrams']);
  }
});

test('pageVersion: muda com o que o diagrama mostra, não com notas nem com a ordem', () => {
  const { raw } = storeAt(copy()).read();
  const v = pageVersion({ raw });
  assert.match(v, /^sha256:[0-9a-f]{64}$/);
  const changed = fn => { const r = structuredClone(raw); fn(r); return pageVersion({ raw: r }); };
  assert.notEqual(changed(r => { r.model.elements[0].name += ' x'; }), v);
  assert.notEqual(changed(r => { r.views[0].title = 'outra'; }), v);
  assert.notEqual(changed(r => { r.changelog.push({ id: 'z', date: '2026-12-27', summary: 's' }); }), v);
  assert.notEqual(pageVersion({ raw, docs: { loja: 'texto' } }), v);
  assert.equal(changed(r => { r.model.elements.reverse(); }), v);
  assert.equal(pageVersion({ raw, docs: {} }), v);
  assert.equal(pageVersion({ raw, notes: { overview: 'x' } }), v);
});
