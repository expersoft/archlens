import test from 'node:test';
import assert from 'node:assert/strict';
import { createIssuer } from './auth/issuer.ts';
import { startTestIssuer } from './test-issuer.ts';

const SITE = 'https://archlens.exemplo.com';
const ACCESS = { '*': { arquitetura: 'editor' }, varejo: { 'time-varejo': 'editor', '*': 'leitor' } };

/** `login()`: a whole login, as the browser would do it; `change` edits what comes back. */
async function withIssuer(fn, auth = {}, path = '') {
  const idp = await startTestIssuer();
  const cfg = { issuer: idp.url + path, clientId: 'archlens', clientSecret: 'segredo', sessionKey: 'k'.repeat(32), publicUrl: SITE, scopes: 'openid profile email', groupsClaim: 'groups', sessionHours: 8, ...auth };
  const issuer = createIssuer(cfg, ACCESS);
  const logged = [];
  const { error } = console;
  console.error = (...a) => logged.push(a.map(x => (x instanceof Error ? `${x.stack} ${x.cause ?? ''}` : String(x))).join(' '));
  const back = async () => {
    const { url, login } = await issuer.start();
    const r = await fetch(url, { redirect: 'manual' });
    return { login, url: new URL(r.headers.get('location')) };
  };
  const enter = async (change = x => x) => {
    const { url, login } = await back();
    return issuer.finish(url.search, change(login));
  };
  const login = async change => (await enter(change)).user;
  const fails = (reason, change) => assert.rejects(login(change), e => { assert.equal(e.code, 'E_GUI_LOGIN_FAILED'); assert.equal(e.reason, reason, e.stack); return true; });
  try { await fn({ idp, issuer, login, enter, back, fails, logged }); } finally { console.error = error; await idp.close(); }
}

test('login: a pessoa, com o nome que o emissor der', () => withIssuer(async ({ idp, login, back }) => {
  idp.claims = { name: 'Ana Sá', preferred_username: 'ana', email: 'ana@exemplo.com', groups: ['time-varejo'] };
  assert.deepEqual(await login(), { org: 'default', id: 'ana-1', name: 'Ana Sá', email: 'ana@exemplo.com', groups: ['time-varejo'] });
  idp.claims = { preferred_username: 'ana' };
  assert.deepEqual(await login(), { org: 'default', id: 'ana-1', name: 'ana', groups: [] });
  idp.claims = { name: ' ', email: 7 };
  assert.deepEqual(await login(), { org: 'default', id: 'ana-1', name: 'ana-1', groups: [] });
  const { url } = await back();
  assert.equal(url.origin + url.pathname, `${SITE}/auth/callback`);
}));

test('segredo: no cabeçalho, ou no corpo quando o emissor só aceita assim', () => withIssuer(async ({ idp, login }) => {
  await login();
  assert.deepEqual(idp.secret, { header: `Basic ${Buffer.from('archlens:segredo').toString('base64')}`, body: null });
  await withIssuer(async other => {
    other.idp.authMethods = ['client_secret_post'];
    await other.login();
    assert.deepEqual(other.idp.secret, { header: undefined, body: 'segredo' });
  });
}));

test('assinatura falsa é recusada', () => withIssuer(async ({ idp, fails }) => { idp.mode = 'badSignature'; await fails('invalido'); }));

test('token que não é deste login é recusado', () => withIssuer(async ({ idp, issuer, fails, back, logged }) => {
  for (const claims of [{ iss: 'https://outro.exemplo.com' }, { aud: 'outro' }, { nonce: 'outro' }, { exp: 1000, iat: 900 }, { sub: undefined }]) {
    idp.claims = claims;
    await fails('invalido');
  }
  idp.claims = {};
  await fails('invalido', l => ({ ...l, state: 'outro' }));
  await fails('invalido', l => ({ ...l, verifier: 'x'.repeat(43) }));
  const { url, login } = await back();
  await issuer.finish(url.search, login);
  await assert.rejects(issuer.finish(url.search, login), { reason: 'invalido' }); // the same code again
  assert.ok(logged.length, 'a causa vai para o log');
  assert.ok(!logged.join('\n').includes(url.searchParams.get('code')) && !logged.join('\n').includes('segredo') && !/eyJ/.test(logged.join('\n')), 'sem código, segredo nem token');
}));

