import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, globSync, mkdtempSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBaseRegistry } from './bases.ts';
import { newDraft } from './plan/draft.ts';
import { createOpenedDrafts } from './plan/opened.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const ID = 'loja';
const delta = (name) => ({ 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'teste' }, model: { elements: [{ id: 'novo', name, type: 'application-component' }], relationships: [] } });

/** `fn(opened, ran, ctx, reg)`; `ran(job)`: how many times it went to the worker. */
async function withDrafts(fn, max, example = 'loja-online') {
  const dir = join(mkdtempSync(join(tmpdir(), 'archlens-opened-')), 'arch');
  cpSync(join(root, 'examples', example, 'architecture'), dir, { recursive: true });
  const reg = createBaseRegistry({ port: 1, bases: [{ id: ID, path: dir }] }, { checkMs: 100000 });
  await reg.ready;
  const jobs = [];
  const run = (id, job, input) => { jobs.push(job); return reg.run(id, job, input); };
  try { await fn(createOpenedDrafts({ context: reg.context, run }, max), job => jobs.filter(j => j === job).length, reg.get(ID), reg, dir); } finally { await reg.close(); }
}
const draftOf = (ctx, name, more = {}) => ({ ...newDraft(ctx), delta: delta(name), ...more });

test('o mesmo rascunho não é replanejado nem a prévia dele refeita', () => withDrafts(async (opened, ran, ctx) => {
  const a = await opened.open(ID, { draft: draftOf(ctx, 'A') });
  const b = await opened.open(ID, { draft: draftOf(ctx, 'A') });
  assert.equal((await a.preview()).preview.changes.get('novo').kind, 'added');
  assert.equal(await b.preview(), await a.preview());
  assert.deepEqual([ran('open'), ran('preview')], [1, 1]);
}));

test('pedidos simultâneos dividem o cálculo', () => withDrafts(async (opened, ran, ctx) => {
  await Promise.all([1, 2, 3].map(async () => (await opened.open(ID, { draft: draftOf(ctx, 'A') })).preview()));
  assert.deepEqual([ran('open'), ran('preview')], [1, 1]);
}));

test('outro conteúdo é outro cálculo; voltar ao anterior dá o anterior', () => withDrafts(async (opened, ran, ctx) => {
  const names = [];
  for (const n of ['A', 'B', 'A']) names.push((await opened.open(ID, { draft: draftOf(ctx, n) })).draft.delta.model.elements[0].name);
  assert.deepEqual(names, ['A', 'B', 'A']);
  assert.equal(ran('open'), 2);
}));

test('rascunhos que só diferem no repositório ou no uso de tokens não se misturam', () => withDrafts(async (opened, _ran, ctx) => {
  const repo = { url: 'https://exemplo.com/a.git', commit: 'a'.repeat(40) };
  const a = await opened.open(ID, { draft: draftOf(ctx, 'A', { repo, usage: { tokens: 7 } }) });
  const b = await opened.open(ID, { draft: draftOf(ctx, 'A', { usage: { tokens: 9 } }) });
  assert.equal(a.draft.repo.url, repo.url);
  assert.equal(b.draft.repo, null);
  assert.deepEqual([a.draft.usage.tokens, b.draft.usage.tokens], [7, 9]);
}));

test('base regravada refaz', () => withDrafts(async (opened, ran, ctx, reg) => {
  const draft = draftOf(ctx, 'A');
  const { draft: planned } = await opened.open(ID, { draft });
  const { draftOpsHash } = await import('./plan/draft.ts');
  const { out } = await reg.write(ID, 'apply', { draft: planned, confirm: draftOpsHash(planned) });
  assert.ok(out.round.entry);
  const again = await opened.open(ID, { draft });
  assert.equal(ran('open'), 2);
  assert.notEqual(again.ctx.version, ctx.version);
  assert.ok(again.ctx.model.elements.has('novo'));
}));

test('só a documentação mudou por fora: refaz sobre o texto novo', () => withDrafts(async (opened, ran, ctx, reg, dir) => {
  const draft = { ...newDraft(ctx), edits: { gateway: { doc: 'Texto do rascunho' } } };
  const docOf = async () => JSON.stringify((await opened.open(ID, { draft })).draft.plan);
  const before = await docOf();
  const page = globSync('**/gateway.md', { cwd: dir })[0];
  appendFileSync(join(dir, page), '\n\nEscrito por um colega.\n');
  await reg.refresh();
  assert.equal(reg.get(ID).version, ctx.version);
  assert.notEqual(await docOf(), before);
  assert.equal(ran('open'), 2);
}, undefined, 'loja-online-vault'));

test('uma falha não fica guardada', () => withDrafts(async (opened, ran) => {
  for (const _ of [1, 2]) await assert.rejects(opened.open(ID, { draft: { 'archlens-draft': '9' } }), { code: 'E_GUI_DRAFT' });
  assert.equal(ran('open'), 2);
}));

test('rascunho sem mudanças abre, e não tem prévia', () => withDrafts(async (opened, _ran) => {
  const o = await opened.open(ID, {});
  assert.equal(o.changed, false);
  await assert.rejects(o.preview(), { code: 'E_GUI_PREVIEW' });
}));

test('a entrada menos usada sai', () => withDrafts(async (opened, ran, ctx) => {
  for (const n of ['A', 'B', 'A', 'C', 'A', 'B']) await opened.open(ID, { draft: draftOf(ctx, n) });
  assert.equal(ran('open'), 4); // A, B, C, and B again, which C put out
}, 2));

test('a base que saiu da memória é esquecida; o rascunho feito antes continua valendo', () => withDrafts(async (opened, ran, ctx) => {
  const a = await opened.open(ID, { draft: draftOf(ctx, 'A') });
  opened.forget('outra');
  assert.equal(await opened.open(ID, { draft: draftOf(ctx, 'A') }), a);
  opened.forget(ID);
  const again = await opened.open(ID, { draft: a.draft });
  assert.equal(ran('open'), 2);
  assert.equal(again.warning, undefined);
  assert.deepEqual(again.draft.delta, a.draft.delta);
}));

test('a base sai da memória com um rascunho aberto: a edição seguinte vale sobre ele, sem aviso', async () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'archlens-opened-')), 'arch');
  cpSync(join(root, 'examples/loja-online/architecture'), dir, { recursive: true });
  const reg = createBaseRegistry({ port: 1, bases: [{ id: ID, path: dir }] }, { parkMs: 100 });
  try {
    await reg.ready;
    const { out } = await reg.run(ID, 'open', { draft: draftOf(reg.get(ID), 'A') });
    await new Promise(done => { const hold = setInterval(() => {}, 1000); reg.onPark(() => { clearInterval(hold); done(); }); }); // its own timer does not hold the process
    const next = (await reg.run(ID, 'edit', { draft: out.draft, edit: { op: 'rename', id: 'loja', name: 'Outro nome' } })).out.draft;
    assert.equal(next.edits.loja.name, 'Outro nome');
    assert.equal(next.base.version, out.draft.base.version);
    assert.equal((await reg.run(ID, 'open', { draft: next })).out.warning, undefined);
  } finally { await reg.close(); }
});
