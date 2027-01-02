// The copies of a base of the database: a json folder with its documentation beside, one made only when something changed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOCS_FILE, restoreBase } from '../../../scripts/lib/backup.ts';
import { openStore, resolveBase } from '../../../scripts/lib/store/index.ts';
import { startServer } from './app.ts';
import { loadConfig } from './config.ts';
import { backupOut, compare, copyIn } from './database/copy.ts';
import { testBases } from './test-database-base.ts';
import { testDatabase } from './test-postgres.ts';
import { testProxy } from './test-proxy.ts';

const CLI = fileURLToPath(new URL('../../../scripts/cli.ts', import.meta.url));
const temp = () => mkdtempSync(join(tmpdir(), 'archlens-pg-backup-'));
const element = (id, name = id) => ({ op: 'upsertElement', element: { id, type: 'application-component', name } });
const OPS = [element('app:loja/web', 'Web'), element('b'), { op: 'putDoc', id: 'app:loja/web', text: '  Como *funciona*\n' }];
const filesOf = dir => readdirSync(dir, { recursive: true }).map(String).filter(f => statSync(join(dir, f)).isFile()).sort();

async function start(t) {
  const d = await testDatabase(t);
  if (!d) return null;
  const bases = testBases(t, d.app);
  await bases.make(OPS, 'loja');
  const dir = temp(), out = join(dir, 'copias'), file = join(dir, 'gui.json');
  writeFileSync(join(dir, 'banco.env'), `T_APP=${d.url('app')}\n`);
  const json = more => writeFileSync(file, JSON.stringify({ port: 0, envFile: 'banco.env', databases: { principal: { urlEnv: 'T_APP' } }, bases: [{ id: 'tela', store: { kind: 'postgres', database: 'principal', base: 'loja' } }], ...more }));
  json({});
  const cli = (...args) => new Promise(ok => {
    execFile(process.execPath, [CLI, ...args], { cwd: dir, env: { PATH: process.env.PATH } }, (e, stdout, stderr) => {
      for (const secret of [d.app.user, d.app.password]) assert.ok(!(stdout + stderr).includes(secret), stdout + stderr);
      ok({ status: e ? e.code : 0, stdout, stderr });
    });
  });
  return { ...d, ...bases, dir, out, file, json, cli, there: { db: bases.db, name: 'principal', base: 'loja' } };
}
/** `db` that keeps what was asked of it. */
const counting = db => { const asked = []; return { asked, db: { ...db, withOrg: (org, mode, work, limits) => db.withOrg(org, mode, q => work((text, values) => { asked.push(text); return q(text, values); }), limits) } }; };
const until = async (what, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = what(); if (v) return v; await new Promise(r => setTimeout(r, 50)); } throw new Error('não aconteceu a tempo'); };

