import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { migrateRaw } from '../scripts/lib/migrate.mjs';
import { validateModel } from '../scripts/lib/validate.mjs';
import { asBase } from './helpers.mjs';

const shop = () => JSON.parse(readFileSync(new URL('./fixtures/shop.json', import.meta.url)));
const TODAY = { today: '2026-10-17' };

test('migrateRaw converts a 1.x base, checks equivalence and records the round', () => {
  const res = migrateRaw(shop(), TODAY);
  assert.deepEqual(res.errors, []);
  assert.deepEqual(res.diffs, []);
  const { changelog, ...rest } = res.raw;
  assert.deepEqual(rest, asBase(shop()));
  assert.equal(changelog.length, 1);
  assert.equal(changelog[0].summary, 'migração para o formato 2.0');
  assert.ok(changelog[0].decisions.some(d => /5 relação\(ões\) "uses"/.test(d)), changelog[0].decisions.join('\n'));
  assert.deepEqual(validateModel(res.raw).errors, []);
});

test('relationship ids that change (accesses to a 1.x database) are rewritten in dynamic steps', () => {
  const r = shop();
  r.model.relationships.push({ id: 'leitura', from: 'loja.web', to: 'loja.db', type: 'archimate:access', accessType: 'read' });
  r.model.relationships.push({ from: 'loja.api.catalogo', to: 'loja.db', type: 'archimate:access' });
  r.views.push({ key: 'din', notation: 'c4', level: 'dynamic', scope: 'loja', steps: [{ rel: 'loja.api.catalogo-access-loja.db' }, { rel: 'leitura' }] });
  const res = migrateRaw(r, TODAY);
  assert.deepEqual(res.diffs, []);
  assert.equal(res.idMap.get('loja.api.catalogo-access-loja.db'), 'loja.db-serving-loja.api.catalogo');
  assert.deepEqual(res.raw.views.find(v => v.key === 'din').steps.map(s => s.rel), ['loja.db-serving-loja.api.catalogo', 'leitura']);
  assert.deepEqual(res.raw.model.relationships.find(x => x.id === 'leitura').properties, { accessType: 'read' });
});

test('a 1.x engine realizing a database migrates to serving, with no equivalence diffs and steps remapped', () => {
  const r = shop();
  r.model.relationships.push({ from: 'pg', to: 'loja.db', type: 'archimate:realization' });
  r.views.push({ key: 'din', notation: 'c4', level: 'dynamic', scope: 'loja', steps: [{ rel: 'pg-realization-loja.db' }] });
  const res = migrateRaw(r, TODAY);
  assert.deepEqual(res.errors, []);
  assert.deepEqual(res.diffs, []);
  assert.ok(res.raw.model.relationships.some(x => x.from === 'pg' && x.to === 'loja.db' && x.type === 'serving'));
  assert.ok(!res.raw.model.relationships.some(x => x.type === 'realization' && x.to === 'loja.db'));
  assert.deepEqual(res.raw.views.find(v => v.key === 'din').steps.map(s => s.rel), ['pg-serving-loja.db']);
});

test('examples/repos: database engines serve their databases (no realization left)', () => {
  const m = JSON.parse(readFileSync(new URL('../examples/repos/architecture/model.json', import.meta.url)));
  const left = m.relationships.filter(x => x.type === 'realization' && /^tech\.postgres-/.test(x.from));
  assert.deepEqual(left, []);
  assert.ok(m.relationships.some(x => x.type === 'serving' && x.from === 'tech.postgres-16' && x.to === 'loja.pedidos-pedidos-db'));
});

test('an invalid 1.x base is reported with its 1.x errors and nothing is converted', () => {
  const r = shop();
  r.model.relationships.push({ from: 'loja.api', to: 'nada', type: 'uses' });
  const res = migrateRaw(r, TODAY);
  assert.ok(res.errors.some(e => e.code === 'E_UNKNOWN_REF'));
  assert.equal(res.raw, null);
});

test('base 1.x com histórico ou visões malformados é recusada com E_SCHEMA e o caminho, sem erro de JavaScript', () => {
  for (const [field, wrong, path] of [['changelog', [null], 'changelog[0]'], ['changelog', {}, 'changelog'], ['views', [null], 'views[0]'], ['views', {}, 'views']]) {
    const res = migrateRaw({ ...shop(), [field]: wrong }, TODAY);
    assert.equal(res.raw, null);
    assert.ok(res.errors.some(e => e.code === 'E_SCHEMA' && e.path === path), `${path}: ${JSON.stringify(res.errors)}`);
  }
  const step = { key: 'd', notation: 'c4', level: 'dynamic', scope: 'loja', steps: [null] };
  assert.doesNotThrow(() => migrateRaw({ ...shop(), views: [step] }, TODAY));
});

test('base 1.x com listas do modelo malformadas é recusada com E_SCHEMA e o caminho', () => {
  const bad = (change, path) => {
    const raw = shop();
    change(raw);
    const res = migrateRaw(raw, TODAY);
    assert.equal(res.raw, null);
    assert.ok(res.errors.some(e => e.code === 'E_SCHEMA' && e.path === path), `${path}: ${JSON.stringify(res.errors)}`);
  };
  bad(r => { r.model.elements = {}; }, 'model.elements');
  bad(r => { r.model.relationships = {}; }, 'model.relationships');
  bad(r => { r.model.elements[0].tags = 'x'; }, 'model.elements[0].tags');
  bad(r => { r.model.elements[0].children = 'x'; }, 'model.elements[0].children');
  bad(r => { r.model.relationships[0].tags = 'x'; }, 'model.relationships[0].tags');
  const { errors, raw } = migrateRaw({ ...shop(), changelog: 0, views: '' }, TODAY);
  assert.deepEqual(errors, []);
  assert.equal(raw.changelog.length, 1);
});
