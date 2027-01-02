// The database falls: what was said of a write has to be what happened to it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffRaw } from '../../../scripts/lib/store/ops.ts';
import { sample } from '../../../tests/contract-suite.mjs';
import { testBases } from './test-database-base.ts';
import { testDatabase } from './test-postgres.ts';
import { testProxy } from './test-proxy.ts';

async function start(t) {
  const d = await testDatabase(t);
  if (!d) return null;
  const proxy = await testProxy(d.app);
  const bases = testBases(t, d.app);
  t.after(() => proxy.close());
  const name = await bases.make(diffRaw(null, { ...sample(), docs: { loja: 'texto' } }));
  const far = opts => bases.open(name, { ...opts, at: { ...d.app, port: proxy.port } });
  return { ...d, ...bases, proxy, name, far, near: bases.open(name) };
}
const ops = name => [{ op: 'upsertElement', element: { id: 'pagamentos', type: 'c4:softwareSystem', name } }, { op: 'putDoc', id: 'loja', text: name }, { op: 'putNote', name: 'notes', text: name },
  { op: 'appendHistory', entry: { id: '2026-10-09-01', date: '2026-10-09', summary: name } }];

test('cair em cada mensagem da gravação deixa a base como antes ou inteira, e o que foi dito é o que aconteceu', async t => {
  const d = await start(t);
  if (!d) return;
  const store = d.far();
  let before = await d.near.version();
  await store.read();
  d.proxy.up();
  before = (await store.apply(ops('zero'), { baseVersion: before })).version;
  const total = d.proxy.sent;
  assert.ok(total >= 10, `${total} mensagens`);
  const ends = [];
  for (let n = 1; n <= total; n++) {
    const s = d.far({ findMs: 500 });
    await s.read();
    d.proxy.cutBefore(n);
    const [{ status, value, reason }] = await Promise.allSettled([s.apply(ops(`corte ${n}`), { baseVersion: before })]);
    const now = await d.near.version();
    ends.push(status);
    if (status === 'fulfilled') assert.equal(now, value.version, `mensagem ${n}`);
    else { assert.equal(now, before, `mensagem ${n}`); assert.ok(reason.unreachable || /nada foi gravado/.test(reason.message), `mensagem ${n}: ${reason.message}`); }
    before = now;
    assert.equal(await s.version(), now, 'o mesmo conector volta a ler');
    d.proxy.down(); d.proxy.up(); // lets its connection go here: an idle one that closed by itself said goodbye, and that counted as a message
  }
  assert.ok(ends.slice(0, -1).every(e => e === 'rejected'), ends.join());
});

test('a resposta da confirmação se perde e o banco volta: acha a gravação e diz que gravou', async t => {
  const d = await start(t);
  if (!d) return;
  const store = d.far();
  const { version } = await store.read();
  d.proxy.loseCommit();
  setTimeout(() => d.proxy.up(), 900);
  const done = await store.apply(ops('chegou'), { baseVersion: version });
  assert.deepEqual([done.version, done.entry.summary], [await d.near.version(), 'chegou']);
  assert.notEqual(done.version, version);
  assert.equal((await store.read()).version, done.version);
});

test('a confirmação não chegou e o banco volta: diz que nada foi gravado, e é verdade', async t => {
  const d = await start(t);
  if (!d) return;
  const store = d.far();
  const { version } = await store.read();
  d.proxy.loseCommit({ arrives: false });
  setTimeout(() => d.proxy.up(), 900);
  await assert.rejects(store.apply(ops('não chegou'), { baseVersion: version }), { code: 'E_STORE_BUSY', message: /nada foi gravado/ });
  assert.equal(await d.near.version(), version);
  await store.apply(ops('agora sim'), { baseVersion: version });
});

test('a confirmação ainda está em curso no banco quando o contato volta: espera por ela antes de responder', async t => {
  const d = await start(t);
  if (!d) return;
  // a commit that takes its time, as one that waits for a replica
  await d.sql(`create function archlens.slow() returns trigger language plpgsql as $$ begin perform pg_sleep(1.2); return null; end $$;
    create constraint trigger slow after insert on archlens.change deferrable initially deferred for each row when (new.ref = 'note:notes') execute function archlens.slow()`);
  const store = d.far();
  const { version } = await store.read();
  d.proxy.loseCommit({ leaves: true });
  setTimeout(() => d.proxy.up(), 200);
  const done = await store.apply(ops('devagar'), { baseVersion: version });
  assert.equal(done.version, await d.near.version());
  assert.notEqual(done.version, version);
});

test('a confirmação se perde e o banco não volta: diz que não sabe, sem dizer que não gravou', async t => {
  const d = await start(t);
  if (!d) return;
  const store = d.far({ findMs: 400 });
  const { version } = await store.read();
  d.proxy.loseCommit();
  const began = Date.now();
  const e = await store.apply(ops('talvez'), { baseVersion: version }).then(() => null, x => x);
  assert.deepEqual([e?.code, e?.uncertain], ['E_STORE_UNCERTAIN', true]);
  assert.ok(Date.now() - began < 5_000);
  assert.match(e.message, /Não consegui confirmar se a mudança entrou/);
  assert.doesNotMatch(e.message, /nada foi gravado/);
  d.proxy.up();
  assert.equal((await store.read()).version, await d.near.version());
});

test('trava presa por outro: diz para tentar de novo, e a base fica livre', async t => {
  const d = await start(t);
  if (!d) return;
  const store = d.far({ lockMs: 200 });
  const { version } = await store.read();
  let free;
  const holding = d.db.withOrg('default', 'write', async q => { await q('select 1 from archlens.base for update'); await new Promise(done => { free = done; }); });
  while (!free) await new Promise(done => setTimeout(done, 5));
  await assert.rejects(store.apply(ops('x'), { baseVersion: version }), { code: 'E_STORE_BUSY', message: /nada foi gravado\. Tente de novo/ });
  free();
  await holding;
  await store.apply(ops('x'), { baseVersion: version });
});

test('o banco aceita a conexão e não responde mais: o prazo derruba, e a seguinte abre outra', async t => {
  const d = await start(t);
  if (!d) return;
  const store = d.far({ totalMs: 300, connectMs: 300, findMs: 1 });
  const { version } = await store.read();
  d.proxy.hold();
  const began = Date.now();
  await assert.rejects(store.read(), { code: 'E_STORE_UNREACHABLE' });
  await assert.rejects(store.read(), { code: 'E_STORE_UNREACHABLE' });
  assert.ok(Date.now() - began < 3_000);
  d.proxy.up();
  assert.equal((await store.read()).version, version);
});

test('conexão parada fecha, e a seguinte abre; cair parada não derruba o processo', async t => {
  const d = await start(t);
  if (!d) return;
  const connected = async () => (await d.sql(`select 1 from pg_stat_activity where usename = $1 and application_name = 'archlens' and client_port is not null and datname = current_database()`, [d.app.user])).length;
  const idle = await connected(); // the other connectors of the test
  const store = d.far({ idleMs: 50 });
  await store.read();
  assert.equal(await connected(), idle + 1);
  for (let n = 0; n < 40 && await connected() > idle; n++) await new Promise(done => setTimeout(done, 25));
  assert.equal(await connected(), idle);
  await store.read();
  const lasting = d.far();
  await lasting.read();
  d.proxy.down();
  await new Promise(done => setTimeout(done, 50));
  await assert.rejects(lasting.read(), { code: 'E_STORE_UNREACHABLE' });
  d.proxy.up();
  await lasting.read();
});
