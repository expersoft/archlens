import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, readFileSync, readdirSync, existsSync, writeFileSync, rmSync } from 'node:fs';
import { setOutputs } from '../../../tests/helpers.mjs';
import { tmpdir } from 'node:os';
import { isDeepStrictEqual } from 'node:util';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './app.ts';
import { createBaseRegistry } from './bases.ts';
import { rebuild } from './plan/routes.ts';
import { scripted } from './ask/scripted.ts';
import { newDraft, opsHashOf } from './plan/draft.ts';
import { poolWith } from './test-bases.ts';
import { openStore, resolveBase } from '../../../scripts/lib/store/index.ts';
import { convertFolder } from '../../../scripts/lib/store/convert.ts';
import { plan as planDelta } from '../../../scripts/lib/api.ts';
import { applyAndDocument } from '../../../scripts/lib/apply-flow.ts';
import { outputStates } from '../../../scripts/lib/outputs.ts';
import { control, spans, TEST_WORKER } from './test-control.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const USAGE = { input: 1, output: 1, cacheRead: 0 };
const turn = (calls = []) => ({ text: '', calls: calls.map(([name, input], i) => ({ id: `t${i}`, name, input })), ms: 1, usage: USAGE });
const json = { 'content-type': 'application/json' };
const lines = async res => (await res.text()).split('\n').filter(Boolean).map(l => JSON.parse(l));
const delta = elements => ({ 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'teste' }, model: { elements, relationships: [] } });
const NEW = delta([{ id: 'sistema-novo', name: 'Sistema Novo Zeta', type: 'application-component' }]);
const ALTER = delta([{ id: 'loja.pedidos', name: 'API de Pedidos', type: 'application-component', description: 'Descrição nova para o teste de apply' }]);

/** A copy of the example, which keeps `outputs` up to date (none: applying writes only the base). */
function lojaCopy({ outputs } = {}) {
  const top = mkdtempSync(join(tmpdir(), 'archlens-papply-'));
  const dir = join(top, 'architecture');
  cpSync(join(root, 'examples/loja-online/architecture'), dir, { recursive: true });
  cpSync(join(root, 'examples/loja-online/ARCHITECTURE.md'), join(top, 'ARCHITECTURE.md'));
  setOutputs(dir, outputs);
  return { top, dir };
}

async function withPlan(fn, { provider = scripted([]), plan = true, registry, copy = lojaCopy(), orders, pool } = {}) {
  const { top, dir } = copy;
  const cfg = { port: 0, bases: [{ id: 'loja', path: dir }], llm: { provider: 'anthropic' },
    ...(plan ? { plan: { maxRounds: 8, timeoutMs: 20000, maxTokens: 100000 } } : {}) };
  const srv = await startServer({ config: cfg, provider, registry: await registry?.(dir), baseWorker: TEST_WORKER, pool });
  await srv.ready;
  if (orders) control(top, orders);
  try { await fn(srv.url, dir, top); } finally { await srv.close(); }
}
const post = (url, path, body) => fetch(`${url}/api/bases/loja/${path}`, { method: 'POST', headers: json, body: JSON.stringify(body) });
const opened = async (url, d) => (await post(url, 'plan/open', { draft: { ...newDraft({ id: 'loja', version: '' }), delta: d } })).json();
const modelOf = dir => JSON.parse(readFileSync(join(dir, 'model.json'), 'utf8'));
const PATHS = /\/home|\/tmp|[A-Z]:\\|archlens plan/;
const flat = els => els.flatMap(e => [e, ...flat(e.children ?? [])]);
const elementOf = (dir, id) => flat(modelOf(dir).elements).find(e => e.id === id);

async function withoutChromium(fn) {
  const saved = process.env.PLAYWRIGHT_BROWSERS_PATH;
  process.env.PLAYWRIGHT_BROWSERS_PATH = mkdtempSync(join(tmpdir(), 'archlens-nobrowser-'));
  try { return await fn(); } finally {
    if (saved === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH; else process.env.PLAYWRIGHT_BROWSERS_PATH = saved;
  }
}

test('opsHash: o servidor devolve o hash das ops do plano final em /plan, /plan/open e /plan/preview', () => withPlan(async url => {
  const out = await opened(url, NEW);
  assert.equal(out.draft.plan.state, 'final');
  assert.equal(out.opsHash, opsHashOf(out.draft.plan));
  assert.match(out.opsHash, /^[0-9a-f]{64}$/);
  assert.equal((await opened(url, ALTER)).opsHash, null);
  const preview = await (await post(url, 'plan/preview', { draft: out.draft })).json();
  assert.equal(preview.opsHash, out.opsHash);
  const evs = await lines(await post(url, 'plan', { draft: out.draft, message: 'pronto?', history: [] }));
  assert.equal(evs.find(e => e.type === 'result').opsHash, out.opsHash);
}, { provider: scripted([turn([['reply', { text: 'sim' }]])]) }));

// Before any test that launches Chromium: playwright-core keeps the browsers path it read first.
test('apply com build indisponível', () => withPlan(async (url, dir) => {
  const { draft, opsHash } = await opened(url, NEW);
  const out = await withoutChromium(async () => {
    const r = await post(url, 'plan/apply', { draft, confirm: opsHash });
    assert.equal(r.status, 200);
    return r.json();
  });
  assert.equal(out.build.available, false);
  assert.equal(out.build.reason, 'sem Chromium no servidor');
  assert.ok(!out.build.reason.includes(tmpdir()) && !PATHS.test(out.build.reason));
  assert.equal(out.entry.added[0], 'sistema-novo');
  assert.equal(elementOf(dir, 'sistema-novo').name, 'Sistema Novo Zeta');
}, { copy: lojaCopy({ outputs: ['document', 'diagrams'] }) }));

// --- Apply as a stream of steps (stream: true), written in a worker. ---
/** The events of a stream, each with the time it arrived. */
async function timedLines(res) {
  const out = [];
  const decoder = new TextDecoder();
  let buf = '';
  for await (const chunk of res.body) {
    buf += decoder.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (line) out.push({ ...JSON.parse(line), at: performance.now() });
    }
  }
  return out;
}
const shape = e => (e.type === 'step' ? `${e.step} ${e.state}` : e.type);

test('stream: etapas em ordem e result no fim', () => withoutChromium(() => withPlan(async (url, dir) => {
  const { draft, opsHash } = await opened(url, NEW);
  const r = await post(url, 'plan/apply', { draft, confirm: opsHash, stream: true });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /ndjson/);
  const evs = await timedLines(r);
  assert.deepEqual(evs.filter(e => e.type !== 'check').map(shape),
    ['check done', 'write start', 'write done', 'doc start', 'doc done', 'views start', 'views done', 'result']);
  assert.ok(evs.find(e => e.step === 'write' && e.state === 'done').detail);
  assert.equal(evs.find(e => e.step === 'views' && e.state === 'done').detail, 'checagem visual indisponível');
  const result = evs.at(-1);
  assert.ok(result.entry);
  assert.deepEqual(result.entry.added, ['sistema-novo']);
  assert.equal(result.doc, 'ARCHITECTURE.md');
  assert.equal(result.notesDraftNeeded, true);
  assert.deepEqual(result.preserved, []);
  assert.equal(result.build.available, false);
  assert.deepEqual(result.behind, []);
  assert.equal(elementOf(dir, 'sistema-novo').name, 'Sistema Novo Zeta');
  // the registry sees the write right away
  assert.notEqual((await opened(url, NEW)).draft.base.version, draft.base.version);
}, { copy: lojaCopy({ outputs: ['document', 'diagrams'] }) })));

test('stream: plano mudado é 409 com extra, sem fluxo', () => withPlan(async (url, dir) => {
  const { draft, opsHash } = await opened(url, NEW);
  const r = await post(url, 'plan/apply', { draft, confirm: 'f'.repeat(64), stream: true });
  assert.equal(r.status, 409);
  assert.match(r.headers.get('content-type'), /json/);
  const e = await r.json();
  assert.equal(e.code, 'E_GUI_PLAN_CHANGED');
  assert.equal(e.opsHash, opsHash);
  assert.ok(e.draft.plan);
  assert.equal(elementOf(dir, 'sistema-novo'), undefined);
  assert.equal((await post(url, 'plan/apply', { draft, stream: true })).status, 400);
}));

