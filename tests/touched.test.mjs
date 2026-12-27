// The pages an apply writes: only the ones the change touches, with the same bytes as writing them all.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { touchedPages } from '../scripts/lib/store/touched.ts';
import { fileConnector } from '../scripts/lib/store/contract.ts';
import { readVault, vaultContents } from '../scripts/lib/store/markdown.ts';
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
