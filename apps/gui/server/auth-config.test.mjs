import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from './config.ts';
import { capabilitiesOf, createAuthorizer } from './auth/access.ts';
import { checkAuth } from './auth/config.ts';

const SECRET = 'segredo-do-cliente', KEY = 'k'.repeat(32);
const AUTH = { issuer: 'https://login.exemplo.com/v2', clientId: 'archlens', clientSecretEnv: 'T_SECRET', sessionKeyEnv: 'T_KEY', publicUrl: 'https://archlens.exemplo.com' };
const ACCESS = {
  '*': { 'arquitetura-corporativa': 'editor' },
  corporativo: { '*': 'leitor' },
  varejo: { 'time-varejo': 'editor', diretoria: 'analista' },
};
const ALL = ['ver', 'perguntar', 'planejar', 'aplicar'];

/** loadConfig over a file in a folder of its own, with the variables in the .env next to it. */
function load(extra = {}, { env = { T_SECRET: SECRET, T_KEY: KEY }, ...opts } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-auth-'));
  writeFileSync(join(dir, '.env'), Object.entries(env).map(([k, v]) => `${k}=${v}\n`).join(''));
  const file = join(dir, 'gui.json');
  writeFileSync(file, JSON.stringify({ bases: [{ id: 'corporativo', path: 'c' }, { id: 'varejo', path: 'v' }], auth: AUTH, access: ACCESS, ...extra }));
  return loadConfig({ file, ...opts });
}
const refused = (extra, re, opts) => assert.throws(() => load(extra, opts), e => {
  assert.equal(e.code, 'E_GUI_CONFIG');
  assert.match(e.message, re);
  assert.ok(!e.message.includes(SECRET), 'a mensagem traz o segredo');
  return true;
});
const user = (...groups) => ({ org: 'default', id: 'u', name: 'U', groups });

test('papel: vale o maior entre "*" e o da base', () => {
  const a = createAuthorizer(load().access);
  assert.deepEqual(capabilitiesOf(a, user('arquitetura-corporativa'), 'varejo'), ALL);
  assert.deepEqual(capabilitiesOf(a, user('arquitetura-corporativa'), 'corporativo'), ALL);
  assert.deepEqual(capabilitiesOf(a, user(), 'corporativo'), ['ver']);
  assert.deepEqual(capabilitiesOf(a, user(), 'varejo'), []);
  assert.deepEqual(capabilitiesOf(a, user('diretoria'), 'varejo'), ['ver', 'perguntar']);
  assert.deepEqual(capabilitiesOf(a, user('diretoria', 'time-varejo'), 'varejo'), ALL);
});

test('grupo ou base chamados __proto__ ou constructor não dão acesso', () => {
  const a = createAuthorizer(load().access);
  for (const name of ['__proto__', 'constructor', 'toString', '*']) {
    assert.deepEqual(capabilitiesOf(a, user(name), 'varejo'), [], name);
    assert.deepEqual(capabilitiesOf(a, user('time-varejo'), name), [], name);
  }
});

test('login: padrões e o que vem do ambiente', () => {
  const { auth, warnings } = load();
  assert.deepEqual(auth, {
    issuer: AUTH.issuer, clientId: 'archlens', clientSecret: SECRET, sessionKey: KEY, publicUrl: 'https://archlens.exemplo.com',
    scopes: 'openid profile email', groupsClaim: 'groups', sessionHours: 8,
  });
  assert.deepEqual(warnings, []);
  assert.equal(load({ auth: { ...AUTH, publicUrl: 'http://localhost:5180/' } }).auth.publicUrl, 'http://localhost:5180');
});

test('login: cada campo errado é recusado, com o nome dele e sem o segredo', () => {
  const auth = extra => ({ auth: { ...AUTH, ...extra } });
  refused(auth({ issuer: undefined }), /auth: issuer/);
  refused(auth({ issuer: 'http://login.exemplo.com' }), /auth: issuer/);
  refused(auth({ clientId: ' ' }), /auth: clientId/);
  refused(auth({ clientSecretEnv: undefined }), /auth: clientSecretEnv/);
  for (const publicUrl of [undefined, 'archlens', 'https://a.b/archlens', 'https://a.b/?x=1', 'http://a.b', 'https://u:p@a.b']) refused(auth({ publicUrl }), /auth: publicUrl/);
  for (const sessionHours of [0, 25, 1.5, '8']) refused(auth({ sessionHours }), /auth: sessionHours/);
  refused(auth({ scopes: 'profile email' }), /auth: scopes/);
  refused(auth({ logoutUrl: 'sair' }), /auth: logoutUrl/);
  refused(auth({ groupsClaim: '' }), /auth: groupsClaim/);
  refused(auth({ clientSecret: SECRET }), /auth: campo desconhecido "clientSecret"/);
  refused({ auth: 'sim' }, /auth/);
  refused({}, /T_SECRET/, { env: { T_KEY: KEY } });
  refused({}, /T_KEY/, { env: { T_SECRET: SECRET } });
  refused({}, /T_KEY.*32 bytes.*openssl rand -base64 32/, { env: { T_SECRET: SECRET, T_KEY: 'k'.repeat(31) } });
});

