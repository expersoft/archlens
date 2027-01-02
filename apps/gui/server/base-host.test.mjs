// The worker of one base: its queue, its crash, the slots all of them share, and how it closes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { createBaseHost, createWorkerSlots } from './base-host.ts';
import { convertFolder } from '../../../scripts/lib/store/convert.ts';
import { resolveBase } from '../../../scripts/lib/index.ts';
import { calls, control, spans, TEST_WORKER } from './test-control.ts';

const EXAMPLE = new URL('../../../examples/loja-online/architecture', import.meta.url).pathname;

/** A copy of the example and its host; `updates` gets what onBase was given, `workers()` how many times one was opened. */
function open(t, { orders = {}, ...opts } = {}) {
  const top = mkdtempSync(join(tmpdir(), 'archlens-host-'));
  const path = join(top, 'base');
  cpSync(EXAMPLE, path, { recursive: true });
  control(top, orders);
  const updates = [];
  const copy = () => { const u = updates.at(-1); return u && !u.error ? u : undefined; };
  const host = createBaseHost({ id: 'loja', place: { path } }, { onBase: u => updates.push(u), copy, worker: TEST_WORKER, ...opts });
  t.after(() => host.close());
  const edit = change => {
    const file = join(path, 'model.json');
    const model = JSON.parse(readFileSync(file, 'utf8'));
    change(model);
    writeFileSync(file, JSON.stringify(model));
  };
  return { top, path, host, updates, edit };
}

test('refresh manda a base na primeira vez e depois só quando ela muda', async t => {
  const b = open(t);
  assert.equal(await b.host.run('refresh', null), null);
  assert.equal(b.updates.length, 1);
  assert.equal(b.updates[0].snapshot.raw.name, 'Loja Online');
  assert.deepEqual([b.updates[0].store.kind, b.updates[0].store.remote, b.updates[0].store.supportsDocs, b.updates[0].store.locator.path], ['json', false, false, b.path]);
  await b.host.run('refresh', null);
  assert.equal(b.updates.length, 1);
  b.edit(m => { m.elements[0].name = 'Mudou'; });
  await b.host.run('refresh', null);
  assert.equal(b.updates.length, 2);
  assert.notEqual(b.updates[1].snapshot.version, b.updates[0].snapshot.version);
  assert.equal(b.updates[1].snapshot.raw.model.elements[0].name, 'Mudou');
});

test('os trabalhos chegam ao conector um por vez, na ordem do pedido', async t => {
  const b = open(t, { orders: { delayMs: 100 } });
  const ends = [];
  await Promise.all([b.host.run('refresh', null).then(() => ends.push('refresh')), b.host.run('refresh', null).then(() => ends.push('outra'))]);
  assert.deepEqual(ends, ['refresh', 'outra']);
  const [read, again] = spans(b.top);
  assert.deepEqual([read.method, again.method], ['read', 'readIfChanged']);
  assert.ok(again.start >= read.end);
});

test('o worker que cai perde só o trabalho em curso', async t => {
  const b = open(t, { orders: { dieIn: 'readIfChanged' } });
  await b.host.run('refresh', null);
  const read = b.host.run('refresh', null);
  const after = b.host.run('docs', null);
  await assert.rejects(read, { code: 'E_GUI_BASE', message: 'a leitura da base parou (código 3)' });
  assert.deepEqual(await after, {});
  assert.equal(b.updates.length, 1, 'o worker reaberto parte da cópia: nada a mandar');
});

test('o worker que cai parado não aparece para quem pede depois', async t => {
  const b = open(t, { orders: { exitIdleMs: 60 } });
  await b.host.run('refresh', null);
  await wait(200);
  control(b.top, {});
  assert.deepEqual(await b.host.run('docs', null), {});
  assert.deepEqual(calls(b.top), ['read'], 'outro worker partiu da cópia');
});

test('sem uso, o worker sai; no meio de um trabalho, não', async t => {
  const opened = [];
  const count = w => { opened.push(w); };
  process.on('worker', count);
  t.after(() => process.off('worker', count));
  const b = open(t, { idleMs: 50, orders: { delayMs: 200, only: ['readIfChanged'] } });
  await b.host.run('refresh', null);
  await b.host.run('refresh', null);
  assert.deepEqual([calls(b.top), opened.length], [['read', 'readIfChanged'], 1], 'o trabalho de 200 ms acabou no mesmo worker');
  await wait(300);
  await b.host.run('docs', null);
  assert.equal(opened.length, 2, 'o worker tinha saído');
  assert.equal(b.updates.length, 1);
});

