import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planMerge, applyPlan, previewMerge, relationshipIds, canonicalJson, validResolution, openQuestions } from '../scripts/lib/merge.mjs';
import { docHash } from '../scripts/lib/node-doc.mjs';
import { normalizeModel } from '../scripts/lib/model.mjs';
import { validateModel } from '../scripts/lib/validate.mjs';
import { formatPlanReport } from '../scripts/lib/merge-report.mjs';
import { asBase } from './helpers.mjs';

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
const answer = (plan, map) => { for (const it of plan.items) if (it.key in map) it.resolution = map[it.key]; return plan; };
const TODAY = { today: '2026-10-01' };

test('element matched by id: fills empty fields and adds the source without asking', () => {
  const plan = planMerge(shop(), delta({ elements: [{ id: 'loja.api', type: 'c4:container', description: 'Pedidos e checkout', tags: ['core'] }] }), TODAY);
  assert.deepEqual(plan.summary, { enrich: 1 });
  assert.equal(plan.blocked, false);
  const { raw, entry } = applyPlan(shop(), plan, TODAY);
  const api = find(raw, 'loja.api');
  assert.equal(api.description, 'Pedidos e checkout');
  assert.deepEqual(api.tags, ['core']);
  assert.deepEqual(api.sources, [SRC]);
  assert.deepEqual(entry.changed, ['loja.api']);
  assert.equal(entry.id, '2026-10-01-01');
  assert.equal(raw.changelog.length, 1);
});

test('a different filled value is a conflict answered with keep, take or value', () => {
  const plan = planMerge(shop(), delta({ elements: [{ id: 'loja.api', technology: 'Kotlin' }] }), TODAY);
  const c = plan.items.find(i => i.class === 'conflict');
  assert.deepEqual([c.key, c.field, c.base, c.delta, c.resolution], ['el:loja.api:technology', 'technology', 'Spring', 'Kotlin', null]);
  assert.throws(() => applyPlan(shop(), plan, TODAY), /E_PLAN_PENDING/);
  const run = res => find(applyPlan(shop(), answer(structuredClone(plan), { 'el:loja.api:technology': res }), TODAY).raw, 'loja.api').technology;
  assert.equal(run('keep'), 'Spring');
  assert.equal(run('take'), 'Kotlin');
  assert.equal(run('value:Kotlin / Spring Boot'), 'Kotlin / Spring Boot');
  const taken = applyPlan(shop(), answer(structuredClone(plan), { 'el:loja.api:technology': 'take' }), TODAY);
  assert.match(taken.entry.decisions[0], /conflito loja\.api\.technology: take "Kotlin"/);
  assert.throws(() => applyPlan(shop(), answer(structuredClone(plan), { 'el:loja.api:technology': 'talvez' }), TODAY), /E_PLAN_RESOLUTION/);
});

test('a new element is inserted with its parent', () => {
  const plan = planMerge(shop(), delta({ elements: [{ id: 'loja.worker', type: 'c4:container', name: 'Worker', parent: 'loja', technology: 'Node.js' }] }), TODAY);
  assert.deepEqual(plan.summary, { new: 1 });
  const { raw, entry } = applyPlan(shop(), plan, TODAY);
  const worker = find(raw, 'loja.worker');
  assert.ok(worker);
  assert.equal(worker.parent, 'loja');
  assert.deepEqual(worker.sources, [SRC]);
  assert.deepEqual(entry.added, ['loja.worker']);
});

test('elements match by alias in both directions and references are rewritten to the canonical id', () => {
  const base = shop();
  find(base, 'loja.api').aliases = ['orders-service'];
  const d = delta({ elements: [
    { id: 'orders-worker', type: 'c4:component', name: 'Consumidor', parent: 'orders-service' }, // child listed before its parent
    { id: 'orders-service', type: 'c4:container', description: 'Pedidos' },                    // delta id = base alias
    { id: 'gw', type: 'c4:softwareSystem', aliases: ['pagamentos'] },                          // delta alias = base id
  ] });
  const plan = planMerge(base, d, TODAY);
  assert.equal(plan.blocked, false, JSON.stringify(plan.errors));
  const { raw } = applyPlan(base, plan, TODAY);
  assert.equal(find(raw, 'orders-worker').parent, 'loja.api');
  assert.equal(find(raw, 'loja.api').description, 'Pedidos');
  assert.equal(find(raw, 'orders-service'), undefined);
  assert.equal(find(raw, 'gw'), undefined);
});

test('a similar name of the same type is only a possible duplicate', () => {
  const d = delta({ elements: [{ id: 'gateway-pag', type: 'c4:softwareSystem', name: 'Gateway Pagamentos', description: 'Adquirente', external: true }] });
  const plan = planMerge(shop(), d, TODAY);
  const dup = plan.items.find(i => i.class === 'possible-duplicate');
  assert.equal(dup.key, 'dup:gateway-pag');
  assert.equal(dup.candidate, 'pagamentos');
  assert.ok(dup.score >= 0.75);
  assert.equal(plan.summary.new, 1, 'simulated as different');
  const same = applyPlan(shop(), answer(structuredClone(plan), { 'dup:gateway-pag': 'same', 'el:gateway-pag:name': 'keep' }), TODAY);
  const pag = find(same.raw, 'pagamentos');
  assert.deepEqual(pag.aliases, ['Gateway Pagamentos', 'gateway-pag'], 'kept delta name and delta id become aliases');
  assert.equal(pag.description, 'Adquirente');
  assert.equal(find(same.raw, 'gateway-pag'), undefined);
  const diff = applyPlan(shop(), answer(structuredClone(plan), { 'dup:gateway-pag': 'different' }), TODAY);
  assert.ok(find(diff.raw, 'gateway-pag'));
});

test('an element the same delta removes is never offered as a possible duplicate; relationships move to the new one', () => {
  const d = delta({ elements: [{ id: 'gateway-pag', type: 'c4:softwareSystem', name: 'Gateway Pagamentos', external: true }],
    relationships: [{ from: 'loja.api', to: 'gateway-pag', type: 'uses', description: 'cobra' }] },
  { ops: [{ op: 'remove', id: 'pagamentos', reason: 'substituído por gateway-pag' }] });
  const plan = planMerge(shop(), d, TODAY);
  assert.ok(!plan.items.some(i => i.class === 'possible-duplicate'), 'no duplicate question against what is removed');
  const { raw } = applyPlan(shop(), answer(plan, { 'op:0': 'yes' }), TODAY);
  assert.equal(find(raw, 'pagamentos'), undefined);
  assert.ok(find(raw, 'gateway-pag'));
  assert.ok(raw.model.relationships.some(r => r.from === 'gateway-pag' && r.to === 'loja.api' && r.type === 'serving'), 'the new relationship survives the cascade');
  assert.ok(!raw.model.relationships.some(r => r.from === 'pagamentos' || r.to === 'pagamentos'));
});

test('fields that differ from a possible duplicate become conditional conflicts', () => {
  const plan = planMerge(shop(), delta({ elements: [{ id: 'gateway-pag', type: 'c4:softwareSystem', name: 'Gateway Pagamentos', external: false }] }), TODAY);
  const cond = plan.items.find(i => i.class === 'conflict' && i.field === 'external');
  assert.deepEqual([cond.key, cond.when, cond.resolution], ['el:gateway-pag:external', 'dup:gateway-pag=same', null]);
  assert.equal(plan.summary.conflict, undefined, 'conditional items are not counted');
  assert.doesNotThrow(() => applyPlan(shop(), answer(structuredClone(plan), { 'dup:gateway-pag': 'different' }), TODAY));
  assert.throws(() => applyPlan(shop(), answer(structuredClone(plan), { 'dup:gateway-pag': 'same' }), TODAY), /E_PLAN_PENDING/);
});

test('touching an element migrates its legacy source string into sources', () => {
  const base = shop();
  find(base, 'loja.web').source = 'a vitrine é em Next.js';
  const { raw } = applyPlan(base, planMerge(base, delta({ elements: [{ id: 'loja.web', type: 'c4:container' }] }), TODAY), TODAY);
  const web = find(raw, 'loja.web');
  assert.equal(web.source, undefined);
  assert.deepEqual(web.sources, [{ kind: 'prompt', excerpt: 'a vitrine é em Next.js' }, SRC]);
});

test('applying the same delta twice changes nothing the second time', () => {
  const d = delta({ elements: [{ id: 'loja.worker', type: 'c4:container', name: 'Worker', parent: 'loja' }] });
  const first = applyPlan(shop(), planMerge(shop(), d, TODAY), TODAY);
  const plan2 = planMerge(first.raw, d, TODAY);
  assert.deepEqual(plan2.summary, { unchanged: 1 });
  const second = applyPlan(first.raw, plan2, TODAY);
  assert.equal(second.entry, null);
  assert.equal(second.raw.changelog.length, 1);
});

test('a plan is refused when the base changed after it was made, including re-applying it', () => {
  const plan = planMerge(shop(), delta({ elements: [{ id: 'loja.worker', type: 'c4:container', name: 'Worker', parent: 'loja' }] }), TODAY);
  const { raw } = applyPlan(shop(), plan, TODAY);
  assert.throws(() => applyPlan(raw, plan, TODAY), /E_PLAN_STALE/);
});

test('changelog ids are sequential within a day', () => {
  const a = applyPlan(shop(), planMerge(shop(), delta({ elements: [{ id: 'loja.a', type: 'c4:container', name: 'Alfa', parent: 'loja' }] }), TODAY), TODAY);
  const b = applyPlan(a.raw, planMerge(a.raw, delta({ elements: [{ id: 'loja.b', type: 'c4:container', name: 'Beta', parent: 'loja' }] }), TODAY), TODAY);
  assert.deepEqual(b.raw.changelog.map(e => e.id), ['2026-10-01-01', '2026-10-01-02']);
});

test('a missing base is created from the first delta', () => {
  const d = delta({ elements: [{ id: 'sis', type: 'c4:softwareSystem', name: 'Sistema' }] }, { name: 'Nova base', description: 'Criada do zero' });
  const plan = planMerge(null, d, TODAY);
  assert.equal(plan.baseHash, 'none');
  const { raw, entry } = applyPlan(null, plan, TODAY);
  assert.equal(raw.name, 'Nova base');
  assert.equal(raw.description, 'Criada do zero');
  assert.deepEqual(entry.added, ['sis']);
});

