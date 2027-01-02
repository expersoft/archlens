// O pool de cálculo de visões, com um worker de teste comandado por mensagens (sem espera por tempo) e com o worker real.
import test from 'node:test';
import assert from 'node:assert/strict';
import { once, EventEmitter } from 'node:events';
import { createViewPool } from './view-pool.ts';
import { normalizeModel } from '../../../scripts/lib/model.ts';
import { resolveView } from '../../../scripts/lib/query.ts';
import { layoutView } from '../../../scripts/lib/layout.ts';
import { hostData, renderHtml } from '../../../scripts/lib/render.ts';
import { buildView, viewAlertInfo } from '../../../scripts/lib/view-build.ts';
import { asBase } from '../../../tests/helpers.mjs';
import { chainLinks } from './test-bases.ts';

// Avisa cada cálculo que começa e obedece, para a chave dele, aos comandos do teste.
const FAKE = new URL(`data:text/javascript,${encodeURIComponent(`
import { parentPort, threadId } from 'node:worker_threads';
const wire = new BroadcastChannel('view-pool-test');
let job, key;
wire.onmessage = ({ data }) => {
  if (data.key !== key) return;
  if (data.do === 'map') parentPort.postMessage({ id: job.id, map: { map: key } });
  if (data.do === 'finish') parentPort.postMessage({ id: job.id, result: { of: key, version: job.version } });
  if (data.do === 'error') parentPort.postMessage({ id: job.id, error: data.error });
  if (data.do === 'loop') { wire.postMessage({ looping: key }); for (;;); }
  if (data.do === 'alloc') { const all = []; for (;;) all.push(new Array(1000).fill(all.length)); }
  if (data.do === 'exit') process.exit(3);
  if (data.do === 'throw') setImmediate(() => { throw new Error('quebrou em /srv/segredo/worker.mjs'); });
  if (data.flag) { const f = new Int32Array(data.flag); Atomics.store(f, 0, 1); Atomics.notify(f, 0); }
};
parentPort.on('message', m => {
  if (m.forget) { wire.postMessage({ forgot: m.forget }); return; }
  job = m; key = (m.spec ?? m.view).key;
  wire.postMessage({ key, kind: m.kind, version: m.version, force: m.force, raw: m.raw, thread: threadId });
});
`)}`);

const LIMITS = { timeoutMs: 1000, fullTimeoutMs: 5000, graceMs: 100 };

/** Um pool com o worker de teste e o relógio parado: só `tick` faz o tempo passar. */
function fakePool(t, opts) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const wire = new BroadcastChannel('view-pool-test');
  const log = [], workers = [], events = new EventEmitter();
  wire.onmessage = ({ data }) => { log.push(data); events.emit('log'); };
  const onWorker = w => workers.push(w);
  process.on('worker', onWorker);
  const pool = createViewPool({ workerUrl: FAKE, ...LIMITS, ...opts });
  t.after(async () => { await pool.close(); wire.close(); process.off('worker', onWorker); });
  const seen = async (match, n) => {
    for (;;) {
      const hits = log.filter(match);
      if (hits.length >= n) return hits[n - 1];
      await once(events, 'log');
    }
  };
  return {
    pool, workers,
    ask: (key, more) => pool.view({ baseId: 'b', version: 'v1', raw: { r: 1 }, spec: { key }, ...more }),
    /** O n-ésimo cálculo desta chave que começou. */
    started: (key, n = 1) => seen(m => m.key === key, n),
    forgot: id => seen(m => m.forgot === id, 1),
    looping: key => seen(m => m.looping === key, 1),
    starts: key => log.filter(m => m.key === key).length,
    tell: (key, what, more) => wire.postMessage({ key, do: what, ...more }),
    /** Só volta quando a resposta do worker já está na fila desta thread, ainda não entregue. */
    tellAndBlock(key, what, more) {
      const flag = new SharedArrayBuffer(4);
      wire.postMessage({ key, do: what, flag, ...more });
      assert.notEqual(Atomics.wait(new Int32Array(flag), 0, 0, 20_000), 'timed-out');
    },
    tick: ms => t.mock.timers.tick(ms),
  };
}

