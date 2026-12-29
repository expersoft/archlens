import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveBase, openStore } from '../scripts/lib/store/index.ts';
import { plan as planOf } from '../scripts/lib/api.ts';
import { applyAndDocument, writeNotes, writeDocument } from '../scripts/lib/apply-flow.ts';
import { buildDiagrams, renderViews } from '../scripts/lib/build.ts';
import { inspectHtml } from '../scripts/lib/deliver.ts';
import { behindAfter } from '../scripts/lib/outputs.ts';
import { asBase, setOutputs } from './helpers.mjs';

const CLI = fileURLToPath(new URL('../scripts/archlens.mjs', import.meta.url));
const EXAMPLE = fileURLToPath(new URL('../examples/loja-online/', import.meta.url));
const run = (args, cwd) => spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });

/** A temporary copy of the loja-online example (architecture/ and ARCHITECTURE.md), which keeps `outputs` up to date. */
const lojaCopy = (outputs = ['document']) => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-flow-'));
  cpSync(join(EXAMPLE, 'architecture'), join(dir, 'architecture'), { recursive: true });
  cpSync(join(EXAMPLE, 'ARCHITECTURE.md'), join(dir, 'ARCHITECTURE.md'));
  setOutputs(join(dir, 'architecture'), outputs);
  return dir;
};
const storeAt = dir => openStore(resolveBase(join(dir, 'architecture')));
const delta = { 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'rodada', date: '2026-11-03' }, summary: 'notificações push',
  model: { elements: [{ id: 'loja.notificacoes', type: 'application-component', name: 'Serviço de notificações push', parent: 'loja' }] } };
const finalPlan = async store => {
  const { plan } = await planOf(store, delta, { today: '2026-11-03' });
  assert.equal(plan.state, 'final');
  return plan;
};
/** [relative path, content] of every file under architecture/. */
const snapshot = dir => {
  const out = [];
  const root = join(dir, 'architecture');
  const walk = d => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p); else out.push([p.slice(root.length), readFileSync(p).toString('base64')]);
    }
  };
  walk(root);
  return out.sort((a, b) => a[0].localeCompare(b[0]));
};

test('applyAndDocument grava a base e o ARCHITECTURE.md e devolve a rodada', async () => {
  const dir = lojaCopy();
  const store = storeAt(dir);
  const res = await applyAndDocument(store, await finalPlan(store));
  assert.ok(res.entry);
  assert.deepEqual(res.entry.added, ['loja.notificacoes']);
  assert.deepEqual(res.preserved, []);
  assert.equal(res.doc, join(dir, 'ARCHITECTURE.md'));
  assert.ok((await store.read()).raw.model.elements.some(e => e.id === 'loja.notificacoes'));
  assert.match(readFileSync(res.doc, 'utf8'), /Serviço de notificações push/);
});

test('applyAndDocument: base gravada e documento que falha devolve docError em vez de lançar', async () => {
  const dir = lojaCopy();
  const store = storeAt(dir);
  const apply = store.apply.bind(store);
  const read = store.read;
  store.apply = async (...a) => { const r = await apply(...a); store.read = () => { store.read = read; throw new Error('disco cheio'); }; return r; };
  const res = await applyAndDocument(store, await finalPlan(store));
  assert.deepEqual(res.entry.added, ['loja.notificacoes']);
  assert.equal(res.doc, null);
  assert.match(res.docError.message, /disco cheio/);
  assert.ok((await store.read()).raw.model.elements.some(e => e.id === 'loja.notificacoes'));
});

test('applyAndDocument sem a opção grava só a base; um documento alheio não atrapalha', async () => {
  const dir = lojaCopy([]);
  const md = join(dir, 'ARCHITECTURE.md');
  for (const text of [readFileSync(md, 'utf8'), '# Arquitetura escrita à mão\n']) {
    writeFileSync(md, text);
    const diagrams = snapshot(dir).filter(([p]) => p.startsWith('/diagrams'));
    const store = storeAt(dir);
    const steps = [];
    const next = { ...delta, summary: text.slice(0, 5), model: { elements: [{ ...delta.model.elements[0], id: `loja.n${text.length}`, name: `Nó ${text.length}` }] } };
    const { plan } = await planOf(store, next, { today: '2026-11-03', answers: {} });
    assert.equal(plan.state, 'final');
    const res = await applyAndDocument(store, plan, { onStep: s => steps.push(`${s.step} ${s.state}`) });
    assert.ok(res.entry);
    assert.equal(res.doc, null);
    assert.equal(res.docError, undefined);
    assert.deepEqual(res.outputs, []);
    assert.deepEqual(steps, ['write start', 'write done']);
    assert.equal(readFileSync(md, 'utf8'), text);
    assert.deepEqual(snapshot(dir).filter(([p]) => p.startsWith('/diagrams')), diagrams);
  }
});