test('a delta that breaks validation blocks the plan, and apply writes nothing', () => {
  const plan = planMerge(shop(), delta({ elements: [{ id: 'x', type: 'c4:banana' }] }), TODAY);
  assert.equal(plan.blocked, true);
  assert.ok(plan.errors.some(e => e.code === 'E_UNKNOWN_TYPE'));
  assert.throws(() => applyPlan(shop(), plan, TODAY), /E_MERGE_INVALID/);
});

test('files that are not deltas or plans are refused', () => {
  assert.throws(() => planMerge(shop(), { model: {} }, TODAY), /E_DELTA_SCHEMA/);
  assert.throws(() => applyPlan(shop(), { items: [] }, TODAY), /E_PLAN_SCHEMA/);
});

test('plan and apply agree: a simulated take cannot create a fuzzy match apply never saw', () => {
  const d = delta({ elements: [
    { id: 'pagamentos', name: 'Adquirente XYZ' },
    { id: 'gateway-pag', type: 'c4:softwareSystem', name: 'Gateway Pagamentos' },
  ] });
  const plan = planMerge(shop(), d, TODAY);
  const dups = plan.items.filter(i => i.class === 'possible-duplicate');
  for (const res of ['keep', 'take']) {
    const p = answer(structuredClone(plan), { 'el:pagamentos:name': res });
    if (dups.length) answer(p, { 'dup:gateway-pag': 'different' });
    assert.doesNotThrow(() => applyPlan(shop(), p, TODAY), res);
  }
  const p2 = answer(structuredClone(plan), { 'el:pagamentos:name': 'keep', 'dup:gateway-pag': 'different' });
  const gone = structuredClone(p2);
  gone.items = gone.items.filter(i => i.key !== 'el:pagamentos:name');
  assert.throws(() => applyPlan(shop(), gone, TODAY), /E_PLAN_REPLAN/);
});

test('planning and applying never mutate the delta or leak simulated values over a keep', () => {
  const d = delta({ elements: [
    { id: 'loja.a', type: 'c4:container', parent: 'loja', properties: { x: 1 } },
    { id: 'b', aliases: ['loja.a'], properties: { x: 2 } },
  ] });
  const before = structuredClone(d);
  const plan = planMerge(shop(), d, TODAY);
  assert.deepEqual(d, before);
  assert.deepEqual(plan.delta.model.elements[0].properties, { x: 1 });
  const { raw } = applyPlan(shop(), answer(structuredClone(plan), { 'el:b:properties.x': 'keep' }), TODAY);
  assert.equal(find(raw, 'loja.a').properties.x, 1);
  assert.deepEqual(plan.delta, before);
});

test('moving an element under its own descendant is a blocking error, not a silent delete', () => {
  const base = shop();
  base.model.elements.push(...asBase({ archlens: '1.0', model: { elements: [{ id: 'x', type: 'c4:softwareSystem', name: 'X', children: [{ id: 'x.y', type: 'c4:container', name: 'Y' }] }], relationships: [] } }).model.elements);
  const snapshot = structuredClone(base);
  const plan = planMerge(base, delta({ elements: [{ id: 'x', parent: 'x.y' }] }), TODAY);
  assert.equal(plan.blocked, true);
  assert.ok(plan.errors.some(e => e.code === 'E_PARENT_CYCLE'));
  assert.throws(() => applyPlan(base, plan, TODAY), /E_MERGE_INVALID/);
  assert.deepEqual(base, snapshot);
});

test('uses in the delta matches the equivalent serving already in the base', () => {
  const plan = planMerge(shop(), delta({ relationships: [{ from: 'loja.api', to: 'k8s', type: 'uses', technology: 'containerd' }] }), TODAY);
  assert.deepEqual(plan.summary, { enrich: 1 });
  const { raw } = applyPlan(shop(), plan, TODAY);
  assert.equal(raw.model.relationships.length, shop().model.relationships.length);
  assert.equal(raw.model.relationships.find(r => r.from === 'k8s' && r.to === 'loja.api').technology, 'containerd');
});

test('relationship fields that differ are conflicts; new ones get a stable id and the source', () => {
  const plan = planMerge(shop(), delta({ relationships: [
    { from: 'cliente', to: 'loja.web', description: 'Navega e compra' },
    { from: 'loja.api.checkout', to: 'loja.api.catalogo', description: 'Consulta preço' },
  ] }), TODAY);
  const c = plan.items.find(i => i.class === 'conflict');
  assert.deepEqual([c.key, c.base, c.delta], ['rel:0:description', 'Compra', 'Navega e compra']);
  const { raw } = applyPlan(shop(), answer(plan, { 'rel:0:description': 'keep' }), TODAY);
  const added = raw.model.relationships.at(-1);
  assert.equal(added.id, 'loja.api.catalogo-serving-loja.api.checkout');
  assert.deepEqual(added.sources, [SRC]);
});

test('relationships may point at elements by alias', () => {
  const base = shop();
  find(base, 'loja.api').aliases = ['orders-service'];
  const { raw } = applyPlan(base, planMerge(base, delta({ relationships: [{ from: 'orders-service', to: 'pagamentos', description: 'Estorna' }] }), TODAY), TODAY);
  const rel = raw.model.relationships.at(-1);
  assert.deepEqual([rel.from, rel.type, rel.to], ['pagamentos', 'serving', 'loja.api'], 'stored as serving, the alias rewritten');
});

test('a relationship to an unknown element blocks the plan (typo protection)', () => {
  const plan = planMerge(shop(), delta({ relationships: [{ from: 'loja.api', to: 'pagamentoz' }] }), TODAY);
  assert.equal(plan.blocked, true);
  assert.ok(plan.errors.some(e => e.code === 'E_UNKNOWN_REF'));
  assert.throws(() => applyPlan(shop(), plan, TODAY), /E_MERGE_INVALID/);
});

test('new relationships do not share nested objects with the delta', () => {
  const d = delta({ relationships: [{ from: 'loja.api', to: 'pagamentos', tags: ['x'], properties: { a: '1' } }] });
  const { raw } = applyPlan(shop(), planMerge(shop(), d, TODAY), TODAY);
  const added = raw.model.relationships.at(-1);
  added.tags.push('y'); added.properties.b = '2';
  assert.deepEqual(d.model.relationships[0].tags, ['x']);
  assert.deepEqual(d.model.relationships[0].properties, { a: '1' });
});

test('views: new keys are added with references rewritten; a changed spec is a keep/take conflict', () => {
  const base = shop();
  find(base, 'loja.api').aliases = ['orders-service'];
  const d = delta({}, {
    views: [
      { key: 'comp', notation: 'c4', level: 'component', scope: 'orders-service' },
      { key: 'ctx', notation: 'c4', level: 'context', scope: 'loja', title: 'Contexto' },
    ],
    assumptions: ['O ERP é SaaS'],
  });
  const plan = planMerge(base, d, TODAY);
  const c = plan.items.find(i => i.kind === 'view' && i.class === 'conflict');
  assert.equal(c.key, 'view:ctx');
  assert.throws(() => applyPlan(base, answer(structuredClone(plan), { 'view:ctx': 'value:x' }), TODAY), /E_PLAN_RESOLUTION/);
  const { raw } = applyPlan(base, answer(plan, { 'view:ctx': 'take' }), TODAY);
  assert.equal(raw.views.find(v => v.key === 'comp').scope, 'loja.api');
  assert.equal(raw.views.find(v => v.key === 'ctx').title, 'Contexto');
  assert.deepEqual(raw.assumptions, ['O ERP é SaaS']);
  const again = planMerge(raw, d, TODAY);
  assert.deepEqual(again.summary, { unchanged: 2 });
});

test('assumptions: duplicates inside the delta are appended once', () => {
  const { raw } = applyPlan(shop(), planMerge(shop(), delta({}, { assumptions: ['A', 'A'] }), TODAY), TODAY);
  assert.deepEqual(raw.assumptions, ['A']);
});

test('rename keeps the old name as an alias; alias op adds names', () => {
  const d = delta({}, { ops: [{ op: 'rename', id: 'loja.api', name: 'Orders API' }, { op: 'alias', id: 'loja.api', add: ['orders-service'] }] });
  const { raw } = applyPlan(shop(), planMerge(shop(), d, TODAY), TODAY);
  const api = find(raw, 'loja.api');
  assert.equal(api.name, 'Orders API');
  assert.deepEqual(api.aliases, ['API', 'orders-service']);
});

test('status changes are applied; retiring needs confirmation', () => {
  const plan = planMerge(shop(), delta({}, { ops: [
    { op: 'status', id: 'pagamentos', status: 'deprecated', reason: 'troca de adquirente' },
    { op: 'status', id: 'k8s', status: 'retired', reason: 'migrado para ECS' },
  ] }), TODAY);
  assert.equal(plan.items.find(i => i.key === 'op:0').resolution, undefined);
  assert.equal(plan.items.find(i => i.key === 'op:1').resolution, null);
  const { raw, entry } = applyPlan(shop(), answer(plan, { 'op:1': 'no' }), TODAY);
  assert.equal(find(raw, 'pagamentos').status, 'deprecated');
  assert.equal(find(raw, 'pagamentos').statusReason, 'troca de adquirente');
  assert.equal(find(raw, 'k8s').status, undefined);
  assert.deepEqual(entry.status, { pagamentos: 'deprecated' });
});

test('remove cascades to children and relationships, and needs confirmation', () => {
  const plan = planMerge(shop(), delta({}, { ops: [{ op: 'remove', id: 'loja.api' }] }), TODAY);
  const it = plan.items.find(i => i.key === 'op:0');
  assert.deepEqual([...it.cascade.elements].sort(), ['loja.api', 'loja.api.catalogo', 'loja.api.checkout']);
  assert.equal(it.cascade.relationships.length, 7);
  const { raw, entry } = applyPlan(shop(), answer(plan, { 'op:0': 'yes' }), TODAY);
  assert.equal(find(raw, 'loja.api'), undefined);
  assert.ok(!raw.model.relationships.some(r => [r.from, r.to].some(x => x.startsWith('loja.api'))));
  assert.deepEqual([...entry.removed].sort(), ['loja.api', 'loja.api.catalogo', 'loja.api.checkout']);
});

