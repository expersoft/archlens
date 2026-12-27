import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBaseRegistry } from './bases.ts';
import { newDraft, checkDraft as check, replanDraft as replan, draftOpsHash, cleanRepoUrl, DRAFT_VERSION, DRAFT_MAX_BYTES } from './plan/draft.ts';
import { applyEdit } from './plan/edits.ts';
import { openQuestions } from '../../../scripts/lib/merge.ts';

// Over the base as it is now, as the routes call them.
const checkDraft = (obj, ctx) => check(obj, ctx, ctx.store.read());
const replanDraft = (ctx, draft) => replan(ctx, draft, ctx.store.read());

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

function withBase(fn) {
  const dir = join(mkdtempSync(join(tmpdir(), 'archlens-draft-')), 'arch');
  cpSync(join(root, 'examples/loja-online/architecture'), dir, { recursive: true });
  const reg = createBaseRegistry({ port: 1, bases: [{ id: 'loja-online', path: dir }] }, { pollMs: 100000 });
  try { return fn(reg.get('loja-online')); } finally { reg.close(); }
}

// "Cliente" exists as business-actor: a new id with the same name is a possible duplicate.
const dupDelta = {
  'archlens-delta': '1.0',
  source: { kind: 'prompt', ref: 'teste' },
  model: { elements: [{ id: 'cliente-novo', name: 'Cliente', type: 'business-actor' }], relationships: [] },
};
const rejects = (fn, re) => assert.throws(fn, e => e.code === 'E_GUI_DRAFT' && re.test(e.message));

test('newDraft traz a base e a versão do formato', () => withBase(ctx => {
  const d = newDraft(ctx);
  assert.equal(d['archlens-draft'], DRAFT_VERSION);
  assert.deepEqual(d.base, { id: 'loja-online', version: ctx.version });
  assert.equal(d.delta, null);
  assert.equal(d.plan, null);
  assert.equal(d.note, '');
  assert.equal(d.repo, null);
  assert.match(d.archlens, /^\d+\.\d+\.\d+/);
  assert.deepEqual(checkDraft(JSON.parse(JSON.stringify(d)), ctx), d);
}));

test('checkDraft recusa outra base', () => withBase(ctx => {
  const d = { ...newDraft(ctx), base: { id: 'outra', version: 'x' } };
  rejects(() => checkDraft(d, ctx), /este rascunho é da base "outra"/);
}));

test('checkDraft recusa versão desconhecida, campos a mais e tamanho acima do limite', () => withBase(ctx => {
  const d = newDraft(ctx);
  rejects(() => checkDraft({ ...d, 'archlens-draft': '9.9' }, ctx), /versão/);
  rejects(() => checkDraft({ ...d, extra: 1 }, ctx), /extra/);
  rejects(() => checkDraft(null, ctx), /rascunho/);
  rejects(() => checkDraft({ ...d, note: 'x'.repeat(DRAFT_MAX_BYTES) }, ctx), /grande/);
}));

test('checkDraft mede o teto sem o plano (ele é refeito)', () => withBase(ctx => {
  const { draft } = replanDraft(ctx, { ...newDraft(ctx), delta: dupDelta });
  const big = { ...draft, plan: { ...draft.plan, items: [...draft.plan.items, { key: 'x', class: 'info', text: 'x'.repeat(DRAFT_MAX_BYTES) }] } };
  assert.doesNotThrow(() => checkDraft(JSON.parse(JSON.stringify(big)), ctx));
  rejects(() => checkDraft({ ...draft, note: 'x'.repeat(DRAFT_MAX_BYTES) }, ctx), /grande/);
}));

test('checkDraft recusa repo com credencial na URL; cleanRepoUrl também', () => withBase(ctx => {
  const d = { ...newDraft(ctx), repo: { url: 'https://x:y@h/r.git', commit: 'abc' } };
  rejects(() => checkDraft(d, ctx), /credencial/);
  rejects(() => cleanRepoUrl('https://x:y@h/r.git'), /credencial/);
  rejects(() => cleanRepoUrl('https://token@h/r.git'), /credencial/);
  rejects(() => cleanRepoUrl(' https://x:y@h/r.git'), /credencial/);
  rejects(() => cleanRepoUrl('http://token@h/r.git'), /credencial/);
  rejects(() => cleanRepoUrl('ssh://user:pass@h/r.git'), /credencial/);
  assert.equal(cleanRepoUrl('ssh://git@github.com/o/r.git'), 'ssh://git@github.com/o/r.git');
  assert.equal(cleanRepoUrl('  https://h/r.git '), 'https://h/r.git');
  assert.equal(cleanRepoUrl('https://h/r.git'), 'https://h/r.git');
  assert.equal(cleanRepoUrl('git@github.com:o/r.git'), 'git@github.com:o/r.git');
  const ok = { ...newDraft(ctx), repo: { url: 'https://h/r.git', ref: 'main', commit: 'abc' } };
  assert.deepEqual(checkDraft(ok, ctx).repo, ok.repo);
}));