test('os segredos do exemplo com Docker, que são públicos, só valem em *.localhost', () => {
  const example = readFileSync(new URL('../../../deploy/compose/exemplo/compose.yaml', import.meta.url), 'utf8');
  const written = name => new RegExp(`${name}: (\\S+)`).exec(example)[1];
  const PUBLIC = { T_SECRET: written('ARCHLENS_CLIENT_SECRET'), T_KEY: written('ARCHLENS_SESSION_KEY') };
  const real = { T_SECRET: SECRET, T_KEY: KEY };
  for (const name of Object.keys(PUBLIC)) refused({}, new RegExp(`${name}.*exemplo`), { env: { ...real, [name]: PUBLIC[name] } });
  for (const publicUrl of ['http://localhost:5180', 'https://archlens.localhost', 'https://archlens.localhost:8443']) {
    assert.ok(load({ auth: { ...AUTH, publicUrl } }, { env: PUBLIC }).auth);
  }
  refused({ auth: { ...AUTH, publicUrl: 'https://localhost.empresa.com' } }, /exemplo/, { env: PUBLIC });
});

test('permissões: precisam do login, de papel e de base que existam', () => {
  refused({ access: undefined }, /access/);
  refused({ auth: undefined }, /auth/);
  refused({ auth: false }, /auth/);
  refused({ access: { varejo: { x: 'admin' } } }, /papel desconhecido "admin"/);
  refused({ access: { varejo: { x: 'toString' } } }, /papel desconhecido "toString"/);
  refused({ access: { outra: { x: 'leitor' } } }, /"outra"/);
  refused({ access: { varejo: ['leitor'] } }, /access/);
  refused({ access: [] }, /access/);
});

test('base sem ninguém vira aviso', () => {
  const { warnings } = load({ access: { varejo: { a: 'leitor' }, corporativo: {} } });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /"corporativo"/);
});

test('--no-auth vence o arquivo e nem lê o segredo', () => {
  const c = load({}, { noAuth: true, env: {} });
  assert.equal(c.auth, false);
  assert.equal(c.access, undefined);
  assert.equal(load({ auth: false, access: undefined }).auth, false);
  assert.equal(load({ auth: undefined, access: undefined }).auth, undefined);
  assert.equal(loadConfig({ base: 'x', noAuth: true }).auth, false);
});

test('audit: o arquivo é relativo ao JSON, e só existe com login', () => {
  assert.equal(load().audit, undefined);
  assert.ok(load({ audit: { file: 'logs/acesso.jsonl' } }).audit.file.endsWith(join('logs', 'acesso.jsonl')));
  assert.match(load({ audit: { file: 'logs/acesso.jsonl' } }).audit.file, /archlens-auth-/);
  assert.deepEqual(load({ audit: {} }).audit, {});
  for (const audit of [[], 'x', null]) refused({ audit }, /^audit deve ser um objeto/);
  for (const file of [7, '']) refused({ audit: { file } }, /^audit\.file deve ser texto/);
  for (const auth of [undefined, false]) refused({ audit: {}, auth, access: undefined }, /^audit precisa do login: configure "auth"/);
  assert.equal(load({ audit: { file: 'x' } }, { noAuth: true, env: {} }).audit, undefined);
});