test('remove trims view lists and drops views scoped on what is removed', () => {
  const base = shop();
  base.views.push({ key: 'f', notation: 'c4', level: 'container', scope: 'loja', focus: ['loja.db', 'loja.web'] });
  const plan = planMerge(base, delta({}, { ops: [{ op: 'remove', id: 'loja.db' }] }), TODAY);
  assert.deepEqual(plan.items[0].cascade.views, [{ key: 'f', action: 'trim' }]);
  const { raw } = applyPlan(base, answer(plan, { 'op:0': 'yes' }), TODAY);
  assert.deepEqual(raw.views.find(v => v.key === 'f').focus, ['loja.web']);
  const gone = planMerge(shop(), delta({}, { ops: [{ op: 'remove', id: 'loja' }] }), TODAY);
  assert.deepEqual(gone.items[0].cascade.views, [{ key: 'ctx', action: 'remove' }]);
});

test('remove also works on a relationship id', () => {
  const plan = planMerge(shop(), delta({}, { ops: [{ op: 'remove', id: 'k8s-serving-loja.api' }] }), TODAY);
  const { raw } = applyPlan(shop(), answer(plan, { 'op:0': 'yes' }), TODAY);
  assert.ok(!raw.model.relationships.some(r => r.from === 'k8s'));
});

test('an op on an unknown id or with an invalid status blocks the plan', () => {
  const plan = planMerge(shop(), delta({}, { ops: [
    { op: 'status', id: 'nada', status: 'deprecated' },
    { op: 'status', id: 'k8s', status: 'morto' },
    { op: 'explode', id: 'k8s' },
  ] }), TODAY);
  assert.equal(plan.blocked, true);
  assert.deepEqual(plan.errors.map(e => e.code), ['E_UNKNOWN_REF', 'E_STATUS', 'E_OP']);
});

// --- possible duplicate answered "same": re-plan with earlier answers (plan and apply must agree) ---
const agendaBase = () => {
  const base = shop();
  const extra = asBase({ archlens: '1.0', model: { elements: [{ id: 'sys', type: 'c4:softwareSystem', name: 'Agenda', children: [
    { id: 'sys.agenda', type: 'c4:container', name: 'API de Agendamento', technology: 'Node.js' },
    { id: 'sys.db', type: 'c4:container', name: 'Banco de agendas', technology: 'PostgreSQL', tags: ['database'] },
  ] }], relationships: [{ from: 'sys.agenda', to: 'sys.db', type: 'uses', description: 'Lê e grava agendas' }] } }).model;
  base.model.elements.push(...extra.elements);
  base.model.relationships.push(...extra.relationships);
  return base;
};
const answersOf = plan => Object.fromEntries(plan.items.filter(i => i.resolution != null).map(i => [i.key, i.resolution]));

test('duplicate answered same: re-planning with the answers asks the questions apply will meet (relationship)', () => {
  const d = delta({
    elements: [{ id: 'api-agenda', type: 'c4:container', name: 'API Agendamento', parent: 'sys' }],
    relationships: [{ from: 'api-agenda', to: 'sys.db', type: 'uses', description: 'grava' }],
  });
  const plan = planMerge(agendaBase(), d, TODAY);
  assert.equal(plan.items.find(i => i.key === 'dup:api-agenda')?.candidate, 'sys.agenda');
  answer(plan, { 'dup:api-agenda': 'same', 'el:api-agenda:name': 'keep' });
  assert.throws(() => applyPlan(agendaBase(), plan, TODAY), e => e.code === 'E_PLAN_REPLAN' && /--answers/.test(e.message));
  const plan2 = planMerge(agendaBase(), d, { ...TODAY, answers: answersOf(plan) });
  assert.equal(plan2.items.find(i => i.key === 'dup:api-agenda').resolution, 'same', 'earlier answer pre-filled');
  const rel = plan2.items.find(i => i.key === 'rel:0:description');
  assert.ok(rel, 'the relationship conflict against the base element is now asked');
  assert.equal(rel.resolution, null);
  assert.ok(!plan2.items.some(i => i.class === 'new' && i.kind === 'relationship'));
  const { raw } = applyPlan(agendaBase(), answer(plan2, { 'rel:0:description': 'take' }), TODAY);
  assert.equal(find(raw, 'api-agenda'), undefined);
  const rels = raw.model.relationships.filter(r => r.from === 'sys.db' && r.to === 'sys.agenda');
  assert.equal(rels.length, 1);
  assert.equal(rels[0].description, 'grava');
  assert.equal(raw.model.relationships.length, agendaBase().model.relationships.length);
});

test('duplicate answered same: a new child of the duplicate is nested under the base element', () => {
  const d = delta({ elements: [
    { id: 'api-agenda', type: 'c4:container', name: 'API Agendamento', parent: 'sys' },
    { id: 'api-agenda.slots', type: 'c4:component', name: 'Slots', parent: 'api-agenda' },
  ] });
  const plan = planMerge(agendaBase(), d, TODAY);
  assert.equal(plan.items.find(i => i.key === 'el:api-agenda.slots').parent, 'api-agenda', 'simulated as different');
  answer(plan, { 'dup:api-agenda': 'same', 'el:api-agenda:name': 'keep' });
  const plan2 = planMerge(agendaBase(), d, { ...TODAY, answers: new Map(Object.entries(answersOf(plan))) });
  assert.equal(plan2.items.filter(i => i.resolution === null).length, 0, JSON.stringify(plan2.items));
  assert.equal(plan2.items.find(i => i.key === 'el:api-agenda.slots').parent, 'sys.agenda', 'planned against the base element');
  assert.ok(!plan2.items.some(i => i.key === 'el:api-agenda' && i.class === 'new'));
  const { raw } = applyPlan(agendaBase(), plan2, TODAY);
  assert.equal(find(raw, 'api-agenda.slots').parent, 'sys.agenda');
  assert.equal(find(raw, 'api-agenda'), undefined);
});

test('earlier answers that are invalid for their question are ignored when re-planning', () => {
  const d = delta({ elements: [{ id: 'api-agenda', type: 'c4:container', name: 'API Agendamento', parent: 'sys' }] });
  const plan = planMerge(agendaBase(), d, { ...TODAY, answers: { 'dup:api-agenda': 'talvez' } });
  assert.equal(plan.items.find(i => i.key === 'dup:api-agenda').resolution, null);
});

// --- parallel id-less relationships get the same ids normalizeModel gives them ---
const parallelBase = () => {
  const base = shop();
  base.model.relationships.push(
    { from: 'pagamentos', to: 'cliente', type: 'serving', description: 'lê' },
    { from: 'pagamentos', to: 'cliente', type: 'serving', description: 'grava' },
  );
  return base;
};

test('remove on the second of two parallel relationships uses the #2 id and removes only it', () => {
  const plan = planMerge(parallelBase(), delta({}, { ops: [{ op: 'remove', id: 'pagamentos-serving-cliente#2' }] }), TODAY);
  assert.equal(plan.blocked, false, JSON.stringify(plan.errors));
  assert.deepEqual(plan.items[0].cascade.relationships, ['pagamentos-serving-cliente#2']);
  const { raw } = applyPlan(parallelBase(), answer(plan, { 'op:0': 'yes' }), TODAY);
  const left = raw.model.relationships.filter(r => r.from === 'pagamentos' && r.to === 'cliente');
  assert.deepEqual(left.map(r => r.description), ['lê']);
});

test('remove on the first of two parallel relationships keeps the other one', () => {
  const plan = planMerge(parallelBase(), delta({}, { ops: [{ op: 'remove', id: 'pagamentos-serving-cliente' }] }), TODAY);
  assert.deepEqual(plan.items[0].cascade.relationships, ['pagamentos-serving-cliente']);
  const { raw } = applyPlan(parallelBase(), answer(plan, { 'op:0': 'yes' }), TODAY);
  const left = raw.model.relationships.filter(r => r.from === 'pagamentos' && r.to === 'cliente');
  assert.deepEqual(left.map(r => r.description), ['grava']);
});

const threeParallels = () => {
  const base = shop();
  for (const description of ['um', 'dois', 'três']) base.model.relationships.push({ from: 'pagamentos', to: 'cliente', type: 'serving', description });
  return base;
};
const parallelsOf = raw => raw.model.relationships.filter(r => r.from === 'pagamentos' && r.to === 'cliente');
const PARALLEL = 'pagamentos-serving-cliente';

for (const [ops, left] of [
  [['', '#2'], ['três']], [['#2', ''], ['três']], [['#2', '#3'], ['um']], [['#3', ''], ['dois']],
]) {
  test(`removing parallels ${ops.map(o => o || '#1').join(' and ')} keeps the one not asked for`, () => {
    const d = delta({}, { ops: ops.map(s => ({ op: 'remove', id: `${PARALLEL}${s}` })) });
    const plan = planMerge(threeParallels(), d, TODAY);
    assert.equal(plan.blocked, false, JSON.stringify(plan.errors));
    const { raw } = applyPlan(threeParallels(), answer(plan, { 'op:0': 'yes', 'op:1': 'yes' }), TODAY);
    assert.deepEqual(parallelsOf(raw).map(r => r.description), left);
    assert.ok(parallelsOf(raw).every(r => r.id === undefined), 'the base gains no ids');
  });
}

test('removing the same relationship twice is an unknown reference', () => {
  const plan = planMerge(threeParallels(), delta({}, { ops: [{ op: 'remove', id: PARALLEL }, { op: 'remove', id: PARALLEL }] }), TODAY);
  assert.deepEqual(plan.errors.map(e => [e.code, e.path]), [['E_UNKNOWN_REF', 'ops[1]']]);
});

test('removing a parallel that already fell with its element is an unknown reference', () => {
  const plan = planMerge(threeParallels(), delta({}, { ops: [{ op: 'remove', id: 'pagamentos' }, { op: 'remove', id: `${PARALLEL}#2` }] }), TODAY);
  assert.deepEqual(plan.errors.map(e => [e.code, e.path]), [['E_UNKNOWN_REF', 'ops[1]']]);
});

