// A base whose store cannot be reached: what goes on from the last reading, what is refused, and how it comes back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { initBase, openStore, resolveBase } from '../../../scripts/lib/index.ts';
import { diffRaw } from '../../../scripts/lib/store/ops.ts';
import { startServer } from './app.ts';
import { createBaseRegistry } from './bases.ts';
import { log } from './log.ts';
import { calls, control, TEST_WORKER } from './test-control.ts';

const example = fileURLToPath(new URL('../../../examples/loja-online/architecture', import.meta.url));
Object.assign(process.env, { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', LC_ALL: 'C' });
const sh = (cwd, ...args) => {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const until = async fn => { for (let i = 0; i < 200; i++) { if (await fn()) return; await wait(50); } assert.fail('não aconteceu'); };
const LATE = { checkMs: 1e6, remoteCheckMs: 1e6, retryMs: 1e6, retryMaxMs: 1e6, worker: TEST_WORKER };

/** A gbrain over a bare remote, with one element and its documentation; `away()` and `back()` move the remote. */
async function gbrain() {
  const top = mkdtempSync(join(tmpdir(), 'archlens-lost-'));
  const remote = join(top, 'remote.git'), dir = join(top, 'base'), other = join(top, 'outra');
  sh(top, 'init', '-q', '--bare', '-b', 'main', remote);
  for (const [at, name] of [[dir, 'bia'], [other, 'ana']]) {
    const clone = join(top, `${name}-clone`);
    sh(top, 'clone', '-q', remote, clone);
    sh(clone, 'config', 'user.name', name);
    sh(clone, 'config', 'user.email', `${name}@example.com`);
    initBase(at, { name: 'Empresa', store: { kind: 'gbrain', mode: 'git', repo: relative(at, clone), branch: 'main' } });
  }
  const write = async ops => { const s = openStore(resolveBase(other)); await s.apply(await ops(s), { baseVersion: await s.version() }); };
  const rename = name => write(async () => [{ op: 'upsertElement', element: { id: 'vendas', type: 'application-component', name, c4: { kind: 'softwareSystem' } } }]);
  await write(async s => [
    ...diffRaw(await s.read(), { notes: {}, raw: { archlens: '2.0', name: 'Empresa', model: { elements: [{ id: 'vendas', type: 'application-component', name: 'Vendas', c4: { kind: 'softwareSystem' } }], relationships: [] } } }),
    { op: 'putDoc', id: 'vendas', text: 'Texto de vendas' },
  ]);
  return {
    top, remote, dir, rename,
    away: () => renameSync(remote, `${remote}.fora`), back: () => renameSync(`${remote}.fora`, remote),
    head: () => sh(remote, 'rev-parse', 'main'),
  };
}
async function withGbrain(t, options, fn) {
  const g = await gbrain();
  const reg = createBaseRegistry({ bases: [{ id: 'g', path: g.dir }] }, { ...LATE, ...options });
  t.after(() => reg.close());
  await reg.ready;
  await fn(g, reg);
}
/** A copy of an example in json, with its registry. */
async function withFiles(t, options, fn) {
  const top = mkdtempSync(join(tmpdir(), 'archlens-lost-')), dir = join(top, 'base');
  cpSync(example, dir, { recursive: true });
  const reg = createBaseRegistry({ bases: [{ id: 'g', path: dir }] }, { ...LATE, ...options });
  t.after(() => reg.close());
  await reg.ready;
  await fn({ top, dir, touch: () => writeFileSync(join(dir, 'model.json'), `${readFileSync(join(dir, 'model.json'), 'utf8')}\n`) }, reg);
}
/** Everything that goes on without contact. */
async function works(reg, id = 'vendas') {
  const ctx = await reg.context('g');
  assert.ok(ctx.model.elements.has(id));
  const { out } = await reg.run('g', 'edit', { draft: undefined, edit: { op: 'rename', id, name: 'Nome novo' } });
  assert.equal(out.draft.edits[id].name, 'Nome novo', JSON.stringify(out));
  return ctx;
}
const NOTES = { notes: { notes: 'x' } };
const isLost = e => e.code === 'E_GUI_UNREACHABLE' && e.status === 503 && !Number.isNaN(Date.parse(e.extra.since));

test('sem contato, a base continua com a última leitura; a hora é a da primeira falha', t => withGbrain(t, {}, async (g, reg) => {
  const before = Date.now();
  g.away();
  await reg.refresh();
  const [b] = reg.list();
  assert.deepEqual([b.ok, b.error], [true, undefined]);
  assert.ok(Date.parse(b.lost) >= before && Date.parse(b.lost) <= Date.now());
  await wait(20);
  await reg.refresh();
  assert.equal(reg.list()[0].lost, b.lost);
  assert.equal(await (await works(reg)).readDoc('vendas'), 'Texto de vendas');
  g.back();
  await reg.refresh();
  assert.deepEqual(reg.list(), [{ id: 'g', name: 'Empresa', ok: true }]);
}));

test('o worker fechou durante a queda: ver, documentação e rascunho continuam', t => withGbrain(t, { idleMs: 30 }, async (g, reg) => {
  g.away();
  await reg.refresh();
  await wait(300); // fechou
  const before = calls(g.top).length;
  assert.equal(await (await works(reg)).readDoc('vendas'), 'Texto de vendas');
  assert.equal(calls(g.top).length, before, 'nada foi ao conector');
}));

test('erro de disco: o mesmo, com o worker aberto e fechado', t => withFiles(t, { idleMs: 200 }, async (f, reg) => {
  control(f.top, { failIn: 'readIfChanged', errno: 'EIO' });
  f.touch();
  await reg.refresh();
  assert.ok(reg.list()[0].lost);
  await works(reg, 'loja');
  await wait(600);
  await works(reg, 'loja');
  control(f.top, {});
  await reg.refresh();
  assert.equal(reg.list()[0].lost, undefined);
}));

test('gravar sem contato é recusado, e volta a gravar sem esperar o relógio', t => withGbrain(t, {}, async (g, reg) => {
  const head = g.head();
  g.away();
  await assert.rejects(reg.write('g', 'writeNotes', NOTES), e => isLost(e) && e.message === 'Sem contato com a base; nada foi gravado'); // ninguém sabia ainda
  await assert.rejects(reg.write('g', 'writeNotes', NOTES), isLost);
  await assert.rejects(reg.run('g', 'refresh', null), isLost);
  g.back();
  assert.equal(g.head(), head);
  await reg.write('g', 'writeNotes', NOTES);
  assert.notEqual(g.head(), head);
  assert.equal(reg.list()[0].lost, undefined);
}));

test('quem descobre a queda é a gravação: a base volta sozinha, sem ninguém usar nada', t => withFiles(t, { retryMs: 50, retryMaxMs: 50 }, async (f, reg) => {
  control(f.top, { failIn: 'apply', errno: 'EIO' });
  await assert.rejects(reg.write('g', 'writeNotes', NOTES), isLost);
  assert.ok(reg.list()[0].lost);
  control(f.top, {});
  await until(() => !reg.list()[0].lost); // listing is not a use
}));

test('quem descobre a base quebrada é a gravação: consertada, ela volta sozinha', t => withFiles(t, { retryMs: 50, retryMaxMs: 50 }, async (f, reg) => {
  const file = join(f.dir, 'model.json'), good = readFileSync(file);
  writeFileSync(file, '{');
  await assert.rejects(reg.write('g', 'writeNotes', NOTES));
  assert.equal(reg.list()[0].ok, false);
  writeFileSync(file, good);
  await until(() => reg.list()[0].ok);
}));

test('gravar com a conferência travada espera por ela, e não prende a base atrás de um disco que não responde', async t => {
  let hang = false;
  const reach = () => (hang ? wait(400).then(() => { throw Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT' }); }) : Promise.resolve());
  await withFiles(t, { checkMs: 0, waitMs: 30, reach }, async (f, reg) => {
    hang = true;
    control(f.top, { delayMs: 3000 });
    const before = calls(f.top).length;
    await assert.rejects(reg.write('g', 'writeNotes', NOTES), isLost);
    assert.equal(calls(f.top).length, before, 'a gravação não foi para a fila da base');
    await works(reg, 'loja');
  });
});

test('gravar num gbrain pergunta ao remoto antes, mesmo com a última conferência recente', t => withGbrain(t, {}, async (g, reg) => {
  g.away();
  const before = calls(g.top).length;
  await assert.rejects(reg.write('g', 'writeNotes', NOTES), isLost);
  assert.equal(calls(g.top).length, before);
}));

test('o envio que falha mantém a mensagem de hoje, sem dizer que não há contato', { skip: process.platform === 'win32' }, t => withGbrain(t, {}, async (g, reg) => {
  const hook = join(g.remote, 'hooks/pre-receive');
  mkdirSync(dirname(hook), { recursive: true });
  writeFileSync(hook, '#!/bin/sh\nexit 1\n');
  chmodSync(hook, 0o755);
  await assert.rejects(reg.write('g', 'writeNotes', NOTES), e => e.code === 'E_STORE_GIT' && /push/.test(e.message));
  assert.equal(reg.list()[0].lost, undefined);
}));

test('pasta vazia no lugar da base: sai do ar com o erro, mesmo tendo cópia', t => withFiles(t, {}, async (f, reg) => {
  rmSync(f.dir, { recursive: true });
  mkdirSync(f.dir);
  await reg.refresh();
  const [b] = reg.list();
  assert.deepEqual([b.ok, b.lost], [false, undefined]);
  assert.ok(b.error);
  assert.throws(() => reg.get('g'), { code: 'E_GUI_BASE' });
}));

test('sem contato, e depois uma resposta que não serve: a cópia antiga sai', t => withFiles(t, {}, async (f, reg) => {
  control(f.top, { failIn: 'readIfChanged', errno: 'EIO' });
  f.touch();
  await reg.refresh();
  assert.ok(reg.list()[0].lost);
  control(f.top, {});
  writeFileSync(join(f.dir, 'model.json'), '{');
  await reg.refresh();
  const [b] = reg.list();
  assert.deepEqual([b.ok, b.lost], [false, undefined]);
  assert.match(b.error, /E_STORE_JSON/);
}));

test('sem contato desde a subida: a mensagem diz que abre sozinha, e ela abre', async t => {
  const g = await gbrain();
  g.away();
  const reg = createBaseRegistry({ bases: [{ id: 'g', path: g.dir }] }, { ...LATE, retryMs: 50, retryMaxMs: 50 });
  t.after(() => reg.close());
  await reg.ready;
  const [b] = reg.list();
  assert.deepEqual([b.ok, b.error], [false, 'Sem contato com a base; ela abre sozinha quando o contato voltar']);
  assert.ok(b.lost);
  await assert.rejects(reg.context('g'), e => isLost(e) && e.message === b.error);
  await assert.rejects(reg.write('g', 'writeNotes', NOTES), isLost);
  g.back();
  await until(() => reg.list()[0].ok);
  assert.equal(reg.list()[0].lost, undefined);
});

test('o log diz uma vez que perdeu e uma que voltou, com a base e o código, sem a mensagem', async t => {
  const said = [];
  for (const level of ['info', 'warn', 'error']) t.mock.method(log, level, (msg, fields) => { said.push([level, msg, fields]); });
  await withGbrain(t, {}, async (g, reg) => {
    g.away();
    for (let i = 0; i < 3; i++) await reg.refresh();
    assert.equal(said.length, 1);
    assert.deepEqual([said[0][0], said[0][2]], ['error', { base: 'g' }]);
    assert.match(said[0][1], /sem contato com a base "g" \(E_STORE_\w+\)/);
    assert.doesNotMatch(said[0][1], /remote|origin|main/);
    assert.match(said[0][1], /"archlens validate" diz o motivo/); // an expired key or a wrong address looks like this too
    g.back();
    for (let i = 0; i < 3; i++) await reg.refresh();
    assert.deepEqual(said.slice(1).map(([level, msg]) => [level, msg]), [['info', 'a base "g" voltou']]);
  });
});

test('sem contato, a base não sai da memória; quando o contato volta, sai', t => withGbrain(t, { parkMs: 200 }, async (g, reg) => {
  const parked = [];
  reg.onPark(id => parked.push(id));
  g.away();
  await reg.refresh();
  await wait(600);
  assert.deepEqual(parked, []);
  assert.equal(await (await works(reg)).readDoc('vendas'), 'Texto de vendas');
  g.back();
  await reg.refresh();
  await until(() => parked.length);
}));

test('saiu da memória e o contato caiu: não há o que mostrar, e ela abre sozinha quando ele volta', t => withGbrain(t, { parkMs: 100, retryMs: 50, retryMaxMs: 50 }, async (g, reg) => {
  const parked = [];
  reg.onPark(id => parked.push(id));
  await until(() => parked.length);
  assert.deepEqual(reg.list(), [{ id: 'g', name: 'Empresa', ok: true }]);
  g.away();
  await assert.rejects(reg.context('g'), e => isLost(e) && /abre sozinha/.test(e.message));
  const [b] = reg.list();
  assert.deepEqual([b.ok, b.name], [false, 'Empresa']);
  assert.ok(b.lost);
  g.back();
  await until(() => reg.list()[0].ok);
}));

// --- Over the routes: what Aplicar says. ---
const PLAN = { maxRounds: 4, timeoutMs: 60000, maxTokens: 1e6 };
async function withRoutes(t, base, reg, fn) {
  const srv = await startServer({ config: { port: 0, bases: [{ id: 'g', path: base }], plan: PLAN }, registry: reg });
  t.after(() => srv.close());
  await fn(async (path, body) => {
    const r = await fetch(`${srv.url}/api/bases/g/plan/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const text = await r.text();
    return { status: r.status, body: body.stream && r.status === 200 ? text.trim().split('\n').map(l => JSON.parse(l)) : JSON.parse(text) };
  });
}

test('o contato cai no meio de aplicar: nada foi gravado, e o erro diz isso e desde quando', t => withFiles(t, {}, (f, reg) => withRoutes(t, f.dir, reg, async post => {
  const { body: { draft, opsHash } } = await post('edit', { edit: { op: 'rename', id: 'loja', name: 'Nome novo' } });
  const was = readFileSync(join(f.dir, 'model.json'), 'utf8');
  for (const failIn of ['readIfChanged', 'apply']) for (const stream of [false, true]) {
    control(f.top, { failIn, errno: 'EIO' });
    const r = await post('apply', { draft, confirm: opsHash, stream });
    const e = Array.isArray(r.body) ? r.body.at(-1) : r.body;
    assert.equal(e.code, 'E_GUI_UNREACHABLE', JSON.stringify(r));
    assert.equal(e.error, 'Sem contato com a base; nada foi gravado');
    assert.ok(Date.parse(e.since));
    if (Array.isArray(r.body)) assert.equal(e.written, false); else assert.equal(r.status, 503);
    assert.equal(readFileSync(join(f.dir, 'model.json'), 'utf8'), was);
    control(f.top, {});
  }
  assert.equal((await post('apply', { draft, confirm: opsHash })).status, 200);
})));

test('volta com a base mudada por outra pessoa: aplicar mostra o plano novo', t => withGbrain(t, {}, (g, reg) => withRoutes(t, g.dir, reg, async post => {
  const { body: { draft, opsHash } } = await post('edit', { edit: { op: 'rename', id: 'vendas', name: 'Nome novo' } });
  g.away();
  await reg.refresh();
  assert.equal((await post('apply', { draft, confirm: opsHash })).status, 503);
  g.back();
  await g.rename('Mudado por ana');
  const r = await post('apply', { draft, confirm: opsHash });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.ok(r.body.draft);
  const s = openStore(resolveBase(g.dir));
  assert.equal((await s.read()).raw.model.elements[0].name, 'Mudado por ana');
})));

const STALE = 'x-archlens-stale';
test('toda resposta sobre a base diz que sai da cópia, e desde quando; sem queda, nenhuma', t => withFiles(t, {}, async (f, reg) => {
  const srv = await startServer({ config: { port: 0, bases: [{ id: 'g', path: f.dir }], plan: PLAN }, registry: reg });
  t.after(() => srv.close());
  const ask = async (path, body) => {
    const r = await fetch(`${srv.url}/api/bases${path}`, body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    await r.text();
    return [r.status, r.headers.get(STALE)];
  };
  const spec = { notation: 'c4', level: 'landscape' };
  const all = async () => [await ask('/g/catalog'), await ask('/g/view', { spec, mode: 'force' }), await ask('/g/elements/nao-existe/actions'), await ask('/g/view', {}), await ask('/g/plan/edit', { edit: { op: 'rename', id: 'loja', name: 'x' } })];
  assert.deepEqual(await all(), [[200, null], [200, null], [400, null], [400, null], [200, null]]);
  control(f.top, { failIn: 'readIfChanged', errno: 'EIO' });
  f.touch();
  await reg.refresh();
  const since = reg.list()[0].lost;
  assert.deepEqual(await all(), [[200, since], [200, since], [400, since], [400, since], [200, since]]);
  assert.deepEqual(await ask(''), [200, null], 'a lista traz a hora no corpo');
  assert.deepEqual(await ask('/outra/catalog'), [404, null]);
}));

test('listar as bases não é uso', t => withFiles(t, { checkMs: 0 }, async (f, reg) => {
  const srv = await startServer({ config: { port: 0, bases: [{ id: 'g', path: f.dir }] }, registry: reg });
  t.after(() => srv.close());
  f.touch();
  for (let i = 0; i < 5; i++) await (await fetch(`${srv.url}/api/bases`)).json();
  assert.deepEqual(calls(f.top), ['read']);
  await (await fetch(`${srv.url}/api/bases/g/catalog`)).json();
  assert.deepEqual(calls(f.top), ['read', 'readIfChanged']);
}));
