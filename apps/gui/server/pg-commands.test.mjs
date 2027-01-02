// "archlens db": what the administrator runs, and what it says when something is not right.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromGui } from '../../../scripts/lib/cli/gui.ts';
import { oldServer } from './database/commands.ts';
import { testDatabase } from './test-postgres.ts';

const CLI = fileURLToPath(new URL('../../../scripts/cli.ts', import.meta.url));
/** `cli(...args)` over a config file with the database `d`; nothing of its address may come out. */
function commands(d, change = {}, more = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-db-'));
  const file = join(dir, 'archlens-gui.json');
  writeFileSync(file, JSON.stringify({ databases: { principal: { urlEnv: 'T_APP', adminUrlEnv: 'T_ADMIN', ...change } }, bases: [], ...more }));
  const env = { PATH: process.env.PATH, T_APP: d.url('app'), T_ADMIN: d.url('admin') };
  return (args, vars = {}) => new Promise(ok => {
    execFile(process.execPath, [CLI, ...args, '--config', file], { env: { ...env, ...vars } }, (e, stdout, stderr) => {
      for (const c of [d.app, d.admin]) for (const secret of [c.user, c.password, c.host]) assert.ok(!(stdout + stderr).includes(secret), `saiu "${secret}": ${stdout}${stderr}`);
      ok({ code: e ? e.code : 0, stdout, stderr });
    });
  });
}

test('db migrate cria o esquema; de novo, diz que está em dia', async t => {
  const d = await testDatabase(t, { migrated: false });
  if (!d) return;
  const cli = commands(d);
  const first = await cli(['db', 'migrate']);
  assert.match(first.stdout, /✓ principal: esquema criado \(versão 1\)/, first.stderr);
  assert.match((await cli(['db', 'migrate'])).stdout, /✓ principal: esquema em dia \(versão 1\)/);
});

test('db check aprova o banco pronto, item a item', async t => {
  const d = await testDatabase(t);
  if (!d) return;
  const { code, stdout, stderr } = await commands(d)(['db', 'check']);
  assert.equal(code, 0, stderr);
  for (const what of [/principal: o banco respondeu/, /PostgreSQL 1[6-9]/, /esquema em dia \(versão 1\)/, /permissões/, /isolamento/]) assert.match(stdout, what);
  assert.match(stderr, /aviso: principal: .*sem TLS/); // it is this machine
});

test('db check não precisa do endereço de administração; db migrate diz o que falta', async t => {
  const d = await testDatabase(t);
  if (!d) return;
  const cli = commands(d, { adminUrlEnv: undefined });
  assert.equal((await cli(['db', 'check'])).code, 0);
  const { code, stderr } = await cli(['db', 'migrate']);
  assert.equal(code, 1);
  assert.match(stderr, /falta adminUrlEnv/);
});

test('db check reprova cada problema com o que fazer, e sai com 1', async t => {
  const d = await testDatabase(t, { migrated: false });
  if (!d) return;
  const cli = commands(d);
  const says = async (pattern, env) => { const r = await cli(['db', 'check'], env); assert.equal(r.code, 1, r.stdout); assert.match(r.stderr, pattern); };
  await says(/✗ principal: .*db migrate/);
  await cli(['db', 'migrate']);
  await says(/✗ principal: .*usuário ou a senha/, { T_APP: d.url('app').replace(/:[^:@]+@/, ':outra@') });
  await says(/✗ principal: .*esse banco não existe/, { T_APP: d.url('app').replace(/\/[^/]+$/, '/nao-ha') });
  await says(/✗ principal: .*não respondeu \(ECONNREFUSED\)/, { T_APP: d.url('app').replace(/:\d+\//, ':1/') });
  await d.sql(`revoke update on archlens.element from ${d.app.user}`);
  await says(/✗ principal: .*permissão.*element.*db migrate/);
  await cli(['db', 'migrate']);
  await d.sql('alter table archlens.view disable row level security');
  await says(/✗ principal: .*isolamento.*view/);
  await d.sql('alter table archlens.view enable row level security; alter table archlens.view no force row level security');
  await says(/✗ principal: .*isolamento.*view/);
});

test('PostgreSQL mais antigo que o 16 é recusado', () => {
  assert.match(oldServer(150_004), /PostgreSQL 15.*16 ou mais novo/);
  assert.equal(oldServer(160_000), null);
});

test('papel da aplicação que é o dono, superusuário ou BYPASSRLS: migrate recusa e check reprova', async t => {
  const d = await testDatabase(t);
  if (!d) return;
  const cli = commands(d);
  const both = async (env = {}) => {
    for (const sub of ['migrate', 'check']) {
      const r = await cli(['db', sub], env);
      assert.equal(r.code, 1, sub);
      assert.match(r.stderr, /isolamento.*um usuário só para a aplicação/, sub);
    }
  };
  await both({ T_APP: d.url('admin') });
  for (const power of ['superuser', 'bypassrls']) {
    await d.sql(`alter role ${d.app.user} ${power}`);
    await both();
    await d.sql(`alter role ${d.app.user} no${power}`);
  }
  await d.sql(`grant ${d.admin.user} to ${d.app.user}`);
  await both();
});

test('o usuário da aplicação que ainda não foi criado: migrate diz o que criar', async t => {
  const d = await testDatabase(t, { migrated: false });
  if (!d) return;
  const r = await commands(d)(['db', 'migrate'], { T_APP: d.url('app').replace('app_', 'ninguem_') });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /usuário da aplicação.*não existe/);
  assert.deepEqual(await d.sql(`select to_regnamespace('archlens')::text as s`), [{ s: null }]);
});

test('uso: sem subcomando, sem --config, ou com um config sem bancos', async () => {
  const run = args => new Promise(ok => execFile(process.execPath, [CLI, ...args], (e, _o, stderr) => ok([e?.code, stderr])));
  for (const args of [['db'], ['db', 'outro', '--config', 'x'], ['db', 'check'], ['db', 'migrate', '--config']]) {
    const [code, stderr] = await run(args);
    assert.equal(code, 1);
    assert.match(stderr, /uso: archlens db migrate\|check --config/);
  }
  const file = join(mkdtempSync(join(tmpdir(), 'archlens-db-')), 'g.json');
  writeFileSync(file, '{"bases":[]}');
  assert.match((await run(['db', 'check', '--config', file]))[1], /não tem bancos/);
});

test('sem as dependências da GUI, diz como instalar', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-gui-'));
  writeFileSync(join(dir, 'um.ts'), `import 'pacote-que-nao-ha';`);
  await assert.rejects(fromGui('um.ts', new URL(`file://${dir}/`)), { exitCode: 1, message: /npm --prefix apps\/gui ci/ });
  writeFileSync(join(dir, 'dois.ts'), `throw new Error('outro');`);
  await assert.rejects(fromGui('dois.ts', new URL(`file://${dir}/`)), /^Error: outro/);
});

test('os comandos do banco só leem o que é do banco: o logo que falta não os impede', async t => {
  const d = await testDatabase(t, { migrated: false });
  if (!d) return;
  const cli = commands(d, {}, { brand: { logo: 'logo.svg' } });
  const { code, stderr } = await cli(['db', 'migrate']);
  assert.equal(code, 0, stderr);
});
