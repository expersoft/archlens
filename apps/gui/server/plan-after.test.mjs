import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBaseRegistry } from './bases.ts';
import { newDraft } from './plan/draft.ts';
import { afterDraft, answerOf } from './plan/after.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const delta = (more, elements = []) => ({ 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'teste' }, model: { elements, relationships: [] }, ...more });
const NEW = delta({}, [{ id: 'sistema-novo', name: 'Sistema Novo Zeta', type: 'application-component', c4: { kind: 'softwareSystem' } }]);
const drop = id => delta({ ops: [{ op: 'remove', id }] });

async function withBase(fn) {
  const dir = join(mkdtempSync(join(tmpdir(), 'archlens-after-')), 'arch');
  cpSync(join(root, 'examples/loja-online/architecture'), dir, { recursive: true });
  const reg = createBaseRegistry({ port: 1, bases: [{ id: 'loja-online', path: dir }] }, { checkMs: 100000 });
  await reg.ready;
  try { await fn(reg.get('loja-online')); } finally { await reg.close(); }
}
/** A draft of `d` planned, with "yes" to every question. */
async function planned(ctx, d) {
  const { draft } = await ctx.run('replan', { draft: { ...newDraft(ctx), delta: d } });
  const plan = { ...draft.plan, items: draft.plan.items.map(i => (i.resolution === null ? { ...i, resolution: 'yes' } : i)) };
  return (await ctx.run('replan', { draft: { ...draft, plan } })).draft;
}

test('um rascunho sem mudanças não tem depois', () => withBase(async ctx => {
  assert.equal(await afterDraft(ctx, newDraft(ctx)), null);
}));

test('um delta ainda sem plano já aparece, e a base fica como está', () => withBase(async ctx => {
  const draft = { ...newDraft(ctx), delta: NEW };
  const a = await afterDraft(ctx, draft);
  assert.ok(a.ctx.model.elements.has('sistema-novo'));
  assert.ok(!ctx.model.elements.has('sistema-novo'));
  assert.equal(draft.plan, null);
  assert.notEqual(a.ctx.version, ctx.version);
  assert.equal(a.ctx.kind(a.ctx.model.elements.get('sistema-novo')), 'softwareSystem');
}));

test('o que o rascunho remove some, com o que estava dentro e as relações', () => withBase(async ctx => {
  const d = await afterDraft(ctx, await planned(ctx, drop('loja.pedidos')));
  const ids = [...d.ctx.model.elements.keys()];
  assert.ok(ctx.model.elements.has('loja.pedidos.checkout'));
  assert.deepEqual(ids.filter(id => id === 'loja.pedidos' || id.startsWith('loja.pedidos.')), []);
  assert.ok(ids.includes('loja.catalogo'));
  assert.ok(d.ctx.model.relationships.length < ctx.model.relationships.length);
  assert.ok(d.ctx.model.relationships.every(r => d.ctx.model.elements.has(r.from) && d.ctx.model.elements.has(r.to)));
  assert.ok(!JSON.stringify(d.ctx.raw.model).includes('"id":"loja.pedidos"'));
  assert.equal(d.preview.changes.get('loja.pedidos').kind, 'removed');
}));

test('remover um agrupamento tira a unidade dos membros', () => withBase(async ctx => {
  const member = [...ctx.model.elements.values()].find(e => e.group && e.type !== 'grouping');
  const d = await afterDraft(ctx, await planned(ctx, drop(member.group)));
  assert.ok(!d.ctx.model.elements.has(member.group));
  assert.ok(!d.ctx.model.elements.get(member.id).group);
}));

test('só edições da tela, sem delta nem plano', () => withBase(async ctx => {
  const e = await afterDraft(ctx, { ...newDraft(ctx), edits: { 'loja.pedidos': { properties: { dono: 'time-x' } } } });
  assert.equal(e.ctx.model.elements.get('loja.pedidos').properties.dono, 'time-x');
}));

test('um plano bloqueado diz por quê', () => withBase(async ctx => {
  const broken = delta({ model: { elements: [], relationships: [{ from: 'loja', to: 'nao-existe', type: 'serving' }] } });
  await assert.rejects(afterDraft(ctx, { ...newDraft(ctx), delta: broken }), { code: 'E_PREVIEW_BLOCKED' });
}));

test('a documentação é a do rascunho, a da base ou nenhuma', () => withBase(async ctx => {
  const base = { ...ctx, readDoc: async id => `base:${id}` };
  const draft = { ...newDraft(ctx), delta: NEW, plan: { delta: { ...NEW, docs: [{ id: 'loja', text: 'texto novo' }] }, items: [] } };
  const run = (job, input) => ctx.run(job, job === 'preview' ? { draft: { ...input.draft, plan: null } } : input);
  const a = await afterDraft({ ...base, run }, draft);
  assert.equal(await a.ctx.readDoc('loja'), 'texto novo');
  assert.equal(await a.ctx.readDoc('loja.pedidos'), 'base:loja.pedidos');
  assert.equal(await a.ctx.readDoc('sistema-novo'), null);
}));

test('a resposta de uma visão conta o que ainda não foi aplicado', () => withBase(async ctx => {
  const spec = { key: 'x', notation: 'c4', level: 'landscape' };
  const a = answerOf(await afterDraft(ctx, { ...newDraft(ctx), delta: NEW }), spec);
  assert.ok(a.pending > 0);
  assert.match(a.markdown, /Sistema Novo Zeta/);
  const b = answerOf({ ctx }, spec);
  assert.equal(b.pending, 0);
  assert.ok(b.answer.sections.length > 0);
}));
