import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBaseRegistry } from './bases.ts';
import { conflictsOf, newDraft, checkDraft as check, replanDraft as replan, draftOpsHash, cleanRepoUrl, DRAFT_VERSION, DRAFT_MAX_BYTES } from './plan/draft.ts';
import { applyEdit } from './plan/edits.ts';
import { openQuestions } from '../../../scripts/lib/merge.ts';
import { openStore } from '../../../scripts/lib/store/index.ts';

// Over the base as it is now, as the jobs call them.
const readBase = ctx => openStore(ctx.store.locator).read();
const checkDraft = async (obj, ctx) => check(obj, ctx, await readBase(ctx));
const replanDraft = async (ctx, draft) => replan(ctx, draft, await readBase(ctx));

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

async function withBase(fn) {
  const dir = join(mkdtempSync(join(tmpdir(), 'archlens-draft-')), 'arch');
  cpSync(join(root, 'examples/loja-online/architecture'), dir, { recursive: true });
  const reg = createBaseRegistry({ port: 1, bases: [{ id: 'loja-online', path: dir }] }, { checkMs: 100000 });
  await reg.ready;
  try { return await fn(reg.get('loja-online')); } finally { reg.close(); }
}

// "Cliente" exists as business-actor: a new id with the same name is a possible duplicate.
const dupDelta = {
  'archlens-delta': '1.0',
  source: { kind: 'prompt', ref: 'teste' },
  model: { elements: [{ id: 'cliente-novo', name: 'Cliente', type: 'business-actor' }], relationships: [] },
};
const rejects = (fn, re) => assert.rejects(async () => fn(), e => e.code === 'E_GUI_DRAFT' && re.test(e.message));

test('newDraft traz a base e a versão do formato', () => withBase(async ctx => {
  const d = newDraft(ctx);
  assert.equal(d['archlens-draft'], DRAFT_VERSION);
  assert.deepEqual(d.base, { id: 'loja-online', version: ctx.version });
  assert.equal(d.delta, null);
  assert.equal(d.plan, null);
  assert.equal(d.note, '');
  assert.equal(d.repo, null);
  assert.match(d.archlens, /^\d+\.\d+\.\d+/);
  assert.deepEqual(await checkDraft(JSON.parse(JSON.stringify(d)), ctx), d);
}));

test('checkDraft recusa outra base', () => withBase(async ctx => {
  const d = { ...newDraft(ctx), base: { id: 'outra', version: 'x' } };
  await rejects(() => checkDraft(d, ctx), /este rascunho é da base "outra"/);
}));

test('checkDraft recusa versão desconhecida, campos a mais e tamanho acima do limite', () => withBase(async ctx => {
  const d = newDraft(ctx);
  await rejects(() => checkDraft({ ...d, 'archlens-draft': '9.9' }, ctx), /versão/);
  await rejects(() => checkDraft({ ...d, extra: 1 }, ctx), /extra/);
  await rejects(() => checkDraft(null, ctx), /rascunho/);
  await rejects(() => checkDraft({ ...d, note: 'x'.repeat(DRAFT_MAX_BYTES) }, ctx), /grande/);
}));

test('checkDraft mede o teto sem o plano (ele é refeito)', () => withBase(async ctx => {
  const { draft } = await replanDraft(ctx, { ...newDraft(ctx), delta: dupDelta });
  const big = { ...draft, plan: { ...draft.plan, items: [...draft.plan.items, { key: 'x', class: 'info', text: 'x'.repeat(DRAFT_MAX_BYTES) }] } };
  await assert.doesNotReject(() => checkDraft(JSON.parse(JSON.stringify(big)), ctx));
  await rejects(() => checkDraft({ ...draft, note: 'x'.repeat(DRAFT_MAX_BYTES) }, ctx), /grande/);
}));

