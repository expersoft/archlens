// When a base is checked, and how long who uses it waits: only with fake time, without a base.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFreshness } from './freshness.ts';

const turns = async () => { for (let i = 0; i < 10; i++) await null; };
/** `checks`: when each one began; each ends with `end()`, or at once when `quick`. */
function fixture(t, { quick = true, ...over } = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const checks = [], open = [];
  const state = { failing: false, waits: true };
  const fresh = createFreshness({
    check: () => { checks.push(Date.now()); return quick ? Promise.resolve() : new Promise(ok => open.push(ok)); },
    intervalMs: () => 2000, waits: () => state.waits, failing: () => state.failing, waitMs: 1000, retryMs: 5000, retryMaxMs: 300_000, ...over,
  });
  t.after(() => fresh.close());
  const pass = async ms => { t.mock.timers.tick(ms); await turns(); };
  /** Whether `p` settled. */
  const done = async p => { let d = false; p.then(() => { d = true; }); await turns(); return d; };
  return { fresh, checks, state, pass, done, end: () => open.shift()() };
}

test('confere na 1ª vez, não confere dentro do intervalo, e volta a conferir depois dele', async t => {
  const f = fixture(t);
  await f.fresh.use();
  await f.pass(1999);
  await f.fresh.use();
  assert.deepEqual(f.checks, [0]);
  await f.pass(1);
  await f.fresh.use();
  assert.deepEqual(f.checks, [0, 2000]);
});

test('dez usos juntos dividem uma conferência', async t => {
  const f = fixture(t, { quick: false });
  const all = Promise.all(Array.from({ length: 10 }, () => f.fresh.use()));
  assert.equal(await f.done(all), false);
  f.end();
  assert.equal(await f.done(all), true);
  assert.equal(f.checks.length, 1);
});

test('conferência travada: o uso segue em 1 s, e o seguinte não começa outra', async t => {
  const f = fixture(t, { quick: false });
  const use = f.fresh.use();
  await f.pass(999);
  assert.equal(await f.done(use), false);
  await f.pass(1);
  assert.equal(await f.done(use), true);
  const next = f.fresh.use();
  await f.pass(0);
  assert.equal(await f.done(next), true, 'o prazo conta do começo da conferência');
  assert.equal(f.checks.length, 1);
});

test('sem espera (gbrain), o uso responde na hora e a conferência segue', async t => {
  const f = fixture(t, { quick: false });
  f.state.waits = false;
  assert.equal(await f.done(f.fresh.use()), true);
  assert.equal(f.checks.length, 1);
});

test('whole espera até o fim, mesmo dentro do intervalo', async t => {
  const f = fixture(t, { quick: false });
  f.state.waits = false;
  const use = f.fresh.use({ whole: true });
  await f.pass(60_000);
  assert.equal(await f.done(use), false);
  f.end();
  assert.equal(await f.done(use), true);
  const again = f.fresh.use({ whole: true });
  assert.equal(f.checks.length, 2);
  f.end();
  await again;
});

test('com falha, tenta em 5, 10, 20 s… até 300 s, e o uso volta a 5; sem falha, não há relógio', async t => {
  const f = fixture(t);
  await f.fresh.use();
  await f.pass(3_600_000);
  assert.equal(f.checks.length, 1, 'sem falha, nada acontece sozinho');
  f.checks.length = 0;
  f.state.failing = true;
  const since = Date.now();
  await f.fresh.use();
  for (let i = 0; i < 1400; i++) await f.pass(1000);
  assert.deepEqual(f.checks.map(at => (at - since) / 1000), [0, 5, 15, 35, 75, 155, 315, 615, 915, 1215]);
  f.checks.length = 0;
  const used = Date.now();
  await f.fresh.use();
  for (let i = 0; i < 16; i++) await f.pass(1000);
  assert.deepEqual(f.checks.map(at => (at - used) / 1000), [0, 5, 15]);
  f.state.failing = false;
  await f.fresh.check();
  f.checks.length = 0;
  await f.pass(3_600_000);
  assert.deepEqual(f.checks, []);
});

test('uma conferência que rejeita não derruba ninguém', async t => {
  const f = fixture(t, { check: () => Promise.reject(new Error('x')) });
  await f.fresh.use();
  await f.fresh.check();
});

test('close: nada mais é conferido', async t => {
  const f = fixture(t);
  f.state.failing = true;
  await f.fresh.use();
  f.fresh.close();
  await f.pass(3_600_000);
  await f.fresh.use();
  assert.equal(f.checks.length, 1);
});
