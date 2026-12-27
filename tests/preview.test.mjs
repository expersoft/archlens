import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { previewModel, diffModels, previewSummary, annotateView } from '../scripts/lib/preview.ts';
import { planMerge, applyPlan, canonicalJson } from '../scripts/lib/merge.ts';
import { normalizeModel } from '../scripts/lib/model.ts';
import { resolveView } from '../scripts/lib/query.ts';
import { validateModel } from '../scripts/lib/validate.ts';
import { asBase } from './helpers.mjs';
import { memoryBase } from './memory-connector.mjs';
import { plan as planOf, finalize, preview as previewOf } from '../scripts/lib/api.ts';

const shop = () => asBase(JSON.parse(readFileSync(new URL('./fixtures/shop.json', import.meta.url))));
const SRC = { kind: 'prompt', ref: 'rodada 1', date: '2026-10-01' };
const delta = (model = {}, extra = {}) => ({ 'archlens-delta': '1.0', source: SRC, summary: 'teste',
  model: { elements: [], relationships: [], ...model }, ...extra });
const find = (r, id) => {
  let hit;
  const walk = list => list.forEach(e => { if (e.id === id) hit = e; walk(e.children || []); });
  walk(r.model.elements);
  return hit;
};
const TODAY = { today: '2026-10-01' };

test('added, changed, removed and retired elements are told apart', () => {
  const d = delta(
    { elements: [{ id: 'loja.worker', type: 'c4:container', name: 'Worker', parent: 'loja' }, { id: 'loja.web', type: 'c4:container', technology: 'Next.js 15' }] },
    { ops: [{ op: 'remove', id: 'loja.db' }, { op: 'status', id: 'k8s', status: 'retired', reason: 'ECS' }] },
  );
  const p = previewModel(shop(), { delta: d });
  assert.equal(p.changes.get('loja.worker').kind, 'added');
  assert.deepEqual(p.changes.get('loja.web'), { kind: 'changed', fields: [{ field: 'technology', before: 'Next.js', after: 'Next.js 15' }] });
  assert.equal(p.changes.get('loja.db').kind, 'removed');
  assert.equal(p.changes.get('k8s').kind, 'retired');
  assert.equal(p.changes.has('cliente'), false);
  assert.equal(previewSummary(p), '+1 ~1 −2 · relações +0 ~0 −1, 3 decisão(ões) pendente(s)');
});

test('removed elements come back as ghosts under their parent, with the relationships that fall with them', () => {
  const p = previewModel(shop(), { delta: delta({}, { ops: [{ op: 'remove', id: 'loja.api' }] }) });
  assert.equal(find(p.raw, 'loja.api').parent, 'loja', 'ghost under its old parent');
  assert.equal(find(p.raw, 'loja.api.checkout').parent, 'loja.api', 'descendants come back too');
  assert.equal(p.changes.get('loja.api.checkout').kind, 'removed');
  assert.equal([...p.relChanges.values()].filter(c => c.kind === 'removed').length, 7);
  assert.deepEqual(validateModel(p.raw).errors, [], 'the preview model is valid');
  assert.ok(p.keep.has('loja.api') && p.keep.has('loja.api.checkout'));
});

test('a duplicate answered "same" is a change of the base element, never removed + added', () => {
  const d = delta({ elements: [{ id: 'gateway-pag', type: 'c4:softwareSystem', name: 'Gateway Pagamentos', description: 'Adquirente', external: true }] });
  const plan = planMerge(shop(), d, TODAY);
  plan.items.find(i => i.key === 'dup:gateway-pag').resolution = 'same';
  const p = previewModel(shop(), { plan });
  assert.equal(p.changes.has('gateway-pag'), false);
  assert.equal(p.changes.get('pagamentos').kind, 'changed');
  assert.ok([...p.changes.values()].every(c => c.kind !== 'removed'));
});

test('open questions are attached to what they are about; a possible duplicate shows on both sides', () => {
  const p = previewModel(shop(), { delta: delta({ elements: [{ id: 'gateway-pag', type: 'c4:softwareSystem', name: 'Gateway Pagamentos' }] }) });
  const [q] = p.pending.get('pagamentos');
  assert.equal(q.key, 'dup:gateway-pag');
  assert.equal(q.assumed, 'different');
  assert.match(q.question, /possível duplicata/);
  assert.equal(p.pending.get('gateway-pag')[0].key, 'dup:gateway-pag');
  assert.deepEqual(p.pending.get('gateway-pag')[0].options, ['same', 'different']);
});

