// What each person spent of the model today: counted in memory, kept in a file, read again at the start.
import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createUsageMeter } from './usage.ts';

const ANA = { org: 'default', id: 'u-ana', name: 'Ana Souza', email: 'ana@exemplo.com' };
const BIA = { org: 'default', id: 'u-bia' };
const USAGE = { input: 10, output: 5, cacheRead: 900, cacheWrite: 40 };
const LINE = '{"at":"2026-12-29T10:00:00.000Z","org":"default","user":"u-ana","base":"loja","kind":"ask","input":10,"output":5,"cacheRead":900,"cacheWrite":40}';
const newFile = () => join(mkdtempSync(join(tmpdir(), 'archlens-usage-')), 'logs', 'uso.jsonl');
const linesOf = file => readFileSync(file, 'utf8').trimEnd().split('\n');
/** A meter with a limit of 1000 whose clock is moved by hand. */
async function clocked(opts = {}) {
  const c = { time: Date.parse('2026-12-29T10:00:00.000Z'), warned: [] };
  c.meter = await createUsageMeter({ dailyTokens: 1000, now: () => new Date(c.time), warn: line => c.warned.push(line), ...opts });
  return c;
}
const call = (extra = {}) => ({ user: ANA, base: 'loja', kind: 'ask', usage: USAGE, ...extra });

test('a conta do dia: entrada, gravação no cache e saída; a leitura do cache não', async () => {
  const { meter } = await clocked();
  meter.record(call());
  assert.deepEqual(meter.quotaOf(ANA), { limit: 1000, used: 55, resetAt: '2026-12-30T00:00:00.000Z' });
  assert.equal(meter.quotaOf(BIA).used, 0);
  meter.record(call({ base: 'tele', kind: 'plan' }));
  assert.equal(meter.quotaOf(ANA).used, 110);
  assert.equal(meter.quotaOf({ ...ANA, org: 'outra' }).used, 0);
});

test('sem teto, mede e não limita', async () => {
  const file = newFile();
  const { meter } = await clocked({ dailyTokens: undefined, file });
  meter.record(call());
  assert.equal(meter.quotaOf(ANA), undefined);
  assert.deepEqual(linesOf(file), [LINE]);
});

test('a conta vira à meia-noite UTC, sem reiniciar', async () => {
  const c = await clocked();
  c.meter.record(call());
  c.time = Date.parse('2026-12-29T23:59:59.999Z');
  assert.equal(c.meter.quotaOf(ANA).used, 55);
  c.time += 1;
  assert.deepEqual(c.meter.quotaOf(ANA), { limit: 1000, used: 0, resetAt: '2026-12-31T00:00:00.000Z' });
  c.meter.record(call());
  assert.equal(c.meter.quotaOf(ANA).used, 55);
});

test('arquivo: uma linha por chamada, sem nome nem email, e a estimada marcada', async () => {
  const file = newFile();
  const { meter } = await clocked({ file });
  meter.record(call());
  meter.record(call({ estimated: true }));
  assert.deepEqual(linesOf(file), [LINE, `${LINE.slice(0, -1)},"estimated":true}`]);
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
});

test('ao subir, relê o dia corrente do arquivo; os outros dias não contam', async () => {
  const file = newFile();
  mkdirSync(dirname(file));
  writeFileSync(file, `${LINE.replace('12-29T', '12-28T')}\n${LINE}\n${LINE.replace('u-ana', 'u-bia')}\n${LINE.replace('12-29T', '12-30T')}\n`);
  const { meter } = await clocked({ file });
  assert.equal(meter.quotaOf(ANA).used, 55);
  assert.equal(meter.quotaOf(BIA).used, 55);
});

test('linha estragada não conta nem estraga a próxima', async () => {
  const file = newFile();
  mkdirSync(dirname(file));
  const bad = ['', 'null', '[]', '7', '{', LINE.replace('"input":10', '"input":-9999'), LINE.replace('"input":10', '"input":"10"'), LINE.replace('"user":"u-ana"', '"user":7')];
  writeFileSync(file, `${bad.join('\n')}\n${LINE}\n`);
  appendFileSync(file, '{"at":"2026-12-29T1'); // the machine stopped here
  const { meter, warned } = await clocked({ file });
  assert.equal(meter.quotaOf(ANA).used, 55);
  assert.deepEqual(warned, []);
  meter.record(call());
  meter.record(call());
  assert.deepEqual(linesOf(file).slice(-2), [LINE, LINE]);
  assert.equal((await clocked({ file })).meter.quotaOf(ANA).used, 165);
});

test('arquivo que não se escreve: avisa uma vez e continua contando; o que não se lê, começa do zero', async () => {
  const file = newFile();
  writeFileSync(dirname(file), ''); // a file where the folder should be
  const c = await clocked({ file });
  c.warned.length = 0;
  c.meter.record(call());
  c.meter.record(call());
  assert.equal(c.warned.length, 1);
  assert.match(c.warned[0], /^aviso: não consegui escrever o uso em /);
  assert.equal(c.meter.quotaOf(ANA).used, 110);
  rmSync(dirname(file));
  mkdirSync(file, { recursive: true }); // it exists, and is not a file
  const other = await clocked({ file });
  assert.equal(other.meter.quotaOf(ANA).used, 0);
  assert.match(other.warned[0], /^aviso: não consegui ler o uso em .*; a conta de hoje começa do zero/);
});
