// One organization never sees or touches another, even by somebody who writes SQL as the user of the application.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TLSSocket } from 'node:tls';
import { inspect } from 'node:util';
import { openDatabase } from './database/connect.ts';
import { testDatabase } from './test-postgres.ts';

const open = (t, c, opts) => { const db = openDatabase(c, opts); t.after(() => db.close()); return db; };
const ID = '00000000-0000-4000-8000-000000000000';
/** A row of each table: the key columns, and what else it cannot go without. */
const ROWS = {
  base: [`id, seq, apply_id`, `'b', 1, '${ID}'`], element: [`base_id, id, position, data`, `'b', 'e', 0, '{}'`], relationship: [`base_id, id, position, data`, `'b', 'r', 0, '{}'`],
  view: [`base_id, key, position, data`, `'b', 'v', 0, '{}'`], doc: [`base_id, element_id, text`, `'b', 'e', 'x'`], note: [`base_id, name, text`, `'b', 'notes', 'x'`],
  round: [`base_id, position, data`, `'b', 0, '{}'`], change: [`base_id, seq, ref, apply_id, op`, `'b', 1, 'element:e', '${ID}', 'insert'`],
};
const TABLES = Object.keys(ROWS);
const insert = (table, org, more = '') => `insert into archlens.${table} (org_id, ${ROWS[table][0]}) values ('${org}', ${more || ROWS[table][1]})`;
const withRows = async (t, opts) => {
  const d = await testDatabase(t, opts);
  if (d) for (const org of ['default', 'outra']) for (const table of TABLES) await d.sql(insert(table, org));
  return d;
};
const refusal = p => p.then(() => null, e => e);

for (const through of ['direct', 'pgbouncer']) {
  test(`${through}: cada organização só vê as suas linhas, em toda tabela`, async t => {
    const d = await withRows(t, { through });
    if (!d) return;
    const db = open(t, d.app);
    for (const table of TABLES) {
      assert.deepEqual(await db.withOrg('outra', 'read', q => q(`select org_id from archlens.${table}`)), [{ org_id: 'outra' }], table);
    }
  });

  test(`${through}: sem organização, zero linhas em toda tabela, e gravar é recusado, também na conexão que já teve uma`, async t => {
    const d = await withRows(t, { through });
    if (!d) return;
    const db = open(t, d.app);
    const without = work => db.withOrg('default', 'write', async q => { await q(`select set_config('app.org_id', '', true)`); return work(q); });
    await refusal(db.withOrg('outra', 'write', q => q('select 1/0'))); // the connection comes back from a failure
    for (const table of TABLES) {
      assert.deepEqual(await without(q => q(`select * from archlens.${table}`)), [], table);
      for (const org of ['default', '']) assert.equal((await refusal(without(q => q(insert(table, org)))))?.sqlstate, '42501', table);
    }
    await assert.rejects(db.withOrg('', 'read', async () => {}), /nenhuma organização/);
  });
}

test('ler, mudar, apagar e inserir na outra organização: nada acontece, em toda tabela', async t => {
  const d = await withRows(t);
  if (!d) return;
  const db = open(t, d.app);
  const was = await Promise.all(TABLES.map(table => d.sql(`select * from archlens.${table} where org_id = 'outra'`)));
  for (const table of TABLES) {
    const mine = text => db.withOrg('default', 'write', q => q(text));
    assert.deepEqual(await mine(`select * from archlens.${table} where org_id = 'outra'`), [], table);
    if (table !== 'change') assert.deepEqual(await mine(`update archlens.${table} set org_id = 'outra' where org_id = 'outra' returning 1`), [], table);
    if (!['base', 'change'].includes(table)) assert.deepEqual(await mine(`delete from archlens.${table} where org_id = 'outra' returning 1`), [], table);
    assert.equal((await refusal(mine(insert(table, 'outra')))).sqlstate, '42501', table);
    if (table !== 'change') assert.equal((await refusal(mine(`update archlens.${table} set org_id = 'outra'`))).sqlstate, '42501', table); // giving a row away
  }
  assert.deepEqual(await Promise.all(TABLES.map(table => d.sql(`select * from archlens.${table} where org_id = 'outra'`))), was);
});

test('a conexão devolvida ao pool não lembra da organização, também depois de uma falha', async t => {
  const d = await withRows(t);
  if (!d) return;
  const db = open(t, d.app, { max: 1 });
  const pid = q => q('select pg_backend_pid() as pid');
  const [first] = await db.withOrg('default', 'read', pid);
  await refusal(db.withOrg('default', 'write', q => q('select 1/0')));
  const [again] = await db.withOrg('outra', 'read', pid);
  assert.deepEqual(again, first); // the same one
  assert.deepEqual(await db.withOrg('outra', 'read', q => q('select org_id from archlens.element')), [{ org_id: 'outra' }]);
});