test('stream: documento falha depois de gravar: result com doc.error e write done antes', () => withoutChromium(() => withPlan(async (url, dir) => {
  const { draft, opsHash } = await opened(url, NEW);
  const evs = await timedLines(await post(url, 'plan/apply', { draft, confirm: opsHash, stream: true }));
  const shapes = evs.map(shape);
  assert.ok(shapes.indexOf('write done') >= 0 && shapes.indexOf('write done') < shapes.indexOf('result'), shapes.join(', '));
  assert.ok(!shapes.includes('doc done'));
  const result = evs.find(e => e.type === 'result');
  assert.equal(result.entry.added[0], 'sistema-novo');
  assert.equal(result.doc.error, 'a base foi gravada, mas o ARCHITECTURE.md não foi regenerado; rode "archlens doc" na base');
  assert.ok(!PATHS.test(JSON.stringify(result)));
  assert.ok(!('docError' in result));
  assert.equal(elementOf(dir, 'sistema-novo').name, 'Sistema Novo Zeta');
}, { copy: lojaCopy({ outputs: ['document', 'diagrams'] }), orders: { blockDocument: true } })));

test('stream: conflito no worker vira evento error com written false e code E_STORE_CONFLICT', () => withPlan(async (url, dir) => {
  const { draft, opsHash } = await opened(url, NEW);
  const evs = await timedLines(await post(url, 'plan/apply', { draft, confirm: opsHash, stream: true }));
  assert.equal(evs[0].type, 'step');
  assert.equal(shape(evs[0]), 'check done');
  const err = evs.at(-1);
  assert.equal(err.type, 'error');
  assert.equal(err.code, 'E_STORE_CONFLICT');
  assert.equal(err.written, false);
  assert.equal(err.error, 'a base mudou enquanto o plano era aplicado; nada foi gravado. Revise o plano novo');
  assert.ok(!evs.some(e => e.type === 'result' || shape(e) === 'write done'));
  assert.equal(elementOf(dir, 'sistema-novo'), undefined);
  assert.equal(elementOf(dir, 'sistema-outro').name, 'Gravado no meio');
}, { orders: { writeFirst: delta([{ id: 'sistema-outro', name: 'Gravado no meio', type: 'application-component' }]) } }));

test('a gravação roda fora da thread principal', () => withoutChromium(() => withPlan(async url => {
  const { draft, opsHash } = await opened(url, NEW);
  const r = await post(url, 'plan/apply', { draft, confirm: opsHash, stream: true });
  assert.equal(r.status, 200);
  const events = timedLines(r);
  const info = await fetch(`${url}/api/info`);
  assert.equal(info.status, 200);
  await info.json();
  const infoAt = performance.now();
  const evs = await events;
  const result = evs.find(e => e.type === 'result');
  assert.ok(result?.entry, JSON.stringify(evs.at(-1)));
  assert.ok(infoAt < result.at, 'o /api/info respondeu antes do result');
}, { orders: { delayMs: 600, only: ['apply'] } })));

test('rebuild repassa onCheck ao build', async () => {
  const { dir } = lojaCopy();
  const store = openStore(resolveBase(dir));
  const seen = [];
  const build = async (_s, _raw, opts) => {
    opts.onCheck({ done: 1, total: 2, key: 'a', viewport: 'desktop' });
    opts.onCheck({ done: 2, total: 2, key: 'b', viewport: 'desktop' });
    return { available: true, problems: 0, results: [] };
  };
  const out = await rebuild(store, await store.read(), build, { onCheck: c => seen.push(c) });
  assert.equal(out.available, true);
  assert.deepEqual(seen.map(c => `${c.done}/${c.total} ${c.key}`), ['1/2 a', '2/2 b']);
});

test('apply grava, roda o build e devolve o relatório', () => withPlan(async (url, dir, top) => {
  const { draft, opsHash } = await opened(url, NEW);
  const before = draft.base.version;
  const r = await post(url, 'plan/apply', { draft, confirm: opsHash });
  assert.equal(r.status, 200);
  const out = await r.json();
  assert.equal(out.entry.summary, '+1 ~0 −0');
  assert.deepEqual(out.entry.added, ['sistema-novo']);
  assert.equal(out.doc, 'ARCHITECTURE.md');
  assert.equal(out.notesDraftNeeded, true);
  assert.deepEqual(out.preserved, []);
  assert.equal(typeof out.build.available, 'boolean');
  assert.equal(typeof out.build.problems, 'number');
  assert.ok(Array.isArray(out.build.results));
  if (out.build.available) assert.ok(out.build.results.length > 0);
  assert.ok(out.build.results.every(x => !('shot' in x)), 'sem caminhos da máquina');
  assert.equal(elementOf(dir, 'sistema-novo').name, 'Sistema Novo Zeta');
  assert.match(readFileSync(join(top, 'ARCHITECTURE.md'), 'utf8'), /Sistema Novo Zeta/);
  assert.match(readFileSync(join(dir, 'diagrams', 'architecture.html'), 'utf8'), /Sistema Novo Zeta/);
  // The registry sees the new version right away (no wait for the poll).
  const again = await opened(url, NEW);
  assert.notEqual(again.draft.base.version, before);
  const catalog = await (await fetch(`${url}/api/bases/loja/catalog`)).json();
  assert.ok(JSON.stringify(catalog).includes('sistema-novo'));
  assert.deepEqual(out.behind, []);
}, { copy: lojaCopy({ outputs: ['document', 'diagrams'] }) }));

test('apply recusa quando a base mudou depois da confirmação', () => withPlan(async (url, dir) => {
  const { draft, opsHash } = await opened(url, NEW);
  // Another write between the confirmation and the apply: the same id, another name.
  const store = openStore(resolveBase(dir));
  await applyAndDocument(store, (await planDelta(store, delta([{ id: 'sistema-novo', name: 'Outro Nome', type: 'application-component' }]))).plan);
  const r = await post(url, 'plan/apply', { draft, confirm: opsHash });
  assert.equal(r.status, 409);
  const e = await r.json();
  assert.equal(e.code, 'E_GUI_PLAN_CHANGED');
  assert.match(e.error, /não está final.*base mudou/);
  assert.ok(e.draft.plan, 'o plano novo volta');
  assert.notEqual(e.draft.base.version, draft.base.version);
  assert.equal(elementOf(dir, 'sistema-novo').name, 'Outro Nome');
}));

/** A screen edit over a new draft, planned: what the browser sends to apply. */
const screenEdit = async (url, edit) => (await post(url, 'plan/edit', { draft: null, edit })).json();
const applyOf = async (url, { draft, opsHash }) => { const r = await post(url, 'plan/apply', { draft, confirm: opsHash }); return { status: r.status, body: await r.json() }; };
const owner = (id, value) => ({ op: 'properties', id, properties: { dono: value } });
async function markdownCopy() {
  const copy = lojaCopy();
  await convertFolder(resolveBase(copy.dir), 'markdown');
  return copy;
}

for (const [kind, copyOf] of [['json', lojaCopy], ['markdown', markdownCopy]]) {
  test(`dois planos confirmados sobre a mesma base, em elementos diferentes: os dois gravam (${kind})`, () => withoutChromium(async () => withPlan(async (url, dir) => {
    const [a, b] = [await screenEdit(url, owner('loja.pedidos', 'A')), await screenEdit(url, owner('loja.catalogo', 'B'))];
    const done = await Promise.all([applyOf(url, a), applyOf(url, b)]);
    assert.deepEqual(done.map(d => d.status), [200, 200], JSON.stringify(done.map(d => d.body.error)));
    const { raw } = await openStore(resolveBase(dir)).read();
    const dono = id => raw.model.elements.find(e => e.id === id).properties.dono;
    assert.deepEqual([dono('loja.pedidos'), dono('loja.catalogo')], ['A', 'B']);
    const ids = raw.changelog.slice(-2).map(e => e.id);
    assert.deepEqual(ids, done.map(d => d.body.entry.id).sort());
    assert.notEqual(ids[0], ids[1]);
  }, { copy: await copyOf() })));

  test(`dois planos confirmados que mudam o mesmo elemento: o segundo é 409 (${kind})`, () => withoutChromium(async () => withPlan(async (url, dir) => {
    const [a, b] = [await screenEdit(url, owner('loja.pedidos', 'A')), await screenEdit(url, { op: 'properties', id: 'loja.pedidos', properties: { outra: 'B' } })];
    assert.equal((await applyOf(url, a)).status, 200);
    const second = await applyOf(url, b);
    assert.equal(second.status, 409);
    assert.equal(second.body.code, 'E_GUI_PLAN_CHANGED');
    const props = (await openStore(resolveBase(dir)).read()).raw.model.elements.find(e => e.id === 'loja.pedidos').properties;
    assert.equal(props.dono, 'A');
    assert.equal('outra' in props, false);
  }, { copy: await copyOf() })));
}