test('a plan uses its answers; open ones take the plan default', () => {
  const plan = planMerge(shop(), delta({ elements: [{ id: 'loja.api', technology: 'Kotlin' }, { id: 'loja.web', technology: 'Remix' }] }), TODAY);
  plan.items.find(i => i.key === 'el:loja.api:technology').resolution = 'keep';
  const p = previewModel(shop(), { plan });
  assert.equal(find(p.raw, 'loja.api').technology, 'Spring');
  assert.equal(find(p.raw, 'loja.web').technology, 'Remix');
  assert.equal(p.pending.has('loja.api'), false);
  assert.equal(p.pending.get('loja.web')[0].assumed, 'take');
  assert.deepEqual(p.pending.get('loja.web')[0].options, ['keep', 'take', 'value:<x>']);
});

test('without ghosts, the preview of a fully answered plan is exactly what apply writes', () => {
  const d = delta({
    elements: [{ id: 'loja.api', technology: 'Kotlin' }, { id: 'loja.worker', type: 'c4:container', name: 'Worker', parent: 'loja' }],
    relationships: [{ from: 'loja.worker', to: 'loja.db' }],
  });
  const plan = planMerge(shop(), d, TODAY);
  for (const it of plan.items) if ('resolution' in it) it.resolution = 'take';
  const p = previewModel(shop(), { plan });
  const { changelog, ...applied } = applyPlan(shop(), plan, TODAY).raw;
  assert.equal(canonicalJson(p.raw), canonicalJson(applied));
});

test('a blocked plan cannot be previewed; inputs are never mutated; exactly one input is required', () => {
  const base = shop();
  assert.throws(() => previewModel(base, { delta: delta({ relationships: [{ from: 'loja.api', to: 'pagamentoz' }] }) }), /E_PREVIEW_BLOCKED/);
  const d = delta({ elements: [{ id: 'loja.worker', type: 'c4:container', name: 'Worker', parent: 'loja' }] }, { ops: [{ op: 'remove', id: 'loja.db' }] });
  const copy = structuredClone(d);
  previewModel(base, { delta: d });
  assert.deepEqual(base, shop());
  assert.deepEqual(d, copy);
  assert.throws(() => previewModel(base, {}), /E_PREVIEW_INPUT/);
  assert.throws(() => previewModel(base, { delta: d, plan: planMerge(base, d, TODAY) }), /E_PREVIEW_INPUT/);
});

test('a delta on a missing base previews everything as added', () => {
  const p = previewModel(null, { delta: delta({ elements: [{ id: 'sis', type: 'c4:softwareSystem', name: 'Sistema' }] }, { name: 'Nova' }) });
  assert.deepEqual([...p.changes], [['sis', { kind: 'added' }]]);
  assert.equal(previewSummary(p), '+1 ~0 −0');
});

test('the summary counts the documentation the delta would write', () => {
  const docs = { 'loja.api': 'velho', 'loja.web': 'igual' };
  const d = delta({}, { docs: [{ id: 'loja.api', text: 'novo' }, { id: 'loja.web', text: 'igual' }, { id: 'loja.db', text: 'texto' }] });
  assert.equal(previewSummary(previewModel(shop(), { delta: d, docs })), '+0 ~0 −0 doc 2, 1 decisão(ões) pendente(s)');
  const plan = planMerge(shop(), d, { ...TODAY, docs });
  for (const it of plan.items) if (it.class === 'conflict') it.resolution = 'keep';
  assert.equal(previewSummary(previewModel(shop(), { plan, docs })), '+0 ~0 −0 doc 1');
});

test('ghosts keep a top-level parent when the child is listed before it', () => {
  const base = asBase({ archlens: '1.0', name: 'X', model: {
    elements: [{ id: 'c', type: 'c4:container', name: 'C', parent: 'a' }, { id: 'a', type: 'c4:softwareSystem', name: 'A' }],
    relationships: [] } });
  const p = previewModel(base, { delta: delta({}, { ops: [{ op: 'remove', id: 'a' }] }) });
  const c = find(p.raw, 'c');
  assert.equal(c.parent, 'a');
  assert.deepEqual(validateModel(p.raw).errors, []);
});