const code = c => e => e.code === c;
const isPending = async p => (await Promise.race([p.then(() => false, () => false), new Promise(r => { setImmediate(r, true); })]));
/** Um pedido qualquer que vai até o fim: prova que a faixa continua funcionando. */
async function works({ ask, started, tell }, key, more) {
  const r = ask(key, more);
  const start = await started(key);
  tell(key, 'finish');
  assert.equal((await r.full).of, key);
  return start;
}

test('dois pedidos iguais fazem um cálculo só', async t => {
  const f = fakePool(t);
  const a = f.ask('x', { spec: { key: 'x', depth: 1 } }), b = f.ask('x', { spec: { depth: 1, key: 'x' } });
  await f.started('x');
  f.tell('x', 'finish');
  assert.equal(await a.full, await b.full);
  assert.equal(await a.map, null, 'sem mapa, map resolve com null');
  assert.equal(f.starts('x'), 1);
});

test('force não divide o cálculo com o pedido normal', async t => {
  const f = fakePool(t);
  const a = f.ask('x'), b = f.ask('x', { force: true });
  await f.started('x', 2);
  f.tell('x', 'finish');
  assert.notEqual(await a.full, await b.full);
});

test('o mapa chega antes da visão completa', async t => {
  const f = fakePool(t);
  const r = f.ask('x');
  await f.started('x');
  f.tell('x', 'map');
  assert.deepEqual(await r.map, { map: 'x' });
  assert.ok(await isPending(r.full));
  f.tell('x', 'finish');
  assert.equal((await r.full).of, 'x');
});

test('um cancela e o outro recebe o resultado', async t => {
  const f = fakePool(t);
  const a = f.ask('x'), b = f.ask('x');
  await f.started('x');
  a.release();
  a.release(); // repetir não conta pelo outro
  f.tick(LIMITS.graceMs * 2);
  f.tell('x', 'finish');
  assert.equal((await b.full).of, 'x');
});

test('sem ninguém esperando, o worker é encerrado depois da carência', async t => {
  const f = fakePool(t, { interactive: 1 });
  const r = f.ask('x');
  const { thread } = await f.started('x');
  r.release();
  f.tick(LIMITS.graceMs - 1);
  assert.ok(await isPending(r.full));
  const gone = once(f.workers[0], 'exit');
  f.tick(1);
  await assert.rejects(r.full, code('E_VIEW_CANCELLED'));
  await assert.rejects(r.map, code('E_VIEW_CANCELLED'));
  await gone;
  assert.notEqual((await works(f, 'y')).thread, thread);
});

test('quem volta durante a carência aproveita o cálculo, e uma nova saída conta a carência do zero', async t => {
  const f = fakePool(t);
  const a = f.ask('x');
  await f.started('x');
  a.release();
  f.tick(LIMITS.graceMs - 1);
  const b = f.ask('x');
  f.tick(LIMITS.graceMs);
  assert.ok(await isPending(b.full));
  b.release();
  f.tick(LIMITS.graceMs - 1);
  const c = f.ask('x');
  f.tell('x', 'finish');
  assert.equal((await c.full).of, 'x');
  assert.equal(f.starts('x'), 1);
});

test('quem chega no instante em que a carência acaba ganha um cálculo novo', async t => {
  const f = fakePool(t, { interactive: 1 });
  const a = f.ask('x');
  await f.started('x');
  a.release();
  f.tick(LIMITS.graceMs);
  const b = f.ask('x');
  await f.started('x', 2);
  f.tell('x', 'finish');
  assert.equal((await b.full).of, 'x');
  await assert.rejects(a.full, code('E_VIEW_CANCELLED'));
});

