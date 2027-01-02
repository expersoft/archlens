// The databases of archlens-gui.json: where a base without a folder is, and the address of its database, which is never in the file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { loadConfig } from './config.ts';
import { connectionOf } from './database/settings.ts';

const dir = mkdtempSync(join(tmpdir(), 'archlens-db-cfg-'));
const URL_OK = 'postgres://usuario-x:segredo-x@db.interno:6000/arquitetura';
const DB = { principal: { urlEnv: 'T_DB_URL' } };
const store = (extra = {}) => ({ kind: 'postgres', database: 'principal', ...extra });
const load = (cfg, env = { T_DB_URL: URL_OK }) => {
  const file = join(dir, 'gui.json');
  writeFileSync(file, JSON.stringify(cfg));
  writeFileSync(join(dir, '.env'), Object.entries(env).map(([k, v]) => `${k}='${v}'`).join('\n'));
  return loadConfig({ file });
};
const refused = (cfg, pattern, env) => {
  let e;
  try { load(cfg, env); } catch (x) { e = x; }
  assert.equal(e?.code, 'E_GUI_CONFIG', JSON.stringify(cfg));
  assert.match(e.message, pattern);
  assert.doesNotMatch(e.message, /segredo-x|usuario-x|db\.interno/);
  return e;
};
const conn = (url, more = {}) => connectionOf({ principal: { urlEnv: 'U', tls: 'verify', ...more } }, 'principal', { U: url });

test('base num banco: path e store são exclusivos, e base vale o id', () => {
  const c = load({ databases: DB, bases: [{ id: 'loja', name: 'Loja', store: store() }, { id: 'b', store: store({ base: 'varejo' }) }, { id: 'c', path: 'x' }] });
  assert.deepEqual(c.bases, [
    { id: 'loja', name: 'Loja', at: { database: 'principal', base: 'loja' } }, { id: 'b', at: { database: 'principal', base: 'varejo' } }, { id: 'c', path: join(dir, 'x') },
  ]);
  assert.deepEqual(c.databases, { principal: { urlEnv: 'T_DB_URL', tls: 'verify' } });
  assert.equal(c.file, join(dir, 'gui.json'));
  refused({ databases: DB, bases: [{ id: 'a', path: 'x', store: store() }] }, /path ou store, não os dois/);
  refused({ databases: DB, bases: [{ id: 'a' }] }, /path/);
  refused({ databases: DB, bases: [{ id: 'a', store: { ...store(), database: 'outro' } }] }, /"outro" não está em databases/);
  refused({ databases: DB, bases: [{ id: 'a', store: { ...store(), kind: 'mysql' } }] }, /kind deve ser "postgres"/);
  refused({ databases: DB, bases: [{ id: 'a', store: { ...store(), url: URL_OK } }] }, /campo desconhecido "url"/);
});

test('endereço escrito no JSON é recusado, sem repeti-lo', () => {
  refused({ databases: { principal: { urlEnv: URL_OK } }, bases: [] }, /nome de uma variável/);
  refused({ databases: { principal: { urlEnv: 'U', adminUrlEnv: URL_OK } }, bases: [] }, /adminUrlEnv.*nome de uma variável/);
  refused({ databases: { principal: { url: URL_OK } }, bases: [] }, /campo desconhecido "url"/);
  refused({ databases: { principal: {} }, bases: [] }, /urlEnv é obrigatório/);
});

test('a variável que falta é dita pelo nome; a ruim, sem o valor; a de um banco sem uso não faz falta', () => {
  const bases = [{ id: 'a', store: store() }];
  refused({ databases: DB, bases }, /T_DB_URL não está definida/, {});
  for (const bad of ['usuario-x:segredo-x', 'https://usuario-x:segredo-x@h/x', 'postgres://usuario-x:segredo-x@h', 'postgres://h/x', 'postgres://u:%zz@h/x']) refused({ databases: DB, bases }, /T_DB_URL/, { T_DB_URL: bad });
  assert.deepEqual(load({ databases: DB, bases: [] }, {}).bases, []);
});

test('o endereço é desmontado, com usuário e senha decodificados', () => {
  assert.deepEqual(conn('postgresql://ana%40x:a%2Fb@db.interno/arq'), { host: 'db.interno', port: 5432, database: 'arq', user: 'ana@x', password: 'a/b', tls: {} });
  assert.equal(conn('postgres://u@[::1]:5433/x').host, '::1');
  assert.deepEqual(conn('postgres://u@/x?host=/run/postgresql'), { host: '/run/postgresql', port: 5432, database: 'x', user: 'u', tls: false });
});

