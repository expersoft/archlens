// The pages an apply writes: only the ones the change touches, with the same bytes as writing them all.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { touchedPages } from '../scripts/lib/store/touched.ts';
import { fileConnector } from '../scripts/lib/store/contract.ts';
import { readVault, vaultContents } from '../scripts/lib/store/markdown.ts';
import { gbrainPack } from '../scripts/lib/store/gbrain-pack.ts';
import { loadFolder } from '../scripts/lib/store/folder.ts';
import { openStore, resolveBase } from '../scripts/lib/store/index.ts';
import { applyOps, diffRaw } from '../scripts/lib/store/ops.ts';
import { randomOps, seeded } from './random-ops.mjs';

const node = (id, more = {}) => ({ id, type: 'node', name: id.toUpperCase(), ...more });
const rel = (from, to) => ({ id: `${from}-${to}`, from, to, type: 'association' });
/** `a`: child of p, in the group g, with the child k, the group member m, b pointing at it and c pointed by it; z has nothing to do with it. */
const base = () => ({ archlens: '2.0', name: 'x', model: {
  elements: [node('p'), node('q'), node('g'), node('a', { parent: 'p', group: 'g' }), node('k', { parent: 'a' }), node('m', { group: 'a' }), node('b'), node('c'), node('z')],
  relationships: [rel('b', 'a'), rel('a', 'c')] } });
const touched = (...ops) => [...touchedPages(base(), applyOps({ raw: base() }, ops).raw, ops)].sort().join(' ');
const upsert = (id, more) => ({ op: 'upsertElement', element: { ...base().model.elements.find(e => e.id === id), ...more } });

test('touchedPages: a página do citado, e as que mostram o que mudou nele', () => {
  assert.equal(touched(upsert('a', { description: 'Nova' })), 'a');
  assert.equal(touched(upsert('a', { name: 'Outro' })), 'a b k m p');
  assert.equal(touched(upsert('a', { type: 'device' })), 'a b k m p');
  assert.equal(touched(upsert('a', { parent: 'q' })), 'a p q');
  assert.equal(touched(upsert('a', { group: 'q' })), 'a', 'a página do grupo não lista os membros');
  assert.equal(touched({ op: 'upsertElement', element: node('n', { parent: 'p' }) }), 'n p');
  assert.equal(touched({ op: 'removeElement', id: 'a' }), 'a b k m p');
  assert.equal(touched({ op: 'upsertRelationship', relationship: rel('z', 'c') }), 'z');
  assert.equal(touched({ op: 'upsertRelationship', relationship: { ...rel('b', 'a'), from: 'z' } }), 'b z');
  assert.equal(touched({ op: 'removeRelationship', id: 'b-a' }), 'b');
  assert.equal(touched({ op: 'putDoc', id: 'z', text: 'Texto' }), 'z');
  assert.equal(touched({ op: 'putView', view: { key: 'v' } }, { op: 'putNote', name: 'notes', text: 'x' }, { op: 'appendHistory', entry: { id: '1' } }), '');
});

const snapshot = dir => Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile())
  .map(e => join(e.parentPath, e.name)).sort().map(p => [p.slice(dir.length), readFileSync(p, 'utf8')]));

test('gravar só as páginas tocadas dá os mesmos bytes que montar todas', async () => {
  const { raw, notes } = loadFolder(new URL('../examples/loja-online/architecture', import.meta.url).pathname);
  const open = async () => {
    const dir = mkdtempSync(join(tmpdir(), 'archlens-touched-'));
    writeFileSync(join(dir, 'archlens.json'), JSON.stringify({ archlens: '2.0', name: 'x', store: { kind: 'markdown' } }));
    const store = openStore(resolveBase(dir));
    await store.apply(diffRaw(await store.read(), { raw, notes }), { baseVersion: await store.version() });
    return { dir, store };
  };
  const [some, all] = [await open(), await open()];
  const whole = fileConnector({ kind: 'markdown', dir: all.dir, locator: all.store.locator, describe: 'x', versioning: 'object', docs: true,
    load: () => readVault(all.dir), contents: (next, cur) => vaultContents(all.dir, next, cur) });
  const seed = 20261227, random = seeded(seed);
  for (let done = 0, step = 0; done < 200; step++) {
    const ops = randomOps(await some.store.read(), random, 1 + Math.floor(random() * 5), step);
    await some.store.apply(ops, { expect: {} });
    await whole.apply(ops, { expect: {} });
    const where = `semente ${seed}, passo ${step}: ${JSON.stringify(ops).slice(0, 600)}`;
    const files = snapshot(some.dir);
    assert.deepEqual(files, snapshot(all.dir), where);
    const now = readVault(some.dir);
    for (const [name, text] of vaultContents(some.dir, now, now)) assert.equal(files[`/${name}`], text, `${name}; ${where}`);
    done += ops.length;
  }
});