test('checkDraft recusa delta inválido e plano sem delta', () => withBase(ctx => {
  rejects(() => checkDraft({ ...newDraft(ctx), delta: { elements: [] } }, ctx), /delta/);
  rejects(() => checkDraft({ ...newDraft(ctx), plan: { 'archlens-plan': '1.0', items: [] } }, ctx), /plano/);
}));

test('replanDraft reaproveita as respostas', () => withBase(ctx => {
  const base = { ...newDraft(ctx), delta: dupDelta };
  const { draft: open } = replanDraft(ctx, base);
  assert.equal(open.plan.state, 'open');
  const dup = open.plan.items.find(i => i.class === 'possible-duplicate');
  assert.ok(dup, 'o delta gera uma possível duplicata');
  dup.resolution = 'same';
  const { draft, warning } = replanDraft(ctx, open);
  assert.equal(warning, undefined);
  assert.equal(draft.plan.state, 'final');
  assert.equal(draft.plan.items.find(i => i.key === dup.key).resolution, 'same');
}));

test('replanDraft avisa quando a base mudou', () => withBase(ctx => {
  const d = { ...newDraft(ctx), base: { id: ctx.id, version: 'antiga' }, delta: dupDelta };
  const { draft, warning } = replanDraft(ctx, d);
  assert.equal(warning, 'a base mudou desde este rascunho; o plano foi refeito contra a base atual');
  assert.equal(draft.base.version, ctx.version);
}));

test('checkDraft não confia no plano do arquivo', () => withBase(ctx => {
  const { draft: open } = replanDraft(ctx, { ...newDraft(ctx), delta: dupDelta });
  open.plan.items.find(i => i.class === 'possible-duplicate').resolution = 'different';
  const { draft: fin } = replanDraft(ctx, open);
  assert.equal(fin.plan.state, 'final');
  const evil = JSON.parse(JSON.stringify(fin));
  evil.plan.ops.push({ op: 'delete', ref: 'element:cliente' });
  evil.plan.entry = { forged: true };
  const checked = checkDraft(evil, ctx);
  const { draft } = replanDraft(ctx, checked);
  assert.equal(JSON.stringify(draft.plan.ops), JSON.stringify(fin.plan.ops));
  assert.ok(!JSON.stringify(draft.plan).includes('forged'));
}));

test('checkDraft valida o consumo (usage.tokens)', () => withBase(ctx => {
  assert.deepEqual(newDraft(ctx).usage, { tokens: 0 });
  const { usage, ...legacy } = newDraft(ctx);
  assert.ok(checkDraft(legacy, ctx));
  assert.deepEqual(checkDraft({ ...newDraft(ctx), usage: { tokens: 42 } }, ctx).usage, { tokens: 42 });
  for (const bad of [{ tokens: -1 }, { tokens: 1.5 }, { tokens: '3' }, {}, 5, null]) {
    rejects(() => checkDraft({ ...newDraft(ctx), usage: bad }, ctx), /consumo/);
  }
}));

const chatDelta = (elements, extra = {}) => ({ 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'chat' }, model: { elements, relationships: [] }, ...extra });

test('newDraft traz edits e kept vazios', () => withBase(ctx => {
  const d = newDraft(ctx);
  assert.deepEqual(d.edits, {});
  assert.deepEqual(d.kept, []);
}));

test('rascunho sem edits e kept abre normalmente', () => withBase(ctx => {
  const { edits, kept, ...legacy } = { ...newDraft(ctx), delta: dupDelta };
  const checked = checkDraft(JSON.parse(JSON.stringify(legacy)), ctx);
  assert.deepEqual(checked.edits, {});
  assert.deepEqual(checked.kept, []);
  const { draft } = replanDraft(ctx, checked);
  assert.equal(draft.plan.state, 'open');
}));

test('checkDraft valida as edições da tela', () => withBase(ctx => {
  rejects(() => checkDraft({ ...newDraft(ctx), edits: { loja: { properties: { '  ': 'x' } } } }, ctx), /chave/);
  rejects(() => checkDraft({ ...newDraft(ctx), kept: 'x' }, ctx), /conflito/);
  const ok = { ...newDraft(ctx), edits: { loja: { properties: { 'a.b': 'x' } } } };
  assert.deepEqual(checkDraft(ok, ctx).edits, ok.edits);
}));

test('edição da tela em propriedade com valor na base não abre pergunta', () => withBase(ctx => {
  const d = { ...newDraft(ctx), edits: { loja: { properties: { criticidade: 'média' } } } };
  const { draft } = replanDraft(ctx, d);
  assert.equal(openQuestions(draft.plan).length, 0);
  assert.equal(draft.plan.state, 'final');
  assert.equal(draft.delta, null, 'o delta do agente não muda');
  assert.ok(draftOpsHash(draft));
  // O plano salvo com edições e sem delta do agente volta a abrir.
  assert.doesNotThrow(() => checkDraft(JSON.parse(JSON.stringify(draft)), ctx));
}));