test('TLS: conferido por padrão; sem ele só nesta máquina; "off" avisa; a autoridade vem de um arquivo', () => {
  assert.deepEqual(conn('postgres://u:p@db.interno/x').tls, {});
  for (const h of ['localhost', '127.0.0.1', '[::1]']) assert.equal(conn(`postgres://u:p@${h}/x`).tls, false, h);
  assert.equal(conn('postgres://u:p@db.interno/x', { tls: 'off' }).tls, false);
  const off = load({ databases: { principal: { ...DB.principal, tls: 'off' } }, bases: [{ id: 'a', store: store() }] });
  assert.match(off.warnings[0], /"principal" sem TLS/);
  writeFileSync(join(dir, 'ca.pem'), 'CERTIFICADO');
  const ca = load({ databases: { principal: { ...DB.principal, caFile: 'ca.pem' } }, bases: [] });
  assert.equal(ca.databases.principal.ca, 'CERTIFICADO');
  assert.deepEqual(conn('postgres://u:p@localhost/x', { ca: 'C' }).tls, { ca: 'C' }); // who gives one wants it checked
  refused({ databases: { principal: { ...DB.principal, caFile: 'nao-ha.pem' } }, bases: [] }, /caFile/);
  refused({ databases: { principal: { ...DB.principal, tls: 'on' } }, bases: [] }, /tls só aceita "off"/);
});

for (const p of ['sslmode=disable', 'sslmode=no-verify', 'sslrootcert=/x', 'options=-c%20a', 'host=/a&host=/b']) {
  test(`"${p}" no endereço é recusado`, () => { refused({ databases: DB, bases: [{ id: 'a', store: store() }] }, /T_DB_URL/, { T_DB_URL: `${URL_OK}?${p}` }); });
}

test('duas entradas para a mesma base são recusadas, também por dois nomes do mesmo banco', () => {
  refused({ databases: DB, bases: [{ id: 'a', store: store({ base: 'x' }) }, { id: 'b', store: store({ base: 'x' }) }] }, /"a" e "b" apontam para a mesma base/);
  const two = { principal: { urlEnv: 'A' }, segundo: { urlEnv: 'B' } };
  const bases = [{ id: 'a', store: store({ base: 'x' }) }, { id: 'b', store: { ...store({ base: 'x' }), database: 'segundo' } }];
  refused({ databases: two, bases }, /mesma base/, { A: URL_OK, B: URL_OK.replace('usuario-x', 'outro') });
  assert.equal(load({ databases: two, bases }, { A: URL_OK, B: URL_OK.replace('/arquitetura', '/outra') }).bases.length, 2);
});

test('create num banco só aceita true; numa pasta, json ou markdown', () => {
  assert.equal(load({ databases: DB, bases: [{ id: 'a', create: true, store: store() }] }).bases[0].create, true);
  refused({ databases: DB, bases: [{ id: 'a', create: 'json', store: store() }] }, /create deve ser true/);
  refused({ bases: [{ id: 'a', create: true, path: 'x' }] }, /create deve ser "json" ou "markdown"/);
});

test('uma base em pasta, sem databases, é lida como antes', () => {
  const c = load({ bases: [{ id: 'a', path: 'x' }] });
  assert.deepEqual(c.bases, [{ id: 'a', path: join(dir, 'x') }]);
  assert.ok(!('databases' in c) && !('env' in c) && !('warnings' in c));
});

test('a pasta das cópias só é comparada com bases que têm pasta', () => {
  assert.equal(load({ databases: DB, backup: { dir: 'copias' }, bases: [{ id: 'a', store: store() }] }).backup.keep, 14);
});

test('quem não tem base em banco não carrega o driver', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-sem-banco-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const code = `
    import { createRequire } from 'node:module';
    import { initBase } from ${JSON.stringify(new URL('../../../scripts/lib/store/config.ts', import.meta.url).href)};
    import { startServer } from ${JSON.stringify(new URL('index.ts', import.meta.url).href)};
    initBase(${JSON.stringify(join(dir, 'b'))}, { name: 'B', store: { kind: 'json' } });
    const srv = await startServer({ config: { port: 0, bases: [{ id: 'b', path: ${JSON.stringify(join(dir, 'b'))} }] } });
    await srv.ready;
    const res = await fetch(srv.url + '/api/bases/b/catalog');
    console.log(res.status, Object.keys(createRequire(import.meta.url).cache).filter(f => /node_modules.pg/.test(f)).length);
    await srv.close();`;
  const { stdout, stderr } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', code]);
  assert.equal(stdout.trim().split('\n').at(-1), '200 0', stderr);
});
