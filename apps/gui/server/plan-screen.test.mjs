// Editing on screen over HTTP, with nobody to talk to: the routes, the preview, the answers and the apply.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './app.ts';
import { scripted } from './ask/scripted.ts';
import { newDraft } from './plan/draft.ts';
import { startWithLogin } from './test-login.ts';

const FIXTURE = fileURLToPath(new URL('../../../tests/fixtures/loja-online/architecture', import.meta.url));
const PLAN = { maxRounds: 2, timeoutMs: 10000, maxTokens: 1000, gitUser: 'x', cloneTimeoutMs: 1000, cloneMaxMb: 1, allowFileUrls: false };
const copy = () => { const dir = join(mkdtempSync(join(tmpdir(), 'archlens-screen-')), 'architecture'); cpSync(FIXTURE, dir, { recursive: true }); return dir; };
const APP = 'application-component';
/** Fails whoever talks to it. */
const mute = () => Object.assign(scripted([]), { tools: true, open() { throw new Error('o modelo foi chamado'); } });

function client(url, cookie) {
  const headers = { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) };
  const post = (path, body) => fetch(`${url}/api/bases/loja/plan${path && `/${path}`}`, { method: 'POST', headers, body: JSON.stringify(body) });
  const ok = async (path, body) => { const r = await post(path, body); assert.equal(r.status, 200, await r.clone().text()); return r.json(); };
  return { post, ok, get: path => fetch(url + path, { headers }), edit: (draft, edit) => ok('edit', { draft, edit }) };
}
async function served(fn, { provider = null, plan = PLAN, ...config } = {}) {
  const dir = copy();
  const srv = await startServer({ config: { port: 0, bases: [{ id: 'loja', path: dir }], plan, ...config }, provider });
  try { await fn({ ...client(srv.url), srv, dir }); } finally { await srv.close(); }
}
const change = (p, id, kind = 'element') => p.changes.find(c => c.id === id && c.kind === kind);

test('sem modelo: criar, prévia, impacto, responder e aplicar; a conversa diz por que não há', () => served(async ({ ok, edit, post, get, dir }) => {
  assert.deepEqual((await (await get('/api/info')).json()).plan, { enabled: true, chat: false, reason: 'nenhum modelo de linguagem configurado (llm)', maxRounds: 2, timeoutMs: 10000 });
  let r = await edit(null, { op: 'create', names: ['Marketing'], type: 'grouping' });
  r = await edit(r.draft, { op: 'create', names: ['Fidelidade'], type: APP, group: 'marketing' });
  r = await edit(r.draft, { op: 'create', names: ['Site de pontos', 'Motor de pontos'], type: APP, parent: 'fidelidade', distinct: true });
  assert.deepEqual([r.created, r.held], [['fidelidade.site-de-pontos', 'fidelidade.motor-de-pontos'], []]);
  r = await edit(r.draft, { op: 'create', names: ['Resgatar pontos'], type: 'business-process', group: 'marketing' });
  const preview = await ok('preview', { draft: r.draft });
  assert.deepEqual(preview.changes.filter(c => c.sign === '+' && c.kind === 'element').map(c => c.origin), Array(5).fill('tela'));
  assert.deepEqual(preview.questions, []);
  assert.deepEqual((await ok('impact', { draft: r.draft, id: 'fidelidade', action: 'remove' })).elements.map(e => e.name), ['Site de pontos', 'Motor de pontos']);
  const talk = await post('', { message: 'oi', draft: r.draft });
  assert.deepEqual([talk.status, (await talk.json()).code], [409, 'E_GUI_LLM']);
  const applied = await ok('apply', { draft: r.draft, confirm: r.opsHash });
  assert.equal(applied.notesDraftNeeded, false, 'ninguém para propor as notas');
  const [round] = JSON.parse(readFileSync(join(dir, 'changelog.json'), 'utf8')).slice(-1);
  assert.equal(round.summary ?? round.source?.ref, 'Edições feitas na tela');
  assert.equal(round.added.length, 5);
}));

