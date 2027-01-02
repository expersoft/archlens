// As regras de createViews, com um pool comandado pelo teste e o relógio parado.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBaseRegistry } from './bases.ts';
import { createViewPool } from './view-pool.ts';
import { createViews, WAIT_MS } from './views.ts';
import { chainBase, viewError } from './test-bases.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const reg = createBaseRegistry({ port: 1, bases: [{ id: 'loja', path: join(root, 'examples/loja-online/architecture') }] }, { checkMs: 100000 });
await reg.ready;
const loja = reg.get('loja');
test.after(() => reg.close());

const LAND = { notation: 'c4', level: 'landscape' };
const WHOLE = { html: '<p>completa</p>', data: {}, alerts: [], alertInfo: [], nodes: ['a'], layoutStyle: null, ms: { resolve: 1, layout: 1, render: 1 } };
const MAP = { ...WHOLE, html: '<p>mapa</p>', summary: { kind: 'map', note: 'n', full: { nodes: 200, edges: 9 }, units: [], systems: [] } };
const LIST = { ...MAP, html: null, data: null, nodes: [], summary: { ...MAP.summary, kind: 'list' } };

const settled = () => new Promise(done => { setImmediate(done); });
const isPending = async p => Promise.race([p.then(() => false, () => false), settled().then(() => true)]);

/** O contexto de uma base com duas unidades, cujo panorama tem mapa. */
async function chained(t) {
  const own = createBaseRegistry({ port: 1, bases: [{ id: 'c', path: await chainBase({ n: 6 }) }] }, { checkMs: 100000 });
  await own.ready;
  t.after(() => own.close());
  return own.get('c');
}

/** createViews sobre um pool em que o teste decide quando sai o mapa e a completa de cada cálculo. */
function setup(t, { draw } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const jobs = [];
  const pool = {
    view(request) {
      const job = { request, released: 0 };
      const map = new Promise((ok, no) => { job.map = ok; job.mapFails = no; });
      const full = new Promise((ok, no) => { job.finish = ok; job.fail = no; });
      map.catch(() => {}); full.catch(() => {});
      jobs.push(job);
      return { map, full, release: () => { job.released++; } };
    },
    draw: draw ?? (async () => assert.fail('nada a desenhar fora de view')),
  };
  const views = createViews({ pool });
  return { jobs, ask: (mode, more = {}) => views.view(more.ctx ?? loja, more.spec ?? LAND, { mode, signal: more.signal }), tick: ms => t.mock.timers.tick(ms) };
}

test('auto: a completa que chega em 2 s é a resposta, e o pedido seguinte vem do cache', async t => {
  const { jobs, ask, tick } = setup(t);
  const r = ask('auto');
  jobs[0].map(MAP);
  tick(WAIT_MS - 1);
  assert.ok(await isPending(r), 'o mapa sozinho não responde antes de 2 s');
  jobs[0].finish(WHOLE);
  const v = await r;
  assert.equal(v.html, WHOLE.html);
  assert.deepEqual([v.spec, v.title, v.nest, v.cached, v.pending, v.summary], [LAND, 'Paisagem', null, false, undefined, undefined]);
  assert.equal(jobs[0].released, 1);
  assert.deepEqual({ ...jobs[0].request, raw: null }, { baseId: 'loja', version: loja.version, raw: null, spec: LAND, force: false });
  assert.equal(jobs[0].request.raw, loja.raw);
  for (const mode of ['auto', 'full']) assert.deepEqual(await ask(mode), { ...v, cached: true });
  assert.equal(jobs.length, 1);
});

test('auto: depois de 2 s responde o mapa com pending; a completa que termina depois vai para o cache', async t => {
  const { jobs, ask, tick } = setup(t);
  const r = ask('auto');
  jobs[0].map(MAP);
  await settled();
  tick(WAIT_MS);
  const v = await r;
  assert.equal(v.html, MAP.html);
  assert.equal(v.pending, true);
  assert.deepEqual(v.summary, MAP.summary);
  assert.deepEqual([v.spec, v.title, v.nest, v.cached], [LAND, 'Paisagem', null, false]);
  assert.equal(jobs[0].released, 1);
  jobs[0].finish(WHOLE);
  await settled();
  const again = await ask('auto');
  assert.deepEqual([again.html, again.cached, again.pending], [WHOLE.html, true, undefined]);
});

test('auto: sem mapa aos 2 s, espera o primeiro dos dois', async t => {
  for (const [what, end, pending] of [['mapa', j => j.map(MAP), true], ['completa', j => j.finish(WHOLE), undefined], ['completa, sem mapa a esperar', j => { j.map(null); j.finish(WHOLE); }, undefined]]) {
    await t.test(what, async t2 => {
      const { jobs, ask, tick } = setup(t2);
      const r = ask('auto');
      tick(WAIT_MS);
      assert.ok(await isPending(r));
      end(jobs[0]);
      assert.equal((await r).pending, pending);
    });
  }
});