const oneRelationship = fields => {
  const base = shop();
  base.model.relationships.push({ from: 'pagamentos', to: 'cliente', type: 'serving', ...fields });
  return base;
};
const splitInTwo = () => delta({ relationships: ['lê', 'grava'].map(description => ({ from: 'pagamentos', to: 'cliente', type: 'archimate:serving', description })) },
  { ops: [{ op: 'remove', id: PARALLEL }] });

for (const [name, fields] of [['with a description', { description: 'usa' }], ['without a description', {}]]) {
  for (const [res, left] of [['yes', ['lê', 'grava']], ['no', [fields.description, 'lê', 'grava']]]) {
    test(`one relationship ${name} becomes two in one delta (removal: ${res})`, () => {
      const plan = planMerge(oneRelationship(fields), splitInTwo(), TODAY);
      assert.deepEqual(plan.items.filter(i => 'resolution' in i).map(i => i.key), ['op:0'], 'only the removal is asked');
      const { raw } = applyPlan(oneRelationship(fields), answer(plan, { 'op:0': res }), TODAY);
      assert.deepEqual(parallelsOf(raw).map(r => r.description), left);
    });
  }
}

test('trading one relationship for two leaves an unrelated parallel alone', () => {
  const base = () => { const b = oneRelationship({ description: 'usa' }); b.model.relationships.push({ from: 'pagamentos', to: 'cliente', type: 'serving', description: 'outra' }); return b; };
  const plan = planMerge(base(), splitInTwo(), TODAY);
  assert.deepEqual(plan.items.filter(i => 'resolution' in i).map(i => i.key), ['op:0']);
  const { raw } = applyPlan(base(), answer(plan, { 'op:0': 'yes' }), TODAY);
  assert.deepEqual(parallelsOf(raw).map(r => r.description), ['outra', 'lê', 'grava']);
});

test('a delta that repeats a bare parallel while removing another does not duplicate it', () => {
  const base = () => { const b = oneRelationship({ description: 'usa' }); b.model.relationships.push({ from: 'pagamentos', to: 'cliente', type: 'serving' }); return b; };
  const plan = planMerge(base(), delta({ relationships: [{ from: 'pagamentos', to: 'cliente', type: 'archimate:serving' }] }, { ops: [{ op: 'remove', id: PARALLEL }] }), TODAY);
  const { raw } = applyPlan(base(), answer(plan, { 'op:0': 'yes' }), TODAY);
  assert.deepEqual(parallelsOf(raw).map(r => r.description), [undefined]);
});

test('an explicit id in the delta still matches a relationship being removed', () => {
  const base = oneRelationship({ id: 'rel-x', description: 'usa' });
  const plan = planMerge(base, delta({ relationships: [{ id: 'rel-x', from: 'pagamentos', to: 'cliente', type: 'archimate:serving', description: 'lê' }] }, { ops: [{ op: 'remove', id: 'rel-x' }] }), TODAY);
  assert.equal(plan.items.find(i => i.key === 'rel:0').target, 'rel-x');
});

test('removing an element lists and removes each parallel relationship once', () => {
  const plan = planMerge(parallelBase(), delta({}, { ops: [{ op: 'remove', id: 'pagamentos' }] }), TODAY);
  const rels = plan.items[0].cascade.relationships;
  assert.ok(rels.includes('pagamentos-serving-cliente') && rels.includes('pagamentos-serving-cliente#2'), rels.join());
  const { raw } = applyPlan(parallelBase(), answer(plan, { 'op:0': 'yes' }), TODAY);
  assert.ok(!raw.model.relationships.some(r => r.from === 'pagamentos' || r.to === 'pagamentos'));
  assert.equal(raw.model.relationships.length, parallelBase().model.relationships.length - rels.length);
});

test('a delta view with a non-list status blocks the plan', () => {
  const plan = planMerge(shop(), delta({}, { views: [{ key: 'tobe', notation: 'c4', level: 'landscape', status: 'planned' }] }), TODAY);
  assert.equal(plan.blocked, true);
  assert.ok(plan.errors.some(e => e.code === 'E_VIEW_STATUS'));
});

test('a delta view with a malformed where blocks the plan', () => {
  const plan = planMerge(shop(), delta({}, { views: [{ key: 'squad', notation: 'c4', level: 'landscape', where: 'squad' }] }), TODAY);
  assert.equal(plan.blocked, true);
  assert.ok(plan.errors.some(e => e.code === 'E_VIEW_WHERE'));
});

test('a delta element with non-list aliases blocks the plan instead of matching letters', () => {
  const plan = planMerge(shop(), delta({ elements: [{ id: 'novo', type: 'c4:softwareSystem', name: 'Novo', aliases: 'loja' }] }), TODAY);
  assert.equal(plan.blocked, true);
  assert.ok(plan.errors.some(e => e.code === 'E_SCHEMA'));
});

// --- names the user kept become aliases, so the same delta does not ask again ---
test('duplicate answered same adds the delta id and name as aliases; re-planning asks nothing', () => {
  const d = delta({ elements: [{ id: 'api-agenda', type: 'c4:container', name: 'API Agendamento', parent: 'sys' }] });
  const plan = planMerge(agendaBase(), d, TODAY);
  answer(plan, { 'dup:api-agenda': 'same', 'el:api-agenda:name': 'keep' });
  const plan2 = planMerge(agendaBase(), d, { ...TODAY, answers: answersOf(plan) });
  const { raw } = applyPlan(agendaBase(), plan2, TODAY);
  const el = find(raw, 'sys.agenda');
  assert.equal(el.name, 'API de Agendamento');
  assert.deepEqual(el.aliases, ['API Agendamento', 'api-agenda']);
  const again = planMerge(raw, d, TODAY);
  assert.deepEqual(again.items.filter(i => 'resolution' in i), [], JSON.stringify(again.items));
  assert.equal(applyPlan(raw, again, TODAY).entry, null);
});

test('duplicate answered same with the name taken does not keep the new name as an alias', () => {
  const d = delta({ elements: [{ id: 'api-agenda', type: 'c4:container', name: 'API Agendamento', parent: 'sys' }] });
  const plan = planMerge(agendaBase(), d, { ...TODAY, answers: { 'dup:api-agenda': 'same', 'el:api-agenda:name': 'take' } });
  const { raw } = applyPlan(agendaBase(), plan, TODAY);
  assert.equal(find(raw, 'sys.agenda').name, 'API Agendamento');
  assert.deepEqual(find(raw, 'sys.agenda').aliases, ['api-agenda']);
});

test('a name conflict answered keep adds the delta name as an alias', () => {
  const d = delta({ elements: [{ id: 'loja.api', name: 'Orders API' }] });
  const plan = planMerge(shop(), d, { ...TODAY, answers: { 'el:loja.api:name': 'keep' } });
  const { raw, entry } = applyPlan(shop(), plan, TODAY);
  assert.equal(find(raw, 'loja.api').name, 'API');
  assert.deepEqual(find(raw, 'loja.api').aliases, ['Orders API']);
  assert.deepEqual(entry.changed, ['loja.api']);
  const again = planMerge(raw, d, TODAY);
  assert.ok(!again.items.some(i => i.class === 'conflict'), JSON.stringify(again.items));
});

// --- the note class reflects taken conflicts ---
test('an item whose only change is a taken conflict is enrich; kept is unchanged', () => {
  const d = delta({
    elements: [{ id: 'loja.api', technology: 'Kotlin' }],
    relationships: [{ from: 'cliente', to: 'loja.web', description: 'Navega' }],
  });
  const cls = (answers, key) => planMerge(shop(), d, { ...TODAY, answers }).items.find(i => i.key === key).class;
  assert.equal(cls({ 'el:loja.api:technology': 'take' }, 'el:loja.api'), 'enrich');
  assert.equal(cls({ 'el:loja.api:technology': 'keep' }, 'el:loja.api'), 'unchanged');
  assert.equal(cls({ 'rel:0:description': 'value:Navega e compra' }, 'rel:0'), 'enrich');
  assert.equal(cls({ 'rel:0:description': 'keep' }, 'rel:0'), 'unchanged');
});

test('retiring an element lists the saved views it would break (scope, anchor or focus, also via children)', () => {
  const base = shop();
  base.views.push(
    { key: 'comp', notation: 'c4', level: 'component', scope: 'loja.api' },
    { key: 'foco', notation: 'c4', level: 'container', scope: 'loja', focus: ['loja.api.checkout'] },
    { key: 'asis', notation: 'c4', level: 'component', scope: 'loja.api', status: ['active', 'retired'] },
  );
  const plan = planMerge(base, delta({}, { ops: [{ op: 'status', id: 'loja.api', status: 'retired' }] }), TODAY);
  assert.deepEqual(plan.items[0].views, ['comp', 'foco']);
  assert.match(formatPlanReport(plan), /status loja\.api: active → retired; visões que deixam de abrir: comp, foco/);
  const quiet = planMerge(base, delta({}, { ops: [{ op: 'status', id: 'pg', status: 'retired' }] }), TODAY);
  assert.equal(quiet.items[0].views, undefined);
});

test('status draft needs no confirmation', () => {
  const plan = planMerge(shop(), delta({}, { ops: [{ op: 'status', id: 'loja.web', status: 'draft', reason: 'em discussão' }] }), TODAY);
  assert.equal(plan.items[0].resolution, undefined);
  assert.equal(find(applyPlan(shop(), plan, TODAY).raw, 'loja.web').status, 'draft');
});

test('previewMerge returns the simulated result; with every answer it equals what apply writes', () => {
  const d = delta({ elements: [{ id: 'loja.api', technology: 'Kotlin' }, { id: 'loja.worker', type: 'c4:container', name: 'Worker', parent: 'loja' }] });
  const base = shop();
  const { plan, raw, idMap } = previewMerge(base, d, TODAY);
  assert.deepEqual(base, shop(), 'the base is not mutated');
  assert.equal(find(raw, 'loja.api').technology, 'Kotlin', 'an open conflict is simulated as take');
  assert.equal(idMap.get('loja.worker'), 'loja.worker');
  const answered = answer(structuredClone(plan), { 'el:loja.api:technology': 'keep' });
  const answers = new Map(answered.items.filter(i => i.resolution != null).map(i => [i.key, i.resolution]));
  const preview = previewMerge(base, d, { ...TODAY, answers }).raw;
  const { changelog, ...applied } = applyPlan(base, answered, TODAY).raw;
  assert.equal(canonicalJson(preview), canonicalJson(applied));
});