test('remover um elemento que outra pessoa mudou depois da confirmação é 409', () => withoutChromium(async () => withPlan(async (url, dir) => {
  const first = await opened(url, NEW);
  assert.equal((await applyOf(url, first)).status, 200);
  const asked = (await opened(url, { ...delta([]), ops: [{ op: 'remove', id: 'sistema-novo', reason: 'teste' }] })).draft;
  asked.plan.items.find(i => i.key === 'op:0').resolution = 'yes';
  const removal = await (await post(url, 'plan/open', { draft: asked })).json();
  assert.ok(removal.opsHash, JSON.stringify(removal.draft.plan?.items));
  assert.equal((await applyOf(url, await screenEdit(url, owner('sistema-novo', 'A')))).status, 200);
  const r = await applyOf(url, removal);
  assert.equal(r.status, 409);
  assert.equal(elementOf(dir, 'sistema-novo').properties.dono, 'A');
})));

test('documentação que outra pessoa mudou depois da confirmação é 409', () => withoutChromium(async () => withPlan(async (url, dir) => {
  const doc = text => ({ op: 'doc', id: 'loja.pedidos', text });
  const [a, b] = [await screenEdit(url, doc('Texto A')), await screenEdit(url, doc('Texto B'))];
  assert.equal((await applyOf(url, a)).status, 200);
  const r = await applyOf(url, b);
  assert.equal(r.status, 409);
  assert.match(await openStore(resolveBase(dir)).readDoc('loja.pedidos'), /Texto A/);
}, { copy: await markdownCopy() })));

test('apply recusa confirmação de outro plano final', () => withPlan(async (url, dir) => {
  const { draft, opsHash } = await opened(url, NEW);
  const r = await post(url, 'plan/apply', { draft, confirm: 'f'.repeat(64) });
  assert.equal(r.status, 409);
  const e = await r.json();
  assert.equal(e.code, 'E_GUI_PLAN_CHANGED');
  assert.equal(e.opsHash, opsHash);
  assert.equal(elementOf(dir, 'sistema-novo'), undefined);
  assert.equal((await post(url, 'plan/apply', { draft })).status, 400);
}));

test('apply recusa plano aberto', () => withPlan(async (url, dir) => {
  const { draft } = await opened(url, ALTER);
  const r = await post(url, 'plan/apply', { draft, confirm: 'x' });
  assert.equal(r.status, 409);
  const e = await r.json();
  assert.equal(e.code, 'E_GUI_PLAN_CHANGED');
  assert.equal(e.opsHash, null);
  assert.deepEqual(e.questions.map(q => q.key), ['el:loja.pedidos:description']);
  assert.ok(e.questions[0].question.length > 5);
  assert.notEqual(elementOf(dir, 'loja.pedidos').description, 'Descrição nova para o teste de apply');
}));

/** Roda `fn` com o console.error calado; devolve o resultado e o que foi para o log. */
async function withLog(fn) {
  const saved = console.error, log = [];
  console.error = (...a) => log.push(a);
  try { return { out: await fn(), log }; } finally { console.error = saved; }
}

test('build que falha depois do apply: available false, erro sem caminhos e o original no log', async () => {
  const { dir } = lojaCopy();
  const store = openStore(resolveBase(dir));
  const error = Object.assign(new Error(`visão "x": ${dir}/views.json quebrado`), { code: 'E_BUILD_VIEW', failed: [{ key: 'x', title: 'X', reason: `${dir}/views.json quebrado` }] });
  const snapshot = await store.read();
  const { out, log } = await withLog(() => rebuild(store, snapshot, async () => { throw error; }));
  assert.equal(out.available, false);
  assert.equal(out.code, 'E_BUILD_VIEW');
  assert.match(out.error, /não foram regenerados.*a base foi gravada/);
  assert.deepEqual(out.summarized, []);
  assert.deepEqual(out.failed, [{ key: 'x', title: 'X', reason: 'views.json quebrado' }]);
  assert.ok(!PATHS.test(JSON.stringify(out)));
  assert.ok(log.flat().includes(error));
});

test('rebuild: devolve summarized e failed sem caminho da máquina, e registra o erro original no log', async () => {
  const { dir } = lojaCopy();
  const store = openStore(resolveBase(dir));
  const error = Object.assign(new Error(`E_VIEW_CRASH: ${dir}/worker.mjs parou`), { code: 'E_VIEW_CRASH' });
  const late = Object.assign(new Error('E_VIEW_TIMEOUT: 30 s'), { code: 'E_VIEW_TIMEOUT' });
  const snapshot = await store.read();
  const { views } = snapshot.raw;
  const [first, second] = views;
  const drawn = [];
  const { layoutView } = await import('../../../scripts/lib/layout.ts');
  const draw = async view => {
    drawn.push(view.key);
    if (view.key === first.key) throw error;
    if (view.key === second.key) throw late;
    return layoutView(view);
  };
  const { out, log } = await withLog(() => withoutChromium(() => rebuild(store, snapshot, undefined, { draw })));
  assert.deepEqual(drawn, views.map(v => v.key), 'draw chega ao renderViews');
  assert.equal(out.error, undefined);
  assert.equal(out.failed[0].key, first.key);
  assert.equal(out.failed[0].reason, 'erro inesperado ao desenhar a visão');
  assert.match([...out.summarized, ...out.failed].find(v => v.key === second.key).reason, /tempo/);
  assert.ok(!PATHS.test(JSON.stringify(out)));
  assert.ok(log.flat().includes(error) && log.flat().includes(late));
  const page = readFileSync(join(dir, 'diagrams', 'architecture.html'), 'utf8');
  assert.match(page, /class="failed-views"/);
  assert.ok(!page.includes(dir) && !page.includes('E_VIEW_CRASH'), 'a página gravada também não');
});

test('apply com documento alheio → 409 com mensagem da GUI, base intocada', () => withPlan(async (url, dir, top) => {
  const { draft, opsHash } = await opened(url, NEW);
  writeFileSync(join(top, 'ARCHITECTURE.md'), '# Escrito à mão\n');
  const r = await post(url, 'plan/apply', { draft, confirm: opsHash });
  assert.equal(r.status, 409);
  const e = await r.json();
  assert.equal(e.code, 'E_STORE_DOC_FOREIGN');
  assert.equal(e.error, 'o ARCHITECTURE.md desta base não foi gerado por ela; mova-o ou gere em outro lugar antes de gravar');
  assert.equal(elementOf(dir, 'sistema-novo'), undefined);
  const n = await post(url, 'plan/notes', { notes: 'x' });
  assert.equal(n.status, 409);
  assert.equal((await n.json()).code, 'E_STORE_DOC_FOREIGN');
}, { copy: lojaCopy({ outputs: ['document'] }) }));

test('apply com conflito na gravação → 409 com mensagem da GUI, sem comando da CLI', () => withPlan(async (url, dir) => {
  const { draft, opsHash } = await opened(url, NEW);
  const r = await post(url, 'plan/apply', { draft, confirm: opsHash });
  assert.equal(r.status, 409);
  const e = await r.json();
  assert.equal(e.code, 'E_STORE_CONFLICT');
  assert.equal(e.error, 'a base mudou enquanto o plano era aplicado; nada foi gravado. Revise o plano novo');
  assert.ok(!PATHS.test(e.error));
  assert.equal(elementOf(dir, 'sistema-novo'), undefined);
  assert.equal(elementOf(dir, 'sistema-outro').name, 'Gravado no meio');
  // the base was read again: planning over it does not come back to the same conflict
  const again = await opened(url, NEW);
  assert.equal((await post(url, 'plan/apply', { draft: again.draft, confirm: again.opsHash })).status, 200);
}, { orders: { writeFirst: delta([{ id: 'sistema-outro', name: 'Gravado no meio', type: 'application-component' }]) } }));