test('checkDraft recusa repo com credencial na URL; cleanRepoUrl também', () => withBase(async ctx => {
  const d = { ...newDraft(ctx), repo: { url: 'https://x:y@h/r.git', commit: 'abc' } };
  await rejects(() => checkDraft(d, ctx), /credencial/);
  await rejects(() => cleanRepoUrl('https://x:y@h/r.git'), /credencial/);
  await rejects(() => cleanRepoUrl('https://token@h/r.git'), /credencial/);
  await rejects(() => cleanRepoUrl(' https://x:y@h/r.git'), /credencial/);
  await rejects(() => cleanRepoUrl('http://token@h/r.git'), /credencial/);
  await rejects(() => cleanRepoUrl('ssh://user:pass@h/r.git'), /credencial/);
  assert.equal(cleanRepoUrl('ssh://git@github.com/o/r.git'), 'ssh://git@github.com/o/r.git');
  assert.equal(cleanRepoUrl('  https://h/r.git '), 'https://h/r.git');
  assert.equal(cleanRepoUrl('https://h/r.git'), 'https://h/r.git');
  assert.equal(cleanRepoUrl('git@github.com:o/r.git'), 'git@github.com:o/r.git');
  const ok = { ...newDraft(ctx), repo: { url: 'https://h/r.git', ref: 'main', commit: 'abc' } };
  assert.deepEqual((await checkDraft(ok, ctx)).repo, ok.repo);
}));

test('checkDraft recusa delta inválido e plano sem delta', () => withBase(async ctx => {
  await rejects(() => checkDraft({ ...newDraft(ctx), delta: { elements: [] } }, ctx), /delta/);
  await rejects(() => checkDraft({ ...newDraft(ctx), plan: { 'archlens-plan': '1.0', items: [] } }, ctx), /plano/);
}));

test('replanDraft reaproveita as respostas', () => withBase(async ctx => {
  const base = { ...newDraft(ctx), delta: dupDelta };
  const { draft: open } = await replanDraft(ctx, base);
  assert.equal(open.plan.state, 'open');
  const dup = open.plan.items.find(i => i.class === 'possible-duplicate');
  assert.ok(dup, 'o delta gera uma possível duplicata');
  dup.resolution = 'same';
  const { draft, warning } = await replanDraft(ctx, open);
  assert.equal(warning, undefined);
  assert.equal(draft.plan.state, 'final');
  assert.equal(draft.plan.items.find(i => i.key === dup.key).resolution, 'same');
}));

test('replanDraft avisa quando a base mudou', () => withBase(async ctx => {
  const d = { ...newDraft(ctx), base: { id: ctx.id, version: 'antiga' }, delta: dupDelta };
  const { draft, warning } = await replanDraft(ctx, d);
  assert.equal(warning, 'a base mudou desde este rascunho; o plano foi refeito contra a base atual');
  assert.equal(draft.base.version, ctx.version);
}));

test('checkDraft não confia no plano do arquivo', () => withBase(async ctx => {
  const { draft: open } = await replanDraft(ctx, { ...newDraft(ctx), delta: dupDelta });
  open.plan.items.find(i => i.class === 'possible-duplicate').resolution = 'different';
  const { draft: fin } = await replanDraft(ctx, open);
  assert.equal(fin.plan.state, 'final');
  const evil = JSON.parse(JSON.stringify(fin));
  evil.plan.ops.push({ op: 'delete', ref: 'element:cliente' });
  evil.plan.entry = { forged: true };
  const checked = await checkDraft(evil, ctx);
  const { draft } = await replanDraft(ctx, checked);
  assert.equal(JSON.stringify(draft.plan.ops), JSON.stringify(fin.plan.ops));
  assert.ok(!JSON.stringify(draft.plan).includes('forged'));
}));

test('checkDraft valida o consumo (usage.tokens)', () => withBase(async ctx => {
  assert.deepEqual(newDraft(ctx).usage, { tokens: 0 });
  const { usage, ...legacy } = newDraft(ctx);
  assert.ok(await checkDraft(legacy, ctx));
  assert.deepEqual((await checkDraft({ ...newDraft(ctx), usage: { tokens: 42 } }, ctx)).usage, { tokens: 42 });
  for (const bad of [{ tokens: -1 }, { tokens: 1.5 }, { tokens: '3' }, {}, 5, null]) {
    await rejects(() => checkDraft({ ...newDraft(ctx), usage: bad }, ctx), /consumo/);
  }
}));

const chatDelta = (elements, extra = {}) => ({ 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'chat' }, model: { elements, relationships: [] }, ...extra });

test('newDraft traz edits e kept vazios', () => withBase(ctx => {
  const d = newDraft(ctx);
  assert.deepEqual(d.edits, {});
  assert.deepEqual(d.kept, []);
}));