test('previewMerge does not throw on a blocked plan (the caller decides)', () => {
  const { plan } = previewMerge(shop(), delta({ relationships: [{ from: 'loja.api', to: 'pagamentoz' }] }), TODAY);
  assert.equal(plan.blocked, true);
});

test('relationshipIds names relationships exactly like normalizeModel, parallels included', () => {
  const base = shop();
  base.model.relationships.push({ from: 'loja.web', to: 'cliente', type: 'serving', description: 'Volta a comprar' });
  assert.deepEqual([...relationshipIds(base).values()], normalizeModel(base).relationships.map(r => r.id));
});

test('parallel relationships in the same delta are both new, with no false conflict', () => {
  const d = delta({ relationships: [
    { from: 'loja.api.catalogo', to: 'pagamentos', description: 'Consulta saldo', technology: 'POST /balances' },
    { from: 'loja.api.catalogo', to: 'pagamentos', description: 'Movimenta', technology: 'POST /operations' },
  ] });
  const plan = planMerge(shop(), d, TODAY);
  assert.equal(plan.items.filter(i => i.class === 'conflict').length, 0);
  assert.equal(plan.summary.new, 2);
  const { raw } = applyPlan(shop(), plan, TODAY);
  const par = raw.model.relationships.filter(r => r.from === 'pagamentos' && r.to === 'loja.api.catalogo');
  assert.deepEqual(par.map(r => r.technology), ['POST /balances', 'POST /operations']);
  assert.deepEqual(par.map(r => r.id), ['pagamentos-serving-loja.api.catalogo', 'pagamentos-serving-loja.api.catalogo#2']);
  assert.deepEqual(validateModel(raw).errors, []);
  const again = planMerge(raw, d, TODAY);
  assert.deepEqual(again.summary, { unchanged: 2 }, 'idempotent');
});

test('a delta relationship matches the parallel with the same description, not the first one', () => {
  const base = shop();
  base.model.relationships.push(
    { from: 'pagamentos', to: 'loja.api.checkout', type: 'serving', description: 'Consulta saldo', technology: 'POST /balances' },
    { from: 'pagamentos', to: 'loja.api.checkout', type: 'serving', description: 'Movimenta', technology: 'POST /operations' },
  );
  const plan = planMerge(base, delta({ relationships: [
    { from: 'loja.api.checkout', to: 'pagamentos', description: 'Movimenta', tags: ['financeiro'] },
  ] }), TODAY);
  assert.equal(plan.items.filter(i => i.class === 'conflict').length, 0);
  const { raw } = applyPlan(base, plan, TODAY);
  const mov = raw.model.relationships.find(r => r.description === 'Movimenta');
  assert.deepEqual(mov.tags, ['financeiro']);
  assert.equal(raw.model.relationships.filter(r => r.from === 'pagamentos' && r.to === 'loja.api.checkout').length, 3);
});

test('the same relationship listed twice in one delta is added once', () => {
  const r = { from: 'loja.api.catalogo', to: 'pagamentos', description: 'Estorna', technology: 'HTTPS' };
  const plan = planMerge(shop(), delta({ relationships: [r, { ...r }] }), TODAY);
  const { raw } = applyPlan(shop(), plan, TODAY);
  assert.equal(raw.model.relationships.filter(x => x.description === 'Estorna').length, 1);
});

test('a single changed description against a single base relationship is still a conflict', () => {
  const plan = planMerge(shop(), delta({ relationships: [{ from: 'cliente', to: 'loja.web', description: 'Navega e compra' }] }), TODAY);
  assert.equal(plan.items.filter(i => i.class === 'conflict').length, 1);
});

const platBase = () => asBase(JSON.parse(readFileSync(new URL('./fixtures/platforms.json', import.meta.url))));

test('moving an element to another group is a conflict; filling an empty group is an enrichment', () => {
  const plan = planMerge(platBase(), { 'archlens-delta': '1.0', model: { elements: [
    { id: 'tokenizacao', group: 'plat-cred' },
    { id: 'pg', group: 'plat-cred' },
  ] } });
  const conflict = plan.items.find(i => i.class === 'conflict' && i.target === 'tokenizacao' && i.field === 'group');
  assert.ok(conflict);
  assert.equal(conflict.base, 'plat-aut');
  assert.ok(plan.items.some(i => i.target === 'pg' && i.class === 'enrich'));
});

test('a delta grouping matched to the base one carries its members along', () => {
  const delta = { 'archlens-delta': '1.0', model: { elements: [
    { id: 'antifraude', type: 'c4:softwareSystem', name: 'Antifraude', group: 'plataforma-autorizacao' },
    { id: 'plataforma-autorizacao', type: 'grouping', name: 'Plataforma de Autorização' },
  ] } };
  const { raw } = previewMerge(platBase(), delta, { answers: new Map([['dup:plataforma-autorizacao', 'same']]) });
  const anti = raw.model.elements.find(e => e.id === 'antifraude');
  assert.equal(anti.group, 'plat-aut');
});

test('a delta that points to a missing grouping blocks the plan with E_GROUP_REF', () => {
  const plan = planMerge(platBase(), { 'archlens-delta': '1.0', model: { elements: [{ id: 'pg', group: 'nada' }] } });
  assert.equal(plan.blocked, true);
  assert.ok(plan.errors.some(e => e.code === 'E_GROUP_REF'));
});

test('"group": null takes an element out of its group: a conflict whose take removes the key; null on no group is a no-op', () => {
  const d = { 'archlens-delta': '1.0', model: { elements: [{ id: 'tokenizacao', group: null }, { id: 'pg', group: null }] } };
  const plan = planMerge(platBase(), d, TODAY);
  assert.equal(plan.blocked, false, JSON.stringify(plan.errors));
  const c = plan.items.find(i => i.class === 'conflict' && i.target === 'tokenizacao');
  assert.deepEqual([c.field, c.base, c.delta], ['group', 'plat-aut', null]);
  assert.ok(plan.items.some(i => i.target === 'pg' && i.class === 'unchanged'));
  const { raw } = applyPlan(platBase(), answer(plan, { [c.key]: 'take' }), TODAY);
  assert.ok(!('group' in find(raw, 'tokenizacao')));
  assert.ok(!('group' in find(raw, 'pg')));
  assert.equal(normalizeModel(raw).elements.get('tokenizacao').groupId, null);
});

const withGroupView = (extra = {}) => {
  const b = platBase();
  b.views = [
    { key: 'cruzado', notation: 'c4', level: 'landscape', groups: { only: ['plat-aut', 'plat-cred'], crossOnly: true, ...extra } },
    { key: 'credito', notation: 'c4', level: 'landscape', groups: { only: ['plat-cred'] } },
  ];
  return b;
};

test('removing a grouping clears its members and trims or drops the views that list it, shown in the cascade', () => {
  const plan = planMerge(withGroupView(), { 'archlens-delta': '1.0', ops: [{ op: 'remove', id: 'plat-cred' }] }, TODAY);
  assert.equal(plan.blocked, false, JSON.stringify(plan.errors));
  const it = plan.items.find(i => i.op === 'remove');
  assert.deepEqual(it.cascade.elements, ['plat-cred']);
  assert.deepEqual(it.cascade.members.sort(), ['limites', 'motor', 'proc-limite']);
  assert.deepEqual(it.cascade.views, [{ key: 'cruzado', action: 'trim' }, { key: 'credito', action: 'remove' }]);
  assert.match(formatPlanReport(plan), /membros sem agrupamento: .*motor/);
  const { raw } = applyPlan(withGroupView(), answer(plan, { [it.key]: 'yes' }), TODAY);
  for (const id of ['motor', 'limites', 'proc-limite']) assert.ok(!('group' in find(raw, id)), id);
  assert.equal(find(raw, 'plat-cred'), undefined);
  assert.deepEqual(raw.views.map(v => v.key), ['cruzado']);
  assert.deepEqual(raw.views[0].groups.only, ['plat-aut']);
  assert.ok(!raw.views[0].groups.crossOnly);
  assert.deepEqual(validateModel(raw).errors, []);
});

test('removing a grouping keeps the elements nested in it, now top-level and groupless', () => {
  const b = platBase();
  const take = id => { const i = b.model.elements.findIndex(e => e.id === id); return b.model.elements.splice(i, 1)[0]; };
  const motor = take('motor'), cred = take('plat-cred');
  delete motor.group;
  b.model.elements.push(...asBase({ archlens: '1.0', model: { elements: [{ ...cred, children: [motor] }], relationships: [] } }).model.elements);
  const plan = planMerge(b, { 'archlens-delta': '1.0', ops: [{ op: 'remove', id: 'plat-cred' }] }, TODAY);
  assert.equal(plan.blocked, false, JSON.stringify(plan.errors));
  const it = plan.items.find(i => i.op === 'remove');
  assert.deepEqual(it.cascade.elements, ['plat-cred']);
  const { raw } = applyPlan(b, answer(plan, { [it.key]: 'yes' }), TODAY);
  assert.ok(raw.model.elements.some(e => e.id === 'motor'));
  assert.equal(raw.model.relationships.filter(r => r.from === 'motor' || r.to === 'motor').length, 4);
});

test('retiring a grouping listed in a view\'s groups.only warns in the plan, and the result fails validation with a status hint', () => {
  const plan = planMerge(withGroupView(), { 'archlens-delta': '1.0', ops: [{ op: 'status', id: 'plat-cred', status: 'retired' }] }, TODAY);
  const it = plan.items.find(i => i.op === 'status');
  assert.deepEqual(it.views, ['cruzado', 'credito']);
  const e = plan.errors.find(x => x.code === 'E_VIEW_GROUP');
  assert.ok(e, 'the result does not build: blocked');
  assert.match(e.message, /oculto pelo filtro de status/);
  assert.match(e.hint, /retired/);
});

