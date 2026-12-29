// Who wrote: the name of the session in the round of the base, whatever the request says.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './app.ts';
import { scripted } from './ask/scripted.ts';
import { authorOf } from './auth/access.ts';
import { newDraft } from './plan/draft.ts';
import { startWithLogin } from './test-login.ts';
import { control, TEST_WORKER } from './test-control.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const PLAN = { maxRounds: 2, timeoutMs: 10000, maxTokens: 1000, gitUser: 'x', cloneTimeoutMs: 1000, cloneMaxMb: 1, allowFileUrls: false };
const ANA = { sub: 'u-ana', name: 'Ana Souza', email: 'ana@exemplo.com', groups: ['e'] };
const BIA = { sub: 'u-bia', name: 'Bia Lima', email: 'bia@exemplo.com', groups: ['e'] };

function lojaCopy() {
  const dir = join(mkdtempSync(join(tmpdir(), 'archlens-writes-')), 'architecture');
  cpSync(join(root, 'examples/loja-online/architecture'), dir, { recursive: true });
  return dir;
}
const deltaOf = id => ({ 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'teste' }, author: 'Outra', model: { elements: [{ id, name: `Sistema ${id}`, type: 'application-component' }], relationships: [] } });
const post = (url, path, body, cookie) => fetch(`${url}/api/bases/loja/plan/${path}`, {
  method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
const opened = async (url, id, cookie) => (await post(url, 'open', { draft: { ...newDraft({ id: 'loja', version: '' }), delta: deltaOf(id) } }, cookie)).json();
const lastRound = dir => JSON.parse(readFileSync(join(dir, 'changelog.json'), 'utf8')).at(-1);
const provider = () => Object.assign(scripted([]), { tools: true });
async function withLogin(fn, extra = {}) {
  const dir = lojaCopy();
  const s = await startWithLogin({ config: { port: 0, bases: [{ id: 'loja', path: dir }], plan: PLAN }, access: { loja: { e: 'editor', l: 'leitor' } }, provider: provider(), ...extra });
  try { await fn({ ...s, dir }); } finally { await s.close(); }
}

const user = extra => ({ org: 'default', id: 'u-1', name: 'Ana', groups: [], ...extra });
test('authorOf: o nome da pessoa, e um email só até o @', () => {
  assert.deepEqual(authorOf(user({ name: 'Ana Souza', email: 'ana@exemplo.com' })), { name: 'Ana Souza', email: 'ana@exemplo.com' });
  assert.deepEqual(authorOf(user({ name: 'ana.souza@exemplo.com' })), { name: 'ana.souza' });
  for (const name of ['Ana Souza <ana@exemplo.com>', 'Ana Souza (ana@exemplo.com)', 'Ana Souza ana@exemplo.com', 'Ana Souza<ana@exemplo.com>']) assert.equal(authorOf(user({ name })).name, 'Ana Souza');
  assert.equal(authorOf(user({ name: 'ana@exemplo.com (externo)' })).name, 'ana (externo)');
  assert.equal(authorOf(user({ name: '<ana@exemplo.com>' })).name, 'ana');
  assert.equal(authorOf(user({ name: 'Ana @ Loja' })).name, 'Ana @ Loja');
  assert.equal(authorOf(user({ name: '\n' })).name, 'u-1');
  assert.equal(authorOf(user({ name: '', id: 'ana@exemplo.com' })).name, 'ana');
  assert.equal(authorOf(user({ name: '@x', id: '\n' })), undefined);
});

test('com login, a rodada leva o nome de quem entrou, e o email não entra na base', () => withLogin(async ({ url, loginAs, dir }) => {
  const [ana, bia] = [await loginAs(ANA), await loginAs(BIA)];
  const first = await opened(url, 'novo-um', ana);
  assert.equal((await opened(url, 'novo-um', bia)).opsHash, first.opsHash, 'o que se confirma não depende de quem confirma');
  assert.equal((await post(url, 'apply', { draft: { ...first.draft, author: 'Outra' }, confirm: first.opsHash }, ana)).status, 400);
  const draft = { ...first.draft, plan: { ...first.draft.plan, author: 'Outra', entry: { ...first.draft.plan.entry, author: 'Outra' } } };
  const r = await post(url, 'apply', { draft, confirm: first.opsHash, author: 'Outra' }, ana);
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal(lastRound(dir).author, 'Ana Souza');
  const second = await opened(url, 'novo-dois', bia);
  assert.equal((await post(url, 'apply', { draft: second.draft, confirm: second.opsHash }, bia)).status, 200);
  assert.equal(lastRound(dir).author, 'Bia Lima');
  assert.equal((await post(url, 'notes', { notes: 'Risco novo.', author: 'Outra' }, ana)).status, 200);
  for (const f of readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile())) {
    assert.doesNotMatch(readFileSync(join(f.parentPath, f.name), 'utf8'), /(ana|bia)@exemplo|"Outra"/, f.name);
  }
  const card = await (await fetch(`${url}/api/bases/loja/elements/novo-dois`, { headers: { cookie: ana } })).json();
  assert.equal(card.card.rounds.at(-1).author, 'Bia Lima');
}));

test('sem login, a rodada fica sem autor, como antes', async () => {
  const dir = lojaCopy();
  const srv = await startServer({ config: { port: 0, bases: [{ id: 'loja', path: dir }], plan: PLAN }, provider: provider() });
  try {
    await srv.ready;
    const { draft, opsHash } = await opened(srv.url, 'novo-um');
    assert.equal((await post(srv.url, 'apply', { draft, confirm: opsHash, author: 'Outra' })).status, 200);
    assert.ok(!('author' in lastRound(dir)));
  } finally { await srv.close(); }
});

// ---- the record of the server

/** withLogin with the lines of the record in `log`, without their time. */
const recorded = (fn, extra) => {
  const log = [];
  return withLogin(s => fn({ ...s, log }), { audit: { record: ({ user: u, ...e }) => { log.push({ ...e, ...(u ? { who: u.name } : {}) }); } }, ...extra });
};
const LEO = { sub: 'u-leo', name: 'Leo', groups: ['l'] };

test('registro: entrada, recusa, saída e acesso negado; nada de quem não tem sessão', () => recorded(async ({ url, loginAs, idp, log }) => {
  const get = (path, cookie) => fetch(url + path, { redirect: 'manual', headers: cookie ? { cookie } : {} });
  await get('/api/bases');
  const leo = await loginAs(LEO);
  assert.deepEqual(log.splice(0), [{ event: 'login', result: 'ok', who: 'Leo' }]);
  await get('/auth/callback?state=velho&code=x');
  assert.deepEqual(log.splice(0), [{ event: 'login-refused', result: 'expirado' }]);
  await get('/auth/callback?state=velho&code=x', leo); // another tab of who is already in: nobody was refused
  assert.deepEqual(log.splice(0), []);
  await get('/api/bases/loja/catalog', leo);
  assert.deepEqual(log.splice(0), []);
  assert.equal((await post(url, 'apply', {}, leo)).status, 403);
  assert.deepEqual(log.splice(0), [{ event: 'denied', base: 'loja', action: 'aplicar', result: 'E_GUI_FORBIDDEN', who: 'Leo' }]);
  const none = await loginAs({ sub: 'u-3', name: 'Fora', groups: [] });
  log.length = 0;
  assert.equal((await get('/api/bases/loja/catalog', none)).status, 404);
  assert.deepEqual(log.splice(0), [{ event: 'denied', base: 'loja', action: 'ver', result: 'E_GUI_BASE', who: 'Fora' }]);
  assert.equal((await get('/api/bases/nada/catalog', none)).status, 404);
  assert.deepEqual(log.splice(0), []);
  const logout = cookie => fetch(`${url}/auth/logout`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) } });
  await logout(leo);
  assert.deepEqual(log.splice(0), [{ event: 'logout', result: 'ok', who: 'Leo' }]);
  await logout();
  assert.deepEqual(log.splice(0), []);
  assert.ok(idp);
}));

