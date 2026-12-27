import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadFolder, saveFolder } from '../scripts/lib/store/folder.ts';
import { resolveBase, openStore, assertWritable } from '../scripts/lib/store/index.ts';
import { diffRaw } from '../scripts/lib/store/ops.ts';
import { asBase } from './helpers.mjs';
import { readSuite } from './contract-suite.mjs';

const shop = () => asBase(JSON.parse(readFileSync(new URL('./fixtures/shop.json', import.meta.url))));
const shopRaw = () => JSON.parse(readFileSync(new URL('./fixtures/shop.json', import.meta.url)));
const tmp = () => mkdtempSync(join(tmpdir(), 'archlens-store-'));
const read = (dir, f) => readFileSync(join(dir, f), 'utf8');

test('a folder round-trips the raw model and the notes', () => {
  const dir = tmp();
  const raw = { ...shop(), extra: { team: 'arq' }, changelog: [] };
  saveFolder(dir, raw, { notes: { overview: 'Propósito.\n\nDecisões.', notes: 'Riscos.' } });
  for (const f of ['archlens.json', 'model.json', 'views.json', 'changelog.json', 'notes/overview.md', 'notes/notes.md']) {
    assert.ok(existsSync(join(dir, f)), f);
  }
  assert.ok(!existsSync(join(dir, 'notes/assumptions.md')));
  const back = loadFolder(dir);
  assert.deepEqual(back.raw, raw);
  assert.deepEqual(back.notes, { overview: 'Propósito.\n\nDecisões.', notes: 'Riscos.' });
  assert.equal(back.layout, undefined);
});

test('the reloaded raw serializes exactly like the original (plan hashes survive)', () => {
  const dir = tmp();
  saveFolder(dir, shop());
  assert.equal(JSON.stringify(loadFolder(dir).raw), JSON.stringify(shop()));
});

test('saving the same raw twice writes the same bytes, in the stable format', () => {
  const dir = tmp();
  saveFolder(dir, shop());
  const files = ['archlens.json', 'model.json', 'views.json'];
  const first = files.map(f => read(dir, f));
  const { raw, notes, origins, layout } = loadFolder(dir);
  saveFolder(dir, raw, { notes, origins, layout });
  assert.deepEqual(files.map(f => read(dir, f)), first);
  assert.equal(read(dir, 'model.json'), JSON.stringify(shop().model, null, 2) + '\n');
  assert.ok(!existsSync(join(dir, 'changelog.json')), 'no changelog key, no changelog file');
});

const splitBase = () => {
  const dir = tmp();
  mkdirSync(join(dir, 'model'));
  writeFileSync(join(dir, 'archlens.json'), JSON.stringify({ archlens: '2.0', name: 'Split', layout: { model: 'model/' } }));
  writeFileSync(join(dir, 'model/b-pag.json'), JSON.stringify({
    elements: [
      { id: 'pag', type: 'application-component', name: 'Pagamentos', c4: { kind: 'softwareSystem' } },
      { id: 'pag.api', type: 'application-component', name: 'API Pag', parent: 'pag', c4: { kind: 'container' } },
    ],
    relationships: [],
  }));
  writeFileSync(join(dir, 'model/a-loja.json'), JSON.stringify({
    elements: [{ id: 'loja', type: 'application-component', name: 'Loja', c4: { kind: 'softwareSystem' } }],
    relationships: [{ from: 'pag', to: 'loja', type: 'serving' }],
  }));
  return dir;
};

test('model/*.json files are joined in name order and remember where each item came from', () => {
  const { raw, origins, layout } = loadFolder(splitBase());
  assert.deepEqual(raw.model.elements.map(e => e.id), ['loja', 'pag', 'pag.api']);
  assert.equal(raw.model.relationships.length, 1);
  assert.equal(origins.elements.get('pag'), 'model/b-pag.json');
  assert.equal([...origins.relationships.values()][0], 'model/a-loja.json');
  assert.deepEqual(layout, { model: 'model/' });
  assert.ok(!('layout' in raw));
});

