// The pages a connector already parsed: parsed again only when their text changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadFolder } from '../scripts/lib/store/folder.ts';
import { markdownConnector } from '../scripts/lib/store/markdown.ts';
import { pageCache } from '../scripts/lib/store/page-cache.ts';
import { openStore, resolveBase } from '../scripts/lib/store/index.ts';
import { diffRaw } from '../scripts/lib/store/ops.ts';

const EXAMPLE = new URL('../examples/loja-online/architecture', import.meta.url).pathname;
/** The example as a vault: its folder, a new connector over it, its cache and how many pages it has. */
async function vault() {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-pages-'));
  writeFileSync(join(dir, 'archlens.json'), JSON.stringify({ archlens: '2.0', name: 'x', store: { kind: 'markdown' } }));
  const first = openStore(resolveBase(dir));
  const { raw, notes } = loadFolder(EXAMPLE);
  await first.apply(diffRaw(await first.read(), { raw, notes }), { baseVersion: await first.version() });
  const pages = pageCache();
  return { dir, pages, store: markdownConnector(resolveBase(dir), 'x', { pages }), count: raw.model.elements.length, page: el => join(dir, el.type, `${el.id}.md`) };
}
const renamed = (el, name) => [{ op: 'upsertElement', element: { ...el, name } }];

test('um apply interpreta cada página uma vez', async () => {
  const { dir, pages, store, count } = await vault();
  const other = openStore(resolveBase(dir));
  const { raw, version } = await other.read();
  await store.apply(renamed(raw.model.elements[0], 'Outro nome'), { baseVersion: version });
  assert.equal(pages.parsed, count);
});

test('reler sem mudança não interpreta nada; com uma página mudada, só ela', async () => {
  const { pages, store, count, page } = await vault();
  const { raw, stamp } = await store.read();
  assert.equal(pages.parsed, count);
  await store.read();
  assert.deepEqual(await store.readIfChanged(stamp), { changed: false });
  await store.readDoc('loja');
  assert.equal(pages.parsed, count);
  const file = page(raw.model.elements[3]);
  writeFileSync(file, `${readFileSync(file, 'utf8')}\nTexto novo.\n`);
  assert.equal(await store.readDoc(raw.model.elements[3].id), 'Texto novo.');
  assert.equal(pages.parsed, count + 1);
});

test('página trocada por outra de mesma data e tamanho é percebida', async () => {
  const { store, page } = await vault();
  const el = (await store.read()).raw.model.elements[0];
  const file = page(el), when = new Date('2026-10-01T12:00:00Z'); // whole seconds: utimes keeps them exactly
  utimesSync(file, when, when);
  await store.read();
  const { size } = statSync(file);
  const swapped = `${el.name.slice(0, -1)}Z`;
  writeFileSync(file, readFileSync(file, 'utf8').replaceAll(el.name, swapped));
  utimesSync(file, when, when);
  assert.deepEqual([statSync(file).size, statSync(file).mtimeMs], [size, when.getTime()]);
  assert.equal((await store.read()).raw.model.elements.find(e => e.id === el.id).name, swapped);
});

test('alterar um retrato não estraga a página guardada', async () => {
  const { store, page } = await vault();
  const { version } = await store.read();
  for (const { raw } of [await store.read(), (await store.readIfChanged(null)).snapshot]) {
    for (const el of raw.model.elements) { el.name = 'Estragado'; el.properties = { x: 'y' }; el.c4 = { kind: 'person' }; }
    for (const r of raw.model.relationships) r.description = 'Estragada';
  }
  const again = await store.read();
  assert.equal(again.version, version);
  const [a, b] = again.raw.model.elements;
  const before = readFileSync(page(b), 'utf8');
  await store.apply([{ op: 'upsertElement', element: { ...a, description: 'Nova.' } }], { baseVersion: version });
  assert.equal(readFileSync(page(b), 'utf8'), before);
});

test('página que sumiu sai da memória, e uma quebrada não fica', async () => {
  const { dir, pages, store, count, page } = await vault();
  const { raw } = await store.read();
  const leaf = raw.model.elements.find(e => !raw.model.elements.some(x => x.parent === e.id || x.group === e.id));
  const file = page(leaf), text = readFileSync(file, 'utf8');
  rmSync(file);
  await store.read();
  writeFileSync(file, text);
  await store.read();
  assert.equal(pages.parsed, count + 1);
  writeFileSync(file, text.replace('id:', 'id: [') );
  await assert.rejects(() => store.read(), e => e.code === 'E_STORE_MD' && e.message.includes(leaf.id));
  await assert.rejects(() => store.read(), { code: 'E_STORE_MD' });
  writeFileSync(file, text);
  assert.equal((await store.read()).version, (await openStore(resolveBase(dir)).read()).version);
});
