import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './app.ts';
import { setLogFormat } from './log.ts';
import { HOST_CSP } from './headers.ts';
import { cookiesOf, startWithLogin } from './test-login.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const config = () => ({ port: 0, bases: [{ id: 'loja', path: join(root, 'examples/loja-online/architecture') }] });
const ACCESS = { loja: { lojistas: 'editor' } };
const ANA = { name: 'Ana Sá', email: 'ana@exemplo.com', groups: ['lojistas'] };

async function withLogin(fn, extra = {}) {
  const s = await startWithLogin({ config: config(), access: ACCESS, ...extra });
  const get = (path, cookie) => fetch(s.url + path, { redirect: 'manual', headers: cookie ? { cookie } : {} });
  const logout = (headers = {}) => fetch(`${s.url}/auth/logout`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json', ...headers } });
  const { error } = console;
  console.error = () => {};
  try { await fn({ ...s, get, logout }); } finally { console.error = error; await s.close(); }
}
const me = async (get, cookie) => (await get('/auth/me', cookie)).json();
const to = r => [r.status, r.headers.get('location')];

test('entrar: vai ao emissor, volta com a sessão, e a tela sabe quem é', () => withLogin(async ({ get, idp }) => {
  assert.deepEqual(await me(get), { login: true, user: null });
  idp.claims = ANA;
  const start = await get('/auth/login');
  assert.equal(start.status, 302);
  assert.ok(start.headers.get('location').startsWith(`${idp.url}/authorize?`));
  const back = new URL((await fetch(start.headers.get('location'), { redirect: 'manual' })).headers.get('location'));
  const end = await get(back.pathname + back.search, cookiesOf(start));
  assert.deepEqual(to(end), [302, '/']);
  assert.match(end.headers.getSetCookie().join('\n'), /^archlens-login=; .*Max-Age=0/m, 'o cookie do login acaba');
  assert.deepEqual(await me(get, cookiesOf(end)), { login: true, user: { id: 'ana-1', name: 'Ana Sá', email: 'ana@exemplo.com', groups: ['lojistas'] } });
}));

test('voltar com state velho: com sessão segue, sem ela pede para tentar de novo', () => withLogin(async ({ get, loginAs }) => {
  const session = await loginAs(ANA);
  const [first, second] = [await get('/auth/login'), await get('/auth/login')]; // two tabs: the second cookie replaces the first
  const back = new URL((await fetch(first.headers.get('location'), { redirect: 'manual' })).headers.get('location'));
  assert.deepEqual(to(await get(back.pathname + back.search, `${cookiesOf(second)}; ${session}`)), [302, '/']);
  assert.deepEqual(to(await get(back.pathname + back.search, cookiesOf(second))), [302, '/?login=expirado']);
  assert.deepEqual(to(await get(back.pathname + back.search)), [302, '/?login=expirado']);
}));

test('login que falha volta à página de entrada com o motivo, sem sessão', () => withLogin(async ({ get, idp }) => {
  const back = async () => {
    const start = await get('/auth/login');
    const url = new URL((await fetch(start.headers.get('location'), { redirect: 'manual' })).headers.get('location'));
    const end = await get(url.pathname + url.search, cookiesOf(start));
    assert.equal(cookiesOf(end), '');
    return to(end);
  };
  idp.mode = 'denied';
  assert.deepEqual(await back(), [302, '/?login=recusado']);
  idp.mode = 'badSignature';
  assert.deepEqual(await back(), [302, '/?login=invalido']);
}));

test('emissor fora do ar: o servidor está de pé e diz isso', () => withLogin(async ({ get, idp }) => {
  idp.mode = 'down';
  assert.deepEqual(to(await get('/auth/login')), [302, '/?login=indisponivel']);
  assert.deepEqual(await me(get), { login: true, user: null });
}));

test('o endereço de volta não é de quem pede', () => withLogin(async ({ get, idp }) => {
  const start = await get('/auth/login?next=https://mal.example&redirect_uri=https://mal.example');
  const back = new URL((await fetch(start.headers.get('location'), { redirect: 'manual' })).headers.get('location'));
  assert.ok(!start.headers.get('location').includes('mal.example'));
  idp.claims = ANA;
  assert.deepEqual(to(await get(back.pathname + back.search, cookiesOf(start))), [302, '/']);
}));

test('sair: apaga os cookies e diz o endereço do emissor; só pela própria página', () => withLogin(async ({ get, logout, idp, url, loginAs }) => {
  const cookie = await loginAs(ANA);
  assert.equal((await logout({ cookie, origin: 'https://mal.example' })).status, 403);
  assert.equal((await get('/auth/logout', cookie)).status, 405);
  const r = await logout({ cookie, origin: url });
  assert.equal(r.status, 200);
  assert.ok((await r.json()).url.startsWith(`${idp.url}/logout?`));
  assert.equal(cookiesOf(r), '');
  assert.equal(r.headers.getSetCookie().length, 2);
}));

test('sair sem endereço no emissor volta à entrada', () => withLogin(async ({ logout, idp }) => {
  idp.mode = 'noLogout';
  assert.deepEqual(await (await logout()).json(), { url: '/' });
}));

test('toda resposta de /auth: sem cache e com os cabeçalhos de segurança', () => withLogin(async ({ get, logout }) => {
  for (const r of [await get('/auth/login'), await get('/auth/callback'), await get('/auth/me'), await logout(), await get('/auth/nada')]) {
    assert.equal(r.headers.get('cache-control'), 'no-store', r.url);
    assert.equal(r.headers.get('content-security-policy'), HOST_CSP, r.url);
  }
  assert.equal((await get('/auth/nada')).status, 404);
}));

test('sem login no servidor: /auth/me diz isso, e o resto não existe', async () => {
  const srv = await startServer({ config: config() });
  try {
    assert.deepEqual(await (await fetch(`${srv.url}/auth/me`)).json(), { login: false });
    for (const path of ['/auth/login', '/auth/callback']) assert.equal((await fetch(srv.url + path, { redirect: 'manual' })).status, 404);
  } finally { await srv.close(); }
});

test('quem entra sem acesso a base nenhuma deixa um aviso com quantos grupos vieram, nunca quais', async t => {
  const warned = t.mock.method(console, 'warn', () => {});
  const said = () => warned.mock.calls.map(c => c.arguments.join(' ')).filter(m => m.includes('sem acesso'));
  await withLogin(async ({ get, loginAs }) => {
    for (const [claims, text] of [
      [{}, /a lista de grupos não veio/],
      [{ groups: [] }, /a lista de grupos veio vazia/],
      [{ groups: ['g-segredo-1', 'g-segredo-2', 'g-segredo-3'] }, /vieram 3 grupos, nenhum citado no "access"/],
      [{ groups: 'g-segredo-1' }, /veio 1 grupo, não citado no "access"/],
      [{ hasgroups: true }, /a lista de grupos veio incompleta/],
    ]) {
      const before = said().length;
      const cookie = await loginAs({ name: 'Ana', ...claims });
      assert.equal(said().length, before + 1);
      assert.match(said().at(-1), text);
      assert.equal((await me(get, cookie)).user.name, 'Ana', 'entra como antes');
    }
    assert.doesNotMatch(said().join('\n'), /g-segredo|ana-1|Ana/);
    const before = said().length;
    await loginAs({ groups: ['lojistas'] });
    assert.equal(said().length, before, 'quem abre uma base não gera a linha');
  });
  const before = said().length;
  await withLogin(({ loginAs }) => loginAs({}), { access: { loja: { '*': 'leitor' } } });
  assert.equal(said().length, before, 'nem quem abre pelo "*"');
});

test('em JSON, o aviso traz a pessoa, a conta e a forma, para filtrar', async t => {
  const lines = [];
  setLogFormat('json');
  t.after(() => setLogFormat('text'));
  const write = process.stdout.write;
  t.after(() => { process.stdout.write = write; });
  await withLogin(async ({ loginAs }) => {
    process.stdout.write = (s, ...a) => { if (String(s).startsWith('{"at"')) { lines.push(JSON.parse(s)); return true; } return write.call(process.stdout, s, ...a); };
    await loginAs({ groups: ['x', 'y'] });
    process.stdout.write = write;
  });
  const line = lines.find(l => l.event === 'login-no-access');
  assert.deepEqual([line.level, line.id, line.groups, line.claim], ['warn', 'ana-1', 2, 'presente']);
});