test('corpo null → 400 em apply, notes, open e preview', () => withPlan(async url => {
  for (const p of ['plan', 'plan/apply', 'plan/notes', 'plan/open', 'plan/preview', 'plan/outputs']) {
    const r = await fetch(`${url}/api/bases/loja/${p}`, { method: 'POST', headers: json, body: 'null' });
    assert.equal(r.status, 400, p);
  }
}));

test('notes grava e regenera o documento', () => withPlan(async (url, dir, top) => {
  const before = (await opened(url, NEW)).draft.base.version;
  const r = await post(url, 'plan/notes', { overview: '# Visão\n\nPropósito escrito pela GUI.\n', notes: 'Nota de interpretação da GUI.\n' });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { doc: 'ARCHITECTURE.md', behind: [] });
  assert.match(readFileSync(join(dir, 'notes', 'overview.md'), 'utf8'), /^# Visão\n\nPropósito escrito pela GUI\.\n/);
  assert.ok(existsSync(join(dir, 'notes', 'notes.md')));
  const doc = readFileSync(join(top, 'ARCHITECTURE.md'), 'utf8');
  assert.match(doc, /Propósito escrito pela GUI/);
  assert.match(doc, /Nota de interpretação da GUI/);
  assert.notEqual((await opened(url, NEW)).draft.base.version, before);
  for (const bad of [{}, { overview: 3 }, { notes: ['x'] }, { overview: 'x'.repeat(200_001) }]) {
    assert.equal((await post(url, 'plan/notes', bad)).status, 400, JSON.stringify(bad).slice(0, 40));
  }
}, { copy: lojaCopy({ outputs: ['document'] }) }));

test('apply e notes: sem o modo ligado → 404', () => withPlan(async url => {
  for (const p of ['plan/apply', 'plan/notes', 'plan/outputs']) assert.equal((await post(url, p, {})).status, 404);
}, { plan: false }));

test('documento que falha depois da gravação: sucesso com doc.error sem caminhos e registro recarregado', () => withPlan(async (url, dir) => {
  const { draft, opsHash } = await opened(url, NEW);
  const before = draft.base.version;
  const r = await post(url, 'plan/apply', { draft, confirm: opsHash });
  assert.equal(r.status, 200);
  const out = await r.json();
  assert.equal(out.entry.added[0], 'sistema-novo');
  assert.equal(out.doc.error, 'a base foi gravada, mas o ARCHITECTURE.md não foi regenerado; rode "archlens doc" na base');
  assert.ok(!PATHS.test(JSON.stringify(out.doc)));
  assert.equal(elementOf(dir, 'sistema-novo').name, 'Sistema Novo Zeta');
  const again = await opened(url, NEW);
  assert.notEqual(again.draft.base.version, before);
  assert.deepEqual(out.behind.map(f => f.output), ['document', 'diagrams']);
}, { copy: lojaCopy({ outputs: ['document'] }), orders: { failIn: 'read' } }));

test('a gravação do plano e a das notas esperam a leitura na fila', () => withoutChromium(async () => {
  const { top, dir } = lojaCopy();
  const registry = createBaseRegistry({ port: 0, bases: [{ id: 'loja', path: dir }] }, { checkMs: 1e6, worker: TEST_WORKER });
  await registry.ready;
  try {
    await withPlan(async url => {
      const { draft, opsHash } = await opened(url, NEW);
      control(top, { delayMs: 300, only: ['readIfChanged'] });
      const reading = [registry.run('loja', 'refresh', null), registry.run('loja', 'refresh', null)];
      const writing = [post(url, 'plan/apply', { draft, confirm: opsHash }), post(url, 'plan/notes', { notes: 'Nota escrita na vez dela.\n' })];
      assert.deepEqual((await Promise.all(writing)).map(r => r.status), [200, 200]);
      await Promise.all(reading);
      const seen = spans(top);
      const lastRead = seen.filter(s => s.method === 'readIfChanged')[1], writes = seen.filter(s => s.method === 'apply');
      assert.equal(writes.length, 2);
      assert.ok(writes.every(w => w.start >= lastRead.end), JSON.stringify(seen));
      assert.ok(elementOf(dir, 'sistema-novo'));
      assert.match(readFileSync(join(dir, 'notes', 'notes.md'), 'utf8'), /Nota escrita na vez dela\./);
    }, { copy: { top, dir }, registry: () => registry });
  } finally { await registry.close(); }
}));

test('uma leitura que falha não trava a fila, e o que vem depois roda na ordem', async () => {
  const { top, dir } = lojaCopy();
  const registry = createBaseRegistry({ port: 0, bases: [{ id: 'loja', path: dir }] }, { checkMs: 1e6, worker: TEST_WORKER });
  await registry.ready;
  try {
    control(top, { failIn: 'readIfChanged' });
    const order = [];
    const failed = registry.run('loja', 'refresh', null).finally(() => order.push('leitura'));
    const after = registry.write('loja', 'writeNotes', { notes: { notes: 'x' } }).finally(() => order.push('gravação'));
    await assert.rejects(failed, /EACCES/);
    assert.equal((await after).out.doc, null);
    assert.deepEqual(order, ['leitura', 'gravação']);
    await assert.rejects(registry.run('zzz', 'docs', null), /base desconhecida/);
  } finally { await registry.close(); }
});

// --- What writes in the worker keeps, whatever happens to it. ---

test('outra base responde durante carga, plano e gravação', () => withoutChromium(async () => {
  const slow = lojaCopy(), quick = lojaCopy();
  const bases = [{ id: 'loja', path: slow.dir }, { id: 'outra', path: quick.dir }];
  const registry = createBaseRegistry({ port: 0, bases }, { checkMs: 1e6, idleMs: 50, worker: TEST_WORKER });
  await registry.ready;
  try {
    await withPlan(async url => {
      const { draft, opsHash } = await opened(url, NEW);
      const during = async (what, start) => {
        await new Promise(done => setTimeout(done, 300)); // no use: the worker leaves, and the next job loads the base again
        control(slow.top, { delayMs: 1000 });
        let ended = false;
        const running = start().then(r => { ended = true; return r; });
        for (const path of ['', '/outra/catalog', '']) {
          const t0 = performance.now();
          assert.equal((await fetch(`${url}/api/bases${path}`)).status, 200);
          const ms = performance.now() - t0;
          assert.ok(ms < 200, `${what}: ${path || 'a lista'} em ${Math.round(ms)} ms`);
        }
        assert.equal(ended, false, `${what} ainda em curso`);
        const r = await running;
        control(slow.top, {});
        return r;
      };
      await during('carga', () => registry.reload('loja'));
      assert.equal((await during('plano', () => post(url, 'plan/open', { draft }))).status, 200);
      assert.equal((await during('gravação', () => post(url, 'plan/apply', { draft, confirm: opsHash }))).status, 200);
    }, { copy: slow, registry: () => registry });
  } finally { await registry.close(); }
}));

for (const stream of [false, true]) {
  test(`o worker que cai gravando: a resposta diz que pode ter sido concluída, e a base é relida (${stream ? 'em fluxo' : 'resposta única'})`, () => withoutChromium(() => withPlan(async (url, dir, top) => {
    const { draft, opsHash } = await opened(url, NEW);
    const r = await post(url, 'plan/apply', { draft, confirm: opsHash, stream });
    const e = (await lines(r)).at(-1);
    if (stream) assert.equal(e.type, 'error');
    assert.equal(e.code, 'E_GUI_APPLY_WORKER');
    assert.equal(e.error, 'a gravação parou antes do fim (código 3) e pode ter sido concluída; a base foi relida, confira antes de aplicar de novo');
    control(top, {});
    const names = async () => (await (await fetch(`${url}/api/bases/loja/catalog`)).json()).elements.map(x => x.id);
    assert.ok((await names()).includes('sistema-novo'), 'relida antes da resposta');
    const next = await opened(url, delta([{ id: 'sistema-seguinte', name: 'Outro Sistema Omega', type: 'application-component' }]));
    assert.equal((await post(url, 'plan/apply', { draft: next.draft, confirm: next.opsHash })).status, 200);
    assert.ok(elementOf(dir, 'sistema-seguinte'));
  }, { orders: { dieIn: 'apply' } })));
}

