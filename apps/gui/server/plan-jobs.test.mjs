// The planning jobs of the worker, over a base read here: no worker, no connector in sight.
import test from 'node:test';
import assert from 'node:assert/strict';
import { modelOf } from './base-jobs.ts';
import { newDraft } from './plan/draft.ts';
import { planJobs } from './plan/jobs.ts';
import { openStore, resolveBase } from '../../../scripts/lib/store/index.ts';
import { planOn, showOn } from '../../../scripts/lib/index.ts';

/** Everything in it, frozen: the worker keeps the base from one job to the next, so no job may change it. */
const frozen = v => {
  if (v instanceof Map) for (const [k, x] of v) { frozen(k); frozen(x); }
  if (v === null || typeof v !== 'object' || Object.isFrozen(v)) return v;
  Object.freeze(v);
  for (const x of Object.values(v)) frozen(x);
  return v;
};
const store = openStore(resolveBase(new URL('../../../examples/loja-online/architecture', import.meta.url).pathname));
const snapshot = frozen(await store.read());
const base = { id: 'loja', version: snapshot.version, model: frozen(modelOf(snapshot.raw)), snapshot, store };
const NEW = { 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'teste' }, model: { elements: [{ id: 'novo', name: 'Sistema Novo Zeta', type: 'application-component' }], relationships: [] } };
const REMOVE = { ...NEW, model: { elements: [], relationships: [] }, ops: [{ op: 'remove', id: 'loja.pedidos' }] };
const draft = delta => ({ ...newDraft(base), delta });

test('open planeja um rascunho sobre a base, e um novo quando nenhum vem', () => {
  const { draft: out, warning } = planJobs.open(base, { draft: draft(NEW) });
  assert.equal(out.plan.state, 'final');
  assert.ok(out.plan.seen);
  assert.equal(warning, undefined);
  assert.deepEqual(planJobs.open(base, {}).draft, newDraft(base));
  assert.match(planJobs.open(base, { draft: { ...draft(NEW), base: { id: 'loja', version: 'antiga' } } }).warning, /base mudou/);
});

test('open recusa o rascunho de outra base', () => {
  assert.throws(() => planJobs.open(base, { draft: { ...draft(NEW), base: { id: 'outra', version: '' } } }), { code: 'E_GUI_DRAFT', message: 'este rascunho é da base "outra"' });
});

test('edit: documentação numa base que não a guarda, texto inválido e nó desconhecido', () => {
  const edit = (e, over = base) => () => planJobs.edit(over, { edit: e });
  assert.throws(edit({ op: 'doc', id: 'loja.pedidos', text: 'x' }), { status: 400, code: 'E_STORE_DOC' });
  assert.throws(edit({ op: 'doc', id: 'loja.pedidos', text: 7 }, { ...base, store: { ...store, supportsDocs: true } }), { status: 400, code: 'E_GUI_DRAFT' });
  assert.throws(edit({ op: 'properties', id: 'nao-existe', properties: { a: 'b' } }), { status: 400, code: 'E_UNKNOWN_REF' });
});

test('check recusa com a mensagem do núcleo', () => {
  const bad = { ...NEW, model: { elements: 7 } };
  let message;
  try { planOn(store, snapshot, bad); } catch (e) { ({ message } = e); }
  assert.ok(message);
  assert.throws(() => planJobs.check(base, { delta: bad }), { message });
  assert.equal(planJobs.check(base, { delta: NEW }), null);
});

test('preview, report e notes; nenhum trabalho altera a base', () => {
  for (const delta of [NEW, REMOVE]) {
    const { draft: out } = planJobs.replan(base, { draft: draft(delta) });
    const report = showOn(store, snapshot, out.plan);
    assert.equal(planJobs.report(base, { plan: out.plan }), report);
    const { preview, report: withPreview } = planJobs.preview(base, { draft: out, report: true });
    assert.ok(preview.changes.size);
    assert.equal(withPreview, report);
    assert.equal(planJobs.preview(base, { draft: out }).report, null);
    planJobs.edit(base, { draft: out, edit: { op: 'properties', id: 'loja', properties: { dono: 'Ana' } } });
  }
  assert.deepEqual(planJobs.notes(base, null), snapshot.notes);
  assert.throws(() => planJobs.preview(base, { draft: draft(null) }), { code: 'E_GUI_PREVIEW' });
});