test('recusado pela pessoa ou pelo emissor', () => withIssuer(async ({ idp, fails }) => { idp.mode = 'denied'; await fails('recusado'); }));

test('emissor fora do ar: diz isso, e a próxima tentativa o consulta de novo', () => withIssuer(async ({ idp, issuer, login, fails, back }) => {
  idp.mode = 'down';
  await assert.rejects(issuer.start(), { code: 'E_GUI_LOGIN_FAILED', reason: 'indisponivel' });
  assert.equal(await issuer.logoutUrl(), null);
  idp.mode = 'ok';
  assert.equal((await login()).id, 'ana-1');
  const { url, login: state } = await back();
  idp.mode = 'down';
  await assert.rejects(issuer.finish(url.search, state), { reason: 'indisponivel' });
  idp.mode = 'ok';
  await fails('invalido', l => ({ ...l, nonce: 'outro' }));
}));

test('grupos: só os que a configuração cita', () => withIssuer(async ({ idp, login }) => {
  const groups = async claims => { idp.claims = claims; const { groups: g, incomplete } = await login(); return [g, incomplete]; };
  assert.deepEqual(await groups({ groups: ['time-varejo', 'rh', 'arquitetura', '*', 7] }), [['time-varejo', 'arquitetura'], undefined]);
  assert.deepEqual(await groups({ groups: 'arquitetura' }), [['arquitetura'], undefined]);
  for (const g of [7, { a: 1 }, null, undefined]) assert.deepEqual(await groups({ groups: g }), [[], undefined]);
  assert.deepEqual(await groups({ hasgroups: true }), [[], true]);
  assert.deepEqual(await groups({ hasgroups: 'true' }), [[], true]);
  assert.deepEqual(await groups({ _claim_names: { groups: 'src1' }, groups: ['arquitetura'] }), [[], true]);
  assert.deepEqual(await groups({ _claim_names: { outro: 'src1' }, groups: ['arquitetura'] }), [['arquitetura'], undefined]);
}));

test('grupos: outro campo, com o nome que tiver', () => withIssuer(async ({ idp, login }) => {
  idp.claims = { 'cognito:groups': ['arquitetura'], groups: ['time-varejo'], hasgroups: true };
  assert.deepEqual((await login()), { org: 'default', id: 'ana-1', name: 'ana-1', groups: ['arquitetura'] });
}, { groupsClaim: 'cognito:groups' }));

test('saída: o endereço do emissor, o da configuração ou nenhum', async () => {
  await withIssuer(async ({ idp, issuer }) => {
    const url = new URL(await issuer.logoutUrl());
    assert.equal(url.origin + url.pathname, `${idp.url}/logout`);
    assert.deepEqual(Object.fromEntries(url.searchParams), { client_id: 'archlens', post_logout_redirect_uri: `${SITE}/` });
  });
  await withIssuer(async ({ idp, issuer }) => { idp.mode = 'noLogout'; assert.equal(await issuer.logoutUrl(), null); });
  const logoutUrl = 'https://x.auth.us-east-1.amazoncognito.com/logout?client_id=a&logout_uri=https://b/';
  await withIssuer(async ({ idp, issuer }) => { idp.mode = 'down'; assert.equal(await issuer.logoutUrl(), logoutUrl); }, { logoutUrl });
});