test('responder a uma pergunta do plano pela tela', () => served(async ({ ok, edit, post }) => {
  const delta = { 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'x' }, model: { elements: [], relationships: [] }, ops: [{ op: 'remove', id: 'crm' }] };
  const { draft, opsHash } = await ok('open', { draft: { ...newDraft({ id: 'loja', version: '' }), delta } });
  assert.equal(opsHash, null);
  const [q] = (await ok('preview', { draft })).questions;
  assert.deepEqual(q.options, ['yes', 'no']);
  assert.ok((await edit(draft, { op: 'answer', key: q.key, resolution: 'yes' })).opsHash);
  const bad = await post('edit', { draft, edit: { op: 'answer', key: q.key, resolution: 'talvez' } });
  assert.deepEqual([bad.status, (await bad.json()).code], [400, 'E_GUI_DRAFT']);
}));

test('nenhuma operação chama o modelo', () => served(async ({ ok, edit, get }) => {
  let r = await edit(null, { op: 'create', names: ['Fila nova'], type: APP, parent: 'loja' });
  for (const e of [{ op: 'rename', id: 'crm', name: 'Relacionamento' }, { op: 'status', id: 'erp', status: 'planned' }, { op: 'properties', id: 'erp', properties: { a: '1' } },
    { op: 'undo', id: 'erp', field: 'status' }, { op: 'remove', id: 'crm' }]) r = await edit(r.draft, e);
  await ok('impact', { draft: r.draft, id: 'loja', action: 'retired' });
  assert.equal((await get('/api/bases/loja/plan/palette')).status, 200);
  assert.ok(r.opsHash);
}, { provider: mute(), llm: { provider: 'anthropic' } }));

test('a paleta e o que o pedido errado recebe', () => served(async ({ post, get, edit }) => {
  const p = await (await get('/api/bases/loja/plan/palette')).json();
  assert.deepEqual(Object.keys(p).sort(), ['inside', 'types', 'unit']);
  const { draft } = await edit(null, { op: 'status', id: 'crm', status: 'planned' });
  for (const [path, body, status] of [['edit', { draft }, 400], ['edit', { draft, edit: { op: 'rename', name: 'x' } }, 400], ['edit', { draft, edit: { id: 'crm' } }, 400],
    ['impact', { draft }, 400], ['impact', { id: 'crm', action: 'x' }, 400], ['impact', { id: 'nada', action: 'remove' }, 400],
    ['edit', { draft: { ...draft, note: 'x'.repeat(2 ** 21) }, edit: { op: 'remove', id: 'crm' } }, 400]]) assert.equal((await post(path, body)).status, status, JSON.stringify(body).slice(0, 80));
}));

test('prévia: a origem de cada mudança, o que desfazer e com quem sai', () => served(async ({ ok, edit }) => {
  const delta = { 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'x' }, model: { elements: [{ id: 'zeta', name: 'Zeta Nova', type: APP }], relationships: [] } };
  let { draft } = await ok('open', { draft: { ...newDraft({ id: 'loja', version: '' }), delta } });
  for (const e of [{ op: 'rename', id: 'zeta', name: 'Zeta Velha' }, { op: 'create', names: ['Troca'], type: 'business-process' }, { op: 'rename', id: 'crm', name: 'Relacionamento' },
    { op: 'status', id: 'erp', status: 'retired' }, { op: 'remove', id: 'loja' }]) ({ draft } = await edit(draft, e));
  const p = await ok('preview', { draft });
  const seen = id => { const c = change(p, id); return [c.sign, c.origin, c.undo, c.with]; };
  assert.deepEqual(seen('zeta'), ['+', 'ambos', ['name'], undefined]);
  assert.deepEqual(seen('troca'), ['+', 'tela', ['create'], undefined]);
  assert.deepEqual(seen('crm'), ['~', 'tela', ['name'], undefined]);
  assert.ok(change(p, 'crm').fields.every(f => f.origin === 'tela'));
  assert.deepEqual(seen('erp'), ['−', 'tela', ['status'], undefined]);
  assert.deepEqual(seen('loja'), ['−', 'tela', ['remove'], undefined]);
  assert.deepEqual(seen('loja.busca'), ['−', 'tela', undefined, 'loja']);
  const rels = p.changes.filter(c => c.kind === 'relationship' && c.sign === '−');
  assert.ok(rels.length && rels.every(c => c.with === 'loja' && c.origin === 'tela'));
  ({ draft } = await edit(draft, { op: 'remove', id: 'zeta' }));
  assert.deepEqual(seen.call(null, 'troca')[1], 'tela');
  const again = change(await ok('preview', { draft }), 'zeta');
  assert.deepEqual([again.sign, again.name, again.undo, again.origin], ['−', 'Zeta Velha', ['remove'], 'tela'], 'o que nem entrou no plano ainda se desfaz');
}));