test('views keep ghosts and retired-in-this-delta items visible, and are annotated', () => {
  const d = delta(
    { elements: [{ id: 'loja.worker', type: 'c4:container', name: 'Worker', parent: 'loja' }] },
    { ops: [{ op: 'remove', id: 'loja.db' }, { op: 'status', id: 'pagamentos', status: 'retired' }] },
  );
  const p = previewModel(shop(), { delta: d });
  const v = annotateView(resolveView(normalizeModel(p.raw), { key: 'c', notation: 'c4', level: 'container', scope: 'loja' }, { keep: p.keep }), p);
  const node = id => v.nodes.find(n => n.id === id);
  assert.equal(node('loja.worker').change, 'added');
  assert.equal(node('loja.db').change, 'removed');
  assert.equal(node('pagamentos').change, 'retired');
  assert.equal(node('loja.db').pending[0].key, 'op:0');
  assert.equal(node('loja.web').change, undefined);
  const toDb = v.edges.find(e => e.to === 'loja.db');
  assert.equal(toDb.change, 'removed');
});

test('removing one of two parallel relationships ghosts that one and leaves the survivor unchanged', () => {
  const base = shop();
  base.model.relationships.splice(1, 0, { from: 'loja.web', to: 'cliente', type: 'serving', description: 'Volta a comprar', technology: 'HTTPS' });
  const p = previewModel(base, { delta: delta({}, { ops: [{ op: 'remove', id: 'loja.web-serving-cliente' }] }) });
  const kinds = [...p.relChanges].map(([id, c]) => [id, c.kind]);
  assert.equal(kinds.length, 1, JSON.stringify(kinds));
  const [[ghostId, kind]] = kinds;
  assert.equal(kind, 'removed');
  const parallel = p.raw.model.relationships.filter(r => r.from === 'loja.web' && r.to === 'cliente');
  assert.deepEqual(parallel.map(r => r.description).sort(), ['Compra', 'Volta a comprar']);
  assert.equal(parallel.find(r => r.id === ghostId)?.description, 'Compra', 'the ghost is the removed relationship');
  assert.equal(p.pending.get(ghostId)?.[0].key, 'op:0', 'the open removal question sits on the ghost');
  assert.equal(p.pending.has('loja.web-serving-cliente') && ghostId !== 'loja.web-serving-cliente', false);
  const v = annotateView(resolveView(normalizeModel(p.raw), { key: 'c', notation: 'c4', level: 'container', scope: 'loja' }, { keep: p.keep }), p);
  const edges = v.edges.filter(e => e.relIds?.includes(ghostId));
  assert.ok(edges.length && edges.every(e => e.change === 'removed' || (e.relIds.length > 1 && e.change === 'changed')));
});

test('the question lands on each removed parallel', () => {
  const base = shop();
  for (const description of ['um', 'dois', 'três']) base.model.relationships.push({ from: 'pagamentos', to: 'cliente', type: 'serving', description });
  const p = previewModel(base, { delta: delta({}, { ops: ['', '#2'].map(s => ({ op: 'remove', id: `pagamentos-serving-cliente${s}` })) }) });
  const described = id => p.raw.model.relationships.find(r => r.id === id)?.description;
  const removed = [...p.relChanges].filter(([, c]) => c.kind === 'removed').map(([id]) => [described(id), p.pending.get(id)?.map(q => q.key)]);
  assert.deepEqual(removed, [['um', ['op:0']], ['dois', ['op:1']]]);
});

test('one relationship traded for two shows one removed and two added, for the delta and for the final plan', async () => {
  const base = shop();
  base.model.relationships.push({ from: 'pagamentos', to: 'cliente', type: 'serving', description: 'usa' });
  const d = delta({ relationships: ['lê', 'grava'].map(description => ({ from: 'pagamentos', to: 'cliente', type: 'archimate:serving', description })) },
    { ops: [{ op: 'remove', id: 'pagamentos-serving-cliente' }] });
  const kinds = p => Object.fromEntries([...p.relChanges].map(([id, c]) => [p.raw.model.relationships.find(r => r.id === id).description, c.kind]));
  const expected = { usa: 'removed', lê: 'added', grava: 'added' };
  assert.deepEqual(kinds(previewModel(base, { delta: d })), expected);
  const store = memoryBase(base);
  const { plan } = await planOf(store, d, TODAY);
  for (const it of plan.items) if ('resolution' in it) it.resolution = 'yes';
  const { plan: final } = await finalize(store, plan, TODAY);
  assert.equal(final.state, 'final');
  assert.deepEqual(kinds((await previewOf(store, { plan: final })).preview), expected);
});

