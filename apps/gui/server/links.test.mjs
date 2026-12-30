import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { modelOf } from './base-jobs.ts';
import { checkDraft, conflictsOf, draftOpsHash, isTouched, newDraft, replanDraft } from './plan/draft.ts';
import { checkLinks, LINKS_MAX, NO_LINKS } from './plan/links.ts';
import { openStore, resolveBase } from '../../../scripts/lib/store/index.ts';

const store = openStore(resolveBase(new URL('../../../tests/fixtures/loja-online/architecture', import.meta.url).pathname));
const one = { from: 'a', to: 'b', type: 'serving' };

test('a camada das ligações: ausente é vazia, e o que não presta é recusado', () => {
  assert.deepEqual(checkLinks(undefined), NO_LINKS);
  const good = { add: [{ ...one, description: 'x', technology: 'y', seen: ['1'] }, { from: 'a', to: 'd', type: 'access', accessType: 'read' }], remove: [{ ...one, id: 'r1' }] };
  assert.deepEqual(checkLinks(good), good);
  const bad = [[], 'x', { add: [], remove: [], more: 1 }, { add: {}, remove: [] }, { add: [null], remove: [] }, { add: [{ ...one, tags: [] }], remove: [] }, { add: [{ ...one, id: 'r' }], remove: [] },
    { add: [{ ...one, type: 'uses' }], remove: [] }, { add: [{ ...one, type: 'constructor' }], remove: [] }, { add: [{ ...one, accessType: 'read' }], remove: [] }, { add: [{ ...one, type: 'access', accessType: 'all' }], remove: [] },
    { add: [{ ...one, from: ' ' }], remove: [] }, { add: [{ from: 'a', type: 'flow' }], remove: [] }, { add: [one, { ...one, description: 'outra' }], remove: [] }, { add: [{ ...one, description: 1 }], remove: [] },
    { add: [{ ...one, seen: 'x' }], remove: [] }, { add: [], remove: [{ ...one, id: '' }] }, { add: [], remove: [{ ...one, technology: null }] },
    { add: Array.from({ length: LINKS_MAX + 1 }, (_, i) => ({ ...one, from: `a${i}` })), remove: [] }];
  for (const x of bad) assert.throws(() => checkLinks(x), { code: 'E_GUI_DRAFT' }, JSON.stringify(x).slice(0, 90));
});

test('só com uma ligação já há o que planejar, e o rascunho abre com o plano dela', () => {
  const raw = { archlens: '2.0', name: 'T', views: [], model: { relationships: [], elements: [] } };
  const ctx = { id: 't', version: 'v', model: modelOf(raw), store }, base = { raw, notes: {}, version: 'v' };
  const draft = { ...newDraft(ctx), links: { add: [one], remove: [] } };
  assert.equal(isTouched(newDraft(ctx)), false);
  assert.equal(isTouched({ ...newDraft(ctx), links: NO_LINKS }), false);
  assert.equal(isTouched(draft), true);
  const plan = { items: [], errors: [], summary: {} };
  assert.doesNotThrow(() => checkDraft({ ...draft }, ctx, base));
  assert.throws(() => checkDraft({ ...newDraft(ctx), plan }, ctx, base), /plano sem delta/);
  assert.throws(() => checkDraft({ ...draft, plan }, ctx, base), e => !/plano sem delta/.test(e.message), 'o plano é lido, e recusado só pelo que tem dentro');
  assert.throws(() => checkDraft({ ...draft, links: { add: 1 } }, ctx, base), { code: 'E_GUI_DRAFT' });
});
