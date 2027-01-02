// The schema of the database: made by steps, once, and never without an organization.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from './database/connect.ts';
import { assertSchema, migrate, SCHEMA_VERSION, STEPS } from './database/schema.ts';
import { testDatabase } from './test-postgres.ts';

const open = (t, c, opts) => { const db = openDatabase(c, opts); t.after(() => db.close()); return db; };
const read = (db, work) => db.withOrg('default', 'read', work);

/** What the isolation asks of every table and index of the schema; `migration` is the only one of nobody. */
async function lacking(d) {
  const tables = await d.sql(`
    select c.relname as name, c.relrowsecurity and c.relforcerowsecurity as forced,
      exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'org_id' and a.attnotnull) as org,
      (select count(*)::int from pg_policies p where p.schemaname = 'archlens' and p.tablename = c.relname and p.cmd = 'ALL' and p.qual like '%app.org_id%' and p.with_check like '%app.org_id%') as policies
    from pg_class c where c.relnamespace = 'archlens'::regnamespace and c.relkind in ('r', 'p') and c.relname <> 'migration' order by 1`);
  const indexes = await d.sql(`
    select i.indexrelid::regclass::text as name from pg_index i join pg_class c on c.oid = i.indrelid join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
    where c.relnamespace = 'archlens'::regnamespace and c.relname <> 'migration' and a.attname <> 'org_id'`);
  assert.ok(tables.length >= 8);
  return [...tables.filter(r => !r.forced || !r.org || r.policies !== 1).map(r => r.name), ...indexes.map(r => r.name)];
}

test('migrar cria, migrar de novo não faz nada, duas ao mesmo tempo se esperam', async t => {
  const d = await testDatabase(t, { migrated: false });
  if (!d) return;
  const two = await Promise.all([migrate(d.admin, d.app), migrate(d.admin, d.app)]);
  assert.deepEqual(two.flatMap(r => r.applied).sort(), STEPS.map(s => s.name).sort());
  assert.deepEqual(two.map(r => r.to), [SCHEMA_VERSION, SCHEMA_VERSION]);
  assert.deepEqual(await migrate(d.admin, d.app), { from: SCHEMA_VERSION, to: SCHEMA_VERSION, applied: [] });
});

test('toda tabela tem org_id, política e RLS forçada, e todo índice começa por org_id', async t => {
  const d = await testDatabase(t);
  if (!d) return;
  assert.deepEqual(await lacking(d), []);
  await d.sql('create table archlens.solta (id text primary key); create table archlens.aberta (org_id text not null); create index aberta_x on archlens.element (name)');
  assert.deepEqual(await lacking(d), ['aberta', 'solta', 'archlens.solta_pkey', 'archlens.aberta_x']); // the test itself sees it
});

test('um passo que falha não deixa nada dele, e os anteriores ficam', async t => {
  const d = await testDatabase(t, { migrated: false });
  if (!d) return;
  const bad = { number: 2, name: 'ruim', compatible: true, sql: 'create table archlens.meia (org_id text); select 1/0' };
  await assert.rejects(migrate(d.admin, d.app, { steps: [STEPS[0], bad] }), { code: 'E_STORE_DATABASE', message: /22012/ });
  assert.deepEqual(await d.sql('select number from archlens.migration'), [{ number: 1 }]);
  assert.deepEqual(await d.sql(`select to_regclass('archlens.meia') as t`), [{ t: null }]);
  assert.deepEqual((await migrate(d.admin, d.app, { steps: [STEPS[0], { ...bad, sql: 'select 1' }] })).applied, ['ruim']);
});

test('banco sem esquema, esquema novo sem compatibilidade: recusa; novo compatível: abre', async t => {
  const d = await testDatabase(t, { migrated: false });
  if (!d) return;
  const db = open(t, d.app);
  await assert.rejects(read(db, assertSchema), e => e.code === 'E_STORE_SCHEMA' && /atualizado por quem administra/.test(e.message) && /db migrate/.test(e.admin));
  await migrate(d.admin, d.app);
  await read(db, assertSchema);
  await d.sql(`insert into archlens.migration values (99, 'futuro', true)`);
  await read(db, assertSchema);
  await d.sql('update archlens.migration set compatible = false where number = 99');
  await assert.rejects(read(db, assertSchema), { code: 'E_STORE_SCHEMA', message: /mais nova/ });
  await d.sql('delete from archlens.migration');
  await assert.rejects(read(db, assertSchema), { code: 'E_STORE_SCHEMA' });
});

test('o endereço de quem tem o esquema não precisa ser o mesmo: o papel da aplicação só recebe o que usa', async t => {
  const d = await testDatabase(t);
  if (!d) return;
  const rows = await d.sql(`select table_name as t, string_agg(lower(privilege_type), ',' order by privilege_type) as can from information_schema.role_table_grants where table_schema = 'archlens' and grantee = $1 group by 1 order by 1`, [d.app.user]);
  const can = Object.fromEntries(rows.map(r => [r.t, r.can]));
  assert.deepEqual([can.migration, can.base, can.change, can.element], ['select', 'insert,select,update', 'insert,select', 'delete,insert,select,update']);
});