test('views: base views stay resolvable in their base form; the delta views come in; dropped or trimmed ones are listed', () => {
  const base = shop();
  base.views.push({ key: 'foco', notation: 'c4', level: 'container', scope: 'loja', focus: ['loja.db', 'loja.web'] });
  const d = delta({}, { ops: [{ op: 'remove', id: 'loja.db' }, { op: 'remove', id: 'pagamentos' }],
    views: [{ key: 'nova', notation: 'c4', level: 'landscape' }, { key: 'suporte-venda', notation: 'archimate', viewpoint: 'layered', anchor: 'venda' }] });
  base.views.push({ key: 'pag', notation: 'c4', level: 'context', scope: 'pagamentos' });
  const p = previewModel(base, { delta: d });
  const view = k => p.views.find(v => v.key === k);
  assert.deepEqual(p.views.map(v => v.key), ['ctx', 'suporte-venda', 'foco', 'pag', 'nova']);
  assert.deepEqual(view('foco').focus, ['loja.db', 'loja.web'], 'base form: the ghost keeps it whole');
  assert.equal(view('pag').scope, 'pagamentos');
  assert.equal(view('suporte-venda').traverse, undefined, 'a view the delta changes shows as the delta leaves it');
  assert.deepEqual(p.droppedViews, ['foco', 'pag']);
  assert.deepEqual(p.raw.views.map(v => v.key), ['ctx', 'suporte-venda', 'foco', 'nova'], 'raw is still what apply writes');
  assert.deepEqual(p.raw.views.find(v => v.key === 'foco').focus, ['loja.web']);
  const m = normalizeModel(p.raw);
  const v = annotateView(resolveView(m, view('pag'), { keep: p.keep }), p);
  assert.equal(v.nodes.find(n => n.id === 'pagamentos').change, 'removed');
});

test('the summary counts relationship changes when there are any', () => {
  const d = delta({ relationships: [{ from: 'cliente', to: 'loja.web', type: 'uses', description: 'Compra online' }, { from: 'loja.web', to: 'loja.db' }] },
    { ops: [{ op: 'remove', id: 'loja.api.checkout-serving-loja.web' }] });
  assert.equal(previewSummary(previewModel(shop(), { delta: d })), '+0 ~0 −0 · relações +1 ~1 −1, 2 decisão(ões) pendente(s)');
});

test('a system retired in this delta keeps its insides visible in the preview', () => {
  const p = previewModel(shop(), { delta: delta({}, { ops: [{ op: 'status', id: 'loja', status: 'retired' }] }) });
  assert.ok(p.keep.has('loja.web') && p.keep.has('loja.api.checkout'));
  const v = resolveView(normalizeModel(p.raw), { key: 'c', notation: 'c4', level: 'container', scope: 'loja' }, { keep: p.keep });
  assert.ok(['loja.web', 'loja.api', 'loja.db'].every(id => v.nodes.some(n => n.id === id)));
});

test('without ghosts, the preview of a fully answered plan that removes an element is exactly what apply writes', () => {
  const base = shop();
  base.views.push({ key: 'foco', notation: 'c4', level: 'container', scope: 'loja', focus: ['loja.api', 'loja.web'] });
  const d = delta({ elements: [{ id: 'loja.web', technology: 'Remix' }] }, { ops: [{ op: 'remove', id: 'loja.api' }] });
  const plan = planMerge(base, d, TODAY);
  for (const it of plan.items) if ('resolution' in it) it.resolution = it.class === 'op' ? 'yes' : 'take';
  const p = previewModel(base, { plan });
  const ghost = (map, id) => map.get(id)?.kind === 'removed';
  const strip = list => list.filter(e => !ghost(p.changes, e.id));
  const raw = structuredClone(p.raw);
  raw.model.elements = strip(raw.model.elements);
  raw.model.relationships = raw.model.relationships.filter(r => !(r.id && ghost(p.relChanges, r.id)));
  const { changelog, ...applied } = applyPlan(base, plan, TODAY).raw;
  assert.ok([...p.changes.values()].some(c => c.kind === 'removed'));
  assert.equal(canonicalJson(raw), canonicalJson(applied));
});

test('preview lists a group change as a changed field', () => {
  const base = asBase(JSON.parse(readFileSync(new URL('./fixtures/platforms.json', import.meta.url))));
  const p = previewModel(base, { delta: { 'archlens-delta': '1.0', model: { elements: [{ id: 'kafka', group: 'plat-cred' }] } } });
  assert.ok(p.changes.get('kafka').fields.some(f => f.field === 'group' && f.before === 'plat-aut' && f.after === 'plat-cred'));
});