test('o papel da aplicação não cria, não altera tabela, não desliga a RLS e não esvazia', async t => {
  const d = await withRows(t);
  if (!d) return;
  const db = open(t, d.app);
  for (const text of ['create table archlens.x (a int)', 'alter table archlens.element add column x int', 'alter table archlens.element disable row level security',
    'drop policy organization on archlens.element', 'truncate archlens.element', 'delete from archlens.base', 'delete from archlens.change', `insert into archlens.migration values (9, 'x', true)`]) {
    assert.equal((await refusal(db.withOrg('default', 'write', q => q(text))))?.sqlstate, '42501', text);
  }
});

test('ler não grava', async t => {
  const d = await withRows(t);
  if (!d) return;
  assert.equal((await refusal(open(t, d.app).withOrg('default', 'read', q => q('delete from archlens.element')))).sqlstate, '25006');
});

test('uma falha engolida no meio não passa por gravação', async t => {
  const d = await withRows(t);
  if (!d) return;
  await assert.rejects(open(t, d.app).withOrg('default', 'write', async q => { await q('delete from archlens.element'); await refusal(q('select 1/0')); }), /desfez/);
  assert.equal((await d.sql(`select 1 from archlens.element where org_id = 'default'`)).length, 1);
});

test('nenhum erro traz endereço, usuário ou senha', async t => {
  const d = await testDatabase(t);
  if (!d) return;
  for (const wrong of [{ ...d.app, password: 'segredo-x' }, { ...d.app, password: undefined }, { ...d.app, port: 1 }, { ...d.app, database: 'nao-ha-banco' }, { ...d.app, host: 'nao.existe.invalid' }, { ...d.app, user: 'ninguem-x' }]) {
    const e = await refusal(open(t, wrong, { name: 'principal' }).withOrg('default', 'read', q => q('select 1')));
    assert.deepEqual([e?.code, e?.unreachable], ['E_STORE_UNREACHABLE', true]);
    assert.match(e.message, /o banco "principal" não respondeu/);
    for (const text of [inspect(e, { depth: 9, showHidden: true }), JSON.stringify(e)]) for (const secret of [wrong.user, wrong.host, 'segredo-x', wrong.database]) assert.ok(!text.includes(secret), `${secret} em ${text}`);
  }
});

test('variáveis PG* do servidor não mudam a conexão', async t => {
  const d = await testDatabase(t);
  if (!d) return;
  Object.assign(process.env, { PGPASSWORD: d.app.password, PGSSLMODE: 'require', PGUSER: 'x' });
  t.after(() => { for (const k of ['PGPASSWORD', 'PGSSLMODE', 'PGUSER']) delete process.env[k]; });
  assert.deepEqual(await open(t, d.app).withOrg('default', 'read', q => q('select 1 as um')), [{ um: 1 }]);
  assert.equal((await refusal(open(t, { ...d.app, password: undefined }).withOrg('default', 'read', q => q('select 1'))))?.unreachable, true);
});

test('o certificado é conferido: com a autoridade abre; sem ela, sem contato', async t => {
  const d = await testDatabase(t);
  if (!d) return;
  const dir = mkdtempSync(join(tmpdir(), 'archlens-tls-'));
  const made = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', join(dir, 'k'), '-out', join(dir, 'c')]);
  assert.equal(made.status, 0);
  const [key, cert] = [readFileSync(join(dir, 'k')), readFileSync(join(dir, 'c'), 'utf8')];
  const sockets = new Set();
  const front = createServer(plain => { // what PostgreSQL does with TLS on: says S, and the rest goes cipher
    sockets.add(plain.on('error', () => {}));
    plain.once('data', () => {
      plain.write('S');
      const safe = new TLSSocket(plain, { isServer: true, key, cert });
      const back = connect(d.app.port, d.app.host);
      for (const s of [safe, back]) s.on('error', () => { safe.destroy(); back.destroy(); });
      safe.pipe(back).pipe(safe);
    });
  });
  await new Promise(done => front.listen(0, '127.0.0.1', done));
  t.after(() => { for (const s of sockets) s.destroy(); front.close(); });
  const at = tls => ({ ...d.app, host: 'localhost', port: front.address().port, tls });
  assert.deepEqual(await open(t, at({ ca: cert })).withOrg('default', 'read', q => q('select 1 as um')), [{ um: 1 }]);
  const e = await refusal(open(t, at({})).withOrg('default', 'read', q => q('select 1')));
  assert.deepEqual([e.unreachable, e.sqlstate], [true, 'DEPTH_ZERO_SELF_SIGNED_CERT']);
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  t.after(() => { delete process.env.NODE_TLS_REJECT_UNAUTHORIZED; });
  assert.equal((await refusal(open(t, at({})).withOrg('default', 'read', q => q('select 1'))))?.unreachable, true);
});