test('o que termina dentro da carência ainda entrega o resultado a quem saiu', async t => {
  const f = fakePool(t);
  const r = f.ask('x');
  const { thread } = await f.started('x');
  r.release();
  f.tell('x', 'finish');
  assert.equal((await r.full).of, 'x');
  f.tick(LIMITS.fullTimeoutMs); // nem a carência nem o limite sobram para derrubar o worker
  assert.equal((await works(f, 'y')).thread, thread);
});

test('pedido na fila, cancelado antes de começar, não é calculado nem derruba o worker', async t => {
  const f = fakePool(t, { interactive: 1 });
  const a = f.ask('a'), b = f.ask('b'), c = f.ask('c');
  const { thread } = await f.started('a');
  b.release();
  await assert.rejects(b.full, code('E_VIEW_CANCELLED'));
  f.tell('a', 'finish');
  await a.full;
  assert.equal((await f.started('c')).thread, thread);
  f.tell('c', 'finish');
  await c.full;
  assert.equal(f.starts('b'), 0);
});

test('laço infinito termina com E_VIEW_TIMEOUT e o pedido seguinte funciona', async t => {
  const f = fakePool(t, { interactive: 1 });
  const r = f.ask('x'), next = f.ask('y');
  await f.started('x');
  f.tell('x', 'map');
  await r.map;
  f.tell('x', 'loop');
  await f.looping('x');
  f.tick(LIMITS.timeoutMs);
  await assert.rejects(r.full, e => e.code === 'E_VIEW_TIMEOUT' && /tempo limite/.test(e.message));
  assert.deepEqual(await r.map, { map: 'x' }, 'o mapa que já saiu continua valendo');
  await f.started('y');
  f.tell('y', 'finish');
  assert.equal((await next.full).of, 'y');
});

test('o limite conta do início do cálculo, não da fila; force tem o seu', async t => {
  const f = fakePool(t, { interactive: 1 });
  const a = f.ask('a'), b = f.ask('b'), forced = f.ask('f', { force: true });
  await f.started('a');
  await f.started('f');
  f.tick(LIMITS.timeoutMs - 1);
  f.tell('a', 'finish');
  await a.full;
  await f.started('b');
  f.tick(LIMITS.timeoutMs - 1);
  assert.ok(await isPending(b.full));
  assert.ok(await isPending(forced.full));
  f.tick(1);
  await assert.rejects(b.full, code('E_VIEW_TIMEOUT'));
  f.tick(LIMITS.fullTimeoutMs);
  await assert.rejects(forced.full, code('E_VIEW_TIMEOUT'));
});

for (const [name, end, expected] of [
  ['o tempo acaba', f => f.tick(LIMITS.timeoutMs), 'E_VIEW_TIMEOUT'],
  ['a carência acaba', (f, r) => { r.release(); f.tick(LIMITS.graceMs); }, 'E_VIEW_CANCELLED'],
]) {
  test(`resultado que chega no mesmo instante em que ${name} é descartado, sem afetar o pedido seguinte`, async t => {
    const f = fakePool(t, { interactive: 1 });
    const r = f.ask('x');
    await f.started('x');
    f.tellAndBlock('x', 'finish');
    end(f, r);
    const next = f.ask('y');
    await assert.rejects(r.full, code(expected));
    await f.started('y');
    f.tell('y', 'finish');
    assert.equal((await next.full).of, 'y');
  });
}

test('memória esgotada termina com E_VIEW_MEMORY e o pedido seguinte funciona', async t => {
  const f = fakePool(t, { interactive: 1, memoryMb: 32 });
  const r = f.ask('x');
  await f.started('x');
  f.tell('x', 'alloc');
  await assert.rejects(r.full, e => e.code === 'E_VIEW_MEMORY' && e.cause.code === 'ERR_WORKER_OUT_OF_MEMORY');
  await works(f, 'y');
});

test('estouro de pilha chega como E_VIEW_MEMORY e troca o worker', async t => {
  const f = fakePool(t, { interactive: 1 });
  const r = f.ask('x');
  const { thread } = await f.started('x');
  f.tell('x', 'error', { error: { name: 'RangeError', message: 'Maximum call stack size exceeded', stack: 'pilha original' } });
  await assert.rejects(r.full, e => e.code === 'E_VIEW_MEMORY' && e.cause.stack === 'pilha original');
  assert.notEqual((await works(f, 'y')).thread, thread);
});