test('diz quantos grupos o emissor mandou, antes de tirar os que ninguém nomeia', () => withIssuer(async ({ idp, enter }) => {
  for (const [claims, groups] of [
    [{}, { count: 0, claim: 'ausente' }],
    [{ groups: [] }, { count: 0, claim: 'presente' }],
    [{ groups: ['x', 'y', 'z'] }, { count: 3, claim: 'presente' }],
    [{ groups: ['x', 'x', 7, ' '] }, { count: 1, claim: 'presente' }],
    [{ groups: 'x' }, { count: 1, claim: 'presente' }],
    [{ hasgroups: true }, { count: 0, claim: 'incompleta' }],
    [{ _claim_names: { groups: 'src1' } }, { count: 0, claim: 'incompleta' }],
  ]) {
    idp.claims = claims;
    assert.deepEqual((await enter()).groups, groups, JSON.stringify(claims));
  }
}));

test('probe: o que o emissor publica, ou por que não serve', async () => {
  await withIssuer(async ({ idp, issuer }) => {
    idp.publishes = { claims_supported: ['sub', 'groups'], scopes_supported: ['openid'] };
    assert.deepEqual(await issuer.probe(), { issuer: idp.url, claims: ['sub', 'groups'], scopes: ['openid'] });
  });
  await withIssuer(async ({ idp, issuer }) => {
    assert.deepEqual(await issuer.probe(), { issuer: idp.url });
  });
  await withIssuer(async ({ idp, issuer }) => {
    idp.publishes = { issuer: `${idp.url}/outro/` };
    const r = await issuer.probe();
    assert.equal(r.failure, 'outro-emissor');
    assert.equal(r.detail, `${idp.url}/outro/`);
  });
  await withIssuer(async ({ idp, issuer }) => {
    idp.mode = 'down';
    assert.equal((await issuer.probe()).failure, 'indisponivel');
  });
  await withIssuer(async ({ issuer }) => {
    const r = await issuer.probe();
    assert.equal(r.failure, 'invalido');
    assert.match(r.detail, /404/);
  }, {}, '/caminho-errado');
});

// The library lets the issuer of Entra differ from the configured one; here it answers in its place, without the network.
async function withEntra(tenant, published, fn) {
  const real = globalThis.fetch, { error } = console, logged = [];
  globalThis.fetch = async () => new Response(JSON.stringify({ issuer: `https://login.microsoftonline.com/${published}/v2.0`, authorization_endpoint: 'https://login.microsoftonline.com/a', token_endpoint: 'https://login.microsoftonline.com/t', jwks_uri: 'https://login.microsoftonline.com/k' }), { headers: { 'content-type': 'application/json' } });
  console.error = (...a) => logged.push(a.join(' '));
  try {
    await fn(createIssuer({ issuer: `https://login.microsoftonline.com/${tenant}`, clientId: 'a', clientSecret: 's', sessionKey: 'k'.repeat(32), publicUrl: SITE, scopes: 'openid', groupsClaim: 'roles', sessionHours: 8 }, ACCESS), logged);
  } finally { globalThis.fetch = real; console.error = error; }
}
const TENANT = '11111111-2222-3333-4444-555555555555';

test('probe: no Entra ID, o endereço que não é o exato também é outro emissor', async () => {
  await withEntra(`${TENANT}/v2.0`, TENANT, async issuer => assert.deepEqual(await issuer.probe(), { issuer: `https://login.microsoftonline.com/${TENANT}/v2.0` }));
  for (const wrong of [`${TENANT}/v2.0/`, TENANT, 'empresa.com.br/v2.0']) {
    await withEntra(wrong, TENANT, async issuer => assert.deepEqual(await issuer.probe(), { failure: 'outro-emissor', detail: `https://login.microsoftonline.com/${TENANT}/v2.0` }, wrong));
  }
});

test('o emissor que atende qualquer empresa é recusado, no login e no probe', () => withEntra('common/v2.0', '{tenantid}', async (issuer, logged) => {
  assert.equal((await issuer.probe()).failure, 'qualquer-empresa');
  await assert.rejects(issuer.start(), e => e.reason === 'invalido');
  assert.match(logged.join(), /qualquer empresa.*auth\.issuer/);
}));