test('o worker que cai antes de gravar: nada foi gravado, e a mensagem não diz que pode ter sido', () => withPlan(async (url, dir) => {
  const { draft, opsHash } = await opened(url, NEW);
  const r = await post(url, 'plan/apply', { draft, confirm: opsHash });
  assert.equal(r.status, 400);
  assert.deepEqual(await r.json(), { error: 'a gravação parou antes do fim (código 3)', code: 'E_GUI_APPLY_WORKER' });
  assert.equal(elementOf(dir, 'sistema-novo'), undefined);
}, { orders: { dieIn: 'readIfChanged' } }));

test('fechar o servidor espera a gravação em curso, com o documento', async () => {
  const copy = lojaCopy({ outputs: ['document'] });
  await withPlan(async url => {
    const { draft, opsHash } = await opened(url, NEW);
    post(url, 'plan/apply', { draft, confirm: opsHash, stream: true }).then(r => r.text()).catch(() => {});
    while (!spans(copy.top).some(s => s.method === 'apply')) await new Promise(done => setTimeout(done, 20));
    assert.equal(elementOf(copy.dir, 'sistema-novo'), undefined, 'a gravação ainda não terminou');
  }, { copy, orders: { delayMs: 1000, only: ['apply'] } }); // leaves closing the server
  assert.equal(elementOf(copy.dir, 'sistema-novo').name, 'Sistema Novo Zeta');
  assert.match(readFileSync(join(copy.top, 'ARCHITECTURE.md'), 'utf8'), /Sistema Novo Zeta/);
  assert.deepEqual([...readdirSync(copy.dir), ...readdirSync(copy.top)].filter(f => /tmp/.test(f)), []);
});

test('duas gravações seguidas com diagramas: a página final é a da segunda', () => withoutChromium(() => withPlan(async (url, dir) => {
  const [a, b] = [await screenEdit(url, owner('loja.pedidos', 'A')), await screenEdit(url, owner('loja.catalogo', 'B'))];
  const done = await Promise.all([applyOf(url, a), applyOf(url, b)]);
  assert.deepEqual(done.map(d => d.status), [200, 200]);
  const store = openStore(resolveBase(dir));
  assert.equal(outputStates(store, await store.read()).find(o => o.output === 'diagrams').current, true);
}, { copy: lojaCopy({ outputs: ['diagrams'] }) })));

test('a releitura do fim que falha não perde a rodada: ela volta gravada e a base mostra o erro', () => withoutChromium(async () => {
  const { top, dir } = lojaCopy();
  const registry = createBaseRegistry({ port: 0, bases: [{ id: 'loja', path: dir }] }, { checkMs: 1e6, worker: TEST_WORKER });
  await registry.ready;
  try {
    await withPlan(async url => {
      const { draft, opsHash } = await opened(url, NEW);
      const r = await post(url, 'plan/apply', { draft, confirm: opsHash });
      const out = await r.json();
      assert.equal(r.status, 200, JSON.stringify(out));
      assert.deepEqual(out.entry.added, ['sistema-novo']);
      assert.match(registry.list()[0].error, /E_STORE_JSON/);
    }, { copy: { top, dir }, registry: () => registry, orders: { breakAfter: 'apply' } });
  } finally { await registry.close(); }
}));

// --- Documentation of a node, over a copy of the vault example. ---
const END = '<!-- archlens:end -->';
const DOC_ID = 'loja.pedidos';
const docDelta = text => ({ 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'teste' }, model: { elements: [], relationships: [] }, docs: [{ id: DOC_ID, text }] });
function vaultCopy({ outputs } = {}) {
  const top = mkdtempSync(join(tmpdir(), 'archlens-pdoc-'));
  const dir = join(top, 'architecture');
  cpSync(join(root, 'examples/loja-online-vault/architecture'), dir, { recursive: true });
  cpSync(join(root, 'examples/loja-online-vault/ARCHITECTURE.md'), join(top, 'ARCHITECTURE.md'));
  setOutputs(dir, outputs);
  return { top, dir };
}
const pageOf = dir => join(dir, 'application-component', `${DOC_ID}.md`);
const setDoc = (dir, text) => {
  const t = readFileSync(pageOf(dir), 'utf8');
  writeFileSync(pageOf(dir), `${t.slice(0, t.indexOf(END) + END.length)}\n\n${text}\n`);
};
const docOf = dir => readFileSync(pageOf(dir), 'utf8').split(END)[1].trim();
const withVault = (fn, setup, opts) => { const copy = vaultCopy(opts); setDoc(copy.dir, setup ?? ''); return withPlan(fn, { copy }); };
const answered = (plan, resolution) => ({ ...plan, items: plan.items.map(i => (i.kind === 'doc' && i.class === 'conflict' ? { ...i, resolution } : i)) });

test('remover um nó com texto: a resposta diz para onde o texto foi', () => withVault(async (url, dir) => {
  const page = join(dir, 'application-component', 'loja.pedidos.repo.md');
  writeFileSync(page, `${readFileSync(page, 'utf8').trimEnd()}\n\nTexto do repositório.\n`);
  const { draft } = await opened(url, { 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'teste' }, ops: [{ op: 'remove', id: 'loja.pedidos.repo' }] });
  const reviewed = { ...draft, plan: { ...draft.plan, items: draft.plan.items.map(i => (i.resolution === null ? { ...i, resolution: 'yes' } : i)) } };
  const { opsHash } = await (await post(url, 'plan/preview', { draft: reviewed })).json();
  assert.ok(opsHash, 'plano final com a resposta');
  const out = await withoutChromium(async () => (await post(url, 'plan/apply', { draft: reviewed, confirm: opsHash })).json());
  assert.deepEqual(out.preserved, ['notes/removidos/application-component/loja.pedidos.repo.md']);
  assert.match(readFileSync(join(dir, out.preserved[0]), 'utf8'), /Texto do repositório\./);
}));

test('editar o markdown durante a revisão: 409 E_GUI_PLAN_CHANGED e texto preservado', () => withVault(async (url, dir) => {
  const { draft } = await opened(url, docDelta('Texto novo da API.'));
  const asked = draft.plan.items.find(i => i.kind === 'doc');
  assert.equal(asked.class, 'conflict');
  const reviewed = { ...draft, plan: answered(draft.plan, 'take') };
  const { opsHash } = await (await post(url, 'plan/preview', { draft: reviewed })).json();
  assert.ok(opsHash, 'plano final com a resposta');
  setDoc(dir, 'Alguém escreveu isto no Obsidian.');
  const r = await post(url, 'plan/apply', { draft: reviewed, confirm: opsHash });
  assert.equal(r.status, 409);
  assert.equal((await r.json()).code, 'E_GUI_PLAN_CHANGED');
  assert.equal(docOf(dir), 'Alguém escreveu isto no Obsidian.');
}, 'Texto original.'));

test('nó vazio ao planejar e preenchido na revisão: 409 e texto preservado', () => withVault(async (url, dir) => {
  const { draft, opsHash } = await opened(url, docDelta('Texto do agente.'));
  assert.equal(draft.plan.state, 'final');
  assert.equal(draft.plan.items.find(i => i.kind === 'doc').class, 'enrich');
  setDoc(dir, 'Escrito à mão enquanto o plano era revisado.');
  const r = await post(url, 'plan/apply', { draft, confirm: opsHash });
  assert.equal(r.status, 409);
  const e = await r.json();
  assert.equal(e.code, 'E_GUI_PLAN_CHANGED');
  assert.equal(e.opsHash, null);
  assert.equal(docOf(dir), 'Escrito à mão enquanto o plano era revisado.');
}));

test('a prévia lista a documentação inteira, com a diferença por linha e sem o corte dos campos', () => withVault(async url => {
  const long = Array.from({ length: 40 }, (_, i) => `Linha ${i} ${'x'.repeat(20)}`).join('\n');
  const { draft } = await opened(url, docDelta(long));
  const out = await (await post(url, 'plan/preview', { draft })).json();
  const change = out.changes.find(c => c.kind === 'doc');
  assert.equal(change.sign, '+');
  assert.equal(change.id, DOC_ID);
  assert.equal(change.name, 'API de Pedidos');
  assert.equal(change.diff.length, 40);
  assert.ok(change.diff.every(l => l.sign === '+'));
  assert.ok(JSON.stringify(change.diff).length > 300);
  assert.ok(!JSON.stringify(out.views).includes('Linha 0 xxx'), 'a documentação não entra nas visões');
}));