test('apply ignores a resolution written on an informational item (item 8)', () => {
  const d = delta({ elements: [{ id: 'loja.api', type: 'c4:container', description: 'Pedidos' }, { id: 'loja.novo', type: 'c4:container', name: 'Novo', parent: 'loja' }] },
    { ops: [{ op: 'alias', id: 'loja.api', add: ['api'] }, { op: 'status', id: 'loja.api', status: 'deprecated' }] });
  const plan = planMerge(shop(), d, TODAY);
  assert.ok(plan.items.every(it => !('resolution' in it)), 'no questions in this plan');
  for (const it of plan.items) it.resolution = 'qualquer coisa';
  const { raw } = applyPlan(shop(), plan, TODAY);
  assert.ok(find(raw, 'loja.novo'));
  assert.equal(find(raw, 'loja.api').status, 'deprecated');
});

test('repo provenance follows the latest reading of that repository; other sources are kept (item 5)', () => {
  const old = { kind: 'repo', ref: 'https://g.com/o/x@aaaaaaa' };
  const base = shop();
  const api = find(base, 'loja.api');
  api.sources = [{ ...old, path: 'a.yml', line: 1 }, { ...old, path: 'b.yml', line: 2 }, { kind: 'prompt', ref: 'rodada 1' },
    { kind: 'repo', ref: 'https://g.com/o/y@aaaaaaa', path: 'c.yml', line: 1 }, { kind: 'repo', ref: 'git@g.com:o/x@ccccccc', path: 'z', line: 1 }];
  const now = { kind: 'repo', ref: 'https://g.com/o/x@bbbbbbb' };
  const d = { 'archlens-delta': '1.0', source: now, model: { elements: [{ id: 'loja.api', sources: [{ ...now, path: 'a.yml', line: 1 }, { ...now, path: 'a.yml', line: 9 }] }], relationships: [] } };
  const { raw } = applyPlan(base, planMerge(base, d, TODAY), TODAY);
  assert.deepEqual(find(raw, 'loja.api').sources.map(s => `${s.ref}|${s.path ?? ''}|${s.line ?? ''}`), [
    'rodada 1||', 'https://g.com/o/y@aaaaaaa|c.yml|1', 'git@g.com:o/x@ccccccc|z|1', 'https://g.com/o/x@bbbbbbb|a.yml|1', 'https://g.com/o/x@bbbbbbb|a.yml|9']);
  // the same reading again changes nothing (no reordering)
  const again = applyPlan(raw, planMerge(raw, d, TODAY), TODAY);
  assert.equal(again.entry, null);
});

test('a delta in the free vocabulary is planned and applied in 2.0', () => {
  const base = asBase(shop());
  const d = delta({
    elements: [{ id: 'loja.worker', type: 'c4:container', name: 'Worker', parent: 'loja' }],
    relationships: [{ from: 'loja.worker', to: 'loja.db', type: 'uses', description: 'grava' }],
  });
  const plan = planMerge(base, d, TODAY);
  assert.equal(plan.blocked, false, JSON.stringify(plan.errors));
  assert.equal(plan.delta.model.elements[0].type, 'c4:container', 'the plan keeps the delta as written');
  const { raw } = applyPlan(base, plan, TODAY);
  assert.equal(raw.archlens, '2.0');
  assert.deepEqual(find(raw, 'loja.worker'), { id: 'loja.worker', type: 'application-component', name: 'Worker', parent: 'loja', c4: { kind: 'container' }, sources: [SRC] });
  const rel = raw.model.relationships.at(-1);
  assert.deepEqual([rel.from, rel.type, rel.to], ['loja.db', 'serving', 'loja.worker']);
  assert.ok(raw.model.elements.findIndex(e => e.id === 'loja') < raw.model.elements.findIndex(e => e.id === 'loja.worker'));
});

test('enriching a nested element without type, parent or c4 asks only about the changed field', () => {
  const base = asBase(shop());
  const plan = planMerge(base, delta({ elements: [{ id: 'loja.api', technology: 'Kotlin' }] }), TODAY);
  assert.deepEqual(plan.items.filter(i => i.class === 'conflict').map(i => i.field), ['technology']);
  answer(plan, { 'el:loja.api:technology': 'take' });
  const { raw } = applyPlan(base, plan, TODAY);
  assert.equal(find(raw, 'loja.api').parent, 'loja');
  assert.deepEqual(find(raw, 'loja.api').c4, { kind: 'container' });
});

test('a kind inferred for an element matched by alias never conflicts with the stored kind', () => {
  const base = asBase(shop());
  find(base, 'loja.api').aliases = ['orders-service'];
  const plan = planMerge(base, delta({ elements: [{ id: 'orders-service', type: 'application-component', description: 'Pedidos' }] }), TODAY);
  assert.ok(!plan.items.some(i => i.field === 'c4'), JSON.stringify(plan.items));
});

test('moving an element under a parent listed after it keeps parents first', () => {
  const base = asBase(shop());
  const d = delta({ elements: [{ id: 'novo', type: 'c4:softwareSystem', name: 'Novo' }, { id: 'loja.web', type: 'c4:container', parent: 'novo' }] });
  const plan = planMerge(base, d, TODAY);
  answer(plan, { 'el:loja.web:parent': 'take' });
  const { raw } = applyPlan(base, plan, TODAY);
  const at = id => raw.model.elements.findIndex(e => e.id === id);
  assert.equal(find(raw, 'loja.web').parent, 'novo');
  assert.ok(at('novo') < at('loja.web'));
});

test('a kind inferred for a duplicate answered same is never asked about nor written (container in the base)', () => {
  const base = shop();
  const d = delta({ elements: [{ id: 'api-loja', type: 'application-component', name: 'API' }] });
  const plan = planMerge(base, d, TODAY);
  assert.equal(plan.items.find(i => i.key === 'dup:api-loja')?.candidate, 'loja.api');
  const plan2 = planMerge(base, d, { ...TODAY, answers: { 'dup:api-loja': 'same' } });
  assert.ok(!plan2.items.some(i => i.field === 'c4'), JSON.stringify(plan2.items));
  const { raw } = applyPlan(base, plan2, TODAY);
  assert.deepEqual(find(raw, 'loja.api').c4, { kind: 'container' });
});

test('a kind inferred for a duplicate answered same is never written onto a base element without c4', () => {
  const base = shop();
  base.model.elements.push({ id: 'erp', type: 'application-component', name: 'ERP' });
  const d = delta({ elements: [{ id: 'erp-novo', type: 'application-component', name: 'ERP' }] });
  const plan = planMerge(base, d, { ...TODAY, answers: { 'dup:erp-novo': 'same' } });
  assert.ok(!plan.items.some(i => i.field === 'c4'), JSON.stringify(plan.items));
  const { raw } = applyPlan(base, plan, TODAY);
  assert.equal(find(raw, 'erp').c4, undefined);
});

test('a plan records the store version it was made against; only plans without it check the hash', () => {
  const base = shop();
  const plan = planMerge(base, delta({ elements: [{ id: 'loja.x', type: 'c4:container', name: 'X', parent: 'loja' }] }), { ...TODAY, storeVersion: 'sha256:abc' });
  assert.equal(plan.storeVersion, 'sha256:abc');
  const changed = structuredClone(base);
  changed.name = 'Outra';
  assert.doesNotThrow(() => applyPlan(changed, plan, TODAY), 'the connector checks the version, not applyPlan');
  const old = planMerge(base, delta({ elements: [{ id: 'loja.y', type: 'c4:container', name: 'Y', parent: 'loja' }] }), TODAY);
  assert.equal('storeVersion' in old, false);
  assert.throws(() => applyPlan(changed, old, TODAY), e => e.code === 'E_PLAN_STALE');
});

test('nesting.except: validate flags an unknown id; removing the element trims it from saved views', () => {
  const base = shop();
  base.views.push({ key: 'n', notation: 'archimate', layer: 'application', nesting: { mode: 'edges', except: ['loja.db', 'loja.web'] } },
    { key: 'n1', notation: 'archimate', layer: 'application', nesting: { mode: 'edges', except: ['loja.db'] } });
  assert.deepEqual(validateModel(base).errors, []);
  const bad = structuredClone(base);
  bad.views.find(v => v.key === 'n').nesting.except.push('nada');
  assert.ok(validateModel(bad).errors.some(e => e.code === 'E_UNKNOWN_REF' && e.message.includes('nada')));
  const plan = planMerge(base, delta({}, { ops: [{ op: 'remove', id: 'loja.db' }] }), TODAY);
  assert.deepEqual(plan.items[0].cascade.views, [{ key: 'n', action: 'trim' }, { key: 'n1', action: 'trim' }]);
  const { raw } = applyPlan(base, answer(plan, { 'op:0': 'yes' }), TODAY);
  assert.deepEqual(raw.views.find(v => v.key === 'n').nesting, { mode: 'edges', except: ['loja.web'] });
  assert.deepEqual(raw.views.find(v => v.key === 'n1').nesting, { mode: 'edges' });
  assert.deepEqual(validateModel(raw).errors, []);
});

test('nesting.except: a name in a delta view resolves to the element id', () => {
  const base = shop();
  find(base, 'loja.api').aliases = ['orders-service'];
  const d = delta({}, { views: [{ key: 'n', notation: 'archimate', layer: 'application', nesting: { mode: 'edges', except: ['orders-service'] } }] });
  const { raw } = applyPlan(base, planMerge(base, d, TODAY), TODAY);
  assert.deepEqual(raw.views.find(v => v.key === 'n').nesting.except, ['loja.api']);
});

const docBase = () => asBase({ archlens: '1.0', model: { elements: [{ id: 'a', type: 'c4:softwareSystem', name: 'A' }, { id: 'b', type: 'c4:softwareSystem', name: 'B' }], relationships: [] } });
const docsDelta = (...docs) => ({ 'archlens-delta': '1.0', summary: 'docs', docs });
const docItems = p => p.items.filter(i => i.kind === 'doc');

test('docs: texto igual, base vazia e base com texto viram unchanged, enrich e conflict', () => {
  const key = `doc:b:${docHash('velho').slice(7, 19)}`;
  const p = planMerge(docBase(), docsDelta({ id: 'a', text: '  igual\n' }, { id: 'b', text: 'novo' }), { docs: { a: 'igual', b: 'velho' } });
  assert.deepEqual(docItems(p).map(({ key: k, class: c, kind, field, target, base, delta }) => ({ k, c, kind, field, target, base, delta })), [
    { k: 'doc:a', c: 'unchanged', kind: 'doc', field: 'doc', target: 'a', base: 'igual', delta: '  igual\n' },
    { k: key, c: 'conflict', kind: 'doc', field: 'doc', target: 'b', base: 'velho', delta: 'novo' },
  ]);
  const q = planMerge(docBase(), docsDelta({ id: 'a', text: 'novo' }));
  assert.deepEqual(docItems(q).map(i => [i.key, i.class, i.base, 'resolution' in i]), [['doc:a', 'enrich', '', false]]);
  assert.equal(openQuestions(q).length, 0);
});

