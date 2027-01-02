// The copies the server makes by itself: when, one base at a time, and never at the cost of serving.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './app.ts';
import { createBaseRegistry } from './bases.ts';
import { scheduleBackups } from './backup-schedule.ts';
import { loadConfig } from './config.ts';
import { startupLines } from './startup.ts';

const example = fileURLToPath(new URL('../../../examples/telemedicina/architecture', import.meta.url));
const temp = () => mkdtempSync(join(tmpdir(), 'archlens-schedule-'));
const HOUR = 3600_000;
const START = Date.parse('2027-01-01T00:00:00Z');
/** A copy of `id` made `hours` ago, as the schedule finds it. */
function madeBefore(dir, id, hours) {
  const at = new Date(START - hours * HOUR).toISOString();
  const path = join(dir, `${id}-${hours}`);
  mkdirSync(join(path, 'architecture'), { recursive: true });
  writeFileSync(join(path, 'archlens-backup.json'), JSON.stringify({ archlens: '1', id, version: 'v', at }));
  return at;
}
/** The schedule with the clock stopped; `pass(ms)` moves it a minute at a time. */
function scheduled(t, { ids = ['a'], dir = temp(), run = async () => {}, everyHours = 24, bases, config } = {}) {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: START });
  const ran = [], copied = [], said = [];
  for (const k of ['error', 'warn']) t.mock.method(console, k, (...a) => { said.push([k, ...a]); });
  let open;
  const s = scheduleBackups({
    config,
    bases: bases ?? (() => ids.map(id => ({ id, path: `/bases/${id}` }))), backup: { dir, everyHours, keep: 3 }, ready: new Promise(ok => { open = ok; }),
    copied: (base, at) => copied.push([base, at.toISOString()]),
    run: (args, signal) => { ran.push(args); return run(args, signal); },
  });
  const settle = async () => { for (let i = 0; i < 20; i++) await null; await new Promise(ok => setImmediate(ok)); };
  const pass = async ms => { for (let left = ms; left > 0; left -= 60_000) { t.mock.timers.tick(Math.min(left, 60_000)); await settle(); } };
  return { s, dir, ran, copied, said, pass, async start() { open(); await settle(); }, settle };
}

test('sem cópia nenhuma, a primeira sai assim que as bases carregam, e as outras de tempo em tempo', async t => {
  const c = scheduled(t, { everyHours: 2 });
  await c.settle();
  assert.equal(c.ran.length, 0, 'antes de ready, nada');
  await c.start();
  assert.deepEqual(c.ran, [['backup', '/bases/a', '--out', c.dir, '--id', 'a', '--keep', '3', '--json']]);
  assert.deepEqual(c.copied, [['a', '2027-01-01T00:00:00.000Z']]);
  await c.pass(2 * HOUR - 60_000);
  assert.equal(c.ran.length, 1);
  await c.pass(60_000);
  assert.equal(c.ran.length, 2);
  assert.equal(c.copied.at(-1)[1], '2027-01-01T02:00:00.000Z');
  await c.s.close();
  await c.pass(5 * HOUR);
  assert.equal(c.ran.length, 2);
});

test('a base do banco é copiada pelo arquivo de configuração; se falhar, de novo em 15 min', async t => {
  const c = scheduled(t, { bases: () => [{ id: 'b', at: { database: 'd', base: 'x' } }], config: { file: '/c/gui.json', envFile: '/c/.env' }, run: async () => { throw Object.assign(new Error('fora'), { code: 'E_STORE_UNREACHABLE' }); } });
  await c.start();
  assert.deepEqual(c.ran, [['backup', '--config', '/c/gui.json', '--env-file', '/c/.env', '--out', c.dir, '--base', 'b', '--if-changed', '--keep', '3', '--json']]);
  await c.pass(14 * 60_000);
  assert.equal(c.ran.length, 1);
  await c.pass(60_000);
  assert.equal(c.ran.length, 2);
  await c.s.close();
});