test('rascunho sem edits e kept abre normalmente', () => withBase(async ctx => {
  const { edits, kept, ...legacy } = { ...newDraft(ctx), delta: dupDelta };
  const checked = await checkDraft(JSON.parse(JSON.stringify(legacy)), ctx);
  assert.deepEqual(checked.edits, {});
  assert.deepEqual(checked.kept, []);
  const { draft } = await replanDraft(ctx, checked);
  assert.equal(draft.plan.state, 'open');
}));

test('checkDraft valida as edições da tela', () => withBase(async ctx => {
  await rejects(() => checkDraft({ ...newDraft(ctx), edits: { loja: { properties: { '  ': 'x' } } } }, ctx), /chave/);
  await rejects(() => checkDraft({ ...newDraft(ctx), kept: 'x' }, ctx), /conflito/);
  const ok = { ...newDraft(ctx), edits: { loja: { properties: { 'a.b': 'x' } } } };
  assert.deepEqual((await checkDraft(ok, ctx)).edits, ok.edits);
}));

test('edição da tela em propriedade com valor na base não abre pergunta', () => withBase(async ctx => {
  const d = { ...newDraft(ctx), edits: { loja: { properties: { criticidade: 'média' } } } };
  const { draft } = await replanDraft(ctx, d);
  assert.equal(openQuestions(draft.plan).length, 0);
  assert.equal(draft.plan.state, 'final');
  assert.equal(draft.delta, null, 'o delta do agente não muda');
  assert.ok(draftOpsHash(draft));
  // O plano salvo com edições e sem delta do agente volta a abrir.
  await assert.doesNotReject(() => checkDraft(JSON.parse(JSON.stringify(draft)), ctx));
}));

test('remover propriedade pela tela vira take', () => withBase(async ctx => {
  const d = { ...newDraft(ctx), edits: { loja: { properties: { criticidade: null } } } };
  const { draft } = await replanDraft(ctx, d);
  const it = draft.plan.items.find(i => i.key === 'el:loja:properties.criticidade');
  assert.equal(it.resolution, 'take');
  assert.equal(it.delta, null);
  assert.equal(draft.plan.state, 'final');
  assert.ok(draftOpsHash(draft));
}));

test('a pergunta do chat continua aberta sem edição da tela', () => withBase(async ctx => {
  const { draft } = await replanDraft(ctx, { ...newDraft(ctx), delta: chatDelta([{ id: 'loja', properties: { criticidade: 'baixa' } }]) });
  assert.equal(openQuestions(draft.plan).length, 1);
  assert.equal(draftOpsHash(draft), null);
}));

test('conflito chat × tela deixa draftOpsHash nulo até resolver', () => withBase(async ctx => {
  const d = { ...newDraft(ctx), delta: chatDelta([{ id: 'loja', properties: { criticidade: 'baixa' } }]),
    edits: { loja: { properties: { criticidade: 'média' } } } };
  const { draft } = await replanDraft(ctx, d);
  assert.equal(draft.plan.state, 'final');
  assert.equal(draft.plan.items.find(i => i.key === 'el:loja:properties.criticidade').delta, 'média');
  assert.equal(draftOpsHash(draft), null);
  const mine = (await replanDraft(ctx, applyEdit(draft, { op: 'resolve', id: 'loja', field: 'properties.criticidade', choice: 'mine' }))).draft;
  assert.ok(draftOpsHash(mine));
  const theirs = (await replanDraft(ctx, applyEdit(draft, { op: 'resolve', id: 'loja', field: 'properties.criticidade', choice: 'theirs' }))).draft;
  const it = theirs.plan.items.find(i => i.key === 'el:loja:properties.criticidade');
  assert.equal(it.delta, 'baixa');
  assert.equal(it.resolution, null, 'a proposta do chat volta a pedir resposta');
  assert.equal(draftOpsHash(theirs), null);
}));

test('edição em nó que o chat remove é descartada ao compor', () => withBase(async ctx => {
  const d = { ...newDraft(ctx), delta: chatDelta([], { ops: [{ op: 'remove', id: 'loja' }] }),
    edits: { loja: { properties: { criticidade: 'média' } } } };
  const { draft } = await replanDraft(ctx, d);
  assert.ok(draft.plan.items.some(i => i.op === 'remove' && i.target === 'loja'));
  assert.ok(!draft.plan.items.some(i => i.key.startsWith('el:loja:properties')));
}));

