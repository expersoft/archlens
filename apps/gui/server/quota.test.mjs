// The limit of each person: who reached it is refused, the others go on, and nothing already done is lost.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './app.ts';
import { scripted } from './ask/scripted.ts';
import { newDraft } from './plan/draft.ts';
import { startWithLogin } from './test-login.ts';
import { createUsageMeter } from './usage.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const PLAN = { maxRounds: 8, timeoutMs: 20000, maxTokens: 100000, gitUser: 'x', cloneTimeoutMs: 1000, cloneMaxMb: 1, allowFileUrls: false };
const ANA = { sub: 'u-ana', name: 'Ana Souza', email: 'ana@exemplo.com', groups: ['e'] };
const BIA = { sub: 'u-bia', name: 'Bia Lima', groups: ['e'] };
const LEO = { sub: 'u-leo', name: 'Leo', groups: ['l'] };
const DELTA = { 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'teste' }, model: { elements: [{ id: 'novo', name: 'Sistema Novo Zeta', type: 'application-component' }], relationships: [] } };
const spending = input => ({ input, output: 0, cacheRead: 0, cacheWrite: 0 });
const turn = (name, input, tokens) => ({ text: '', calls: [{ id: name, name, input }], ms: 1, usage: spending(tokens) });
const answer = tokens => turn('clarify', { question: 'Qual?', options: ['loja', 'loja.pedidos'] }, tokens);
const said = tokens => turn('reply', { text: 'pronto' }, tokens);