test('com uma de 1 h atrás, espera 23; a data dela é dita ao subir', async t => {
  const dir = temp();
  madeBefore(dir, 'a', 30);
  const at = madeBefore(dir, 'a', 1);
  madeBefore(dir, 'outra', 0);
  const c = scheduled(t, { dir });
  await c.start();
  assert.deepEqual([c.ran.length, c.copied], [0, [['a', at]]]);
  await c.pass(23 * HOUR - 60_000);
  assert.equal(c.ran.length, 0);
  await c.pass(60_000);
  assert.equal(c.ran.length, 1);
  await c.s.close();
});

test('uma base de cada vez', async t => {
  const ends = [];
  const c = scheduled(t, { ids: ['a', 'b'], run: () => new Promise(ok => ends.push(ok)) });
  await c.start();
  assert.equal(c.ran.length, 1);
  await c.pass(10 * 60_000);
  assert.equal(c.ran.length, 1, 'a volta de um minuto não começa outra');
  ends[0]();
  await c.settle();
  assert.equal(c.ran.length, 2);
  ends[1]();
  await c.settle();
  assert.deepEqual(c.copied.map(x => x[0]), ['a', 'b']);
  await c.s.close();
});

test('uma que falha: vai ao log, tenta de novo em 15 minutos, e as outras seguem', async t => {
  let broken = true;
  const c = scheduled(t, { ids: ['a', 'b'], run: async args => { if (args[1] === '/bases/a' && broken) throw new Error('E_BACKUP_WRITE: disco cheio'); } });
  await c.start();
  assert.deepEqual(c.copied.map(x => x[0]), ['b']);
  assert.equal(c.said.length, 1);
  assert.match(c.said[0][1], /cópia da base "a"/);
  await c.pass(14 * 60_000);
  assert.equal(c.ran.length, 2);
  broken = false;
  await c.pass(60_000);
  assert.deepEqual(c.copied.map(x => x[0]), ['b', 'a']);
  await c.s.close();
});

test('gbrain: avisa uma vez e não tenta de novo; a base que ainda não abriu entra quando abrir', async t => {
  let list = [{ id: 'g', path: '/bases/g' }];
  const c = scheduled(t, { bases: () => list, everyHours: 1, run: async args => { if (args[1] === '/bases/g') throw Object.assign(new Error('está num gbrain'), { code: 'E_BACKUP_REMOTE' }); } });
  await c.start();
  await c.pass(3 * HOUR);
  assert.deepEqual([c.ran.length, c.said.length, c.said[0][0]], [1, 1, 'warn']);
  list = [...list, { id: 'a', path: '/bases/a' }];
  await c.pass(60_000);
  assert.deepEqual(c.copied.map(x => x[0]), ['a']);
  await c.s.close();
});

test('pasta das cópias que não se lê: uma linha a cada 15 minutos, não a cada volta', async t => {
  const dir = join(temp(), 'arquivo');
  writeFileSync(dir, '');
  const c = scheduled(t, { dir });
  await c.start();
  await c.pass(10 * 60_000);
  assert.deepEqual([c.said.length, c.said[0][0]], [1, 'error']);
  await c.s.close();
});

test('uma cópia com data no futuro (relógio acertado) não para as seguintes', async t => {
  const dir = temp();
  madeBefore(dir, 'a', -1000);
  const c = scheduled(t, { dir });
  await c.start();
  await c.pass(24 * HOUR);
  assert.equal(c.ran.length, 1);
  await c.pass(24 * HOUR);
  assert.equal(c.ran.length, 2);
  await c.s.close();
});

test('fechar encerra a cópia em curso, espera por ela e não a conta como falha', async t => {
  let aborted = false;
  const c = scheduled(t, { ids: ['a', 'b'], run: (_args, signal) => new Promise((_, no) => signal.addEventListener('abort', () => setImmediate(() => { aborted = true; no(new Error('AbortError')); }))) });
  await c.start();
  await c.s.close();
  assert.equal(aborted, true);
  assert.deepEqual([c.ran.length, c.copied, c.said], [1, [], []]);
});