test('erro do núcleo passa com código e mensagem e mantém o worker', async t => {
  const f = fakePool(t, { interactive: 1 });
  const r = f.ask('x');
  const { thread } = await f.started('x');
  f.tell('x', 'error', { error: { name: 'Error', code: 'E_VIEW_SCOPE', message: 'E_VIEW_SCOPE: falta o scope', hint: 'informe' } });
  await assert.rejects(r.full, { code: 'E_VIEW_SCOPE', message: 'E_VIEW_SCOPE: falta o scope', hint: 'informe' });
  assert.equal((await works(f, 'y')).thread, thread);
});

test('worker que quebra ou sai no meio vira E_VIEW_CRASH, sem caminho na mensagem, e o seguinte funciona', async t => {
  const f = fakePool(t, { interactive: 1 });
  const a = f.ask('a');
  await f.started('a');
  f.tell('a', 'throw');
  await assert.rejects(a.full, e => e.code === 'E_VIEW_CRASH' && !e.message.includes('/') && /segredo/.test(e.cause.message));
  const b = f.ask('b');
  await f.started('b');
  f.tell('b', 'exit');
  await assert.rejects(b.full, e => e.code === 'E_VIEW_CRASH' && /3/.test(e.cause.message));
  await works(f, 'c');
});

test('worker que morre parado não derruba o servidor nem o pedido seguinte', async t => {
  const f = fakePool(t, { interactive: 1 });
  for (const [key, how] of [['a', 'exit'], ['b', 'throw']]) {
    await works(f, key);
    const gone = once(f.workers.at(-1), 'exit');
    f.tell(key, how);
    await gone.catch(() => {}); // `once` rejeita com o evento 'error', que vem antes do 'exit'
  }
  const { raw } = await works(f, 'c');
  assert.deepEqual(raw, { r: 1 }, 'o worker novo recebe a base de novo');
});

test('versões diferentes da base não dividem cálculo nem resultado', async t => {
  const f = fakePool(t, { interactive: 1 });
  const old = f.ask('x'), now = f.ask('x', { version: 'v2', raw: { r: 2 } });
  await f.started('x');
  f.tell('x', 'finish');
  assert.equal((await old.full).version, 'v1');
  assert.deepEqual((await f.started('x', 2)).raw, { r: 2 });
  f.tell('x', 'finish');
  assert.equal((await now.full).version, 'v2');
});

test('a base só vai ao worker quando a versão muda', async t => {
  const f = fakePool(t, { interactive: 1 });
  assert.deepEqual((await works(f, 'a')).raw, { r: 1 });
  assert.equal((await works(f, 'b')).raw, undefined);
  assert.deepEqual((await works(f, 'c', { baseId: 'outra', raw: { r: 9 } })).raw, { r: 9 });
  assert.equal((await works(f, 'd')).raw, undefined, 'a outra base não apaga esta');
  assert.deepEqual((await works(f, 'e', { version: 'v2', raw: { r: 2 } })).raw, { r: 2 });
  assert.deepEqual((await works(f, 'f')).raw, { r: 1 }, 'voltar à versão antiga manda de novo');
});

test('a base esquecida sai dos workers e volta inteira no pedido seguinte; as outras ficam', async t => {
  const f = fakePool(t, { interactive: 1 });
  await works(f, 'a');
  await works(f, 'b', { baseId: 'outra', raw: { r: 9 } });
  const running = f.ask('c');
  await f.started('c');
  f.pool.forget('b');
  await f.forgot('b');
  f.tell('c', 'finish');
  assert.equal((await running.full).of, 'c', 'o cálculo em curso termina');
  assert.deepEqual((await works(f, 'd')).raw, { r: 1 });
  assert.equal((await works(f, 'e', { baseId: 'outra', raw: { r: 9 } })).raw, undefined);
});