test('auto: mapa já no cache, cálculo novo: aos 2 s volta o mapa do cache, com pending', async t => {
  const { jobs, ask, tick } = setup(t);
  const first = ask('auto');
  jobs[0].map(MAP);
  jobs[0].fail(viewError('E_VIEW_CANCELLED'));
  await assert.rejects(first, { code: 'E_VIEW_CANCELLED' });
  const r = ask('auto');
  assert.equal(jobs.length, 2, 'cancelado não fica no cache');
  tick(WAIT_MS);
  const v = await r;
  assert.deepEqual([v.html, v.cached, v.pending], [MAP.html, true, true]);
});

test('não cabe: volta o mapa sem pending, ou a lista com html nulo, e não calcula de novo', async t => {
  for (const [what, built] of [['mapa', MAP], ['lista', LIST]]) {
    await t.test(what, async t2 => {
      const { jobs, ask } = setup(t2);
      const r = ask('auto');
      jobs[0].map(built);
      jobs[0].fail(viewError('E_VIEW_TOO_LARGE'));
      const v = await r;
      assert.equal(v.html, built.html);
      assert.deepEqual([v.pending, v.summary.reason, v.title, v.nest], [undefined, undefined, 'Paisagem', null]);
      for (const mode of ['auto', 'full']) assert.deepEqual(await ask(mode), { ...v, cached: true });
      assert.equal(jobs.length, 1);
    });
  }
});

test('não cabe e o mapa falhou: o erro, com a mensagem', async t => {
  const { jobs, ask } = setup(t);
  const r = ask('auto');
  jobs[0].map(null);
  jobs[0].fail(viewError('E_VIEW_TOO_LARGE'));
  await assert.rejects(r, { code: 'E_VIEW_TOO_LARGE' });
});

test('falha por tempo ou memória: mapa com reason, guardado; só force recalcula, e o que ele termina passa a valer', async t => {
  for (const [code, reason] of [['E_VIEW_TIMEOUT', 'tempo'], ['E_VIEW_MEMORY', 'memoria']]) {
    await t.test(reason, async t2 => {
      const { jobs, ask } = setup(t2);
      const r = ask('full');
      jobs[0].map(MAP);
      jobs[0].fail(viewError(code));
      const v = await r;
      assert.deepEqual([v.html, v.summary.reason, v.pending], [MAP.html, reason, undefined]);
      assert.equal(MAP.summary.reason, undefined, 'o objeto do pool não é alterado');
      for (const mode of ['auto', 'full']) assert.deepEqual(await ask(mode), { ...v, cached: true });
      assert.equal(jobs.length, 1);

      const again = ask('force');
      assert.equal(jobs.length, 2);
      assert.equal(jobs[1].request.force, true);
      jobs[1].map(MAP);
      jobs[1].fail(viewError('E_VIEW_TIMEOUT'));
      assert.equal((await again).summary.reason, 'tempo');
      const last = ask('force');
      jobs[2].map(MAP);
      await settled();
      assert.equal((await ask('auto')).summary.reason, 'tempo', 'o mapa de um force em curso não apaga a falha guardada');
      jobs[2].finish(WHOLE);
      assert.equal((await last).html, WHOLE.html);
      assert.equal((await ask('auto')).html, WHOLE.html);
      assert.equal(jobs.length, 3);
    });
  }
});

test('falha por tempo antes de haver mapa: o mapa é desenhado à parte', async t => {
  const drawn = [];
  const { jobs, ask } = setup(t, { draw: async job => { drawn.push(job.view); return { html: '<p>à parte</p>', data: { nodes: {} }, alertInfo: [] }; } });
  const r = ask('full', { ctx: await chained(t) });
  jobs[0].mapFails(viewError('E_VIEW_MEMORY'));
  jobs[0].fail(viewError('E_VIEW_MEMORY'));
  const v = await r;
  assert.equal(v.summary.reason, 'memoria');
  assert.equal(v.html, '<p>à parte</p>');
  assert.deepEqual(drawn.map(d => d.nodes.map(n => n.id)), [['u0', 'u1']]);
  assert.deepEqual(v.nodes, ['u0', 'u1']);
  assert.deepEqual(Object.keys(WHOLE).filter(k => !(k in v)), [], 'a mesma forma de sempre');
});

test('a falha guardada some quando a versão da base muda', async t => {
  const { jobs, ask } = setup(t);
  const r = ask('full');
  jobs[0].map(MAP);
  jobs[0].fail(viewError('E_VIEW_TIMEOUT'));
  await r;
  const next = ask('auto', { ctx: { ...loja, version: 'outra' } });
  assert.equal(jobs.length, 2);
  jobs[1].finish(WHOLE);
  assert.equal((await next).summary, undefined);
});

test('worker quebrado, pedido cancelado e erro da spec não ficam no cache; o erro original vai para o log', async t => {
  const logged = t.mock.method(console, 'error', () => {});
  const { jobs, ask } = setup(t);
  const cause = new Error('quebrou em /srv/segredo');
  for (const [i, e] of [viewError('E_VIEW_CRASH', cause), viewError('E_VIEW_CANCELLED'), viewError('E_UNKNOWN_REF')].entries()) {
    const r = ask('auto');
    jobs[i].map(null);
    jobs[i].fail(e);
    await assert.rejects(r, e);
  }
  assert.equal(jobs.length, 3);
  assert.deepEqual(logged.mock.calls.map(c => c.arguments[1]), [cause]);
});

