import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './app.ts';
import { createBaseRegistry } from './bases.ts';
import { scripted } from './ask/scripted.ts';
import { startWithLogin } from './test-login.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const ex = n => join(root, 'examples', n, 'architecture');
const PLAN = { maxRounds: 2, timeoutMs: 10000, maxTokens: 1000, gitUser: 'x', cloneTimeoutMs: 1000, cloneMaxMb: 1, allowFileUrls: false };
const config = () => ({ port: 0, bases: [{ id: 'loja', path: ex('loja-online') }, { id: 'tele', path: ex('telemedicina') }], plan: PLAN, brand: { logo: join(root, 'apps/gui/web/public/favicon.svg') } });
const ACCESS = { '*': { chefia: 'editor' }, loja: { l: 'leitor', a: 'analista', e: 'editor' }, tele: { t: 'leitor' } };
const ROLES = { leitor: 'l', analista: 'a', editor: 'e' };
const MAY = { leitor: ['ver'], analista: ['ver', 'perguntar'], editor: ['ver', 'perguntar', 'planejar', 'aplicar'] };

/** The table of the spec, by hand: what each route asks for. */
const NEEDS = {
  'GET /api/info': 'entrar', 'GET /api/brand/logo': 'entrar', 'GET /api/bases': 'entrar', 'GET /api/telemetry': 'sem-login',
  'GET /api/bases/B/catalog': 'ver', 'GET /api/bases/B/find': 'ver', 'POST /api/bases/B/view': 'ver', 'GET /api/bases/B/elements/x': 'ver',
  'GET /api/bases/B/elements/x/doc': 'ver', 'GET /api/bases/B/elements/x/actions': 'ver', 'POST /api/bases/B/elements/x/actions': 'ver',
  'POST /api/bases/B/crossing': 'ver', 'POST /api/bases/B/folder': 'ver', 'POST /api/bases/B/flip': 'ver',
  'POST /api/bases/B/ask': 'perguntar',
  ...Object.fromEntries(['', '/open', '/preview', '/actions', '/flip', '/edit', '/impact', '/link', '/line', '/element', '/find', '/folder', '/crossing', '/catalog', '/view'].map(p => [`POST /api/bases/B/plan${p}`, 'planejar'])),
  'GET /api/bases/B/plan/palette': 'planejar',
  ...Object.fromEntries(['/apply', '/notes', '/outputs'].map(p => [`POST /api/bases/B/plan${p}`, 'aplicar'])),
};

async function withLogin(fn, extra = {}) {
  const provider = Object.assign(scripted([]), { tools: true });
  const s = await startWithLogin({ config: config(), access: ACCESS, provider, ...extra });
  const call = (path, { cookie, method = 'GET', body = '{}', headers = {} } = {}) => fetch(s.url + path, {
    method, headers: { ...(cookie ? { cookie } : {}), ...(method === 'POST' ? { 'content-type': 'application/json' } : {}), ...headers }, ...(method === 'POST' ? { body } : {}),
  });
  try { await fn({ ...s, call }); } finally { await s.close(); }
}
const as = (s, ...groups) => s.loginAs({ groups });

test('matriz: toda rota da API, com cada papel, sem sessão e em base alheia', () => withLogin(async s => {
  const samples = Object.entries(NEEDS).map(([k, need]) => { const [method, path] = k.split(' '); return { method, path, need }; });
  const covered = new Set();
  for (const { method, path, need } of samples) {
    const route = s.srv.routes.find(r => r.method === method && r.path.test(path));
    assert.ok(route, `${method} ${path} não existe`);
    assert.equal(route.need, need, `${method} ${path}`);
    covered.add(route);
  }
  assert.deepEqual(s.srv.routes.filter(r => !covered.has(r)).map(r => `${r.method} ${r.path}`), [], 'rota sem exemplo nesta matriz: acrescente-a a NEEDS');

  const cookies = {};
  for (const [role, g] of Object.entries(ROLES)) cookies[role] = await as(s, g); // one at a time: the issuer has one set of claims
  for (const { method, path, need } of samples) {
    const at = base => path.replace('/B', `/${base}`);
    const none = await s.call(at('loja'), { method });
    assert.equal(none.status, 401, `${method} ${path} sem sessão`);
    assert.equal((await none.json()).code, 'E_GUI_LOGIN');
    for (const [role, cookie] of Object.entries(cookies)) {
      const r = await s.call(at('loja'), { method, cookie });
      const text = await r.text();
      if (need === 'entrar' || MAY[role].includes(need)) assert.ok(![401, 403].includes(r.status), `${method} ${path} como ${role}: ${r.status} ${text.slice(0, 200)}`);
      else { assert.equal(r.status, 403, `${method} ${path} como ${role}`); assert.equal(JSON.parse(text).code, 'E_GUI_FORBIDDEN'); }
      if (!path.includes('/B')) continue;
      const other = await s.call(at('tele'), { method, cookie });
      assert.equal(other.status, 404, `${method} ${path} em base alheia, como ${role}`);
    }
  }
}));

test('base alheia e base inexistente respondem igual', () => withLogin(async s => {
  const cookie = await as(s, 'l');
  const say = async id => { const r = await s.call(`/api/bases/${id}/catalog`, { cookie }); return [r.status, (await r.text()).replaceAll(id, '#'), r.headers.get('content-type')]; };
  assert.deepEqual(await say('tele'), await say('nada'));
  assert.deepEqual(await say('__proto__'), await say('nada'));
  const chief = await as(s, 'chefia'); // every base there is, and no other
  const r = await s.call('/api/bases/nada/catalog', { cookie: chief });
  assert.deepEqual([r.status, (await r.text()).replaceAll('nada', '#'), r.headers.get('content-type')], await say('tele'));
}));