test('preview of removing a grouping shows its frame as removed, around its former members', () => {
  const base = asBase(JSON.parse(readFileSync(new URL('./fixtures/platforms.json', import.meta.url))));
  const p = previewModel(base, { delta: { 'archlens-delta': '1.0', ops: [{ op: 'remove', id: 'plat-cred' }] } });
  assert.equal(p.changes.get('plat-cred').kind, 'removed');
  assert.ok(p.changes.get('motor').fields.some(f => f.field === 'group' && f.before === 'plat-cred' && f.after === undefined));
  const v = annotateView(resolveView(normalizeModel(p.raw), { key: 'l', notation: 'c4', level: 'landscape', groups: { frames: true } }), p);
  assert.equal(v.groups.find(g => g.id === 'plat-cred')?.change, 'removed');
  assert.equal(v.nodes.find(n => n.id === 'motor').group, 'plat-cred');
});

test('diffModels agrees with previewModel on a fully answered plan', () => {
  const d = delta(
    { elements: [{ id: 'loja.worker', type: 'c4:container', name: 'Worker', parent: 'loja' }, { id: 'loja.web', type: 'c4:container', technology: 'Next.js 15' }] },
    { ops: [{ op: 'remove', id: 'loja.db' }] },
  );
  const open = planMerge(shop(), d, TODAY);
  const answers = new Map(open.items.filter(i => 'resolution' in i).map(i => [i.key, i.class === 'op' ? 'yes' : 'take']));
  const answered = planMerge(shop(), d, { ...TODAY, answers });
  const via = previewModel(shop(), { plan: answered });
  const merged = applyPlan(shop(), answered, TODAY).raw;
  const dm = diffModels(shop(), merged);
  assert.deepEqual([...dm.changes], [...via.changes]);
  assert.deepEqual([...dm.relChanges], [...via.relChanges]);
  assert.equal(dm.pending.size, 0);
});

test('a question about a saved view sits on that view only', () => {
  const p = previewModel(shop(), { delta: delta({}, { views: [{ key: 'ctx', notation: 'c4', level: 'context', scope: 'loja', title: 'Outro título' }] }) });
  const m = normalizeModel(p.raw);
  const at = key => annotateView(resolveView(m, p.views.find(v => v.key === key), { keep: p.keep }), p);
  assert.equal(at('ctx').pending?.length, 1);
  assert.equal(at('suporte-venda').pending, undefined);
});

// ---------- marks on the relationships the granularity lifts

const lifted = (rels, model, ops) => {
  const el = (id, kind, parent) => ({ id, name: id, type: 'application-component', c4: { kind }, ...(parent ? { parent } : {}) });
  const base = asBase({ name: 'l', views: [], model: { elements: [el('s', 'softwareSystem'), el('x', 'softwareSystem'), el('s.k', 'container', 's'), el('s.j', 'container', 's')], relationships: rels } });
  const p = previewModel(base, { delta: delta(model, ops ? { ops } : {}) });
  const v = annotateView(resolveView(normalizeModel(p.raw), { key: 'v', notation: 'archimate', viewpoint: 'application', granularity: 'system' }, { keep: p.keep }), p);
  return v.edges.map(e => [e.type, e.change, e.pending?.length ?? 0]);
};
const KX = { from: 's.k', to: 'x', type: 'realization' };
const JX = { from: 's.j', to: 'x', type: 'serving' };

test('a lifted relationship shows that it is removed (with its question) or added', () => {
  assert.deepEqual(lifted([KX], {}, [{ op: 'remove', id: 's.k-realization-x' }]), [['realization', 'removed', 1]]);
  assert.deepEqual(lifted([], { relationships: [{ ...JX, type: 'archimate:serving' }] }), [['serving', 'added', 0]]);
  assert.deepEqual(lifted([KX], {}), [['realization', undefined, 0]]);
});

test('a relationship on its way out does not hide the one that stays or comes in', () => {
  const swap = lifted([KX], { relationships: [{ ...JX, type: 'archimate:serving' }] }, [{ op: 'remove', id: 's.k-realization-x' }]);
  assert.deepEqual(swap, [['serving', 'changed', 1]]);
  const real = lifted([{ from: 's', to: 'x', type: 'realization' }, JX], {}, [{ op: 'remove', id: 's-realization-x' }]);
  assert.deepEqual(real, [['realization', 'removed', 1], ['serving', undefined, 0]]);
});