test('remover propriedade pela tela vira take', () => withBase(ctx => {
  const d = { ...newDraft(ctx), edits: { loja: { properties: { criticidade: null } } } };
  const { draft } = replanDraft(ctx, d);
  const it = draft.plan.items.find(i => i.key === 'el:loja:properties.criticidade');
  assert.equal(it.resolution, 'take');
  assert.equal(it.delta, null);
  assert.equal(draft.plan.state, 'final');
  assert.ok(draftOpsHash(draft));
}));

test('a pergunta do chat continua aberta sem edição da tela', () => withBase(ctx => {
  const { draft } = replanDraft(ctx, { ...newDraft(ctx), delta: chatDelta([{ id: 'loja', properties: { criticidade: 'baixa' } }]) });
  assert.equal(openQuestions(draft.plan).length, 1);
  assert.equal(draftOpsHash(draft), null);
}));

test('conflito chat × tela deixa draftOpsHash nulo até resolver', () => withBase(ctx => {
  const d = { ...newDraft(ctx), delta: chatDelta([{ id: 'loja', properties: { criticidade: 'baixa' } }]),
    edits: { loja: { properties: { criticidade: 'média' } } } };
  const { draft } = replanDraft(ctx, d);
  assert.equal(draft.plan.state, 'final');
  assert.equal(draft.plan.items.find(i => i.key === 'el:loja:properties.criticidade').delta, 'média');
  assert.equal(draftOpsHash(draft), null);
  const mine = replanDraft(ctx, applyEdit(draft, { op: 'resolve', id: 'loja', field: 'properties.criticidade', choice: 'mine' })).draft;
  assert.ok(draftOpsHash(mine));
  const theirs = replanDraft(ctx, applyEdit(draft, { op: 'resolve', id: 'loja', field: 'properties.criticidade', choice: 'theirs' })).draft;
  const it = theirs.plan.items.find(i => i.key === 'el:loja:properties.criticidade');
  assert.equal(it.delta, 'baixa');
  assert.equal(it.resolution, null, 'a proposta do chat volta a pedir resposta');
  assert.equal(draftOpsHash(theirs), null);
}));

test('edição em nó que o chat remove é descartada ao compor', () => withBase(ctx => {
  const d = { ...newDraft(ctx), delta: chatDelta([], { ops: [{ op: 'remove', id: 'loja' }] }),
    edits: { loja: { properties: { criticidade: 'média' } } } };
  const { draft } = replanDraft(ctx, d);
  assert.ok(draft.plan.items.some(i => i.op === 'remove' && i.target === 'loja'));
  assert.ok(!draft.plan.items.some(i => i.key.startsWith('el:loja:properties')));
}));

test('edição em nó novo que o chat deixou de propor é descartada', () => withBase(ctx => {
  const d = { ...newDraft(ctx), delta: chatDelta([]), edits: { 'svc-sumiu': { properties: { a: '1' } } } };
  assert.doesNotThrow(() => replanDraft(ctx, d));
}));

test('edição em nó novo aninhado em children entra no plano', () => withBase(ctx => {
  const d = { ...newDraft(ctx), delta: chatDelta([{ id: 'sis-novo', name: 'Sis Novo', type: 'application-component',
    children: [{ id: 'sis-novo.api', name: 'API Nova', type: 'application-component' }] }]),
    edits: { 'sis-novo.api': { properties: { owner: 'Time X' } } } };
  const { draft } = replanDraft(ctx, d);
  const ops = JSON.stringify(draft.plan.ops);
  assert.match(ops, /Time X/, 'a edição não é descartada como órfã');
}));

test('nó existente tocado via children: a edição vai na mesma entrada, sem chave repetida no plano', () => withBase(ctx => {
  const d = { ...newDraft(ctx), delta: chatDelta([{ id: 'loja', children: [{ id: 'loja.pedidos', properties: { criticidade: 'baixa' } }] }]),
    edits: { 'loja.pedidos': { properties: { criticidade: 'média' } } } };
  const { draft } = replanDraft(ctx, d);
  const keys = draft.plan.items.map(i => i.key);
  assert.equal(new Set(keys).size, keys.length, `chaves repetidas: ${keys.join(', ')}`);
  assert.equal(draftOpsHash(draft), null, 'o chat propõe outro valor: conflito com a tela');
}));

test('abrir um rascunho planeja mais de uma vez sobre uma leitura só da base', () => withBase(ctx => {
  const delta = { ...dupDelta, model: { elements: [{ id: 'loja', properties: { criticidade: 'baixa' } }], relationships: [] } };
  const draft = { ...newDraft(ctx), delta, edits: { loja: { properties: { criticidade: 'média' } } } };
  const base = ctx.store.read();
  const blind = { ...ctx, store: { ...ctx.store, read: () => assert.fail('leu a base de novo') } };
  const { draft: out } = replan(blind, check(draft, blind, base), base);
  assert.equal(out.plan.state, 'final', 'a edição da tela respondeu à pergunta: planejou duas vezes');
}));
