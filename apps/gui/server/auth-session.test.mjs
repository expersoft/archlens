import test from 'node:test';
import assert from 'node:assert/strict';
import { createSessions } from './auth/session.ts';

const AUTH = { issuer: 'https://login.exemplo.com', clientId: 'archlens', clientSecret: 's', sessionKey: 'k'.repeat(32), publicUrl: 'https://archlens.exemplo.com', scopes: 'openid', groupsClaim: 'groups', sessionHours: 8 };
const ANA = { org: 'default', id: 'ana-1', name: 'Ana Sá', email: 'ana@exemplo.com', groups: ['time-varejo'] };
const LOGIN = { state: 'st', nonce: 'no', verifier: 'v'.repeat(43) };
const pair = setCookie => setCookie.split(';')[0];
const valueOf = setCookie => pair(setCookie).slice(pair(setCookie).indexOf('=') + 1);

test('sessão: ida e volta da pessoa, entre outros cookies', async () => {
  const s = createSessions(AUTH);
  const cookie = pair(await s.seal(ANA));
  assert.deepEqual(await s.open(cookie), ANA);
  assert.deepEqual(await s.open(`a=1; ${cookie}; b=2`), ANA);
  assert.deepEqual(await s.open(pair(await s.seal({ org: 'default', id: 'x', name: 'X', groups: [], incomplete: true }))), { org: 'default', id: 'x', name: 'X', groups: [], incomplete: true });
  assert.ok(!cookie.includes('ana'), 'o cookie não mostra o que traz');
});

test('login em curso: ida e volta, por 10 minutos', async () => {
  let now = new Date('2026-12-28T10:00:00Z');
  const s = createSessions(AUTH, () => now);
  const set = await s.sealLogin(LOGIN);
  assert.match(set, /; Max-Age=600;/);
  assert.deepEqual(await s.openLogin(pair(set)), LOGIN);
  now = new Date('2026-12-28T10:10:01Z');
  assert.equal(await s.openLogin(pair(set)), null);
});

test('sessão: qualquer dúvida é ninguém', async () => {
  let now = new Date('2026-12-28T10:00:00Z');
  const s = createSessions(AUTH, () => now);
  const cookie = pair(await s.seal(ANA));
  const name = cookie.slice(0, cookie.indexOf('='));
  for (const c of [undefined, '', 'a=1', `${name}=`, `${name}=qualquer`, `${name}=a.b.c.d.e`]) assert.equal(await s.open(c), null, String(c));
  const at = Math.floor(cookie.length / 2);
  assert.equal(await s.open(cookie.slice(0, at) + (cookie[at] === 'A' ? 'B' : 'A') + cookie.slice(at + 1)), null, 'um caractere trocado');
  for (const other of [{ sessionKey: 'z'.repeat(32) }, { issuer: 'https://outro.exemplo.com' }, { clientId: 'outro' }]) {
    assert.equal(await createSessions({ ...AUTH, ...other }, () => now).open(cookie), null, JSON.stringify(other));
  }
  now = new Date('2026-12-28T17:59:59Z');
  assert.deepEqual(await s.open(cookie), ANA);
  now = new Date('2026-12-28T18:00:01Z');
  assert.equal(await s.open(cookie), null, 'vencida');
});

test('o cookie do login não vale como sessão, nem o contrário', async () => {
  const s = createSessions(AUTH);
  const session = await s.seal(ANA), login = await s.sealLogin(LOGIN);
  const as = (nameFrom, valueFrom) => `${pair(nameFrom).split('=')[0]}=${valueOf(valueFrom)}`;
  assert.equal(await s.open(as(session, login)), null);
  assert.equal(await s.openLogin(as(login, session)), null);
});

test('atributos do cookie: com https e em localhost', async () => {
  const https = await createSessions(AUTH).seal(ANA);
  assert.match(https, /^__Host-archlens-session=/);
  assert.equal(https.slice(https.indexOf(';')), '; Path=/; Max-Age=28800; HttpOnly; SameSite=Lax; Secure');
  const http = await createSessions({ ...AUTH, publicUrl: 'http://localhost:5180' }).seal(ANA);
  assert.match(http, /^archlens-session=/);
  assert.equal(http.slice(http.indexOf(';')), '; Path=/; Max-Age=28800; HttpOnly; SameSite=Lax');
});

test('sair apaga os dois cookies, com os mesmos atributos', () => {
  assert.deepEqual(createSessions(AUTH).clear(), [
    '__Host-archlens-session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure',
    '__Host-archlens-login=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure',
  ]);
});

test('grupos demais para um cookie: a pessoa entra sem eles, e isso fica dito', async () => {
  const s = createSessions(AUTH);
  const cookie = pair(await s.seal({ ...ANA, groups: Array.from({ length: 150 }, () => crypto.randomUUID()) }));
  assert.ok(cookie.length < 4000, String(cookie.length));
  assert.deepEqual(await s.open(cookie), { ...ANA, groups: [], incomplete: true });
});