test('a configuração: padrões, limites, e a pasta fora das bases', () => {
  const top = temp();
  const file = join(top, 'gui.json');
  const read = backup => { writeFileSync(file, JSON.stringify({ bases: [{ id: 'a', path: 'loja/architecture' }], backup })); return loadConfig({ file }).backup; };
  assert.equal(read(undefined), undefined);
  assert.deepEqual(read({ dir: 'copias' }), { dir: join(top, 'copias'), everyHours: 24, keep: 14 });
  assert.deepEqual(read({ dir: '/b', everyHours: 1, keep: 1 }), { dir: '/b', everyHours: 1, keep: 1 });
  for (const b of [{}, { dir: '' }, { dir: 1 }, 'x', { dir: 'c', everyHours: 0 }, { dir: 'c', everyHours: 169 }, { dir: 'c', everyHours: 1.5 }, { dir: 'c', keep: 0 }, { dir: 'c', keep: 1001 }, { dir: 'c', x: 1 },
    { dir: 'loja/architecture' }, { dir: 'loja/architecture/copias' }]) assert.throws(() => read(b), { code: 'E_GUI_CONFIG' }, JSON.stringify(b));
  assert.ok(read({ dir: 'loja/architecture-copias' }));
});

test('no servidor, com a CLI de verdade: a cópia aparece e a métrica tem a data', { timeout: 60000 }, async () => {
  const top = temp();
  const path = join(top, 'loja/architecture');
  cpSync(example, path, { recursive: true });
  const config = { port: 0, bases: [{ id: 'loja', path }, { id: 'sumiu', path: join(top, 'nada') }], backup: { dir: join(top, 'copias'), everyHours: 24, keep: 2 }, internal: { port: 0, host: '127.0.0.1' } };
  const t0 = Math.floor(Date.now() / 1000);
  const srv = await startServer({ config });
  try {
    const metric = async () => /archlens_backup_last_success_timestamp_seconds\{base="loja"\} (\S+)/.exec(await (await fetch(`http://127.0.0.1:${srv.internal.port}/metrics`)).text())?.[1];
    let at;
    for (let i = 0; i < 300 && !(at = await metric()); i++) await new Promise(ok => setTimeout(ok, 100));
    assert.ok(Number(at) >= t0);
    const names = readdirSync(config.backup.dir);
    assert.equal(names.length, 1);
    assert.match(names[0], /^loja-\d{8}T\d{6}Z$/);
    assert.ok(startupLines({ config, srv }).some(l => l.text === `cópia das bases: a cada 24 h em ${config.backup.dir}, guardando 2`));
  } finally { await srv.close(); }
});

test('a cópia agendada pula a base sem contato, e inclui a que saiu da memória', { timeout: 60000 }, async () => {
  const top = temp();
  const bases = ['longe', 'parada'].map(id => ({ id, path: join(top, id) }));
  for (const { path } of bases) cpSync(example, path, { recursive: true });
  const config = { port: 0, bases, backup: { dir: join(top, 'copias'), everyHours: 24, keep: 2 } };
  const real = createBaseRegistry(config, { parkMs: 50 });
  await real.ready;
  for (let i = 0; i < 200; i++) { try { real.get('parada'); } catch { break; } await new Promise(ok => setTimeout(ok, 20)); }
  assert.throws(() => real.get('parada'));
  const registry = { ...real, list: () => real.list().map(b => (b.id === 'longe' ? { ...b, lost: new Date().toISOString() } : b)) };
  const srv = await startServer({ config, registry });
  try {
    const made = () => { try { return readdirSync(config.backup.dir).filter(n => !n.startsWith('.')); } catch { return []; } };
    for (let i = 0; i < 300 && !made().length; i++) await new Promise(ok => setTimeout(ok, 100));
    await new Promise(ok => setTimeout(ok, 300));
    assert.deepEqual(made().map(n => n.split('-')[0]), ['parada']);
  } finally { await srv.close(real.close()); }
});