const LLM = { provider: 'openai', model: 'm', auth: 'none' };
test('limite por pessoa: dailyTokens e usage só com login, e a linha de comando não tira o teto', () => {
  assert.equal(load({ llm: { ...LLM, dailyTokens: 500 } }).llm.dailyTokens, 500);
  for (const dailyTokens of [0, 1.5, -1, '9', null]) refused({ llm: { ...LLM, dailyTokens } }, /llm: dailyTokens deve ser um inteiro positivo/);
  assert.match(load({ usage: { file: 'logs/uso.jsonl' } }).usage.file, /archlens-auth-.*uso\.jsonl$/);
  assert.equal(load().usage, undefined);
  for (const usage of [[], 'x', null]) refused({ usage }, /^usage deve ser um objeto/);
  refused({ usage: { file: 7 } }, /^usage\.file deve ser texto/);
  for (const auth of [undefined, false]) {
    refused({ usage: {}, auth, access: undefined }, /^usage precisa do login: configure "auth"/);
    refused({ llm: { ...LLM, dailyTokens: 9 }, auth, access: undefined }, /^llm\.dailyTokens precisa do login: configure "auth"/);
  }
  const open = load({ llm: { ...LLM, dailyTokens: 9 }, usage: { file: 'x' } }, { noAuth: true, env: {} });
  assert.equal(open.usage, undefined);
  assert.equal(open.llm.dailyTokens, undefined);
  assert.equal(load({ llm: { ...LLM, dailyTokens: 500 } }, { llm: { provider: 'openai', model: 'outro', auth: 'none' } }).llm.dailyTokens, 500);
});

const PROVIDERS = new URL('../../../deploy/login/', import.meta.url);
const FILLED = {
  'endereço do archlens': 'archlens.empresa.com.br', 'id do aplicativo': '6f3c-1', 'região': 'sa-east-1', 'id do user pool': 'sa-east-1_abc',
  'domínio do user pool': 'empresa', 'id do diretório': '11111111-2222-3333-4444-555555555555', 'endereço do okta': 'empresa.okta.com', 'endereço do keycloak': 'login.empresa.com.br', realm: 'empresa',
};
const WANTED = {
  keycloak: { groupsClaim: 'groups', scopes: 'openid profile email', logout: false },
  entra: { groupsClaim: 'roles', scopes: 'openid profile email', logout: false },
  okta: { groupsClaim: 'groups', scopes: 'openid profile email groups', logout: false },
  cognito: { groupsClaim: 'cognito:groups', scopes: 'openid profile email', logout: true },
};
test('os blocos prontos por provedor: só falta trocar o que está entre < e >', () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-login-'));
  assert.deepEqual(readdirSync(PROVIDERS).sort(), Object.keys(WANTED).map(n => `${n}.json`).sort());
  for (const [name, want] of Object.entries(WANTED)) {
    const raw = readFileSync(new URL(`${name}.json`, PROVIDERS), 'utf8');
    const load = text => {
      const { auth, access, ...rest } = JSON.parse(text);
      assert.deepEqual(rest, {}, name);
      const file = join(dir, `${name}.json`);
      writeFileSync(file, JSON.stringify({ bases: [{ id: 'corporativo', path: 'x' }], auth: { ...auth }, access, envFile: 'e' }));
      writeFileSync(join(dir, 'e'), `ARCHLENS_CLIENT_SECRET=s\nARCHLENS_SESSION_KEY=${'k'.repeat(32)}\n`);
      return loadConfig({ file });
    };
    assert.throws(() => load(raw), { code: 'E_GUI_CONFIG' }, name);
    const filled = raw.replace(/<([^>]+)>/g, (_, k) => FILLED[k] ?? assert.fail(`${name}: <${k}>`));
    const { auth, warnings } = load(filled);
    assert.deepEqual({ groupsClaim: auth.groupsClaim, scopes: auth.scopes, logout: Boolean(auth.logoutUrl) }, want, name);
    assert.deepEqual(warnings, [], name);
    if (auth.logoutUrl) assert.equal(new URL(auth.logoutUrl).searchParams.get('logout_uri'), 'https://archlens.empresa.com.br/');
    const { clientSecretEnv, sessionKeyEnv } = JSON.parse(raw).auth;
    assert.deepEqual([clientSecretEnv, sessionKeyEnv], ['ARCHLENS_CLIENT_SECRET', 'ARCHLENS_SESSION_KEY']);
  }
});

test('um campo de auth que ficou com o texto a trocar é dito pelo nome', () => {
  const env = { S: 's', K: 'k'.repeat(32) };
  const auth = { issuer: 'https://x.exemplo.com', clientId: 'a', clientSecretEnv: 'S', sessionKeyEnv: 'K', publicUrl: 'https://archlens.exemplo.com' };
  for (const [field, value] of [['clientId', '<id do aplicativo>'], ['issuer', 'https://login.exemplo.com/<realm>'], ['publicUrl', 'https://<endereço do archlens>']]) {
    assert.throws(() => checkAuth({ ...auth, [field]: value }, env), e => e.message.includes(field) && /<[^>]+>/.test(e.message));
  }
});