test('edição em nó novo que o chat deixou de propor é descartada', () => withBase(async ctx => {
  const d = { ...newDraft(ctx), delta: chatDelta([]), edits: { 'svc-sumiu': { properties: { a: '1' } } } };
  await assert.doesNotReject(() => replanDraft(ctx, d));
}));

test('edição em nó novo aninhado em children entra no plano', () => withBase(async ctx => {
  const d = { ...newDraft(ctx), delta: chatDelta([{ id: 'sis-novo', name: 'Sis Novo', type: 'application-component',
    children: [{ id: 'sis-novo.api', name: 'API Nova', type: 'application-component' }] }]),
    edits: { 'sis-novo.api': { properties: { owner: 'Time X' } } } };
  const { draft } = await replanDraft(ctx, d);
  const ops = JSON.stringify(draft.plan.ops);
  assert.match(ops, /Time X/, 'a edição não é descartada como órfã');
}));

test('nó existente tocado via children: a edição vai na mesma entrada, sem chave repetida no plano', () => withBase(async ctx => {
  const d = { ...newDraft(ctx), delta: chatDelta([{ id: 'loja', children: [{ id: 'loja.pedidos', properties: { criticidade: 'baixa' } }] }]),
    edits: { 'loja.pedidos': { properties: { criticidade: 'média' } } } };
  const { draft } = await replanDraft(ctx, d);
  const keys = draft.plan.items.map(i => i.key);
  assert.equal(new Set(keys).size, keys.length, `chaves repetidas: ${keys.join(', ')}`);
  assert.equal(draftOpsHash(draft), null, 'o chat propõe outro valor: conflito com a tela');
}));

test('abrir um rascunho planeja mais de uma vez sobre uma leitura só da base', () => withBase(async ctx => {
  const delta = { ...dupDelta, model: { elements: [{ id: 'loja', properties: { criticidade: 'baixa' } }], relationships: [] } };
  const draft = { ...newDraft(ctx), delta, edits: { loja: { properties: { criticidade: 'média' } } } };
  const base = await readBase(ctx);
  const { draft: out } = replan(ctx, check(draft, ctx, base), base);
  assert.equal(out.plan.state, 'final', 'a edição da tela respondeu à pergunta: planejou duas vezes');
}));

const itemOf = (d, op, id) => d.plan.items.find(i => i.op === op && i.target === id);
const answered = (d, op, id, resolution) => ({ ...d, plan: { ...d.plan, items: d.plan.items.map(i => (i.op === op && i.target === id ? { ...i, resolution } : i)) } });

test('o sim de uma exclusão não passa para outra quando as operações mudam de lugar', () => withBase(async ctx => {
  const again = async d => (await replanDraft(ctx, d)).draft;
  const chat = chatDelta([], { ops: [{ op: 'rename', id: 'cliente', name: 'Consumidor' }, { op: 'remove', id: 'atendente' }] });
  const one = await again({ ...newDraft(ctx), delta: chat, edits: { 'loja.busca': { remove: true } } });
  assert.equal(itemOf(one, 'remove', 'loja.busca').resolution, 'yes');
  assert.equal(itemOf(one, 'remove', 'atendente').resolution, null);
  const two = await again({ ...one, edits: { ...one.edits, cliente: { name: 'Freguês' } }, kept: [{ id: 'cliente', field: 'name', value: 'Consumidor' }] });
  assert.notEqual(itemOf(two, 'remove', 'atendente').key, itemOf(one, 'remove', 'atendente').key, 'mudou de lugar');
  assert.equal(itemOf(two, 'remove', 'atendente').resolution, null);
  assert.equal(itemOf(two, 'remove', 'loja.busca').resolution, 'yes');
  const no = await again(answered(two, 'remove', 'atendente', 'no'));
  assert.ok(draftOpsHash(no));
  const back = await again({ ...no, edits: {} });
  assert.equal(itemOf(back, 'remove', 'atendente').resolution, 'no', 'a resposta segue a operação');
  assert.equal(itemOf(back, 'remove', 'loja.busca'), undefined);
}));