test('registro: a gravação, o que ela não mudou e a que foi recusada, sem nada do conteúdo', () => recorded(async ({ url, loginAs, log, dir }) => {
  const ana = await loginAs(ANA);
  log.length = 0;
  const all = [];
  const take = () => { const l = log.splice(0); all.push(...l); return l; };
  const wrote = (action, result, more = {}) => [{ event: 'write', base: 'loja', action, result, ...more, who: 'Ana Souza' }];
  const { draft, opsHash } = await opened(url, 'novo-um', ana);
  assert.equal((await post(url, 'apply', { draft, confirm: 'f'.repeat(64) }, ana)).status, 409);
  assert.deepEqual(take(), wrote('apply', 'E_GUI_PLAN_CHANGED'));
  assert.equal((await post(url, 'apply', { draft }, ana)).status, 400);
  assert.equal((await post(url, 'apply', { draft: { ...draft, x: 1 }, confirm: opsHash }, ana)).status, 400);
  assert.deepEqual(take(), [], 'pedido malformado não é gravação');
  assert.equal((await post(url, 'apply', { draft, confirm: opsHash }, ana)).status, 200);
  assert.deepEqual(take(), wrote('apply', 'ok', { round: lastRound(dir).id }));
  const again = await opened(url, 'novo-um', ana);
  assert.equal((await post(url, 'apply', { draft: again.draft, confirm: again.opsHash }, ana)).status, 200);
  assert.deepEqual(take(), wrote('apply', 'sem-mudanca'));
  assert.equal((await post(url, 'notes', { notes: 'Risco secreto.' }, ana)).status, 200);
  assert.deepEqual(take(), wrote('notes', 'ok'));
  await (await post(url, 'outputs', {}, ana)).text();
  assert.equal(take().at(-1).action, 'outputs');
  assert.doesNotMatch(JSON.stringify(all), /secreto|exemplo\.com|Sistema novo/);
}));