test('saving a split model: new items next to their parent, relations with their source, the rest in the default file', () => {
  const dir = splitBase();
  const { raw, origins, notes, layout } = loadFolder(dir);
  raw.model.elements.push({ id: 'pag.worker', type: 'application-component', name: 'Worker', parent: 'pag', c4: { kind: 'container' } });
  raw.model.elements.push({ id: 'pag.api.auth', type: 'application-component', name: 'Auth', parent: 'pag.api', c4: { kind: 'component' } });
  raw.model.elements.push({ id: 'erp', type: 'application-component', name: 'ERP', c4: { kind: 'softwareSystem' } });
  raw.model.relationships.push({ from: 'erp', to: 'pag.api', type: 'serving' });
  raw.model.elements = raw.model.elements.filter(e => e.id !== 'loja');
  raw.model.relationships = raw.model.relationships.filter(r => r.to !== 'loja' && r.from !== 'loja');
  saveFolder(dir, raw, { notes, origins, layout });
  const file = f => JSON.parse(read(dir, f));
  assert.deepEqual(file('model/b-pag.json').elements.map(e => e.id), ['pag', 'pag.api', 'pag.worker', 'pag.api.auth']);
  assert.deepEqual(file('model/b-pag.json').relationships, [{ from: 'erp', to: 'pag.api', type: 'serving' }]);
  assert.deepEqual(file('model/geral.json').elements.map(e => e.id), ['erp']);
  assert.deepEqual(file('model/a-loja.json'), { elements: [], relationships: [] });
  assert.deepEqual(file('archlens.json').layout, { model: 'model/' });
});

test('the same element id in two model files is refused', () => {
  const dir = splitBase();
  writeFileSync(join(dir, 'model/c-dup.json'), JSON.stringify({ elements: [{ id: 'pag.api', type: 'application-component' }], relationships: [] }));
  assert.throws(() => loadFolder(dir), e => e.code === 'E_STORE_DUP_ID' && /model\/b-pag\.json/.test(e.message) && /model\/c-dup\.json/.test(e.message));
});

test('invalid JSON names the file; an external "store" is refused for now; no manifest is not a base', () => {
  const dir = tmp();
  saveFolder(dir, shop());
  writeFileSync(join(dir, 'views.json'), '[{');
  assert.throws(() => loadFolder(dir), e => e.code === 'E_STORE_JSON' && /views\.json/.test(e.message));
  const d2 = tmp();
  saveFolder(d2, shop());
  writeFileSync(join(d2, 'archlens.json'), JSON.stringify({ archlens: '1.0', name: 'x', store: { kind: 's3' } }));
  assert.throws(() => loadFolder(d2), e => e.code === 'E_STORE_UNSUPPORTED');
  assert.throws(() => loadFolder(tmp()), e => e.code === 'E_STORE_NOT_BASE');
});

const legacyMd = (raw, keeps = {}) => [
  '---', `name: ${raw.name}`, '---', '', `# ${raw.name}`, '',
  ...Object.entries(keeps).flatMap(([k, v]) => [`<!-- keep:${k} -->`, v, `<!-- /keep:${k} -->`, '']),
  '## Modelo canônico', '', '```archlens-json', JSON.stringify(raw, null, 2), '```', '',
].join('\n');

readSuite('base antiga', async ({ raw, notes }) => {
  const file = join(tmp(), 'ARCHITECTURE.md');
  writeFileSync(file, legacyMd(raw, notes));
  return { store: openStore(resolveBase(file)) };
});

test('legacy: reads the block and the hand-written keep blocks (guide texts dropped); writing is refused', async () => {
  const dir = tmp();
  writeFileSync(join(dir, 'ARCHITECTURE.md'), legacyMd(shop(), {
    overview: 'Visão à mão.', assumptions: '- p1', notes: '_Decisões, riscos e pendências._',
  }));
  const loc = resolveBase('ARCHITECTURE.md', { cwd: dir });
  assert.equal(loc.kind, 'legacy');
  assert.equal(loc.docPath, join(dir, 'ARCHITECTURE.md'));
  const store = openStore(loc);
  const { raw, notes } = await store.read();
  assert.deepEqual(raw, shop());
  assert.deepEqual(notes, { overview: 'Visão à mão.', assumptions: '- p1' });
  assert.equal(store.writable, false);
  await assert.rejects(async () => store.apply(diffRaw(await store.read(), { raw, notes }), { baseVersion: await store.version() }), e => e.code === 'E_STORE_LEGACY' && /archlens migrate/.test(e.message));
  await assert.rejects(() => assertWritable(store), e => e.code === 'E_STORE_LEGACY');
});

test('base antiga: gravar rejeita a promise, sem lançar na chamada', async () => {
  const dir = tmp();
  writeFileSync(join(dir, 'ARCHITECTURE.md'), legacyMd(shop()));
  const refused = openStore(resolveBase(join(dir, 'ARCHITECTURE.md'))).apply([]);
  assert.ok(refused instanceof Promise);
  await assert.rejects(refused, { code: 'E_STORE_LEGACY' });
});