test('a resposta de uma relação segue a relação', () => withBase(async ctx => {
  const rels = ctx.model.relationships.filter(r => r.description && ![r.from, r.to].some(x => x.startsWith('erp')));
  const [r] = rels;
  const chat = chatDelta([]);
  chat.model.relationships = [{ from: 'erp', to: 'crm', type: 'flow', description: 'nova' }, { id: r.id, from: r.from, to: r.to, type: r.type, description: 'mudou' }];
  let { draft } = await replanDraft(ctx, { ...newDraft(ctx), delta: chat });
  draft = { ...draft, plan: { ...draft.plan, items: draft.plan.items.map(i => (i.key === 'rel:1:description' ? { ...i, resolution: 'keep' } : i)) }, edits: { erp: { remove: true } }, kept: [] };
  ({ draft } = await replanDraft(ctx, draft));
  assert.equal(draft.plan.items.find(i => i.key === 'rel:0:description').resolution, 'keep');
}));

test('excluir vence as edições de dentro, que ficam guardadas, e nada do que saiu entra no histórico', () => withBase(async ctx => {
  const edits = { loja: { remove: true }, 'loja.api': { doc: 'x' }, 'loja.busca': { properties: { a: '1' } }, 'loja.fila': { name: 'Fila', create: { type: 'application-component', parent: 'loja' } } };
  const { draft } = await replanDraft(ctx, { ...newDraft(ctx), edits });
  assert.deepEqual(draft.plan.errors, []);
  assert.deepEqual(draft.edits, edits);
  assert.deepEqual(draft.plan.entry.added, []);
  assert.ok(draft.plan.entry.removed.includes('loja.busca') && !draft.plan.entry.removed.includes('loja.fila'));
  assert.ok(draftOpsHash(draft));
}));

test('criar, renomear, descrever e aposentar pela tela dá um plano final, com a fonte da tela em cada criado', () => withBase(async ctx => {
  const delta = chatDelta([{ id: 'svc', name: 'Zeta Nova', type: 'application-component' }], { source: { kind: 'repo', ref: 'https://x/y@1' } });
  const edits = { 'loja.fila': { name: 'Mensageria', create: { type: 'application-component', parent: 'loja' }, distinct: [] }, crm: { name: 'Relacionamento', description: 'nova', status: 'retired' } };
  const { draft } = await replanDraft(ctx, { ...newDraft(ctx), delta, edits });
  assert.deepEqual(openQuestions(draft.plan), []);
  const put = Object.fromEntries(draft.plan.ops.filter(o => o.op === 'upsertElement').map(o => [o.element.id, o.element]));
  assert.deepEqual(put['loja.fila'].sources, [{ kind: 'prompt', ref: 'gui' }]);
  assert.equal(put['loja.fila'].c4.kind, 'container');
  assert.equal(put.svc.sources[0].kind, 'repo');
  assert.equal(put.crm.name, 'Relacionamento');
  assert.ok(put.crm.status === 'retired' && put.crm.description === 'nova');
}));

test('uma visão do chat que cita o elemento novo que sai não prende o plano', () => withBase(async ctx => {
  const delta = chatDelta([{ id: 'sis', name: 'Zeta Nova', type: 'application-component' }], { views: [{ key: 'zeta', title: 'Zeta', notation: 'c4', level: 'container', scope: 'sis' }] });
  const { draft } = await replanDraft(ctx, { ...newDraft(ctx), delta, edits: { sis: { remove: true } }, kept: [] });
  assert.deepEqual(draft.plan.errors, []);
  assert.deepEqual(openQuestions(draft.plan), []);
}));

test('os conflitos viajam no plano, refeitos aqui: o que o navegador manda não conta', () => withBase(async ctx => {
  const delta = chatDelta([], { ops: [{ op: 'remove', id: 'loja' }] });
  const { draft } = await replanDraft(ctx, { ...newDraft(ctx), delta, edits: { 'loja.busca': { name: 'B' } } });
  assert.deepEqual(conflictsOf(draft).map(c => c.kind), ['removed-there']);
  const forged = { ...answered(draft, 'remove', 'loja', 'yes') };
  forged.plan = { ...forged.plan, conflicts: [] };
  const out = (await replanDraft(ctx, await checkDraft(JSON.parse(JSON.stringify(forged)), ctx))).draft;
  assert.equal(conflictsOf(out).length, 1);
  assert.equal(draftOpsHash(out), null);
}));