test('sem vaga, o worker parado há mais tempo dá lugar; o que trabalha, não', async t => {
  const slots = createWorkerSlots({ open: 1 });
  const [a, b] = [open(t, { slots }), open(t, { slots })];
  await a.host.run('refresh', null);
  await b.host.run('refresh', null);
  control(a.top, { delayMs: 300 });
  const busy = a.host.run('refresh', null); // reopens: from the copy, and looks at what changed
  await wait(20);
  await Promise.all([busy, b.host.run('refresh', null)]);
  assert.deepEqual([calls(a.top), calls(b.top)], [['read', 'readIfChanged'], ['read', 'readIfChanged']]);
  assert.ok(spans(b.top)[1].start >= spans(a.top)[1].end);
  assert.deepEqual([a.updates.length, b.updates.length], [1, 1], 'reabrir não muda o que a tela tem');
});

test('as vagas de carga limitam quantas bases são lidas do zero ao mesmo tempo', async t => {
  const slots = createWorkerSlots({ loading: 1 });
  const bases = [1, 2, 3].map(() => open(t, { slots, orders: { delayMs: 100 } }));
  await Promise.all(bases.map(b => b.host.run('refresh', null)));
  const reads = bases.map(b => spans(b.top)[0]).sort((x, y) => x.start - y.start);
  assert.equal(reads.length, 3);
  for (let i = 1; i < reads.length; i++) assert.ok(reads[i].start >= reads[i - 1].end);
});

test('close encerra o que lê e recusa o resto', async t => {
  const b = open(t, { orders: { delayMs: 5000 } });
  const closed = { status: 503, code: 'E_GUI_CLOSED', message: 'o servidor foi encerrado' };
  const running = assert.rejects(b.host.run('refresh', null), closed);
  const queued = assert.rejects(b.host.run('docs', null), closed);
  await wait(500);
  const since = Date.now();
  await b.host.close();
  await Promise.all([running, queued]);
  assert.ok(Date.now() - since < 1000);
  await assert.rejects(b.host.run('refresh', null), closed);
});

test('fechar uma base que espera vaga não prende a vaga', async t => {
  const slots = createWorkerSlots({ open: 1 });
  const [a, b, c] = [open(t, { slots, orders: { delayMs: 300 } }), open(t, { slots }), open(t, { slots })];
  const running = a.host.run('refresh', null);
  const waiting = assert.rejects(b.host.run('refresh', null), { code: 'E_GUI_CLOSED' });
  const last = c.host.run('refresh', null);
  await b.host.close();
  await Promise.all([running, waiting, last]);
  assert.equal(c.updates.length, 1);
});

test('o erro do conector chega como ele é, e a base volta quando o motivo some', async t => {
  const b = open(t);
  const file = join(b.path, 'model.json'), good = readFileSync(file, 'utf8');
  writeFileSync(file, '{');
  const e = await b.host.run('refresh', null).then(() => null, e => e);
  assert.equal(e.code, 'E_STORE_JSON');
  assert.match(e.message, /model\.json/);
  assert.deepEqual([b.updates.length, b.updates[0].error.code, b.updates[0].error.message], [1, e.code, e.message]);
  writeFileSync(file, good);
  await b.host.run('refresh', null);
  assert.equal(b.updates[1].snapshot.raw.name, 'Loja Online');
});

test('a vaga que sai encerra só o próprio worker, não o que a base abriu depois', async t => {
  const slots = createWorkerSlots();
  const seats = [];
  const b = open(t, { idleMs: 30, slots: { ...slots, take: seat => { seats.push(seat); return slots.take(seat); } } });
  await b.host.run('refresh', null);
  await wait(300); // sem uso, o primeiro worker saiu
  control(b.top, { delayMs: 300 });
  const job = b.host.run('refresh', null);
  await wait(200);
  assert.equal(seats.length, 2);
  seats[0].evict(); // o que acontece quando outra base pede a vaga antes de a thread antiga acabar de sair
  assert.equal(await Promise.race([job, wait(3000, 'nunca respondeu')]), null);
});