test('ligar pela tela: as opções, a lista de mudanças, a linha e o que se grava', () => served(async ({ ok, edit, post, dir }) => {
  for (const [path, body] of [['link', { from: 'crm' }], ['link', { from: 'crm', to: 4 }], ['line', { rels: 'x' }], ['line', { rels: [] }], ['line', { rels: Array(201).fill('x') }], ['line', { rels: [], path: Array(21).fill('x') }], ['line', { rels: [1] }]]) {
    assert.equal((await post(path, body)).status, 400, path + JSON.stringify(body).slice(0, 40));
  }
  const options = await ok('link', { from: 'crm', to: 'erp' });
  assert.deepEqual([options.from.name, options.to.name, options.inside, options.refused], ['CRM', 'ERP', null, undefined]);
  assert.ok(options.phrases.length && options.more.length > options.phrases.length);
  const pick = options.phrases[0];
  const { draft, opsHash } = await edit(null, { op: 'link', from: pick.from, to: pick.to, type: pick.type });
  assert.ok(opsHash);
  assert.ok((await ok('link', { draft, from: 'erp', to: 'crm' })).now.some(n => n.type === pick.type && n.from === pick.from && n.to === pick.to));
  const p = await ok('preview', { draft });
  const [c] = p.changes;
  assert.deepEqual([p.changes.length, c.sign, c.origin, c.link], [1, '+', 'tela', { from: pick.from, to: pick.to, type: pick.type }]);
  const { rels: [line] } = await ok('line', { draft, rels: [c.id] });
  assert.deepEqual([line.origin, line.ref, line.leaving], ['tela', { from: pick.from, to: pick.to, type: pick.type }, undefined]);
  await ok('apply', { draft, confirm: opsHash });
  assert.match(readFileSync(join(dir, 'model.json'), 'utf8') + readFileSync(join(dir, 'relationships.json'), { encoding: 'utf8', flag: 'a+' }), /"gui"/);
}));

const ANA = { sub: 'u-ana', name: 'Ana Souza', email: 'ana@exemplo.com', groups: ['e'] };
const LEO = { sub: 'u-leo', name: 'Leo Reis', email: 'leo@exemplo.com', groups: ['l'] };
const GIL = { sub: 'u-gil', name: 'Gil Reis', email: 'gil@exemplo.com', groups: ['a'] };
async function withLogin(fn, extra = {}) {
  const dir = copy();
  const s = await startWithLogin({ config: { port: 0, bases: [{ id: 'loja', path: dir }], plan: PLAN, ...extra }, access: { loja: { e: 'editor', l: 'leitor', a: 'analista' } }, provider: mute() });
  try { await fn({ ...s, dir }); } finally { await s.close(); }
}

test('com login: leitor e quem só pergunta não usam as rotas da tela', () => withLogin(async ({ url, loginAs }) => {
  for (const who of [LEO, GIL]) {
    const c = client(url, await loginAs(who));
    assert.equal((await c.post('edit', { edit: { op: 'remove', id: 'crm' } })).status, 403);
    assert.equal((await c.post('impact', { id: 'crm', action: 'remove' })).status, 403);
    assert.equal((await c.post('link', { from: 'crm', to: 'erp' })).status, 403);
    assert.equal((await c.post('line', { rels: ['x'] })).status, 403);
    assert.equal((await c.get('/api/bases/loja/plan/palette')).status, 403);
  }
  assert.ok((await client(url, await loginAs(ANA)).edit(null, { op: 'remove', id: 'crm' })).opsHash);
}));

test('com login: o registro não traz o que se criou', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'archlens-audit-')), 'audit.jsonl');
  return withLogin(async ({ url, loginAs }) => {
    const c = client(url, await loginAs(ANA));
    const r = await c.edit(null, { op: 'create', names: ['Segredo Industrial'], type: 'business-process' });
    await c.ok('apply', { draft: r.draft, confirm: r.opsHash });
  }, { audit: { file } }).then(() => {
    const log = readFileSync(file, 'utf8');
    assert.match(log, /"apply"/);
    assert.doesNotMatch(log, /segredo/i);
  });
});