function lojaCopy() {
  const dir = join(mkdtempSync(join(tmpdir(), 'archlens-quota-')), 'architecture');
  cpSync(join(root, 'examples/loja-online/architecture'), dir, { recursive: true });
  return dir;
}
async function withQuota(provider, fn, { dailyTokens = 100 } = {}) {
  const clock = { time: Date.parse('2026-12-29T10:00:00Z') };
  const usage = await createUsageMeter({ dailyTokens, now: () => new Date(clock.time) });
  const dir = lojaCopy();
  const s = await startWithLogin({ config: { port: 0, bases: [{ id: 'loja', path: dir }], plan: PLAN }, access: { loja: { e: 'editor', l: 'leitor' } }, provider, usage });
  const post = (path, body, cookie, extra = {}) => fetch(`${s.url}/api/bases/loja/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body), ...extra });
  const info = async cookie => (await fetch(`${s.url}/api/info`, { headers: { cookie } })).json();
  try { await fn({ ...s, dir, clock, post, info }); } finally { await s.close(); }
}
const lines = async res => (await res.text()).split('\n').filter(Boolean).map(l => JSON.parse(l));
const Q = { question: 'o que suporta o checkout?' };
const resetAt = '2026-12-30T00:00:00.000Z';

test('quem passa do teto é recusado, e as outras pessoas continuam; a virada do dia libera', () => {
  const provider = scripted([answer(120), answer(10), answer(10)]);
  return withQuota(provider, async ({ loginAs, post, info, clock }) => {
    const ana = await loginAs(ANA), bia = await loginAs(BIA);
    assert.deepEqual((await info(ana)).quota, { limit: 100, used: 0, resetAt });
    const done = (await lines(await post('ask', Q, ana))).at(-1);
    assert.equal(done.type, 'done');
    assert.deepEqual(done.quota, { limit: 100, used: 120, resetAt });
    for (const [path, body] of [['ask', Q], ['plan', { message: 'oi' }]]) {
      const r = await post(path, body, ana);
      assert.equal(r.status, 429);
      assert.deepEqual(await r.json(), { error: 'você atingiu o limite de uso de hoje (100 tokens); ele volta à meia-noite UTC', code: 'E_GUI_QUOTA', quota: { limit: 100, used: 120, resetAt } });
    }
    assert.equal(provider.seen.length, 1);
    assert.equal((await lines(await post('ask', Q, bia))).at(-1).quota.used, 10);
    clock.time = Date.parse(resetAt);
    assert.equal((await lines(await post('ask', Q, ana))).at(-1).quota.used, 10);
  });
});

test('no teto, o que não chama o modelo continua: abrir, editar e aplicar', () => withQuota(scripted([answer(120)]), async ({ loginAs, post, dir }) => {
  const ana = await loginAs(ANA);
  await lines(await post('ask', Q, ana));
  const opened = await (await post('plan/open', { draft: { ...newDraft({ id: 'loja', version: '' }), delta: DELTA } }, ana)).json();
  assert.ok(opened.opsHash);
  assert.equal((await post('plan/edit', { edit: { op: 'properties', id: 'loja', properties: { dono: 'x' } } }, ana)).status, 200);
  assert.equal((await post('plan/apply', { draft: opened.draft, confirm: opened.opsHash }, ana)).status, 200);
  assert.match(readFileSync(join(dir, 'model.json'), 'utf8'), /Sistema Novo Zeta/);
}));

test('fechar a página no meio da chamada não fura o limite', () => {
  let called = 0;
  const provider = { name: 'preso', model: 'm', tools: true, open: () => ({ send: (_input, { signal }) => new Promise((_ok, no) => {
    called++;
    signal.addEventListener('abort', () => no(Object.assign(new Error('cancelada'), { code: 'E_LLM_ABORT', spent: 'unknown' })), { once: true });
  }) }) };
  return withQuota(provider, async ({ loginAs, post, info }) => {
    const ana = await loginAs(ANA);
    const until = async ok => { for (let i = 0; i < 300 && !(await ok()); i++) await new Promise(r => setTimeout(r, 10)); assert.ok(await ok()); };
    let before = 0;
    for (let n = 1; n <= 2; n++) {
      const ctl = new AbortController();
      const asked = post(n === 1 ? 'ask' : 'plan', n === 1 ? Q : { message: 'oi' }, ana, { signal: ctl.signal }).then(r => r.text()).catch(() => {});
      await until(() => called === n);
      ctl.abort();
      await asked;
      await until(async () => (await info(ana)).quota.used > before);
      before = (await info(ana)).quota.used;
    }
    assert.ok(before > 1000, `${before}`);
  }, { dailyTokens: 1_000_000 });
});

test('o teto no meio do planejamento: para ali e devolve o que já foi feito', () => {
  const provider = scripted([turn('set_delta', { delta: DELTA }, 120), said(1)]);
  return withQuota(provider, async ({ loginAs, post }) => {
    const ana = await loginAs(ANA);
    const evs = await lines(await post('plan', { message: 'crie o sistema' }, ana));
    const result = evs.find(e => e.type === 'result');
    assert.deepEqual(result.draft.delta.model.elements.map(e => e.id), ['novo']);
    assert.equal(result.reply.kind, 'none');
    assert.match(result.reply.warning, /limite de uso de hoje/);
    assert.equal(evs.at(-1).quota.used, 120);
    assert.equal(provider.seen.length, 1);
    assert.equal((await post('plan/open', { draft: result.draft }, ana)).status, 200);
  });
});

test('pedido inválido, sem permissão ou de base alheia responde como antes do limite, e não conta', () => withQuota(scripted([answer(120)]), async ({ url, loginAs, post, info }) => {
  const ana = await loginAs(ANA), leo = await loginAs(LEO);
  await lines(await post('ask', Q, ana));
  assert.equal((await post('ask', {}, ana)).status, 400);
  assert.equal((await post('plan', {}, ana)).status, 400);
  assert.equal((await post('ask', Q, leo)).status, 403);
  assert.equal((await fetch(`${url}/api/bases/nada/ask`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: ana }, body: JSON.stringify(Q) })).status, 404);
  assert.equal((await info(ana)).quota.used, 120);
  assert.equal((await info(leo)).quota.used, 0);
}));

test('sem teto, ou sem login, nada aparece', async () => {
  await withQuota(scripted([answer(120)]), async ({ loginAs, post, info }) => {
    const ana = await loginAs(ANA);
    assert.ok(!('quota' in (await lines(await post('ask', Q, ana))).at(-1)));
    assert.ok(!('quota' in await info(ana)));
  }, { dailyTokens: null });
  const srv = await startServer({ config: { port: 0, bases: [{ id: 'loja', path: lojaCopy() }] }, provider: scripted([answer(120)]) });
  try {
    const r = await fetch(`${srv.url}/api/bases/loja/ask`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(Q) });
    assert.ok(!('quota' in (await lines(r)).at(-1)));
    assert.ok(!('quota' in await (await fetch(`${srv.url}/api/info`)).json()));
  } finally { await srv.close(); }
});

test('o servidor cria o medidor da configuração, e outro servidor retoma a conta do dia', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'archlens-uso-')), 'uso.jsonl');
  const start = provider => startWithLogin({ config: { port: 0, bases: [{ id: 'loja', path: lojaCopy() }], llm: { provider: 'anthropic', dailyTokens: 100 }, usage: { file } }, access: { loja: { e: 'editor' } }, provider });
  const askAs = async s => fetch(`${s.url}/api/bases/loja/ask`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: await s.loginAs(ANA) }, body: JSON.stringify(Q) });
  const one = await start(scripted([answer(120)]));
  try { assert.equal((await lines(await askAs(one))).at(-1).quota.used, 120); } finally { await one.close(); }
  assert.doesNotMatch(readFileSync(file, 'utf8'), /Ana|exemplo\.com|checkout/);
  const two = await start(scripted([]));
  try { assert.equal((await askAs(two)).status, 429); } finally { await two.close(); }
});

test('no arquivo de uso, a chamada conta como planejamento quando a mensagem mexe no rascunho', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'archlens-kinds-')), 'uso.jsonl');
  const kinds = () => readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l).kind);
  const usage = await createUsageMeter({ dailyTokens: 1000, file });
  const provider = scripted([turn('set_delta', { delta: DELTA }, 10), said(10), answer(10), said(10)]);
  const s = await startWithLogin({ config: { port: 0, bases: [{ id: 'loja', path: lojaCopy() }], plan: PLAN }, access: { loja: { e: 'editor', a: 'analista' } }, provider, usage });
  try {
    const cookie = await s.loginAs(ANA);
    const post = (body, who = cookie) => fetch(`${s.url}/api/bases/loja/plan`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: who }, body: JSON.stringify(body) });
    const last = async body => (await lines(await post(body))).at(-1);
    assert.equal((await last({ message: 'crie' })).quota.used, 20);
    assert.deepEqual(kinds(), ['ask', 'plan']);
    assert.equal((await last({ message: 'qual?' })).quota.used, 30);
    assert.equal((await last({ message: 'e as notas', applied: { summary: 's', added: [], changed: [], removed: [] } })).quota.used, 40);
    assert.deepEqual(kinds(), ['ask', 'plan', 'ask', 'plan']);
    const analyst = await s.loginAs({ sub: 'u-caio', name: 'Caio', groups: ['a'] });
    assert.equal((await post({ message: 'oi', screen: { showing: 'base' } }, analyst)).status, 403);
  } finally { await s.close(); }
});