test('versão nova sem raw falha só aquele pedido, sem marcar o worker', async t => {
  const f = fakePool(t, { interactive: 1 });
  const { thread } = await works(f, 'a');
  const bad = f.ask('b', { version: 'v2', raw: undefined });
  await assert.rejects(bad.full, e => e.code === 'E_VIEW_CRASH' && /raw/.test(e.cause.message));
  const { raw, thread: same } = await works(f, 'c', { version: 'v2', raw: { r: 2 } });
  assert.deepEqual(raw, { r: 2 }, 'a versão que falhou não ficou marcada');
  assert.equal(same, thread);
  assert.equal(f.starts('b'), 0);
});

test('na fila, o raw de um pedido igual serve ao cálculo dividido', async t => {
  const f = fakePool(t, { interactive: 1 });
  const first = f.ask('a');
  await f.started('a');
  const without = f.ask('b', { version: 'v2', raw: undefined }), withRaw = f.ask('b', { version: 'v2', raw: { r: 2 } });
  f.tell('a', 'finish');
  await first.full;
  assert.deepEqual((await f.started('b')).raw, { r: 2 });
  f.tell('b', 'finish');
  assert.equal(await without.full, await withRaw.full);
});

test('um pedido heavy não atrasa um interactive', async t => {
  const f = fakePool(t, { interactive: 1 });
  const forced = f.ask('pesada', { force: true });
  await f.started('pesada');
  f.tell('pesada', 'loop');
  await f.looping('pesada');
  await works(f, 'leve');
  f.tick(LIMITS.fullTimeoutMs);
  await assert.rejects(forced.full, code('E_VIEW_TIMEOUT'));
});

test('layout não espera um force em andamento nem os pedidos da tela; dois layouts vão um por vez', async t => {
  const f = fakePool(t, { interactive: 1 });
  const forced = f.ask('pesada', { force: true }), light = f.ask('leve');
  const one = f.pool.layout({ key: 'l1' }), two = f.pool.layout({ key: 'l2' });
  await Promise.all([f.started('pesada'), f.started('leve')]);
  assert.equal((await f.started('l1')).kind, 'layout');
  assert.equal(f.starts('l2'), 0);
  f.tell('l1', 'finish');
  assert.equal((await one).of, 'l1');
  await f.started('l2');
  f.tell('l2', 'finish');
  await two;
  assert.ok(await isPending(forced.full));
  assert.ok(await isPending(light.full));
});

test('draw e layout têm o limite normal', async t => {
  const f = fakePool(t);
  const both = [f.pool.draw({ view: { key: 'd' } }), f.pool.layout({ key: 'l' })];
  await Promise.all([f.started('d'), f.started('l')]);
  f.tick(LIMITS.timeoutMs);
  for (const p of both) await assert.rejects(p, code('E_VIEW_TIMEOUT'));
});

test('close encerra tudo e rejeita quem espera', async t => {
  const f = fakePool(t, { interactive: 1 });
  const running = f.ask('a'), queued = f.ask('b'), left = f.ask('c', { force: true });
  const drawing = f.pool.draw({ view: { key: 'd' } });
  await f.started('a');
  await f.started('c');
  left.release();
  const exits = f.workers.map(w => once(w, 'exit'));
  assert.equal(exits.length, 2);
  const closed = f.pool.close();
  for (const p of [running.full, running.map, queued.full, left.full, drawing]) await assert.rejects(p, code('E_VIEW_CANCELLED'));
  await Promise.all([closed, ...exits]);
  f.tick(LIMITS.fullTimeoutMs);
  const late = f.ask('e');
  await assert.rejects(late.full, code('E_VIEW_CANCELLED'));
  late.release();
  await assert.rejects(f.pool.layout({ key: 'f' }), code('E_VIEW_CANCELLED'));
  assert.equal(f.starts('b') + f.starts('d'), 0);
  assert.equal(f.workers.length, 2, 'fechado, não cria outro worker');
});