test('backup --config leva a base do banco, com a documentação à parte, e a pasta architecture abre na CLI', async t => {
  const d = await start(t);
  if (!d) return;
  const r = await d.cli('backup', '--config', d.file, '--out', d.out);
  assert.match(r.stdout, /✓ copias\/tela-\d{8}T\d{6}Z \(base "tela", versão/, r.stderr);
  const copy = join(d.out, readdirSync(d.out)[0]);
  assert.deepEqual(filesOf(copy).filter(f => !f.includes('notes')), ['architecture/archlens.json', 'architecture/model.json', 'archlens-backup.json', DOCS_FILE]);
  assert.deepEqual(JSON.parse(readFileSync(join(copy, DOCS_FILE), 'utf8')), { 'app:loja/web': await d.open('loja').readDoc('app:loja/web') });
  assert.equal((await d.cli('validate', join(copy, 'architecture'))).status, 0);
  assert.match((await d.cli('backup', '--config', d.file, '--out', d.out, '--base', 'x')).stderr, /a base "x" não está em/);
  assert.match((await d.cli('backup', 'x', '--out', d.out, '--if-changed')).stderr, /uso:/);
});

test('sem mudança, --if-changed só renova a data: a pasta muda de nome, o conteúdo não, e a base não é lida', async t => {
  const d = await start(t);
  if (!d) return;
  const { db, asked } = counting(d.db);
  const made = at => backupOut({ ...d.there, db, out: d.out, id: 'tela', keep: 2, ifChanged: true, now: () => new Date(at) });
  const first = await made('2027-01-01T00:00:00Z');
  const content = f => readFileSync(join(f.path, 'architecture/model.json'), 'utf8');
  const text = content(first);
  asked.length = 0;
  const second = await made('2027-01-02T00:00:00Z');
  assert.ok(second.renewed);
  assert.ok(!asked.some(q => /archlens\.(element|round|doc|view|relationship)\b/.test(q)), asked.join('\n'));
  assert.deepEqual(readdirSync(d.out), ['tela-20270102T000000Z']);
  assert.equal(content(second), text);
  assert.equal(second.info.at, '2027-01-02T00:00:00.000Z');
  // damaged meanwhile: not renewed, made again
  writeFileSync(join(second.path, 'architecture/model.json'), '{"elements":[],"relationships":[]}');
  assert.equal((await made('2027-01-03T00:00:00Z')).renewed, undefined);
  // with a change, another; and only the newest stay
  await d.make([element('c')], 'loja');
  assert.equal((await made('2027-01-04T00:00:00Z')).renewed, undefined);
  assert.deepEqual(readdirSync(d.out).sort(), ['tela-20270103T000000Z', 'tela-20270104T000000Z']);
  // without --if-changed, always another
  await backupOut({ ...d.there, out: d.out, id: 'tela', now: () => new Date('2027-01-05T00:00:00Z') });
  assert.equal(readdirSync(d.out).length, 3);
});

test('a agendada usa o mesmo arquivo e o mesmo .env do servidor, e não põe segredo na linha de comando', async t => {
  const d = await start(t);
  if (!d) return;
  d.json({ backup: { dir: 'copias', everyHours: 1, keep: 2 } });
  const srv = await startServer({ config: loadConfig({ file: d.file }) });
  t.after(() => srv.close());
  await srv.ready;
  const name = await until(() => existsSync(d.out) && readdirSync(d.out).find(f => f.startsWith('tela-')));
  assert.ok(existsSync(join(d.out, name, DOCS_FILE)));
});

test('banco fora: a cópia falha sem dizer o endereço, e as antigas ficam', async t => {
  const d = await start(t);
  if (!d) return;
  const proxy = await testProxy(d.app);
  t.after(() => proxy.close());
  writeFileSync(join(d.dir, 'banco.env'), `T_APP=${Object.assign(new URL(d.url('app')), { port: String(proxy.port) }).href}\n`);
  const run = () => d.cli('backup', '--config', d.file, '--out', d.out, '--base', 'tela', '--if-changed');
  assert.equal((await run()).status, 0);
  const before = readdirSync(d.out);
  proxy.down();
  const r = await run();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /E_STORE_UNREACHABLE/);
  assert.ok(!r.stderr.includes(String(proxy.port)));
  assert.deepEqual(readdirSync(d.out), before);
});

test('a cópia volta ao banco por store copy, com a documentação e o id app:loja/web; restore recusa e diz o comando', async t => {
  const d = await start(t);
  if (!d) return;
  const { path } = await backupOut({ ...d.there, out: d.out, id: 'tela' });
  const before = await d.open('loja').read();
  await d.make([{ op: 'removeElement', id: 'app:loja/web' }], 'loja');
  assert.ok((await compare({ source: path, ...d.there })).includes('element:app:loja/web'));
  await copyIn({ source: path, ...d.there, replace: true });
  const after = await d.open('loja').read();
  assert.deepEqual([after.version, after.docs], [before.version, before.docs]);
  await assert.rejects(restoreBase(path, join(d.dir, 'nova')), { code: 'E_BACKUP_INVALID', message: /archlens store copy .* --to/ });
  assert.equal(existsSync(join(d.dir, 'nova')), false);
  // without documentation, it is a folder like any other
  await d.make(OPS.slice(0, 2), 'seca');
  const dry = await backupOut({ ...d.there, base: 'seca', out: d.out, id: 'seca' });
  await restoreBase(dry.path, join(d.dir, 'nova'));
  assert.equal(await openStore(resolveBase(join(d.dir, 'nova'))).version(), dry.info.version);
});

test('uma base restaurada pela metade não vira cópia, nem com --if-changed', async t => {
  const d = await start(t);
  if (!d) return;
  const rows = await d.sql('select * from archlens.element');
  await d.sql('delete from archlens.element');
  await assert.rejects(backupOut({ ...d.there, out: d.out, id: 'tela', ifChanged: true }), e => e.unreachable === true);
  assert.ok(!existsSync(d.out) || !readdirSync(d.out).length);
  for (const row of rows) await d.sql('insert into archlens.element select * from json_populate_record(null::archlens.element, $1)', [JSON.stringify(row)]);
  const made = await backupOut({ ...d.there, out: d.out, id: 'tela', ifChanged: true });
  assert.ok(!made.renewed);
});