test('docs: só keep e take respondem à pergunta da documentação', () => {
  const item = docItems(planMerge(docBase(), docsDelta({ id: 'a', text: 'novo' }), { docs: { a: 'velho' } }))[0];
  assert.ok(validResolution(item, 'keep') && validResolution(item, 'take'));
  assert.ok(!validResolution(item, 'value:outro'));
  assert.ok(!validResolution(item, 'yes'));
});

test('docs: applyPlan devolve o estado final completo e registra só o que mudou', () => {
  const docs = { a: 'velho', b: 'fica' };
  const p = planMerge(docBase(), docsDelta({ id: 'a', text: 'novo' }), { docs });
  for (const it of p.items) if (it.class === 'conflict') it.resolution = 'take';
  const res = applyPlan(docBase(), p, { docs, today: '2026-10-01' });
  assert.deepEqual(res.docs, { a: 'novo', b: 'fica' });
  assert.deepEqual(res.entry.docs, ['a']);
  assert.ok(res.entry.decisions.some(d => d.includes('documentação de a')));
  assert.ok(!res.entry.decisions.some(d => d.includes('novo')), 'a rodada não copia o texto');
  assert.deepEqual(docs, { a: 'velho', b: 'fica' }, 'não muda o que recebeu');
});

test('docs: o resumo padrão conta a documentação, e um resumo do delta continua valendo', () => {
  const { summary, ...d } = docsDelta({ id: 'a', text: 'novo' }, { id: 'b', text: 'outro' });
  const entryOf = delta => applyPlan(docBase(), planMerge(docBase(), delta, {}), { docs: {}, today: '2026-10-01' }).entry;
  assert.equal(entryOf(d).summary, '+0 ~0 −0 doc 2');
  assert.equal(entryOf({ ...d, summary: 'textos' }).summary, 'textos');
});

test('docs: limpar tira o id do estado final; manter não cria rodada, mas devolve o estado', () => {
  const docs = { a: 'velho', b: 'fica' };
  const run = (text, resolution) => {
    const p = planMerge(docBase(), docsDelta({ id: 'a', text }), { docs });
    for (const it of p.items) if (it.class === 'conflict') it.resolution = resolution;
    return applyPlan(docBase(), p, { docs, today: '2026-10-01' });
  };
  assert.deepEqual(run('   ', 'take').docs, { b: 'fica' });
  const kept = run('novo', 'keep');
  assert.equal(kept.entry, null);
  assert.deepEqual(kept.docs, docs);
});

test('docs: um plano sem documentação na base nem no delta segue sem docs na rodada', () => {
  const d = { 'archlens-delta': '1.0', summary: 's', model: { elements: [{ id: 'c', type: 'c4:softwareSystem', name: 'C' }] } };
  const res = applyPlan(docBase(), planMerge(docBase(), d), { today: '2026-10-01' });
  assert.ok(!('docs' in res.entry));
  assert.deepEqual(res.docs, {});
});

test('docs: o elemento removido sai do estado final', () => {
  const docs = { a: 'texto', b: 'fica' };
  const d = { 'archlens-delta': '1.0', ops: [{ op: 'remove', id: 'a' }] };
  const p = planMerge(docBase(), d, { docs });
  for (const it of p.items) if (it.op === 'remove') it.resolution = 'yes';
  assert.deepEqual(applyPlan(docBase(), p, { docs, today: '2026-10-01' }).docs, { b: 'fica' });
});

test('docs: id que é membro de Object não confunde o estado', () => {
  const base = asBase({ archlens: '1.0', model: { elements: [{ id: 'constructor', type: 'c4:softwareSystem', name: 'C' }], relationships: [] } });
  const p = planMerge(base, docsDelta({ id: 'constructor', text: 'novo' }));
  assert.deepEqual(docItems(p).map(i => [i.class, i.base]), [['enrich', '']]);
  assert.equal(applyPlan(base, p, { today: '2026-10-01' }).docs.constructor, 'novo');
});

test('docs: delta malformado recusa com E_DELTA_SCHEMA', () => {
  for (const docs of [{}, [null], [{ id: 'a' }], [{ text: 'x' }], [{ id: 'a', text: 1 }]]) {
    assert.throws(() => planMerge(docBase(), { 'archlens-delta': '1.0', docs }), e => e.code === 'E_DELTA_SCHEMA');
  }
});

test('docs: previewMerge usa o texto da base', () => {
  const { plan: p } = previewMerge(docBase(), docsDelta({ id: 'a', text: 'novo' }), { docs: { a: 'velho' } });
  assert.equal(docItems(p)[0].class, 'conflict');
});

test('docs: o relatório do plano mostra o texto novo de um nó vazio, que não tem pergunta', () => {
  const out = formatPlanReport(planMerge(docBase(), docsDelta({ id: 'a', text: 'linha 1\nlinha 2' })));
  assert.match(out, /Documentação nova de a:\n {6}\+ linha 1\n {6}\+ linha 2/);
});

test('docs: o relatório do plano mostra a pergunta com as linhas trocadas', () => {
  const p = planMerge(docBase(), docsDelta({ id: 'a', text: 'igual\nnovo' }), { docs: { a: 'igual\nantigo' } });
  const out = formatPlanReport(p);
  assert.match(out, /documentação de a: o texto existente será trocado {2}→ keep \| take/);
  assert.match(out, /^ {6}- antigo$/m);
  assert.match(out, /^ {6}\+ novo$/m);
  assert.match(out, /^ {8}igual$/m);
});

const lojaComProps = () => {
  const b = shop();
  find(b.raw ?? b, 'loja').properties = { owner: 'Squad Checkout', criticidade: 'alta' };
  return b;
};
const removeDelta = () => delta({ elements: [{ id: 'loja', properties: { criticidade: null } }] });

test('properties com null remove a chave quando a resposta é take', () => {
  const plan = planMerge(lojaComProps(), removeDelta(), TODAY);
  const it = plan.items.find(i => i.key === 'el:loja:properties.criticidade');
  assert.equal(it.class, 'conflict');
  assert.equal(it.delta, null);
  const { raw } = applyPlan(lojaComProps(), answer(structuredClone(plan), { 'el:loja:properties.criticidade': 'take' }), TODAY);
  assert.deepEqual(find(raw, 'loja').properties, { owner: 'Squad Checkout' });
});

test('take na última propriedade apaga também o objeto properties', () => {
  const b = shop();
  find(b.raw ?? b, 'loja').properties = { criticidade: 'alta' };
  const plan = planMerge(b, removeDelta(), TODAY);
  const { raw } = applyPlan(b, answer(structuredClone(plan), { 'el:loja:properties.criticidade': 'take' }), TODAY);
  assert.equal('properties' in find(raw, 'loja'), false);
});

test('null numa chave que a base não tem não gera item nem mudança', () => {
  const plan = planMerge(shop(), removeDelta(), TODAY);
  assert.equal(plan.items.some(i => i.key === 'el:loja:properties.criticidade'), false);
  assert.equal(plan.items.some(i => i.class === 'conflict'), false);
  assert.equal(find(applyPlan(shop(), plan, TODAY).raw, 'loja').properties, undefined);
});

test('keep mantém a propriedade', () => {
  const plan = planMerge(lojaComProps(), removeDelta(), TODAY);
  const { raw } = applyPlan(lojaComProps(), answer(structuredClone(plan), { 'el:loja:properties.criticidade': 'keep' }), TODAY);
  assert.deepEqual(find(raw, 'loja').properties, { owner: 'Squad Checkout', criticidade: 'alta' });
});

test('o relatório descreve a remoção da propriedade', () => {
  const out = formatPlanReport(planMerge(lojaComProps(), removeDelta(), TODAY));
  assert.match(out, /remover a propriedade "criticidade" \(base "alta"\)  → keep \| take/);
});

test('elemento novo descarta propriedades null (e o objeto properties vazio)', () => {
  const novo = props => delta({ elements: [{ id: 'novo-svc', name: 'Novo', type: 'c4:softwareSystem', properties: props }] });
  const { raw } = applyPlan(shop(), planMerge(shop(), novo({ a: '1', b: null }), TODAY), TODAY);
  assert.deepEqual(find(raw, 'novo-svc').properties, { a: '1' });
  const { raw: raw2 } = applyPlan(shop(), planMerge(shop(), novo({ b: null }), TODAY), TODAY);
  assert.equal('properties' in find(raw2, 'novo-svc'), false);
});

test('propriedade com nome de membro do Object (constructor, __proto__) não vira conflito nem troca o protótipo', () => {
  const props = JSON.parse('{"constructor":"x","__proto__":"y","toString":"z"}');
  const plan = planMerge(lojaComProps(), delta({ elements: [{ id: 'loja', properties: props }] }), TODAY);
  assert.equal(plan.items.filter(i => i.class === 'conflict').length, 0, 'nada na base: preencher sem perguntar');
  const { raw } = applyPlan(lojaComProps(), plan, TODAY);
  const p = find(raw, 'loja').properties;
  assert.equal(Object.getPrototypeOf(p), Object.prototype, 'o protótipo continua o de Object');
  assert.deepEqual(Object.keys(p).sort(), ['__proto__', 'constructor', 'criticidade', 'owner', 'toString']);
  assert.equal(JSON.parse(JSON.stringify(p))['__proto__'], 'y');
});

