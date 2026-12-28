// migrateInPlace: the folder of a 1.x base becomes 2.0 by a swap of folders, or stays exactly as it was.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrateInPlace } from '../scripts/lib/migrate-base.ts';
import { migrateRaw } from '../scripts/lib/migrate.ts';
import { loadFolder } from '../scripts/lib/store/folder.ts';

const shop = () => JSON.parse(readFileSync(new URL('./fixtures/shop.json', import.meta.url)));

/** A 1.x folder whose model is split: the relationships in a file of their own; and a file of the user. */
const inWorld = fn => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-migrate-'));
  try {
    const path = join(dir, 'architecture');
    const { model, ...rest } = shop();
    mkdirSync(join(path, 'model'), { recursive: true });
    const write = (f, v) => writeFileSync(join(path, f), JSON.stringify(v, null, 2));
    write('archlens.json', { ...rest, layout: { model: 'model/' } });
    write('model/elementos.json', { elements: model.elements, relationships: [] });
    write('model/relacoes.json', { elements: [], relationships: model.relationships });
    writeFileSync(join(path, 'LEIAME.txt'), 'da pessoa');
    const from = loadFolder(path, { anyFormat: true });
    return fn({ dir, path, from, to: migrateRaw(from.raw, { today: '2026-10-17' }).raw });
  } finally { rmSync(dir, { recursive: true, force: true }); }
};
const files = dir => readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile())
  .map(e => join(e.parentPath, e.name)).sort().map(f => [f, readFileSync(f, 'utf8')]);

test('converte, com o arquivo da pessoa e a divisão em arquivos no lugar', () => inWorld(({ dir, path, from, to }) => {
  assert.deepEqual(migrateInPlace(path, from, to), { leftover: null });
  const back = loadFolder(path);
  assert.deepEqual(back.raw, to);
  assert.equal(readFileSync(join(path, 'LEIAME.txt'), 'utf8'), 'da pessoa');
  assert.ok([...back.origins.elements.values()].every(f => f.endsWith('elementos.json')));
  assert.ok([...back.origins.relationships.values()].every(f => f.endsWith('relacoes.json')));
  assert.equal(back.origins.relationships.size, to.model.relationships.length);
  assert.deepEqual(readdirSync(dir), ['architecture']);
}));

for (const nth of [1, 2]) {
  test(`a ${nth}ª troca de pastas falha: a base fica como estava e o erro sai`, () => inWorld(({ dir, path, from, to }) => {
    const before = files(dir);
    let calls = 0;
    const rename = (a, b) => { if (++calls === nth) throw new Error('EPERM: pasta em uso'); renameSync(a, b); };
    assert.throws(() => migrateInPlace(path, from, to, { rename }), /EPERM: pasta em uso/);
    assert.ok(calls >= nth);
    assert.deepEqual(files(dir), before);
    assert.deepEqual(readdirSync(dir), ['architecture'], 'nenhuma pasta temporária');
  }));
}

test('a cópia que não reproduz o modelo é recusada antes da troca', () => inWorld(({ dir, path, from, to }) => {
  const before = files(dir);
  const rename = () => assert.fail('trocou as pastas');
  // the folder has no place for this key: it is gone when read back
  assert.throws(() => migrateInPlace(path, from, { ...to, model: { ...to.model, semLugar: 1 } }, { rename }), /E_STORE_MIGRATE/);
  assert.deepEqual(files(dir), before);
  assert.ok(existsSync(path));
  assert.deepEqual(readdirSync(dir), ['architecture']);
}));