test('opção inválida: recusa antes de gravar; um plano sem mudanças não chega lá', async () => {
  const dir = lojaCopy([]);
  const store = storeAt(dir);
  const plan = await finalPlan(store);
  setOutputs(join(dir, 'architecture'), ['pdf']);
  const before = snapshot(dir);
  await assert.rejects(() => applyAndDocument(store, plan), { code: 'E_STORE_CONFIG' });
  await assert.rejects(() => writeNotes(store, { overview: 'x' }), { code: 'E_STORE_CONFIG' });
  assert.deepEqual(snapshot(dir), before);
  assert.deepEqual(await applyAndDocument(store, { ...plan, ops: [] }), { entry: null });
});

test('behindAfter: os que existem menos os gerados; notas não atrasam os diagramas', () => {
  const store = storeAt(lojaCopy());
  const names = (...a) => behindAfter(store, ...a).map(f => f.output);
  assert.deepEqual(names([]), ['document', 'diagrams']);
  assert.deepEqual(names(['document']), ['diagrams']);
  assert.deepEqual(names(['document', 'diagrams']), []);
  assert.deepEqual(names([], 'notes'), ['document']);
});

test('writeNotes: sem a opção não toca o documento; falha ao gerar vem em docError, com a nota gravada', async () => {
  const dir = lojaCopy([]);
  const md = readFileSync(join(dir, 'ARCHITECTURE.md'), 'utf8');
  assert.deepEqual(await writeNotes(storeAt(dir), { overview: 'Nota nova.' }), { doc: null });
  assert.equal(readFileSync(join(dir, 'ARCHITECTURE.md'), 'utf8'), md);
  setOutputs(join(dir, 'architecture'), ['document']);
  const store = storeAt(dir);
  const apply = store.apply.bind(store);
  store.apply = async (...a) => { const r = await apply(...a); store.read = () => { throw new Error('disco cheio'); }; return r; };
  const res = await writeNotes(store, { overview: 'Outra nota.' });
  assert.equal(res.doc, null);
  assert.match(res.docError.message, /disco cheio/);
  assert.match(readFileSync(join(dir, 'architecture', 'notes', 'overview.md'), 'utf8'), /Outra nota/);
});

test('applyAndDocument sem mudanças devolve entry null', async () => {
  const dir = lojaCopy();
  const store = storeAt(dir);
  const plan = await finalPlan(store);
  await applyAndDocument(store, plan);
  const again = (await planOf(store, delta, { today: '2026-11-03' })).plan;
  assert.deepEqual(await applyAndDocument(store, again), { entry: null });
});

test('applyAndDocument recusa documento alheio antes de gravar', async () => {
  const dir = lojaCopy();
  writeFileSync(join(dir, 'ARCHITECTURE.md'), '# Arquitetura escrita à mão\n');
  const store = storeAt(dir);
  const plan = await finalPlan(store);
  const before = snapshot(dir);
  await assert.rejects(() => applyAndDocument(store, plan), e => e.code === 'E_STORE_DOC_FOREIGN' && /E_STORE_DOC_FOREIGN: .*source:/.test(e.message));
  assert.deepEqual(snapshot(dir), before);
  assert.equal(readFileSync(join(dir, 'ARCHITECTURE.md'), 'utf8'), '# Arquitetura escrita à mão\n');
  await assert.rejects(async () => writeDocument(store, (await store.read()).raw, {}), { code: 'E_STORE_DOC_FOREIGN' });
});