test('legacy: a raw model .json is read-only too', async () => {
  const dir = tmp();
  writeFileSync(join(dir, 'm.json'), JSON.stringify(shop()));
  const store = openStore(resolveBase('m.json', { cwd: dir }));
  assert.equal(store.kind, 'legacy');
  assert.deepEqual((await store.read()).raw, shop());
  assert.deepEqual((await store.read()).notes, {});
});

test('resolveBase: folder, manifest, generated .md (source:), and the folder found from a subdirectory', async () => {
  const dir = tmp();
  saveFolder(join(dir, 'architecture'), shop());
  writeFileSync(join(dir, 'ARCHITECTURE.md'), '---\nname: "Loja"\nsource: architecture/\n---\n# Loja\n');
  mkdirSync(join(dir, 'src', 'deep'), { recursive: true });
  const base = join(dir, 'architecture');
  for (const [arg, cwd] of [['architecture', dir], ['architecture/archlens.json', dir], ['ARCHITECTURE.md', dir], [undefined, join(dir, 'src', 'deep')]]) {
    const loc = resolveBase(arg, { cwd });
    assert.equal(loc.kind, 'folder', String(arg));
    assert.equal(loc.path, base, String(arg));
    assert.equal(loc.docPath, join(dir, 'ARCHITECTURE.md'), String(arg));
    assert.equal(loc.exists, true);
  }
  assert.deepEqual((await openStore(resolveBase('architecture', { cwd: dir })).read()).raw, shop());
});

test('resolveBase: a hand-written .md is not a base, and the message says what to do', () => {
  const dir = tmp();
  writeFileSync(join(dir, 'ARCHITECTURE.md'), '# Minha arquitetura\n\nTexto livre.\n');
  assert.throws(() => resolveBase('ARCHITECTURE.md', { cwd: dir }),
    e => e.code === 'E_STORE_NOT_BASE' && /texto livre/.test(e.message) && /archlens plan architecture\/ delta\.json --out plano\.json/.test(e.message));
});

test('resolveBase: missing bases are created only when asked', async () => {
  const dir = tmp();
  assert.throws(() => resolveBase(undefined, { cwd: dir }), e => e.code === 'E_STORE_NOT_FOUND');
  assert.throws(() => resolveBase('architecture', { cwd: dir }), e => e.code === 'E_STORE_NOT_FOUND');
  const viaMd = resolveBase('ARCHITECTURE.md', { cwd: dir, create: true });
  assert.deepEqual([viaMd.kind, viaMd.path, viaMd.exists, viaMd.docPath], ['folder', join(dir, 'architecture'), false, join(dir, 'ARCHITECTURE.md')]);
  assert.equal(await openStore(viaMd).read(), null);
  assert.equal(resolveBase(undefined, { cwd: dir, create: true }).path, join(dir, 'architecture'));
  writeFileSync(join(dir, 'ARCHITECTURE.md'), '---\nsource: architecture/\n---\n');
  assert.throws(() => resolveBase('ARCHITECTURE.md', { cwd: dir }), e => e.code === 'E_STORE_NOT_FOUND');
});

test('resolveBase: an existing non-empty folder without manifest is never taken as a base', () => {
  const dir = tmp();
  mkdirSync(join(dir, 'architecture'));
  writeFileSync(join(dir, 'architecture', 'leia-me.txt'), 'outra coisa');
  assert.throws(() => resolveBase('architecture', { cwd: dir, create: true }), e => e.code === 'E_STORE_NOT_BASE');
});

test('resolveBase: a generated .md with CRLF line endings still points to its folder', () => {
  const dir = tmp();
  saveFolder(join(dir, 'architecture'), shop());
  writeFileSync(join(dir, 'ARCHITECTURE.md'), '---\r\nname: "Loja"\r\nsource: architecture/\r\n---\r\n# Loja\r\n');
  const loc = resolveBase('ARCHITECTURE.md', { cwd: dir });
  assert.equal(loc.kind, 'folder');
  assert.equal(loc.path, join(dir, 'architecture'));
});