test('o que não atravessa para o worker falha sozinho', async t => {
  const f = fakePool(t, { interactive: 1 });
  await assert.rejects(f.pool.draw({ view: { key: 'x', fn: () => {} } }), code('E_VIEW_CRASH'));
  await works(f, 'y');
});

test('quem usa só o mapa, ou só a completa, não deixa rejeição sem tratamento', async t => {
  const f = fakePool(t);
  const unhandled = [];
  const onUnhandled = e => unhandled.push(e);
  process.on('unhandledRejection', onUnhandled);
  t.after(() => process.off('unhandledRejection', onUnhandled));
  const a = f.ask('a'), b = f.ask('b');
  const mapOnly = assert.rejects(a.map, code('E_VIEW_SPEC')), fullOnly = assert.rejects(b.full, code('E_VIEW_SPEC'));
  await Promise.all([f.started('a'), f.started('b')]);
  const error = { name: 'Error', code: 'E_VIEW_SPEC', message: 'ruim' };
  f.tell('a', 'error', { error });
  f.tell('b', 'error', { error });
  await Promise.all([mapOnly, fullOnly]);
  await new Promise(r => { setImmediate(r); });
  assert.deepEqual(unhandled, []);
});

// ---------- worker real

/** `n` sistemas em duas unidades (ou nenhuma), ligados em sequência. */
const chain = (n, { units = true } = {}) => asBase({ name: 'Cadeia', model: {
  elements: [
    ...(units ? [{ id: 'u0', type: 'grouping', name: 'Vendas' }, { id: 'u1', type: 'grouping', name: 'Frete' }] : []),
    ...Array.from({ length: n }, (_, i) => ({ id: `s${i}`, type: 'application-component', name: `Sistema ${i}`, c4: { kind: 'softwareSystem' }, ...(units ? { group: `u${i % 2}` } : {}) })),
  ],
  relationships: chainLinks(n),
} });
const LAND = { key: 'land', title: 'Panorama', notation: 'c4', level: 'landscape' };
const steady = ({ ms, ...r }) => r;

function realPool(t, opts) {
  const pool = createViewPool(opts);
  t.after(() => pool.close());
  return pool;
}

test('visão pequena chega sem mapa', async t => {
  const raw = chain(3);
  const r = realPool(t).view({ baseId: 'b', version: 'v1', raw, spec: LAND });
  assert.equal(await r.map, null);
  const full = await r.full;
  assert.deepEqual(steady(full), steady(await buildView(normalizeModel(raw), LAND)), 'igual ao cálculo direto');
  assert.deepEqual(Object.keys(full.ms), ['resolve', 'layout', 'render']);
});

test('visão pesada que cabe chega com o mapa e com o desenho', async t => {
  const r = realPool(t).view({ baseId: 'b', version: 'v1', raw: chain(70), spec: LAND });
  const map = await r.map;
  assert.equal(map.summary.kind, 'map');
  assert.deepEqual(map.nodes, ['u0', 'u1']);
  assert.match(map.html, /data-node="u0"/);
  const full = await r.full;
  assert.equal(full.nodes.length, 70);
  assert.ok(!('summary' in full));
});

test('visão que não cabe: mapa ou lista, e full rejeita com E_VIEW_TOO_LARGE', async t => {
  const pool = realPool(t);
  for (const [units, kind] of [[true, 'map'], [false, 'list']]) {
    const r = pool.view({ baseId: kind, version: 'v1', raw: chain(151, { units }), spec: LAND });
    await assert.rejects(r.full, e => e.code === 'E_VIEW_TOO_LARGE' && /151 caixas e 447 ligações/.test(e.message));
    const map = await r.map;
    assert.equal(map.summary.kind, kind);
    assert.equal(map.html === null, kind === 'list');
  }
});