test('a prévia de uma troca de texto marca ~ e as linhas - e +', () => withVault(async url => {
  const { draft } = await opened(url, docDelta('Texto novo.'));
  const out = await (await post(url, 'plan/preview', { draft })).json();
  const change = out.changes.find(c => c.kind === 'doc');
  assert.equal(change.sign, '~');
  assert.deepEqual(change.diff, [{ sign: '-', line: 'Texto antigo.' }, { sign: '+', line: 'Texto novo.' }]);
}, 'Texto antigo.'));

test('aplicar grava só o trecho liberado e regenera o documento',() => withVault(async (url, dir, top) => {
  const before = readFileSync(pageOf(dir), 'utf8');
  const { draft, opsHash } = await opened(url, docDelta('Texto do agente.'));
  const r = await post(url, 'plan/apply', { draft, confirm: opsHash });
  assert.equal(r.status, 200);
  const after = readFileSync(pageOf(dir), 'utf8');
  assert.equal(after.slice(0, after.indexOf(END)), before.slice(0, before.indexOf(END)), 'o bloco do archlens não muda');
  assert.equal(docOf(dir), 'Texto do agente.');
  assert.match(readFileSync(join(top, 'ARCHITECTURE.md'), 'utf8'), /Texto do agente\./);
}, undefined, { outputs: ['document'] }));

// --- Screen edits: the conflict with the chat blocks the apply; the documentation edited on screen. ---
const edit = async (url, draft, e) => post(url, 'plan/edit', { draft, edit: e });
const edited = async (url, draft, e) => {
  const r = await edit(url, draft, e);
  assert.equal(r.status, 200, await r.clone().text());
  return r.json();
};

test('/plan/apply responde 409 enquanto houver screenConflicts', () => withPlan(async (url, dir) => {
  const mine = await edited(url, newDraft({ id: 'loja', version: '' }), { op: 'properties', id: 'loja', properties: { criticidade: 'média' } });
  // the agent proposes another value for the same property
  const chat = delta([{ id: 'loja', properties: { criticidade: 'baixa' } }]);
  const out = await (await post(url, 'plan/open', { draft: { ...mine.draft, delta: chat } })).json();
  assert.equal(out.opsHash, null);
  assert.deepEqual(out.screenConflicts, [{ id: 'loja', field: 'properties.criticidade', mine: 'média', theirs: 'baixa' }]);
  const r = await post(url, 'plan/apply', { draft: out.draft, confirm: 'x' });
  assert.equal(r.status, 409);
  const e = await r.json();
  assert.equal(e.code, 'E_GUI_PLAN_CHANGED');
  assert.equal(e.error, 'O chat quer mudar algo que você editou; responda o aviso antes de aplicar');
  assert.deepEqual(e.screenConflicts, out.screenConflicts);
  assert.equal(e.opsHash, null);
  assert.equal(elementOf(dir, 'loja').properties.criticidade, 'alta');
  // "keep mine" answers it: the plan is final with the screen value
  const kept = await edited(url, out.draft, { op: 'resolve', id: 'loja', field: 'properties.criticidade', choice: 'mine' });
  assert.deepEqual(kept.screenConflicts, []);
  assert.match(kept.opsHash, /^[0-9a-f]{64}$/);
  const done = await withoutChromium(async () => post(url, 'plan/apply', { draft: kept.draft, confirm: kept.opsHash }));
  assert.equal(done.status, 200);
  assert.equal(elementOf(dir, 'loja').properties.criticidade, 'média');
}));

test('/plan/edit recusa documentação com marcador do archlens', () => withVault(async url => {
  for (const marker of ['<!-- archlens:begin -->', END]) {
    const r = await edit(url, newDraft({ id: 'loja', version: '' }), { op: 'doc', id: DOC_ID, text: `Antes\n${marker}\nDepois` });
    assert.equal(r.status, 400);
    const e = await r.json();
    assert.equal(e.error, `a documentação de "${DOC_ID}" contém o marcador ${marker}, que delimita o bloco do archlens na página`);
  }
}));

test('/plan/edit grava a documentação sem pergunta; texto igual ao da base sai da camada', () => withVault(async url => {
  const out = await edited(url, newDraft({ id: 'loja', version: '' }), { op: 'doc', id: DOC_ID, text: 'Texto da tela.\nSegunda linha.' });
  assert.equal(out.draft.edits[DOC_ID].doc, 'Texto da tela.\nSegunda linha.');
  assert.equal(out.draft.plan.state, 'final', 'a troca pela tela não abre a pergunta com diferença');
  assert.ok(out.opsHash);
  const preview = await (await post(url, 'plan/preview', { draft: out.draft })).json();
  const change = preview.changes.find(c => c.kind === 'doc');
  assert.equal(change.origin, 'tela');
  assert.deepEqual(change.lines, { added: 2, removed: 1 });
  const node = await (await post(url, 'plan/element', { draft: out.draft, id: DOC_ID })).json();
  assert.equal(node.doc, 'Texto da tela.\nSegunda linha.');
  assert.equal(node.docs, true);
  const back = await edited(url, out.draft, { op: 'doc', id: DOC_ID, text: '  Texto original.\n' });
  assert.deepEqual(back.draft.edits, {});
  assert.equal((await (await post(url, 'plan/element', { draft: back.draft, id: DOC_ID })).json()).doc, 'Texto original.');
}, 'Texto original.'));

test('a prévia marca a documentação do chat com a origem e a contagem de linhas', () => withVault(async url => {
  const { draft } = await opened(url, docDelta('Linha 1\nLinha 2\nLinha 3'));
  const change = (await (await post(url, 'plan/preview', { draft })).json()).changes.find(c => c.kind === 'doc');
  assert.equal(change.origin, 'chat');
  assert.deepEqual(change.lines, { added: 3, removed: 0 });
}));

test('/plan/element devolve docRaw como escrito e doc com os wikilinks como nomes', () => withVault(async url => {
  const base = await (await post(url, 'plan/element', { draft: newDraft({ id: 'loja', version: '' }), id: DOC_ID })).json();
  assert.equal(base.docRaw, 'Veja [[algo]] e [[a/b|Nome]].');
  assert.equal(base.doc, 'Veja algo e Nome.');
  const { draft } = await edited(url, newDraft({ id: 'loja', version: '' }), { op: 'doc', id: DOC_ID, text: 'Da tela, com [[outro]].' });
  const node = await (await post(url, 'plan/element', { draft, id: DOC_ID })).json();
  assert.equal(node.docRaw, 'Da tela, com [[outro]].');
  assert.equal(node.doc, 'Da tela, com outro.');
  const none = await (await post(url, 'plan/element', { draft: newDraft({ id: 'loja', version: '' }), id: 'loja' })).json();
  assert.equal(none.doc, null);
  assert.equal(none.docRaw, null);
}, 'Veja [[algo]] e [[a/b|Nome]].'));

test('/plan/edit na documentação que o chat escreveu não abre aviso e deixa aplicar', () => withVault(async url => {
  const { draft } = await opened(url, docDelta('Texto do chat.'));
  const out = await edited(url, draft, { op: 'doc', id: DOC_ID, text: 'Texto do chat.\nCom uma linha minha.' });
  assert.deepEqual(out.screenConflicts, []);
  assert.match(out.opsHash, /^[0-9a-f]{64}$/);
}, 'Texto original.'));