test('quem desiste solta o pedido uma vez, e o que termina depois ainda vai para o cache', async t => {
  const { jobs, ask } = setup(t);
  for (const mode of ['auto', 'full', 'force']) {
    const ctl = new AbortController();
    const spec = { ...LAND, key: mode };
    const r = ask(mode, { signal: ctl.signal, spec });
    const job = jobs.at(-1);
    assert.equal(job.released, 0);
    ctl.abort();
    await assert.rejects(r, { code: 'E_LLM_ABORT' });
    assert.equal(job.released, 1);
    job.finish(WHOLE);
    await settled();
    assert.equal((await ask('auto', { spec })).cached, true);
  }
  await assert.rejects(ask('auto', { signal: AbortSignal.abort() }), { code: 'E_LLM_ABORT' });
  assert.equal(jobs.length, 3);
});

test('pending é recuperável: o full que vem em seguida entra no mesmo cálculo, no pool de verdade', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const wire = new BroadcastChannel('views-test');
  let starts = 0, mapped;
  const started = new Promise(done => { wire.onmessage = () => { starts++; done(); }; });
  const worker = `
    import { parentPort } from 'node:worker_threads';
    const wire = new BroadcastChannel('views-test');
    parentPort.on('message', ({ id }) => {
      wire.onmessage = () => parentPort.postMessage({ id, result: ${JSON.stringify(WHOLE)} });
      wire.postMessage('começou');
      parentPort.postMessage({ id, map: ${JSON.stringify(MAP)} });
    });`;
  const real = createViewPool({ workerUrl: new URL(`data:text/javascript,${encodeURIComponent(worker)}`) });
  t.after(async () => { await real.close(); wire.close(); });
  const views = createViews({ pool: { ...real, view: r => { const job = real.view(r); mapped ??= job.map; return job; } } });

  const first = views.view(loja, LAND);
  await Promise.all([started, mapped]);
  await settled();
  t.mock.timers.tick(WAIT_MS);
  assert.equal((await first).pending, true);
  t.mock.timers.tick(9_000); // dentro da espera de 10 s do pool
  const second = views.view(loja, LAND, { mode: 'full' });
  t.mock.timers.tick(5_000); // e ela não vale mais: alguém espera
  wire.postMessage('termine');
  assert.equal((await second).html, WHOLE.html);
  assert.equal(starts, 1);
});

test('force recalcula mesmo com a completa no cache', async t => {
  const { jobs, ask } = setup(t);
  const first = ask('auto');
  jobs[0].finish(WHOLE);
  await first;
  const r = ask('force');
  assert.equal(jobs.length, 2);
  jobs[1].finish({ ...WHOLE, html: '<p>de novo</p>' });
  assert.deepEqual([(await r).html, (await r).cached, (await ask('auto')).html], ['<p>de novo</p>', false, '<p>de novo</p>']);
});

test('tempo ou memória com o mapa reserva também falhando: o erro fica guardado, e só force recalcula', async t => {
  for (const code of ['E_VIEW_TIMEOUT', 'E_VIEW_MEMORY']) {
    await t.test(code, async t2 => {
      let draws = 0;
      const { jobs, ask } = setup(t2, { draw: async () => { draws++; throw viewError('E_VIEW_TIMEOUT'); } });
      const ctx = await chained(t2);
      const r = ask('full', { ctx });
      jobs[0].map(null);
      const e = viewError(code);
      jobs[0].fail(e);
      await assert.rejects(r, e);
      for (const mode of ['auto', 'full']) await assert.rejects(ask(mode, { ctx }), e);
      assert.deepEqual([jobs.length, draws], [1, 1]);
      const again = ask('force', { ctx });
      jobs[1].finish(WHOLE);
      await again;
      assert.equal((await ask('auto', { ctx })).html, WHOLE.html);
    });
  }
});

test('quem divide um cálculo que falhou divide o mapa reserva e o log', async t => {
  const logged = t.mock.method(console, 'error', () => {});
  let draws = 0;
  const cause = new Error('sem memória');
  const e = viewError('E_VIEW_MEMORY', cause);
  const full = Promise.reject(e);
  full.catch(() => {});
  const views = createViews({ pool: { view: () => ({ map: full, full, release() {} }), draw: async () => { draws++; return { html: '<p>à parte</p>', data: {}, alertInfo: [] }; } } });
  const ctx = await chained(t);
  const both = await Promise.all(['auto', 'full'].map(mode => views.view(ctx, LAND, { mode })));
  assert.deepEqual(both.map(v => v.summary.reason), ['memoria', 'memoria']);
  assert.equal(draws, 1);
  assert.equal(logged.mock.callCount(), 1);
});