test('buildDiagrams de um vault com texto grava a página com o bloco da documentação', async () => {
  const dir = lojaCopy();
  assert.equal(run(['store', 'convert', 'architecture', '--to', 'markdown'], dir).status, 0);
  const page = join(dir, 'architecture', 'application-component', 'loja.web.md');
  writeFileSync(page, readFileSync(page, 'utf8').trimEnd() + '\n\nTexto **do vault** na API.\n');
  const store = storeAt(dir);
  // no Chromium: the page is still written (see the test below) and launching it here would be slow and shared state
  const saved = process.env.PLAYWRIGHT_BROWSERS_PATH;
  process.env.PLAYWRIGHT_BROWSERS_PATH = mkdtempSync(join(tmpdir(), 'archlens-nobrowser-'));
  try {
    const res = await buildDiagrams(store, await store.read(), { dir: join(dir, 'out'), name: 'architecture' });
    const html = readFileSync(res.out, 'utf8');
    const docs = JSON.parse(html.match(/<script id="archlens-docs" type="application\/json">([\s\S]*?)<\/script>/)[1]);
    assert.match(docs['loja.web'], /<strong>do vault<\/strong>/);
  } finally {
    if (saved === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH; else process.env.PLAYWRIGHT_BROWSERS_PATH = saved;
  }
});

test('buildDiagrams sem Chromium devolve available false com reason, sem lançar', async () => {
  const dir = lojaCopy();
  const empty = mkdtempSync(join(tmpdir(), 'archlens-nobrowser-'));
  const saved = process.env.PLAYWRIGHT_BROWSERS_PATH;
  process.env.PLAYWRIGHT_BROWSERS_PATH = empty;
  try {
    const store = storeAt(dir);
    const out = join(dir, 'out');
    const res = await buildDiagrams(store, await store.read(), { dir: out, name: 'architecture' });
    assert.equal(res.available, false);
    assert.match(res.reason, /Chromium|playwright/);
    assert.equal(res.problems, 0);
    assert.deepEqual(res.results, []);
    assert.equal(res.out, join(out, 'architecture.html'));
    assert.ok(existsSync(res.out));
    assert.match(readFileSync(res.out, 'utf8'), /Loja Online/);
  } finally {
    if (saved === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH; else process.env.PLAYWRIGHT_BROWSERS_PATH = saved;
  }
});

test('renderViews lança E_BUILD_INVALID com os erros e E_BUILD_EMPTY sem conteúdo', async () => {
  const store = storeAt(lojaCopy());
  const raw = (await store.read()).raw;
  const bad = structuredClone(raw);
  bad.model.relationships.push({ from: 'loja', to: 'nao-existe', type: 'serving' });
  await assert.rejects(renderViews(bad, raw.views), e => e.code === 'E_BUILD_INVALID' && e.errors.length > 0);
  await assert.rejects(renderViews(raw, [{ key: 'vazia', notation: 'archimate', viewpoint: 'application',
    exclude: raw.model.elements.map(e => e.id) }]),
    e => e.code === 'E_BUILD_EMPTY');
  const ok = await renderViews(raw, raw.views.slice(0, 1));
  assert.match(ok.html, /<html/i);
  assert.equal(ok.laid.length, 1);
  assert.ok(Array.isArray(ok.warnings));
});

test('writeNotes grava notes/overview.md pelo conector e regenera o documento', async () => {
  const dir = lojaCopy();
  const store = storeAt(dir);
  const res = await writeNotes(store, { overview: 'A loja vende pela web e pelo app.' });
  assert.equal(res.doc, join(dir, 'ARCHITECTURE.md'));
  assert.match(readFileSync(join(dir, 'architecture', 'notes', 'overview.md'), 'utf8'), /A loja vende pela web e pelo app\./);
  assert.equal((await store.read()).notes.overview.trim(), 'A loja vende pela web e pelo app.');
  assert.match(readFileSync(res.doc, 'utf8'), /A loja vende pela web e pelo app\./);
});

test('CLI e funções dão o mesmo resultado', async () => {
  const viaCli = lojaCopy();
  const viaCore = lojaCopy();
  const plan = await finalPlan(storeAt(viaCli));
  writeFileSync(join(viaCli, 'plano.json'), JSON.stringify(plan, null, 2));
  for (const args of [['apply', 'architecture', 'plano.json'], ['doc', 'architecture']]) {
    const r = run(args, viaCli);
    assert.equal(r.status, 0, r.stderr);
  }
  await applyAndDocument(storeAt(viaCore), plan);
  assert.deepEqual(snapshot(viaCore), snapshot(viaCli));
  assert.equal(readFileSync(join(viaCore, 'ARCHITECTURE.md'), 'utf8'), readFileSync(join(viaCli, 'ARCHITECTURE.md'), 'utf8'));
});

test('apply de uma rodada só de documentação conta o texto na linha, no commit sugerido e no cartão', () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-flow-'));
  cpSync(fileURLToPath(new URL('../examples/loja-online-vault/architecture', import.meta.url)), join(dir, 'architecture'), { recursive: true });
  cpSync(fileURLToPath(new URL('../examples/loja-online-vault/ARCHITECTURE.md', import.meta.url)), join(dir, 'ARCHITECTURE.md'));
  const { summary, ...only } = { 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'rodada' }, summary: '', docs: [{ id: 'loja.web', text: 'Texto novo da loja.' }] };
  writeFileSync(join(dir, 'd.json'), JSON.stringify(only));
  assert.equal(run(['plan', 'architecture', 'd.json', '--out', 'p.json'], dir).status, 0);
  const r = run(['apply', 'architecture', 'p.json'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /: \+0 ~0 −0 doc 1\n/);
  assert.match(r.stdout, /docs\(arquitetura\): \+0 ~0 −0 doc 1/);
  assert.match(run(['query', 'architecture', '--element', 'loja.web'], dir).stdout, /: \+0 ~0 −0 doc 1 \[documentação\]/);
});

test('onStep: write e doc, início e fim, em ordem', async () => {
  const dir = lojaCopy();
  const store = storeAt(dir);
  const steps = [];
  await applyAndDocument(store, await finalPlan(store), { onStep: e => steps.push(e) });
  assert.deepEqual(steps.map(e => [e.step, e.state]), [['write', 'start'], ['write', 'done'], ['doc', 'start'], ['doc', 'done']]);
  assert.equal(steps[1].detail, store.describe());
});

test('plano sem mudanças: nenhum onStep', async () => {
  const dir = lojaCopy();
  const store = storeAt(dir);
  await applyAndDocument(store, await finalPlan(store));
  const steps = [];
  const again = (await planOf(store, delta, { today: '2026-11-03' })).plan;
  assert.deepEqual(await applyAndDocument(store, again, { onStep: e => steps.push(e) }), { entry: null });
  assert.deepEqual(steps, []);
});

test('documento falha: write done, doc start, sem doc done, docError presente', async () => {
  const dir = lojaCopy();
  const store = storeAt(dir);
  const apply = store.apply.bind(store);
  const read = store.read;
  store.apply = async (...a) => { const r = await apply(...a); store.read = () => { store.read = read; throw new Error('disco cheio'); }; return r; };
  const steps = [];
  const res = await applyAndDocument(store, await finalPlan(store), { onStep: e => steps.push(e) });
  assert.deepEqual(steps.map(e => [e.step, e.state]), [['write', 'start'], ['write', 'done'], ['doc', 'start']]);
  assert.match(res.docError.message, /disco cheio/);
});

test('onCheck conta visão × viewport até o total', async t => {
  const dir = lojaCopy();
  const store = storeAt(dir);
  const checks = [];
  const res = await buildDiagrams(store, await store.read(), { dir: join(dir, 'out'), name: 'architecture', shots: false, onCheck: c => checks.push(c) });
  if (!res.available) return t.skip('sem Chromium');
  assert.ok(checks.length >= 2);
  assert.deepEqual(checks.map(c => c.done), checks.map((_, i) => i + 1));
  const total = checks[0].total;
  assert.equal(checks.length, total);
  assert.equal(total % 2, 0);
  assert.ok(checks.every(c => c.total === total && typeof c.key === 'string' && /^\d+x\d+$/.test(c.viewport)));
  assert.deepEqual([...new Set(checks.map(c => c.viewport))], ['1920x1080', '1280x720']);
  assert.ok(inspectHtml);
});

test('base antiga: writeNotes e applyAndDocument rejeitam com E_STORE_LEGACY, e o arquivo fica idêntico', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-flow-'));
  const file = join(dir, 'modelo.json');
  writeFileSync(file, JSON.stringify(asBase(JSON.parse(readFileSync(new URL('./fixtures/shop.json', import.meta.url))))));
  const before = readFileSync(file);
  const store = openStore(resolveBase(file));
  const { plan } = await planOf(store, { ...delta, model: { elements: [{ id: 'novo', type: 'application-component', name: 'Sistema de Frete' }] } }, { today: '2026-11-03' });
  assert.equal(plan.state, 'final');
  for (const p of [writeNotes(store, { notes: 'x' }), applyAndDocument(store, plan)]) {
    assert.ok(p instanceof Promise);
    await assert.rejects(p, { code: 'E_STORE_LEGACY' });
  }
  assert.deepEqual(readFileSync(file), before);
  assert.deepEqual(readdirSync(dir), ['modelo.json']);
});

test('applyAndDocument leva o autor até a rodada', async () => {
  const store = storeAt(lojaCopy());
  const res = await applyAndDocument(store, await finalPlan(store), { author: { name: 'Ana Souza', email: 'ana@exemplo.com' } });
  assert.equal(res.entry.author, 'Ana Souza');
});