test('aplicar: os diagramas são calculados pelo pool e o servidor responde durante o cálculo', () => withoutChromium(async () => {
  for (const stream of [false, true]) {
    const laid = [];
    let started, go;
    const first = new Promise(done => { started = done; }), gate = new Promise(done => { go = done; });
    const pool = poolWith(real => ({ layout: async view => { laid.push(view.key); started(); await gate; return real.layout(view); } }));
    await withPlan(async (url, dir) => {
      const { draft, opsHash } = await opened(url, NEW);
      const applying = post(url, 'plan/apply', { draft, confirm: opsHash, ...(stream ? { stream } : {}) }).then(r => r.text());
      await first;
      assert.ok((await (await fetch(`${url}/api/bases/loja/find?q=pedidos`)).json()).length, 'responde com um layout em andamento');
      go();
      const out = JSON.parse((await applying).trim().split('\n').at(-1));
      assert.deepEqual([out.build.error, out.build.failed, out.build.summarized], [undefined, [], []]);
      assert.deepEqual(laid, (await openStore(resolveBase(dir)).read()).raw.views.map(v => v.key));
      assert.match(readFileSync(join(dir, 'diagrams', 'architecture.html'), 'utf8'), /Sistema Novo Zeta/);
    }, { pool, copy: lojaCopy({ outputs: ['diagrams'] }) });
  }
}));

test('fechar o servidor no meio da regeração: a página de antes e a pasta ficam como estavam, com a base aplicada', () => withoutChromium(async () => {
  for (const stream of [false, true]) {
    const copy = lojaCopy({ outputs: ['diagrams'] });
    const folder = join(copy.dir, 'diagrams');
    const state = () => readdirSync(folder, { recursive: true }).sort().map(f => (f.endsWith('.html') ? [f, readFileSync(join(folder, f), 'utf8')] : [f]));
    const before = state();
    assert.ok(before.length, 'o exemplo traz a página');
    let second, calls = 0;
    const atSecond = new Promise(done => { second = done; });
    const pool = poolWith(real => ({ layout: view => { const r = real.layout(view); if (++calls === 2) second(); return r; } }));
    const { log } = await withLog(async () => {
      await withPlan(async (url) => {
        const { draft, opsHash } = await opened(url, NEW);
        post(url, 'plan/apply', { draft, confirm: opsHash, stream }).then(r => r.text()).catch(() => {});
        await atSecond;
      }, { pool, copy }); // sai fechando o servidor
      await new Promise(done => { setTimeout(done, 500); }); // o processo demora a sair: nada pode ser gravado depois
    });
    assert.ok(isDeepStrictEqual(state(), before), 'a página ou a pasta mudou');
    assert.equal(calls, 2, 'nenhuma visão a mais depois do cancelamento');
    assert.equal(elementOf(copy.dir, 'sistema-novo').name, 'Sistema Novo Zeta');
    assert.ok(log.flat().some(e => e?.code === 'E_VIEW_CANCELLED'));
  }
}));

test('rebuild cancelado: o resultado diz que os diagramas não foram refeitos', async () => {
  const { dir } = lojaCopy();
  const cancelled = Object.assign(new Error('o desenho foi cancelado'), { code: 'E_VIEW_CANCELLED' });
  const store = openStore(resolveBase(dir));
  const snapshot = await store.read();
  const { out } = await withLog(() => rebuild(store, snapshot, undefined, { draw: async () => { throw cancelled; } }));
  assert.deepEqual(out, { available: false, problems: 0, results: [], summarized: [], failed: [], code: 'E_VIEW_CANCELLED',
    error: 'os diagramas não foram regenerados (o servidor foi encerrado); a base foi gravada' });
});

// --- A base relida enquanto a rota espera a vez. ---

/**
 * Registro da cópia em `dir` em que, depois de `arm(change)`, a primeira rota a pedir a vez espera uma releitura que traz
 * `change()`. `stale` junta o que foi lido de um contexto que já não era o da base.
 */
async function rereadRegistry(dir) {
  const real = createBaseRegistry({ port: 0, bases: [{ id: 'loja', path: dir }] }, { checkMs: 1e6 });
  await real.ready;
  const stale = [];
  let change;
  const rereadFirst = async id => {
    const pending = change;
    change = undefined;
    if (pending) { pending(); await real.reload(id); }
  };
  return {
    stale,
    arm(fn) { change = fn; },
    current: () => real.get('loja'),
    list: () => real.list(), onPark: fn => real.onPark(fn), staleSince: id => real.staleSince(id), close: () => real.close(), reload: id => real.reload(id),
    context: async id => new Proxy(await real.context(id), { get(ctx, key) {
      if (real.get(id) !== ctx) stale.push(key);
      return Reflect.get(ctx, key);
    } }),
    async run(...job) { await rereadFirst(job[0]); return real.run(...job); },
    async write(...job) { await rereadFirst(job[0]); return real.write(...job); },
    building: (id, fn) => real.building(id, fn),
  };
}

/** `fn(url, dir, registry, draft)` numa cópia do vault, com um rascunho aberto antes de a base mudar. */
async function whileRereading(fn, options = {}) {
  const copy = vaultCopy();
  const registry = await rereadRegistry(copy.dir);
  try {
    await withPlan(async url => {
      const { draft, opsHash } = await opened(url, NEW);
      await fn(url, copy.dir, registry, draft, opsHash);
    }, { ...options, copy, registry: () => registry });
  } finally { registry.close(); }
}
const rename = dir => () => writeFileSync(pageOf(dir), readFileSync(pageOf(dir), 'utf8').replace(/^title: .*$/m, 'title: Nome Relido'));
const STALE_VERSION = /a base mudou desde este rascunho/;

test('releitura durante a espera: /plan/open carimba a versão nova e avisa', () => whileRereading(async (url, dir, registry, draft) => {
  registry.arm(rename(dir));
  const out = await (await post(url, 'plan/open', { draft })).json();
  assert.equal(out.draft.base.version, registry.current().version);
  assert.match(out.warning, STALE_VERSION);
  assert.equal(Object.hasOwn(out, 'ctx'), false);
  assert.deepEqual(registry.stale, []);
}));

test('releitura durante a espera: /plan/element mostra o nome novo', () => whileRereading(async (url, dir, registry) => {
  registry.arm(rename(dir));
  const out = await (await post(url, 'plan/element', { id: DOC_ID })).json();
  assert.equal(out.card.element.name, 'Nome Relido');
  assert.deepEqual(registry.stale, []);
}));

test('releitura durante a espera: /plan conversa sobre a base nova', () => {
  const provider = scripted([turn([['element_card', { id: DOC_ID }]]), turn([['reply', { text: 'ok' }]])]);
  return whileRereading(async (url, dir, registry, draft) => {
    registry.arm(rename(dir));
    const evs = await lines(await post(url, 'plan', { draft, message: 'e aí?', history: [] }));
    const result = evs.find(e => e.type === 'result');
    assert.equal(result.draft.base.version, registry.current().version);
    assert.match(result.reply.warning, STALE_VERSION);
    assert.ok(JSON.stringify(provider.seen).includes('Nome Relido'));
    assert.deepEqual(registry.stale, []);
  }, { provider });
});

for (const [path, body] of [
  ['plan/preview', {}],
  ['plan/actions', { id: DOC_ID }],
  ['plan/flip', { spec: { notation: 'c4', level: 'landscape' } }],
  ['plan/notes', { notes: 'Nota nova.' }],
]) {
  test(`releitura durante a espera: /${path} usa só o contexto novo`, () => whileRereading(async (url, dir, registry, draft) => {
    registry.arm(rename(dir));
    assert.equal((await post(url, path, { draft, ...body })).status, 200);
    assert.deepEqual(registry.stale, []);
  }));
}

test('releitura durante a espera: /plan/edit aceita o nó que acabou de entrar na base', () => whileRereading(async (url, dir, registry, draft) => {
  registry.arm(() => writeFileSync(join(dir, 'application-component/recem.md'), '---\nid: recem\ntype: application-component\ntitle: Recém\n---\n'));
  const r = await post(url, 'plan/edit', { draft, edit: { op: 'properties', id: 'recem', properties: { dono: 'vendas' } } });
  const out = await r.json();
  assert.equal(r.status, 200, out.error);
  assert.equal(out.draft.base.version, registry.current().version);
  assert.deepEqual(registry.stale, []);
}));

test('releitura durante a espera: /plan/edit compara a documentação com a atual da base', () => whileRereading(async (url, dir, registry, draft) => {
  registry.arm(() => setDoc(dir, 'Texto que acabou de chegar.'));
  const out = await (await post(url, 'plan/edit', { draft, edit: { op: 'doc', id: DOC_ID, text: 'Texto que acabou de chegar.' } })).json();
  assert.equal(out.draft.edits[DOC_ID], undefined, 'igual ao da base: não é uma edição');
  assert.deepEqual(registry.stale, []);
}));