test('sem sessão, nem um caminho desconhecido da API responde', () => withLogin(async s => {
  assert.equal((await s.call('/api/nada')).status, 401);
  assert.equal((await s.call('/api')).status, 401);
  assert.equal((await s.call('/api/nada', { cookie: await as(s, 'l') })).status, 404);
  assert.equal((await s.call('/api/info', { cookie: 'archlens-session=x' })).status, 401);
}));

test('a lista traz só as bases da pessoa, com o que ela pode em cada uma', () => withLogin(async s => {
  const list = async (...g) => (await (await s.call('/api/bases', { cookie: await as(s, ...g) })).json()).map(b => [b.id, b.can]);
  assert.deepEqual(await list('l'), [['loja', ['ver']]]);
  assert.deepEqual(await list('t', 'a'), [['loja', MAY.analista], ['tele', ['ver']]]);
  assert.deepEqual(await list('chefia'), [['loja', MAY.editor], ['tele', MAY.editor]]);
  assert.deepEqual(await list(), []);
}));

test('se a base aceita plano, só para quem planeja', () => withLogin(async s => {
  const one = async g => (await (await s.call('/api/bases', { cookie: await as(s, g) })).json()).find(b => b.id === 'loja');
  assert.deepEqual((await one('e')).plan, { ok: true });
  assert.ok(!('plan' in (await one('a'))));
}));

test('o papel é o da configuração atual, não o de quando a pessoa entrou', () => withLogin(async s => {
  const cookie = await as(s, 'l', 'a');
  assert.equal((await s.call('/api/bases/loja/ask', { cookie, method: 'POST' })).status, 400); // allowed, without a question
  const { port } = new URL(s.url);
  await s.srv.close();
  const again = await startServer({ config: { ...config(), port: Number(port), auth: s.auth, access: { loja: { l: 'leitor' } } }, provider: Object.assign(scripted([]), { tools: true }) });
  try {
    assert.equal((await s.call('/api/bases/loja/ask', { cookie, method: 'POST' })).status, 403);
    assert.equal((await s.call('/api/bases/loja/catalog', { cookie })).status, 200);
  } finally { await again.close(); }
}));

const raw = (url, headers) => new Promise((ok, fail) => {
  const req = request(url, { headers }, res => { res.resume(); res.on('end', () => ok(res.statusCode)); });
  req.on('error', fail);
  req.end();
});

test('com login: só o endereço público, mesmo escutando em toda a rede', () => withLogin(async s => {
  const cookie = await as(s, 'l');
  const { port } = new URL(s.url);
  const at = `http://127.0.0.1:${port}/api/info`;
  assert.equal(await raw(at, { cookie, host: `archlens.exemplo.com:${port}` }), 403);
  assert.equal(await raw(at, { cookie, host: `localhost:${port}`, 'x-forwarded-host': 'mal.example' }), 200);
  const post = origin => s.call('/api/bases/loja/flip', { cookie, method: 'POST', headers: { origin } });
  assert.equal((await post('https://mal.example')).status, 403);
  assert.equal((await post(`http://127.0.0.1:${port}`)).status, 403);
  assert.equal((await post(s.url)).status, 400); // passed: it lacks the spec
  assert.equal((await s.call('/api/bases', { cookie })).headers.get('cache-control'), 'no-store');
}, { config: { ...config(), host: '0.0.0.0' } }));

test('com login num nome público: esse nome vale, localhost não', () => withLogin(async s => {
  const at = `${s.url}/auth/me`;
  assert.equal(await raw(at, { host: 'archlens.exemplo.com' }), 200);
  assert.equal(await raw(at, { host: 'localhost' }), 403);
  assert.equal(s.srv.publicUrl, 'https://archlens.exemplo.com');
}, { auth: { publicUrl: 'https://archlens.exemplo.com' } }));

test('sem login: a rede precisa de um sim, e o uso local não muda', async () => {
  for (const host of ['0.0.0.0', '::', '192.168.0.10', 'arquitetura.empresa.com']) {
    await assert.rejects(startServer({ config: { ...config(), host } }), e => e.code === 'E_GUI_CONFIG' && /--no-auth/.test(e.message), host);
  }
  const open = await startServer({ config: { ...config(), host: '0.0.0.0', auth: false } });
  await open.close();
  const srv = await startServer({ config: config() });
  try {
    await srv.ready;
    const r = await fetch(`${srv.url}/api/bases`);
    assert.equal(r.headers.get('cache-control'), null);
    assert.deepEqual((await r.json()).map(b => b.can), [MAY.editor, MAY.editor]);
    assert.equal((await fetch(`${srv.url}/api/telemetry`)).status, 200);
    assert.equal(srv.publicUrl, srv.url);
  } finally { await srv.close(); }
});

test('quem não pode ver a base não fica sabendo que ela está sem contato', async () => {
  const real = createBaseRegistry(config());
  const registry = { ...real, staleSince: () => '2027-01-02T10:00:00.000Z' };
  try {
    await withLogin(async s => {
      const cookie = await as(s, 'l');
      const stale = async (path, who) => { const r = await s.call(path, { cookie: who }); await r.text(); return [r.status, r.headers.get('x-archlens-stale')]; };
      assert.deepEqual(await stale('/api/bases/tele/catalog', cookie), [404, null]);
      assert.deepEqual(await stale('/api/bases/loja/catalog'), [401, null]);
      assert.deepEqual(await stale('/api/bases/loja/catalog', cookie), [200, '2027-01-02T10:00:00.000Z']);
    }, { registry });
  } finally { await real.close(); }
});