test('delta com campo no formato errado recusa com E_DELTA_SCHEMA e o caminho do campo', () => {
  const cases = {
    model: ['x', 5, []], 'model.elements': ['x', 5, {}], 'model.relationships': ['x', 5, {}], views: ['x', 5, {}], assumptions: ['x', 5, {}], ops: ['x', 5, {}],
  };
  for (const [path, wrongs] of Object.entries(cases)) {
    for (const wrong of wrongs) {
      const [top, field] = path.split('.');
      const d = { 'archlens-delta': '1.0', [top]: field ? { [field]: wrong } : wrong };
      assert.throws(() => planMerge(shop(), d, TODAY), e => e.code === 'E_DELTA_SCHEMA' && e.message.includes(`"${path}"`), `${path} = ${JSON.stringify(wrong)}`);
    }
  }
  const refused = (d, path) => assert.throws(() => planMerge(shop(), d, TODAY), e => e.code === 'E_DELTA_SCHEMA' && e.message.includes(path), path);
  refused(delta({ elements: [{ id: 'loja.api', tags: 'core' }] }), 'model.elements[0].tags');
  refused(delta({ elements: [{ id: 'loja', children: [{ id: 'loja.api', tags: 'core' }] }] }), 'model.elements[0].children[0].tags');
  refused(delta({ elements: [{ id: 'loja', children: {} }] }), 'model.elements[0].children');
  refused(delta({ relationships: [null] }), 'model.relationships[0]');
  refused(delta({ relationships: [{ from: 'loja.web', to: 'loja.api', type: 'serving', tags: 5 }] }), 'model.relationships[0].tags');
  refused(delta({}, { views: [null] }), 'views[0]');
  refused(delta({}, { views: ['x'] }), 'views[0]');
  refused(delta({}, { views: [{ key: 'd', notation: 'c4', level: 'dynamic', steps: [null] }] }), 'views[0].steps[0]');
});

test('campo nulo no delta é o mesmo que ausente', () => {
  const d = { 'archlens-delta': '1.0', model: { elements: [{ id: 'loja.api', tags: null }], relationships: null }, views: null, assumptions: null, ops: null };
  assert.equal(planMerge(shop(), d, TODAY).blocked, false);
  assert.equal(planMerge(shop(), { 'archlens-delta': '1.0', model: null }, TODAY).blocked, false);
});

test('resposta que não é um texto não vale: nem fecha o plano, nem grava lista no campo', () => {
  const d = delta({ elements: [{ id: 'loja.api', type: 'c4:container', name: 'Outro nome' }] });
  const key = 'el:loja.api:name';
  assert.equal(planMerge(shop(), d, TODAY).items.find(i => i.key === key)?.class, 'conflict');
  for (const wrong of [['keep'], ['take'], ['value:x'], true, 1, {}]) {
    assert.equal(validResolution({ class: 'conflict' }, wrong), false, JSON.stringify(wrong));
    const plan = planMerge(shop(), d, { ...TODAY, answers: { [key]: wrong } });
    assert.equal(plan.items.find(i => i.key === key).resolution, null, JSON.stringify(wrong));
    assert.deepEqual(openQuestions(answer(plan, { [key]: wrong })).map(i => i.key), [key]);
    assert.throws(() => applyPlan(shop(), plan, TODAY), e => e.code === 'E_PLAN_RESOLUTION' && e.message.includes(JSON.stringify(wrong)));
  }
  assert.equal(validResolution({ class: 'op' }, ['yes']), false);
});

test('delta com apelidos, propriedades ou listas de visão no formato errado recusa com o caminho do campo', () => {
  const refused = (d, path) => assert.throws(() => planMerge(shop(), d, TODAY), e => e.code === 'E_DELTA_SCHEMA' && e.message.includes(`"${path}"`), path);
  for (const add of ['xyz', {}, 5, [5], [null]]) refused(delta({}, { ops: [{ op: 'alias', id: 'loja.api', add }] }), 'ops[0].add');
  for (const properties of ['xy', ['x'], 5]) {
    refused(delta({ elements: [{ id: 'loja.api', properties }] }), 'model.elements[0].properties');
    refused(delta({ elements: [{ id: 'loja', children: [{ id: 'nova', properties }] }] }), 'model.elements[0].children[0].properties');
    refused(delta({ relationships: [{ from: 'loja.web', to: 'loja.api', type: 'serving', properties }] }), 'model.relationships[0].properties');
  }
  for (const f of ['focus', 'expand', 'include', 'steps']) refused(delta({}, { views: [{ key: 'v', notation: 'c4', [f]: 'loja' }], ops: [{ op: 'remove', id: 'loja.api' }] }), `views[0].${f}`);
  refused(delta({}, { views: [{ key: 'v', notation: 'archimate', nesting: { mode: 'nested', except: 'loja' } }] }), 'views[0].nesting.except');
  refused(delta({}, { views: [{ key: 'v', notation: 'c4', groups: { only: 'loja' } }] }), 'views[0].groups.only');
});

test('campo nulo de elemento ou relação no delta é o mesmo que ausente; em "group" e em "properties" continua a remover', () => {
  const nulls = { name: null, description: null, technology: null, status: null, owner: null, url: null };
  const same = planMerge(shop(), delta({ elements: [{ id: 'loja.api', ...nulls }] }), TODAY);
  assert.deepEqual(same.items.filter(i => i.class === 'conflict'), []);
  const { raw } = applyPlan(shop(), same, TODAY);
  const strip = e => { const { sources, ...rest } = e; return rest; };
  assert.deepEqual(strip(find(raw, 'loja.api')), strip(find(shop(), 'loja.api')));

  const news = delta({ elements: [{ id: 'nova', type: 'c4:container', parent: 'loja', name: 'Nova', description: null, technology: null }],
    relationships: [{ from: 'loja.api', to: 'nova', type: 'uses', description: null, technology: null }] });
  const done = applyPlan(shop(), planMerge(shop(), news, TODAY), TODAY).raw;
  assert.deepEqual(['description', 'technology'].filter(f => f in find(done, 'nova')), []);
  const rel = done.model.relationships.find(r => r.from === 'nova' || r.to === 'nova');
  assert.deepEqual(['description', 'technology'].filter(f => f in rel), []);
  assert.equal(news.model.elements[0].description, null, 'o delta de quem chama não muda');
});

test('base com "views" ou "assumptions" malformados bloqueia o plano com E_SCHEMA, sem erro de JavaScript', () => {
  const d = delta({}, { assumptions: ['x'], views: [{ key: 'nova', notation: 'c4', level: 'landscape' }], ops: [{ op: 'remove', id: 'loja.api' }] });
  for (const [field, wrongs] of Object.entries({ views: [{}, 'x', [null]], assumptions: [{}, 'x'] })) {
    for (const wrong of wrongs) {
      const plan = planMerge({ ...shop(), [field]: wrong }, d, TODAY);
      assert.equal(plan.blocked, true);
      assert.ok(plan.errors.some(e => e.code === 'E_SCHEMA' && e.path.startsWith(field)), `${field} = ${JSON.stringify(wrong)}`);
    }
  }
  // Lists inside a saved view: what is not a list names nothing, so the removal leaves the view alone.
  const base = { ...shop(), views: [{ key: 'v', notation: 'c4', level: 'dynamic', scope: 'loja', focus: 'loja.api', steps: [null] }, { key: 'w', notation: 'c4', level: 'landscape', steps: 'x' }] };
  assert.ok(planMerge(base, delta({}, { ops: [{ op: 'remove', id: 'loja.api' }, { op: 'status', id: 'loja.web', status: 'retired' }] }), TODAY).items.length >= 2);
  for (const model of [undefined, null, 'x']) assert.throws(() => planMerge({ archlens: '2.0', name: 'x', model }, delta(), TODAY), e => e.code === 'E_SCHEMA' && /"model"/.test(e.message));
});

test('fechar um plano salvo confere o delta dele', () => {
  const plan = planMerge(shop(), delta({}, { ops: [{ op: 'alias', id: 'loja.api', add: ['xyz'] }] }), TODAY);
  plan.delta.ops[0].add = 'xyz';
  assert.throws(() => applyPlan(shop(), plan, TODAY), e => e.code === 'E_DELTA_SCHEMA' && e.message.includes('"ops[0].add"'));
});

test('campo nulo não é gravado em elemento, relação ou visão novos, seja qual for o campo', () => {
  const el = { id: 'nova', type: 'c4:container', parent: 'loja', name: 'Nova', group: null, tags: null, aliases: null, properties: null, inferred: null, confidence: null };
  const rel = { from: 'loja.api', to: 'nova', type: 'uses', tags: null, properties: { a: null }, inferred: null, confidence: null };
  const view = { key: 'v', notation: 'c4', level: 'landscape', title: null, scope: null, focus: null, steps: null, groups: null };
  const plan = planMerge(shop(), delta({ elements: [el], relationships: [rel] }, { views: [view] }), TODAY);
  assert.equal(plan.blocked, false);
  const { raw } = applyPlan(shop(), plan, TODAY);
  const added = [find(raw, 'nova'), raw.model.relationships.find(r => r.from === 'nova' || r.to === 'nova'), raw.views.find(v => v.key === 'v')];
  for (const x of added) assert.doesNotMatch(JSON.stringify(x), /null/);
  assert.ok(!('group' in added[0]) && !('properties' in added[1]));
});

test('base com "elements", "relationships", "tags" ou "properties" malformados não quebra nem perde o que tinha', () => {
  const d = delta({ elements: [{ id: 'loja.api', type: 'c4:container', tags: ['k'], properties: { p: '1' } }] });
  for (const model of [[], { elements: {} }, { elements: [], relationships: {} }, { elements: 'x' }]) {
    assert.throws(() => planMerge({ archlens: '2.0', name: 'x', model }, d, TODAY), e => e.code === 'E_SCHEMA', JSON.stringify(model));
  }
  for (const [field, wrongs] of Object.entries({ tags: ['zz', {}], properties: ['zz', ['a'], 5] })) {
    for (const wrong of wrongs) {
      const base = shop();
      find(base, 'loja.api')[field] = wrong;
      const plan = planMerge(base, d, TODAY);
      assert.equal(plan.blocked, true, `${field} = ${JSON.stringify(wrong)}`);
      assert.ok(plan.errors.some(e => e.code === 'E_SCHEMA' && e.path.endsWith(field)));
    }
  }
  const base = shop();
  Object.assign(find(base, 'loja.api'), { tags: '', properties: '' });
  const api = find(applyPlan(base, planMerge(base, d, TODAY), TODAY).raw, 'loja.api');
  assert.deepEqual([api.tags, api.properties], [['k'], { p: '1' }]);
});