for (const stream of [false, true]) {
  test(`releitura durante a espera: /plan/apply confere contra a base nova (${stream ? 'em fluxo' : 'resposta única'})`, () => withoutChromium(() => whileRereading(async (url, dir, registry, draft, opsHash) => {
    registry.arm(rename(dir));
    const r = await post(url, 'plan/apply', { draft, confirm: opsHash, ...(stream ? { stream } : {}) });
    assert.equal(r.status, 200);
    const out = stream ? (await lines(r)).find(e => e.type === 'result') : await r.json();
    assert.deepEqual(out.entry.added, ['sistema-novo']);
    assert.deepEqual(registry.stale, []);
  })));
}

// --- What the base keeps up to date (outputs), what fell behind, and the route that updates it. ---
const FILES = ['ARCHITECTURE.md', 'architecture/diagrams/architecture.html'];
const filesOf = top => FILES.map(f => (existsSync(join(top, f)) ? readFileSync(join(top, f), 'utf8') : null));
const BEHIND = [{ output: 'document', name: FILES[0] }, { output: 'diagrams', name: FILES[1] }];
const named = behind => behind.map(({ output, name }) => ({ output, name }));

for (const stream of [false, true]) {
  test(`apply sem a opção grava só a base e diz o que ficou para trás (${stream ? 'em fluxo' : 'resposta única'})`, () => withoutChromium(() => withPlan(async (url, dir, top) => {
    const before = filesOf(top);
    const { draft, opsHash } = await opened(url, NEW);
    const r = await post(url, 'plan/apply', { draft, confirm: opsHash, stream });
    assert.equal(r.status, 200);
    const evs = await lines(r);
    if (stream) assert.deepEqual(evs.map(shape), ['check done', 'write start', 'write done', 'result']);
    const out = evs.at(-1);
    assert.deepEqual([out.doc, out.build], [null, null]);
    assert.deepEqual(named(out.behind), BEHIND);
    assert.equal(typeof out.behind[0].revision, 'number');
    assert.ok(!PATHS.test(JSON.stringify(out.behind)));
    assert.deepEqual(filesOf(top), before);
    assert.ok(elementOf(dir, 'sistema-novo'));
  })));

  test(`apply com opção inválida → 409, base intocada (${stream ? 'em fluxo' : 'resposta única'})`, () => withPlan(async (url, dir) => {
    const { draft, opsHash } = await opened(url, NEW);
    const refused = await post(url, 'plan/apply', { draft, confirm: opsHash, stream });
    const n = await post(url, 'plan/notes', { notes: 'x' });
    for (const r of [refused, n]) {
      assert.equal(r.status, 409);
      const e = await r.json();
      assert.equal(e.code, 'E_STORE_CONFIG');
      assert.equal(e.error, 'a opção "outputs" do archlens.json desta base é inválida; corrija-a antes de gravar');
    }
    assert.equal(elementOf(dir, 'sistema-novo'), undefined);
  }, { copy: lojaCopy({ outputs: ['pdf'] }) }));
}

test('stream só com os diagramas: sem os passos do documento, que fica para trás', () => withoutChromium(() => withPlan(async url => {
  const { draft, opsHash } = await opened(url, NEW);
  const evs = await lines(await post(url, 'plan/apply', { draft, confirm: opsHash, stream: true }));
  assert.deepEqual(evs.filter(e => e.type !== 'check').map(shape), ['check done', 'write start', 'write done', 'views start', 'views done', 'result']);
  assert.equal(evs.at(-1).doc, null);
  assert.deepEqual(named(evs.at(-1).behind), [BEHIND[0]]);
}, { copy: lojaCopy({ outputs: ['diagrams'] }) })));

test('notas sem a opção: gravadas, com o documento atrasado', () => withPlan(async (url, _dir, top) => {
  const before = filesOf(top);
  const out = await (await post(url, 'plan/notes', { notes: 'Nota.' })).json();
  assert.equal(out.doc, null);
  assert.deepEqual(named(out.behind), [BEHIND[0]]);
  assert.deepEqual(filesOf(top), before);
}));

const refresh = async (url, body = {}) => { const r = await post(url, 'plan/outputs', body); assert.equal(r.status, 200); return lines(r); };

test('/plan/outputs atualiza os arquivos que existem, sem mudar a base; o corpo não escolhe nada', () => withoutChromium(() => withPlan(async (url, dir, top) => {
  const { draft, opsHash } = await opened(url, NEW);
  await (await post(url, 'plan/apply', { draft, confirm: opsHash })).json();
  const store = openStore(resolveBase(dir));
  const version = await store.version();
  let evs = await refresh(url, { outputs: ['pdf'], path: '/tmp/x' });
  assert.deepEqual(evs.filter(e => e.type !== 'check').map(shape), ['doc start', 'doc done', 'views start', 'views done', 'result']);
  assert.ok(evs.some(e => e.type === 'check') || !evs.at(-1).build.available);
  assert.deepEqual([evs.at(-1).doc, evs.at(-1).build.error, evs.at(-1).behind], ['ARCHITECTURE.md', undefined, []]);
  for (const text of filesOf(top)) assert.match(text, /Sistema Novo Zeta/);
  assert.equal(await store.version(), version);

  rmSync(join(top, 'ARCHITECTURE.md'));
  evs = await refresh(url);
  assert.deepEqual(evs.filter(e => e.type !== 'check').map(shape), ['views start', 'views done', 'result']);
  assert.equal(evs.at(-1).doc, null);
  rmSync(join(top, FILES[1]));
  evs = await refresh(url);
  assert.deepEqual(evs, [{ type: 'result', doc: null, build: null, behind: [] }]);
  assert.deepEqual(filesOf(top), [null, null]);
})));

test('/plan/outputs: o documento que falha não impede os diagramas; o que falha continua atrasado', () => withoutChromium(() => withPlan(async url => {
  const { out: evs } = await withLog(() => refresh(url));
  assert.deepEqual(evs.filter(e => e.type !== 'check').map(shape), ['doc start', 'views start', 'views done', 'result']);
  const out = evs.at(-1);
  assert.equal(out.doc.error, 'o ARCHITECTURE.md não foi regenerado; rode "archlens doc" na base');
  assert.deepEqual(named(out.behind), [BEHIND[0]]);
  assert.ok(!PATHS.test(JSON.stringify(evs)));
}, { orders: { failIn: 'read' } })));

test('/plan/outputs: diagramas que não podem ser desenhados ficam atrasados, com o erro sem caminhos', () => withoutChromium(async () => {
  const pool = poolWith(() => ({ layout: async () => { throw Object.assign(new Error('EACCES: /tmp/x'), { code: 'E_VIEW_CANCELLED' }); } }));
  await withPlan(async url => {
    const { out: evs } = await withLog(() => refresh(url));
    const out = evs.at(-1);
    assert.equal(out.doc, 'ARCHITECTURE.md');
    assert.match(out.build.error, /^os diagramas não foram regenerados/);
    assert.deepEqual(named(out.behind), [BEHIND[1]]);
    assert.ok(!PATHS.test(JSON.stringify(evs)));
  }, { pool });
}));

test('/plan/outputs: dois pedidos juntos rodam um depois do outro, e o servidor responde enquanto o documento sai', () => withoutChromium(() => withPlan(async url => {
  const t0 = performance.now();
  const both = [0, 1].map(async () => timedLines(await post(url, 'plan/outputs', {})));
  await (await fetch(`${url}/api/bases/loja/catalog`)).json();
  const answered = performance.now();
  const [a, b] = await Promise.all(both);
  for (const evs of [a, b]) assert.deepEqual(evs.at(-1).behind, []);
  const [first, second] = [a, b].sort((x, y) => x.at(-1).at - y.at(-1).at);
  assert.ok(second.find(e => e.step === 'doc' && e.state === 'done').at >= first.at(-1).at - 50, 'o segundo começa depois do primeiro');
  assert.ok(answered < first.find(e => e.step === 'doc' && e.state === 'done').at, `catálogo em ${Math.round(answered - t0)} ms`);
}, { orders: { delayMs: 1500, only: ['read'] } })));
