import test from 'node:test';
import assert from 'node:assert/strict';
import { modelOf } from './base-jobs.ts';
import { navHelpers } from './bases.ts';
import { ENDS_MAX, findElements } from './catalog.ts';

const sys = i => ({ id: `s${i}`, name: `Sistema ${i}`, type: 'application-component', c4: { kind: 'softwareSystem' } });
const elements = [...Array.from({ length: 80 }, (_, i) => [sys(i), { id: `s${i}.x`, name: 'API', type: 'application-component', parent: `s${i}`, c4: { kind: 'container' } }]).flat(),
  ...Array.from({ length: 9 }, (_, i) => ({ id: `api-u${i}`, name: 'API', type: 'grouping' }))];
const model = modelOf({ archlens: '2.0', name: 'T', views: [], model: { elements, relationships: [] } }), nav = { model, ...navHelpers(model) };

test('a busca comum traz 8; a de quem se liga, sem as unidades, uma a mais do que mostra', () => {
  assert.equal(findElements(nav, 'API').length, 8);
  const ends = findElements(nav, 'API', ENDS_MAX, true);
  assert.equal(ends.length, 51);
  assert.ok(ends.every(h => h.type !== 'grouping'));
});

test('homônimos: o lugar também distingue', () => {
  assert.equal(findElements(nav, 'api sistema 77', ENDS_MAX, true)[0].id, 's77.x');
  assert.deepEqual(findElements(nav, 'zzz qqq', ENDS_MAX, true), []);
});