test('a layout that would write model files the folder never reads is refused (E_STORE_LAYOUT)', () => {
  const outside = splitBase();
  const manifest = JSON.parse(read(outside, 'archlens.json'));
  writeFileSync(join(outside, 'archlens.json'), JSON.stringify({ ...manifest, layout: { model: 'model/', defaultFile: 'outro/geral.json' } }));
  assert.throws(() => loadFolder(outside), e => e.code === 'E_STORE_LAYOUT');
  assert.throws(() => saveFolder(tmp(), shop(), { layout: { model: 'model/', defaultFile: 'outro/geral.json' } }), e => e.code === 'E_STORE_LAYOUT');
  for (const layout of [{ model: '../x/' }, { model: '/abs/' }, { model: 'model' }, { model: 'model/', defaultFile: 'model/sub/a.json' }]) {
    assert.throws(() => saveFolder(tmp(), shop(), { layout }), e => e.code === 'E_STORE_LAYOUT', JSON.stringify(layout));
  }
  const up = tmp();
  saveFolder(up, shop());
  writeFileSync(join(up, 'archlens.json'), JSON.stringify({ archlens: '2.0', name: 'x', layout: { model: '../x/' } }));
  assert.throws(() => loadFolder(up), e => e.code === 'E_STORE_LAYOUT');
});

test('a note file without a trailing newline is left untouched by save', () => {
  const dir = tmp();
  saveFolder(dir, shop());
  mkdirSync(join(dir, 'notes'));
  writeFileSync(join(dir, 'notes', 'notes.md'), 'Sem quebra no fim.');
  const { raw, notes, origins, layout } = loadFolder(dir);
  saveFolder(dir, raw, { notes, origins, layout });
  assert.equal(read(dir, 'notes/notes.md'), 'Sem quebra no fim.');
});

test('a 1.x folder is refused with E_STORE_FORMAT unless the caller asks for any format', async () => {
  const dir = tmp();
  saveFolder(dir, shopRaw()); // 1.x, free vocabulary
  assert.throws(() => loadFolder(dir), e => e.code === 'E_STORE_FORMAT' && /archlens migrate/.test(e.message));
  assert.equal(loadFolder(dir, { anyFormat: true }).raw.archlens, '1.0');
  const store = openStore(resolveBase(dir));
  await assert.rejects(() => store.read(), e => e.code === 'E_STORE_FORMAT');
  assert.equal((await store.read({ anyFormat: true })).raw.archlens, '1.0');
});

test('an odd "store" value is refused the same way by openStore and loadFolder, with a clear message', async () => {
  for (const store of [null, 'json', ['json'], { kind: 3 }, { kind: 'neo4j' }]) {
    const dir = tmp();
    saveFolder(dir, shop());
    writeFileSync(join(dir, 'archlens.json'), JSON.stringify({ archlens: '2.0', name: 'x', store }));
    const clear = e => e.code === 'E_STORE_UNSUPPORTED' && /"store"/.test(e.message) && !/undefined/.test(e.message);
    assert.throws(() => openStore(resolveBase(dir)), clear, JSON.stringify(store));
    assert.throws(() => loadFolder(dir), clear, JSON.stringify(store));
  }
  for (const store of [{}, { kind: 'json' }]) {
    const dir = tmp();
    saveFolder(dir, shop());
    writeFileSync(join(dir, 'archlens.json'), JSON.stringify({ ...JSON.parse(read(dir, 'archlens.json')), store }));
    assert.equal((await openStore(resolveBase(dir)).read()).raw.name, shop().name, JSON.stringify(store));
  }
});

test('arquivo da base com null ou outra forma no lugar do objeto recusa dizendo o arquivo', async () => {
  const broken = (files) => {
    const dir = tmp();
    saveFolder(dir, shop());
    for (const [f, v] of Object.entries(files)) writeFileSync(join(dir, f), JSON.stringify(v));
    return dir;
  };
  const refused = async (dir, code, text) => {
    for (const read of [async () => loadFolder(dir), () => openStore(resolveBase(dir)).read()]) {
      await assert.rejects(read, e => e.code === code && e.message.includes(text), text);
    }
  };
  for (const v of [null, [], 'x', 5]) {
    await refused(broken({ 'archlens.json': v }), 'E_STORE_JSON', 'archlens.json');
    await refused(broken({ 'model.json': v }), 'E_STORE_JSON', 'model.json');
    await refused(broken({ 'archlens.json': { archlens: '2.0', layout: v } }), 'E_STORE_LAYOUT', 'layout');
  }
  for (const v of [{}, 'x', 5]) {
    await refused(broken({ 'model.json': { elements: v } }), 'E_STORE_JSON', '"elements"');
    await refused(broken({ 'model.json': { relationships: v } }), 'E_STORE_JSON', '"relationships"');
  }
  assert.deepEqual(loadFolder(broken({ 'model.json': { elements: null } })).raw.model, { elements: [], relationships: [] });
});