test('registro: quem fecha a conexão no meio ainda tem a gravação registrada', () => recorded(async ({ url, loginAs, log, dir }) => {
  const ana = await loginAs(ANA);
  const { draft, opsHash } = await opened(url, 'novo-um', ana);
  log.length = 0;
  const ctl = new AbortController();
  const res = await fetch(`${url}/api/bases/loja/plan/apply`, { method: 'POST', signal: ctl.signal, headers: { 'content-type': 'application/json', cookie: ana }, body: JSON.stringify({ draft, confirm: opsHash, stream: true }) });
  ctl.abort();
  await res.text().catch(() => {});
  for (let i = 0; i < 500 && !log.length; i++) await new Promise(ok => setTimeout(ok, 20));
  assert.deepEqual(log, [{ event: 'write', base: 'loja', action: 'apply', result: 'ok', round: lastRound(dir).id, who: 'Ana Souza' }]);
}));

for (const [dieIn, result] of [['apply', 'incerto'], ['readIfChanged', 'E_GUI_APPLY_WORKER']]) {
  test(`registro: a gravação interrompida (${dieIn}) diz se pode ter entrado`, () => recorded(async ({ url, loginAs, log, dir }) => {
    const ana = await loginAs(ANA);
    const { draft, opsHash } = await opened(url, 'novo-um', ana);
    log.length = 0;
    control(dirname(dir), { dieIn });
    await (await post(url, 'apply', { draft, confirm: opsHash }, ana)).text();
    assert.deepEqual(log, [{ event: 'write', base: 'loja', action: 'apply', result, who: 'Ana Souza' }]);
  }, { baseWorker: TEST_WORKER }));
}

test('registro: o arquivo da configuração recebe as linhas, sem cookie nem email', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'archlens-log-')), 'acesso.jsonl');
  const dir = lojaCopy();
  const s = await startWithLogin({ config: { port: 0, bases: [{ id: 'loja', path: dir }], plan: PLAN, audit: { file } }, access: { loja: { e: 'editor' } }, provider: provider() });
  try {
    const ana = await s.loginAs(ANA);
    const text = readFileSync(file, 'utf8');
    assert.equal(JSON.parse(text).id, 'u-ana');
    assert.ok(!text.includes('exemplo.com') && !text.includes(ana.split('=')[1]));
  } finally { await s.close(); }
});
