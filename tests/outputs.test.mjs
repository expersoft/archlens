// The `outputs` option of archlens.json: read, checked and kept by every connector, and never part of the content.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore, resolveBase } from '../scripts/lib/store/index.ts';
import { convertFolder } from '../scripts/lib/store/convert.ts';
import { apply, plan as planOf } from '../scripts/lib/api.ts';
import { renderViews } from '../scripts/lib/build.ts';
import { head, keptOutputs, outputStates, pageVersion, readOutputs, savedFiles } from '../scripts/lib/outputs.ts';
import { applyAndDocument, refreshDocument, writeNotes } from '../scripts/lib/apply-flow.ts';
import { memoryConnector } from './memory-connector.mjs';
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
const docAt = dir => join(dir, '..', 'ARCHITECTURE.md');
const htmlAt = dir => join(dir, 'diagrams', 'architecture.html');
/** A saved page of the base in `dir` as far as its mark goes; without `version`, one of before the mark. */
const putPage = (dir, revision, version) => {
  mkdirSync(join(dir, 'diagrams'), { recursive: true });
  writeFileSync(htmlAt(dir), `<!doctype html>\n<head>${version ? `<meta name="archlens-source" content="revision=${revision} version=${version}">` : ''}</head>`);
};
const finalPlan = async store => {
  const { plan } = await planOf(store, delta, { today: '2026-12-27' });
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

test('readOutputs: valor inválido é recusado, e a base continua legível', async () => {
  const dir = copy();
  for (const bad of ['document', ['pdf'], [1], {}, null]) {
    setOutputs(dir, bad);
    assert.throws(() => readOutputs(dir), { code: 'E_STORE_CONFIG' }, JSON.stringify(bad));
    assert.ok((await storeAt(dir).read()).raw.model.elements.length);
  }
  setOutputs(dir, ['pdf']);
  assert.throws(() => readOutputs(dir), /pdf/);
});

for (const ex of ['loja-online', 'loja-online-vault']) {
  test(`${ex}: a opção não faz parte do conteúdo, e gravar a preserva`, async () => {
    const dir = copy(ex);
    const store = storeAt(dir);
    const version = await store.version();
    const plan = await finalPlan(store);
    setOutputs(dir, ['document']);
    assert.equal(await store.version(), version);
    assert.equal((await store.read()).raw.outputs, undefined);
    assert.ok((await apply(store, plan)).entry);
    assert.deepEqual(manifest(dir).outputs, ['document']);
    assert.ok((await store.read()).raw.model.elements.some(e => e.id === 'zz-xisto'));
  });
}

test('gravar preserva a opção numa base json com layout, mesmo inválida', async () => {
  const dir = copy('loja-online', ['pdf']);
  const m = manifest(dir);
  writeFileSync(join(dir, 'archlens.json'), JSON.stringify({ ...m, layout: { model: 'model.json' } }));
  const store = storeAt(dir);
  await apply(store, await finalPlan(store));
  assert.deepEqual(manifest(dir).outputs, ['pdf']);
  assert.deepEqual(manifest(dir).layout, { model: 'model.json' });
});

test('convert json → markdown → json preserva a opção', async () => {
  const dir = copy('loja-online', ['diagrams']);
  for (const to of ['markdown', 'json']) {
    await convertFolder(resolveBase(dir), to, { force: true });
    assert.equal(storeAt(dir).kind, to);
    assert.deepEqual(manifest(dir).outputs, ['diagrams']);
  }
});

test('pageVersion: muda com o que o diagrama mostra, não com notas nem com a ordem', async () => {
  const { raw } = await storeAt(copy()).read();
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

test('savedFiles: só os que existem, com a revisão que o arquivo diz', () => {
  const dir = copy();
  const store = storeAt(dir);
  putPage(dir, 7, 'sha256:x');
  assert.deepEqual(savedFiles(store), [{ output: 'document', path: store.locator.docPath, revision: 1 }, { output: 'diagrams', path: htmlAt(dir), revision: 7 }]);
  putPage(dir);
  assert.equal(savedFiles(store)[1].revision, null);
  rmSync(htmlAt(dir));
  writeFileSync(docAt(dir), '# Documento de outra origem\n');
  assert.deepEqual(savedFiles(store), []);
});

test('savedFiles lê só o começo de um arquivo grande', () => {
  const dir = copy();
  appendFileSync(docAt(dir), 'x'.repeat(50 * 1024 * 1024));
  assert.equal(savedFiles(storeAt(dir)).find(f => f.output === 'document').revision, 1);
  assert.equal(head(docAt(dir)).length <= 65536, true);
  assert.equal(head(docAt(dir), 3), '---');
});

test('outputStates: o documento pelo texto, os diagramas pela marca', async () => {
  const dir = copy('loja-online-vault', ['diagrams']);
  const store = storeAt(dir);
  const state = async output => outputStates(store, await store.read()).find(s => s.output === output);
  putPage(dir, 1, pageVersion(await store.read()));
  assert.deepEqual(await state('diagrams'), { output: 'diagrams', path: htmlAt(dir), revision: 1, kept: true, missing: false, current: true });
  assert.deepEqual(await state('document'), { output: 'document', path: store.locator.docPath, revision: 1, kept: false, missing: false, current: true });
  // a note: only the document shows it
  mkdirSync(join(dir, 'notes'), { recursive: true });
  writeFileSync(join(dir, 'notes', 'overview.md'), 'Outro texto.\n');
  assert.equal((await state('diagrams')).current, true);
  assert.equal((await state('document')).current, false);
  // the documentation of a node, edited in its page: the revision stays, the mark does not
  appendFileSync(join(dir, 'application-component', 'loja.pedidos.md'), '\nTexto à mão.\n');
  assert.equal((await state('diagrams')).current, false);
  putPage(dir);
  assert.equal((await state('diagrams')).current, false);
  rmSync(htmlAt(dir));
  assert.deepEqual(await state('diagrams'), { output: 'diagrams', path: htmlAt(dir), revision: null, kept: true, missing: true, current: false });
  setOutputs(dir, []);
  rmSync(docAt(dir));
  assert.deepEqual(outputStates(store, await store.read()), []);
});

test('savedFiles: um arquivo que não dá para ler não derruba quem pergunta', { skip: process.platform !== 'linux' }, async () => {
  const dir = copy();
  const unreadable = '/proc/self/mem'; // a regular file whose read fails, for root too
  assert.throws(() => readFileSync(unreadable));
  for (const path of [docAt(dir), htmlAt(dir)]) { rmSync(path); symlinkSync(unreadable, path); }
  assert.deepEqual(savedFiles(storeAt(dir)).map(f => [f.output, f.revision]), [['diagrams', null]]); // the document cannot be told as ours
  assert.deepEqual(outputStates(storeAt(dir), await storeAt(dir).read()).map(s => s.current), [false]);
});

test('outputStates: a página com só parte das visões salvas não está em dia', async () => {
  const dir = copy();
  const base = await storeAt(dir).read();
  const current = async specs => {
    writeFileSync(htmlAt(dir), (await renderViews(base.raw, specs, { docs: base.docs })).html);
    return outputStates(storeAt(dir), base).find(s => s.output === 'diagrams');
  };
  const few = { ...base.raw, views: base.raw.views.slice(0, 2) };
  base.raw = few;
  assert.equal((await current(few.views)).current, true);
  const partial = await current(few.views.slice(0, 1));
  assert.equal(partial.current, false);
  assert.notEqual(partial.revision, null, 'a revisão continua dita');
  // a view that fails to draw is not a choice: rebuilding would give the same page
  assert.equal((await current([few.views[0], { ...few.views[1], scope: 'nao-existe', level: 'container' }])).current, true);
});

test('base sem pasta: nada a manter, nada salvo, e o documento é recusado', async () => {
  const kept = storeAt(copy('loja-online', ['document']));
  const store = { ...memoryConnector(await kept.read()), locator: { kind: 'database', path: 'principal/x' } };
  assert.deepEqual([keptOutputs(store), savedFiles(store)], [[], []]);
  await assert.rejects(refreshDocument(store), { code: 'E_STORE_UNSUPPORTED', message: /não gera arquivos/ });
  const r = await applyAndDocument(store, await finalPlan(store));
  assert.deepEqual([r.doc, r.outputs, r.docError, r.entry.summary], [null, [], undefined, 'xisto']);
  assert.deepEqual(await writeNotes(store, { notes: 'x' }), { doc: null });
  assert.deepEqual(keptOutputs(kept), ['document']);
});