/** A vault with the given files (relative path → text) and a connector over it. */
const vaultWith = files => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-hand-'));
  writeFileSync(join(dir, 'archlens.json'), JSON.stringify({ archlens: '2.0', name: 'x', store: { kind: 'markdown' } }));
  mkdirSync(join(dir, 'node'));
  for (const [id, text] of Object.entries(files)) writeFileSync(join(dir, 'node', `${id}.md`), text);
  return { dir, store: openStore(resolveBase(dir)) };
};
const pageOf = (id, more = '', body = '') => `---\nid: ${id}\ntype: node\ntitle: ${id}\n${more}---\n# ${id}\n\n${body}<!-- archlens:begin -->\n<!-- archlens:end -->\n`;
const STRAY = 'relationships:\n  - {id: r1, from: b, type: association, to: c}\n';

test('relação escrita à mão na página de outro elemento não se perde nem se repete', async () => {
  const describe = id => ({ op: 'upsertElement', element: { id, type: 'node', name: id, description: 'Nova.' } });
  for (const [ops, left] of [[[describe('a')], ['r1']], [[describe('b')], ['r1']], [[{ op: 'removeRelationship', id: 'r1' }], []]]) {
    const { store } = vaultWith({ a: pageOf('a', STRAY), b: pageOf('b'), c: pageOf('c') });
    const { version } = await store.apply(ops, { expect: {} });
    const after = await store.read();
    assert.deepEqual(after.raw.model.relationships.map(r => [r.id, r.from]), left.map(id => [id, 'b']), JSON.stringify(ops));
    assert.equal(after.version, version);
  }
});

test('o plano que conserta uma página que o formato recusa é gravado', async () => {
  const cases = [
    [{ App: pageOf('App'), app: pageOf('app') }, [{ op: 'removeElement', id: 'App' }]],
    [{ 'a#b': pageOf('a#b'), c: pageOf('c') }, [{ op: 'removeElement', id: 'a#b' }]],
    [{ a: '---\nid: a\ntype: node\ntitle: a\n---\n# a\n\nTexto <!-- archlens:end -->\n', c: pageOf('c') }, [{ op: 'upsertElement', element: { id: 'a', type: 'node', name: 'a', description: 'Texto' } }]],
    [{ a: pageOf('a', STRAY.replace('from: b', 'from: sumiu')), c: pageOf('c') }, [{ op: 'removeRelationship', id: 'r1' }]],
  ];
  for (const [files, ops] of cases) {
    const { store } = vaultWith(files);
    const { version } = await store.apply(ops, { expect: {} });
    assert.equal((await store.read()).version, version, JSON.stringify(ops));
  }
});

test('gbrain-pack.yaml estragado volta na gravação seguinte; o manifesto formatado à mão fica', async () => {
  const { dir, store } = vaultWith({ a: pageOf('a') });
  const [pack, manifest] = [join(dir, 'gbrain-pack.yaml'), join(dir, 'archlens.json')];
  const describe = description => store.apply([{ op: 'upsertElement', element: { id: 'a', type: 'node', name: 'a', description } }], { expect: {} });
  await describe('Um.');
  const good = readFileSync(pack, 'utf8');
  assert.equal(good, gbrainPack((await store.read()).raw));
  const byHand = `${JSON.stringify(JSON.parse(readFileSync(manifest, 'utf8')), null, 8)}\n\n`;
  writeFileSync(manifest, byHand);
  writeFileSync(pack, 'estragado');
  await describe('Dois.');
  assert.equal(readFileSync(pack, 'utf8'), good);
  assert.equal(readFileSync(manifest, 'utf8'), byHand);
  const { mtimeNs, ino } = statSync(pack, { bigint: true });
  await describe('Três.');
  assert.deepEqual([statSync(pack, { bigint: true }).mtimeNs, statSync(pack, { bigint: true }).ino], [mtimeNs, ino], 'o arquivo certo não é regravado');
});