test('fechar em qualquer momento da abertura do worker termina', async t => {
  for (let turns = 0; turns < 8; turns++) {
    const b = open(t);
    const job = assert.rejects(b.host.run('refresh', null), { code: 'E_GUI_CLOSED' });
    for (let i = 0; i < turns; i++) await null;
    assert.equal(await Promise.race([b.host.close(), wait(3000, `não fechou (${turns})`)]), undefined);
    await job;
  }
});

test('o motivo da queda do worker vai para o log do servidor', async t => {
  const logged = t.mock.method(console, 'error', () => {});
  const file = join(mkdtempSync(join(tmpdir(), 'archlens-host-')), 'cai.mjs');
  writeFileSync(file, "import { parentPort } from 'node:worker_threads';\nparentPort.on('message', () => { parentPort.postMessage({ started: true }); throw new Error('faltou memória'); });\n");
  const b = open(t, { worker: pathToFileURL(file) });
  await assert.rejects(b.host.run('refresh', null), { code: 'E_GUI_BASE' });
  assert.equal(logged.mock.callCount(), 1);
  assert.match(logged.mock.calls[0].arguments[0], /base "loja"/);
  assert.equal(logged.mock.calls[0].arguments[1].message, 'faltou memória');
});

test('um worker aberto de novo parte da cópia: calcula sem ler a base, nem esperar a carga de outra', async t => {
  const slots = createWorkerSlots({ loading: 1 });
  const b = open(t, { slots, idleMs: 30 });
  await b.host.run('refresh', null);
  await wait(200);
  const slow = open(t, { slots, orders: { delayMs: 2000 } });
  let loaded = false;
  const loading = slow.host.run('refresh', null).then(() => { loaded = true; });
  assert.deepEqual(await b.host.run('docs', null), {});
  assert.equal(loaded, false);
  assert.deepEqual(calls(b.top), ['read']);
  await loading;
});

test('sem contato, o worker guarda o que leu; com resposta que não serve, recomeça', async t => {
  const b = open(t);
  await b.host.run('refresh', null);
  control(b.top, { failIn: 'readIfChanged', errno: 'EIO' });
  await assert.rejects(b.host.run('refresh', null), { unreachable: true });
  assert.equal(b.updates.at(-1).error.unreachable, true);
  await b.host.run('docs', null);
  assert.deepEqual(calls(b.top), ['read', 'readIfChanged']);
  control(b.top, { failIn: 'readIfChanged', errno: 'EACCES' });
  await assert.rejects(b.host.run('refresh', null), e => !e.unreachable);
  control(b.top, {});
  await b.host.run('docs', null);
  assert.deepEqual(calls(b.top), ['read', 'readIfChanged', 'readIfChanged', 'read']);
});

test('o plano feito por um worker semeado é o mesmo de um que leu a base', async t => {
  for (const kind of ['json', 'markdown']) {
    const b = open(t, { idleMs: 30 });
    if (kind === 'markdown') await convertFolder(resolveBase(b.path), kind);
    await b.host.run('refresh', null);
    const id = b.updates[0].snapshot.raw.model.elements[0].id;
    const edit = { op: 'rename', id, name: 'Outro nome' };
    const read = await b.host.run('edit', { edit });
    await wait(200);
    control(b.top, { failIn: 'read' }); // it would say so
    const seeded = await b.host.run('edit', { edit });
    assert.ok(Object.keys(read.draft.plan.objects).length, kind);
    assert.deepEqual(seeded.draft.plan.objects, read.draft.plan.objects, kind);
    assert.equal(seeded.opsHash, read.opsHash, kind);
  }
});

test('rest fecha o worker parado, e não o que trabalha; o próximo trabalho abre outro', async t => {
  const b = open(t, { orders: { delayMs: 200 } });
  const first = b.host.run('refresh', null);
  assert.equal(b.host.rest(), false);
  await first;
  await wait(0); // the line of the base ends right after the answer
  assert.equal(b.host.rest(), true);
  b.updates.length = 0; // nobody has it any more
  await b.host.run('refresh', null);
  assert.deepEqual(calls(b.top), ['read', 'read']);
});