/** O worker real, com o resumo quebrado: ordenar os sistemas pelo nome lança `error`. */
const brokenSummary = error => new URL(`data:text/javascript,${encodeURIComponent(`
const compare = String.prototype.localeCompare;
String.prototype.localeCompare = function (other, ...rest) {
  if (this.startsWith('Sistema ')) throw ${error};
  return compare.call(this, other, ...rest);
};
await import(${JSON.stringify(new URL('./view-worker.ts', import.meta.url).href)});
`)}`);

test('erro no resumo não impede o desenho: map vem null e o erro vai para o log', async t => {
  const logged = [];
  const pool = realPool(t, { workerUrl: brokenSummary("new TypeError('resumo quebrado')"), onMapError: e => logged.push(e) });
  const r = pool.view({ baseId: 'b', version: 'v1', raw: chain(70), spec: LAND });
  assert.equal(await r.map, null);
  assert.equal((await r.full).nodes.length, 70);
  assert.deepEqual(logged.map(e => [e.name, e.message]), [['TypeError', 'resumo quebrado']]);
  assert.match(logged[0].stack, /view-summary\.ts/, 'com a pilha original');
  const large = pool.view({ baseId: 'b', version: 'v2', raw: chain(151), spec: LAND });
  await assert.rejects(large.full, code('E_VIEW_TOO_LARGE'));
  assert.equal(await large.map, null);
});

test('estouro de pilha no resumo falha o pedido', async t => {
  const logged = [];
  const pool = realPool(t, { workerUrl: brokenSummary("new RangeError('Maximum call stack size exceeded')"), onMapError: e => logged.push(e) });
  const r = pool.view({ baseId: 'b', version: 'v1', raw: chain(70), spec: LAND });
  await assert.rejects(r.full, code('E_VIEW_MEMORY'));
  await assert.rejects(r.map, code('E_VIEW_MEMORY'));
  assert.deepEqual(logged, []);
});

test('force desenha a visão que não cabe', async t => {
  const r = realPool(t).view({ baseId: 'b', version: 'v1', raw: chain(151), spec: LAND, force: true });
  assert.equal((await r.map).summary.kind, 'map');
  assert.equal((await r.full).nodes.length, 151);
});

test('erro E_UNKNOWN_REF chega com o código, e a versão nova da base vale no pedido seguinte', async t => {
  const pool = realPool(t);
  const spec = { key: 'ctx', notation: 'c4', level: 'context', scope: 's3' };
  const r = pool.view({ baseId: 'b', version: 'v1', raw: chain(3), spec });
  await assert.rejects(r.full, code('E_UNKNOWN_REF'));
  await assert.rejects(r.map, code('E_UNKNOWN_REF'));
  const now = await pool.view({ baseId: 'b', version: 'v2', raw: chain(4), spec }).full;
  assert.ok(now.nodes.includes('s3'));
  await assert.rejects(pool.view({ baseId: 'b', version: 'v2', raw: null, spec: { ...spec, scope: 'nada' } }).full, code('E_UNKNOWN_REF'));
});

test('draw e layout devolvem o mesmo que o cálculo direto', async t => {
  const pool = realPool(t);
  const view = resolveView(normalizeModel(chain(3)), LAND);
  const laid = await layoutView(view), titles = { title: 'Base', subtitle: 'archlens · prévia' };
  assert.deepEqual(await pool.layout(view), laid);
  assert.deepEqual(await pool.draw({ view, ...titles }), {
    html: renderHtml({ ...titles, views: [laid], embed: true }), data: hostData(laid), alertInfo: viewAlertInfo(view, laid),
  });
});

test('layout que quebra no instante do close é cancelado, não E_VIEW_CRASH', async t => {
  for (const [what, more] of [['error', { error: { message: 'quebrou' } }], ['throw']]) {
    await t.test(what, async t2 => {
      const f = fakePool(t2);
      const drawing = f.pool.layout({ key: 'x' });
      await f.started('x');
      f.tellAndBlock('x', what, more);
      const closed = f.pool.close();
      await assert.rejects(drawing, code('E_VIEW_CANCELLED'));
      await closed;
    });
  }
});
