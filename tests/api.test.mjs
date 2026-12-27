import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { plan, planOn, finalize, finalizeOn, answersOf, isFinal, apply, preview, previewOn, show, showOn, query, queryOn } from '../scripts/lib/api.ts';
import { planMerge, applyPlan, canonicalJson, relationshipIds, openQuestions } from '../scripts/lib/merge.ts';
import { applyOps, contentVersion, diffRaw } from '../scripts/lib/store/ops.ts';
import { describeItem } from '../scripts/lib/merge-report.ts';
import { docHash } from '../scripts/lib/node-doc.ts';
import { END } from '../scripts/lib/store/markdown-page.ts';
import { conflictError } from '../scripts/lib/store/contract.ts';
import { subgraphOf } from '../scripts/lib/store/snapshot.ts';
import { fileURLToPath } from 'node:url';
import { resolveBase, openStore } from '../scripts/lib/store/index.ts';
import { asBase } from './helpers.mjs';
import { memoryBase, memoryConnector } from './memory-connector.mjs';

const shop = () => asBase(JSON.parse(readFileSync(new URL('./fixtures/shop.json', import.meta.url))));
const SRC = { kind: 'prompt', ref: 'rodada 1', date: '2026-10-01' };
const TODAY = { today: '2026-10-01' };
const delta = (model = {}, extra = {}) => ({ 'archlens-delta': '1.0', source: SRC, summary: 'teste',
  model: { elements: [], relationships: [], ...model }, ...extra });
const answer = (p, map) => { for (const it of p.items) if (it.key in map) it.resolution = map[it.key]; return p; };
const answersMap = p => new Map(p.items.filter(i => i.resolution != null).map(i => [i.key, i.resolution]));

const renameApi = () => delta({ elements: [{ id: 'loja.api', type: 'c4:container', name: 'API Nova' }] });
const addCache = () => delta({ elements: [{ id: 'loja.cache', type: 'c4:container', name: 'Cache', parent: 'loja' }] });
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
const dupDelta = () => delta({
  elements: [{ id: 'api-agenda', type: 'c4:container', name: 'API Agendamento', parent: 'sys' }],
  relationships: [{ from: 'api-agenda', to: 'sys.db', type: 'uses', description: 'grava' }],
});

test('an unanswered plan is open and equals merge --plan', async () => {
  const store = memoryBase(shop());
  const d = renameApi();
  const { plan: p } = await plan(store, d, TODAY);
  const storeVersion = contentVersion({ raw: shop(), notes: {} });
  assert.deepEqual(p, { ...planMerge(shop(), d, { base: 'architecture', storeVersion, today: '2026-10-01' }), state: 'open' });
  assert.equal(p.state, 'open');
  assert.ok(!('ops' in p) && !('entry' in p));
  assert.equal(isFinal(p), false);
});

test('a plan with every question answered is final, with store ops ending in appendHistory', async () => {
  const d = renameApi();
  const open = (await plan(memoryBase(shop()), d, TODAY)).plan;
  const key = open.items.find(i => i.class === 'conflict').key;
  const { plan: p } = await plan(memoryBase(shop()), d, { ...TODAY, answers: answersMap(answer(open, { [key]: 'keep' })) });
  assert.equal(p.state, 'final');
  assert.equal(isFinal(p), true);
  assert.equal(p.ops.at(-1).op, 'appendHistory');
  assert.deepEqual(p.ops.at(-1).entry, p.entry);
  assert.deepEqual(p.entry, applyPlan(shop(), p, TODAY).entry);
});

test('a delta without questions is final on the first plan', async () => {
  const { plan: p } = await plan(memoryBase(shop()), addCache(), TODAY);
  assert.equal(p.state, 'final');
  assert.ok(p.ops.some(o => o.op === 'upsertElement' && o.element.id === 'loja.cache'));
  assert.equal(p.ops.at(-1).op, 'appendHistory');
});

test('a blocked plan stays open', async () => {
  const d = delta({ relationships: [{ from: 'loja', to: 'nao-existe', type: 'uses' }] });
  const { plan: p } = await plan(memoryBase(shop()), d, TODAY);
  assert.equal(p.blocked, true);
  assert.equal(p.state, 'open');
  assert.ok(!('ops' in p));
});

test('a duplicate answered same can reopen the plan with follow-up questions', async () => {
  const open = (await plan(memoryBase(agendaBase()), dupDelta(), TODAY)).plan;
  assert.equal(open.state, 'open');
  answer(open, { 'dup:api-agenda': 'same', 'el:api-agenda:name': 'keep' });
  const { plan: p } = await plan(memoryBase(agendaBase()), dupDelta(), { ...TODAY, answers: answersMap(open) });
  assert.equal(p.state, 'open');
  const rel = p.items.find(i => i.key === 'rel:0:description');
  assert.equal(rel.resolution, null);
});

test('a plan that changes nothing is final with no ops and no entry', async () => {
  const { plan: p } = await plan(memoryBase(shop()), delta(), TODAY);
  assert.equal(p.state, 'final');
  assert.deepEqual(p.ops, []);
  assert.equal(p.entry, null);
});

test('a plan on a missing base has storeVersion null and starts with setManifest', async () => {
  const store = memoryBase(null);
  const { plan: p } = await plan(store, delta({ elements: [{ id: 'novo', type: 'c4:softwareSystem', name: 'Novo' }] }), TODAY);
  assert.equal(p.storeVersion, null);
  assert.equal(p.state, 'final');
  assert.equal(p.ops[0].op, 'setManifest');
});

test('answersOf reads open and final plans alike; without a delta it uses the plan\'s', async () => {
  const d = renameApi();
  const open = (await plan(memoryBase(shop()), d, TODAY)).plan;
  const key = open.items.find(i => i.class === 'conflict').key;
  answer(open, { [key]: 'keep' });
  const { plan: fin } = await plan(memoryBase(shop()), d, { ...TODAY, answers: answersMap(open) });
  const a = answersOf(open), b = answersOf(fin);
  assert.deepEqual(a.answers, b.answers);
  assert.equal(a.answers.get(key), 'keep');
  assert.deepEqual(a.delta, open.delta);
  assert.equal(a.otherDelta, false);
  assert.equal(answersOf(fin, d).otherDelta, false);
  const other = answersOf(fin, addCache());
  assert.equal(other.otherDelta, true);
  assert.deepEqual(other.delta, addCache());
});

test('answers that no longer match are ignored and leave the plan open', async () => {
  const { plan: p } = await plan(memoryBase(agendaBase()), dupDelta(), { ...TODAY, answers: new Map([['nao:existe', 'x'], ['dup:api-agenda', 'talvez']]) });
  assert.equal(p.items.find(i => i.key === 'dup:api-agenda').resolution, null);
  assert.equal(p.state, 'open');
});

test('answersOf refuses what is not a plan', () => {
  assert.throws(() => answersOf(renameApi()), e => e.code === 'E_PLAN_SCHEMA');
  assert.throws(() => answersOf(null), e => e.code === 'E_PLAN_SCHEMA');
});

test('finalize keeps applyPlan errors for pending answers and stale plans', async () => {
  const d = renameApi();
  const open = (await plan(memoryBase(shop()), d, TODAY)).plan;
  await assert.rejects(() => finalize(memoryBase(shop()), open, TODAY), e => e.code === 'E_PLAN_PENDING');
  const key = open.items.find(i => i.class === 'conflict').key;
  answer(open, { [key]: 'keep' });
  const { plan: fin } = await finalize(memoryBase(shop()), open, TODAY);
  assert.equal(fin.state, 'final');
  assert.equal(fin.ops.at(-1).op, 'appendHistory');
  // store changed since the plan: version mismatch
  const moved = shop();
  moved.model.elements.push({ id: 'x', type: 'c4:softwareSystem', name: 'X' });
  await assert.rejects(() => finalize(memoryBase(moved), open, TODAY), e => e.code === 'E_STORE_CONFLICT');
  // plan without storeVersion: applyPlan checks the base hash
  const legacy = structuredClone(open);
  delete legacy.storeVersion;
  await assert.rejects(() => finalize(memoryBase(moved), legacy, TODAY), e => e.code === 'E_PLAN_STALE');
});

// --- apply ---
const find = (r, id) => {
  let hit;
  const walk = list => list.forEach(e => { if (e.id === id) hit = e; walk(e.children || []); });
  walk(r.model.elements);
  return hit;
};
const parallelBase = () => {
  const base = shop();
  base.model.relationships.push(
    { from: 'pagamentos', to: 'cliente', type: 'serving', description: 'lê' },
    { from: 'pagamentos', to: 'cliente', type: 'serving', description: 'grava' },
  );
  return base;
};
const aliased = () => { const b = shop(); find(b, 'loja.api').aliases = ['orders-service']; return b; };
// The ops carry the generated id of each relationship they write, which merge --apply leaves implicit: same base.
const sameBase = raw => {
  const out = structuredClone(raw);
  const ids = relationshipIds(out);
  for (const r of out.model.relationships) if (r.id === ids.get(r)) delete r.id;
  return canonicalJson(out);
};
const finalPlan = async (store, d, answers) => (await plan(store, d, { ...TODAY, answers: new Map(Object.entries(answers ?? {})) })).plan;

test('apply writes only through the connector and never replays the merge', async () => {
  const store = memoryBase(shop());
  const { plan: p } = await plan(store, addCache(), TODAY);
  const hollow = { ...p, delta: {}, items: [] };
  store.calls.length = 0;
  const res = await apply(store, hollow);
  assert.ok(store.calls.every(c => ['read', 'version', 'apply'].includes(c)), store.calls.join());
  assert.ok(store.calls.includes('apply'));
  assert.deepEqual(res.entry, p.entry);
  assert.ok(find((await store.read()).raw, 'loja.cache'));
});

// base, delta and answers of the merge-test scenarios; each one must end up with the same base through the api as
// through planMerge + applyPlan (a "same" answer needs a second plan, as in the real flow).
const SCENARIOS = {
  'enrich by id': [shop, delta({ elements: [{ id: 'loja.api', type: 'c4:container', description: 'Pedidos e checkout', tags: ['core'] }] }), {}],
  'conflict take': [shop, delta({ elements: [{ id: 'loja.api', technology: 'Kotlin' }] }), { 'el:loja.api:technology': 'take' }],
  'conflict value': [shop, delta({ elements: [{ id: 'loja.api', technology: 'Kotlin' }] }), { 'el:loja.api:technology': 'value:Kotlin / Spring Boot' }],
  'new element': [shop, delta({ elements: [{ id: 'loja.worker', type: 'c4:container', name: 'Worker', parent: 'loja', technology: 'Node.js' }] }), {}],
  'alias matching': [aliased, delta({ elements: [
    { id: 'orders-worker', type: 'c4:component', name: 'Consumidor', parent: 'orders-service' },
    { id: 'orders-service', type: 'c4:container', description: 'Pedidos' },
    { id: 'gw', type: 'c4:softwareSystem', aliases: ['pagamentos'] },
  ] }), {}],
  'removed element moves relationships': [shop, delta({ elements: [{ id: 'gateway-pag', type: 'c4:softwareSystem', name: 'Gateway Pagamentos', external: true }],
    relationships: [{ from: 'loja.api', to: 'gateway-pag', type: 'uses', description: 'cobra' }] },
  { ops: [{ op: 'remove', id: 'pagamentos', reason: 'substituído por gateway-pag' }] }), { 'op:0': 'yes' }],
  'uses matches serving': [shop, delta({ relationships: [{ from: 'loja.api', to: 'k8s', type: 'uses', technology: 'containerd' }] }), {}],
  'relationship conflict': [shop, delta({ relationships: [
    { from: 'cliente', to: 'loja.web', description: 'Navega e compra' },
    { from: 'loja.api.checkout', to: 'loja.api.catalogo', description: 'Consulta preço' },
  ] }), { 'rel:0:description': 'keep' }],
  'views and assumptions': [aliased, delta({}, {
    views: [{ key: 'comp', notation: 'c4', level: 'component', scope: 'orders-service' },
      { key: 'ctx', notation: 'c4', level: 'context', scope: 'loja', title: 'Contexto' }],
    assumptions: ['O ERP é SaaS'],
  }), { 'view:ctx': 'take' }],
  'rename and alias': [shop, delta({}, { ops: [{ op: 'rename', id: 'loja.api', name: 'Orders API' }, { op: 'alias', id: 'loja.api', add: ['orders-service'] }] }), {}],
  'status': [shop, delta({}, { ops: [
    { op: 'status', id: 'pagamentos', status: 'deprecated', reason: 'troca de adquirente' },
    { op: 'status', id: 'k8s', status: 'retired', reason: 'migrado para ECS' },
  ] }), { 'op:1': 'no' }],
  'remove cascade': [shop, delta({}, { ops: [{ op: 'remove', id: 'loja.api' }] }), { 'op:0': 'yes' }],
  'remove relationship id': [shop, delta({}, { ops: [{ op: 'remove', id: 'k8s-serving-loja.api' }] }), { 'op:0': 'yes' }],
  'duplicate same with relationship': [agendaBase, dupDelta(), { 'dup:api-agenda': 'same', 'el:api-agenda:name': 'keep', 'rel:0:description': 'take' }],
  'remove parallel relationship': [parallelBase, delta({}, { ops: [{ op: 'remove', id: 'pagamentos-serving-cliente#2' }] }), { 'op:0': 'yes' }],
  'duplicate same adds aliases': [agendaBase, delta({ elements: [{ id: 'api-agenda', type: 'c4:container', name: 'API Agendamento', parent: 'sys' }] }),
    { 'dup:api-agenda': 'same', 'el:api-agenda:name': 'keep' }],
};

for (const [name, [base, d, answers]] of Object.entries(SCENARIOS)) {
  test(`apply reproduces merge --apply: ${name}`, async () => {
    const store = memoryBase(base());
    const given = new Map(Object.entries(answers));
    let p = (await plan(store, d, { ...TODAY, answers: given })).plan;
    if (p.state === 'open') p = (await plan(store, d, { ...TODAY, answers: answersOf(p).answers })).plan;
    assert.equal(p.state, 'final', JSON.stringify(p.items.filter(i => 'resolution' in i && i.resolution == null)));
    let ref = planMerge(base(), d, { ...TODAY, answers: given });
    if (Object.keys(answers).some(k => k.startsWith('dup:'))) ref = planMerge(base(), d, { ...TODAY, answers: answersMap(ref) });
    await apply(store, p);
    assert.equal(sameBase((await store.read()).raw), sameBase(applyPlan(base(), ref, TODAY).raw));
  });
}

test('apply reproduces merge --apply for telemedicina delta-02', async () => {
  const dir = fileURLToPath(new URL('../examples/telemedicina/', import.meta.url));
  const loaded = await openStore(resolveBase('ARCHITECTURE.md', { cwd: dir })).read();
  const base = () => structuredClone(loaded.raw);
  const d = JSON.parse(readFileSync(new URL('../examples/telemedicina/delta-02.json', import.meta.url)));
  const open = planMerge(base(), d, TODAY);
  const byN = { 3: 'take', 5: 'same', 6: 'keep', 12: 'yes' };
  const fill = p => { for (const it of p.items) if (it.n in byN && 'resolution' in it) it.resolution = byN[it.n]; return p; };
  const second = planMerge(base(), d, { ...TODAY, answers: answersMap(fill(open)) });
  const refPlan = planMerge(base(), d, { ...TODAY, answers: answersMap(fill(second)) });
  const mem = memoryBase(loaded.raw);
  const answers = new Map(answersMap(fill(second)));
  let p = (await plan(mem, d, { ...TODAY, answers })).plan;
  if (p.state === 'open') p = (await plan(mem, d, { ...TODAY, answers: new Map([...answers, ...answersOf(fill(p)).answers]) })).plan;
  assert.equal(p.state, 'final', JSON.stringify(p.items.filter(i => i.resolution === null)));
  await apply(mem, p);
  assert.equal(sameBase((await mem.read()).raw), sameBase(applyPlan(base(), refPlan, TODAY).raw));
});

test('apply refuses a stale plan and writes nothing', async () => {
  const store = memoryBase(shop());
  const { plan: p } = await plan(store, addCache(), TODAY);
  await apply(memoryBase(shop()), p); // sanity: the plan is good on the base it was made for
  const moved = shop();
  moved.model.elements.push({ id: 'x', type: 'c4:softwareSystem', name: 'X' });
  const other = memoryBase(moved);
  const before = contentVersion(await other.read());
  await assert.rejects(() => apply(other, p), e => e.code === 'E_STORE_CONFLICT' && /nada foi gravado/.test(e.message)
    && /archlens plan <base> --answers <plano> --out <novo>/.test(e.message));
  assert.equal(contentVersion(await other.read()), before);
});

test('apply refuses a plan made for another base', async () => {
  const { plan: p } = await plan(memoryBase(shop()), addCache(), TODAY);
  await assert.rejects(() => apply(memoryBase(agendaBase()), p), e => e.code === 'E_STORE_CONFLICT');
  await assert.rejects(() => apply(memoryBase(null), p), e => e.code === 'E_STORE_CONFLICT');
});

test('apply creates a missing base', async () => {
  const d = delta({ elements: [{ id: 'novo', type: 'c4:softwareSystem', name: 'Novo' }] }, { name: 'Nova base' });
  const store = memoryBase(null);
  const { plan: p } = await plan(store, d, TODAY);
  const res = await apply(store, p);
  assert.equal((await store.read()).raw.name, 'Nova base');
  assert.ok(find((await store.read()).raw, 'novo'));
  assert.deepEqual(res.entry, p.entry);
});

test('apply refuses an open plan', async () => {
  const store = memoryBase(shop());
  const { plan: p } = await plan(store, renameApi(), TODAY);
  await assert.rejects(() => apply(store, p), e => e.code === 'E_PLAN_OPEN' && /1 pergunta\(s\) sem resposta: item\(ns\) 1;/.test(e.message)
    && /archlens plan <base> --answers <plano> --out <novo>/.test(e.message));
  assert.ok(!store.calls.includes('apply'));
});

test('apply names the real reason for an open plan: blocked by the delta, or answered but not closed', async () => {
  const store = memoryBase(shop());
  const blocked = (await plan(store, delta({ relationships: [{ from: 'loja', to: 'nao-existe', type: 'uses' }] }), TODAY)).plan;
  await assert.rejects(() => apply(store, blocked), e => e.code === 'E_PLAN_OPEN' && /bloqueado por erros do delta/.test(e.message));
  const open = (await plan(store, renameApi(), TODAY)).plan;
  const answered = answer(structuredClone(open), { [open.items.find(i => i.class === 'conflict').key]: 'keep' });
  for (const p of [answered, (({ state, ...rest }) => rest)(answered)]) { // the second is a plan from before e.3 (no state)
    await assert.rejects(() => apply(store, p), e => e.code === 'E_PLAN_OPEN' && /todas as perguntas já têm resposta/.test(e.message)
      && !/bloqueado/.test(e.message) && /archlens plan <base> --answers <plano> --out <novo>/.test(e.message));
  }
  assert.ok(!store.calls.includes('apply'));
});

test('a final plan without ops is not final', async () => {
  const store = memoryBase(shop());
  const { plan: p } = await plan(store, addCache(), TODAY);
  const { ops, ...noOps } = p;
  assert.equal(isFinal(noOps), false);
  await assert.rejects(() => apply(store, noOps), e => e.code === 'E_PLAN_OPEN');
  await assert.doesNotReject(() => preview(store, { plan: noOps })); // read as an open plan, not as a TypeError on ops
});

test('apply refuses what is not a plan', async () => {
  const store = memoryBase(shop());
  await assert.rejects(() => apply(store, renameApi()), e => e.code === 'E_PLAN_SCHEMA');
  await assert.rejects(() => apply(store, {}), e => e.code === 'E_PLAN_SCHEMA');
});

test('apply with no ops returns without touching the connector', async () => {
  const store = memoryBase(shop());
  const { plan: p } = await plan(store, delta(), TODAY);
  store.calls.length = 0;
  assert.deepEqual(await apply(store, p), { version: null, entry: null, preserved: [] });
  assert.ok(!store.calls.includes('apply'));
});

test('apply refuses a hand-edited plan that breaks the model', async () => {
  const store = memoryBase(shop());
  const { plan: p } = await plan(store, addCache(), TODAY);
  const bad = { ...p, ops: [{ op: 'upsertRelationship', relationship: { id: 'x-serving-loja', from: 'nao-existe', to: 'loja', type: 'serving' } }, ...p.ops] };
  const before = contentVersion(await store.read());
  await assert.rejects(() => apply(store, bad), e => e.code === 'E_MERGE_INVALID' && e.errors.length > 0);
  assert.equal(contentVersion(await store.read()), before);
});

test('apply words a conflict raised by the connector itself like a stale plan', async () => {
  const store = memoryBase(shop());
  const { plan: p } = await plan(store, addCache(), TODAY);
  const racing = { ...store, apply: () => { throw conflictError(p.storeVersion, 'sha256:abc'); } };
  await assert.rejects(() => apply(racing, p), e => e.code === 'E_STORE_CONFLICT' && /a base mudou depois do plano \(/.test(e.message));
});

test('apply não lê a base por fora do conector', async () => {
  for (const store of [memoryBase(shop()), memoryConnector({ raw: shop(), notes: {} })]) {
    const { plan: p } = await plan(store, addCache(), TODAY);
    store.calls.length = 0;
    assert.equal((await apply(store, p)).entry.summary, 'teste');
    assert.deepEqual(store.calls, ['apply']);
  }
});

test('conflito: os nomes vêm da base que o conector viu, sem outra leitura', async () => {
  const other = shop();
  find(other, 'loja').name = 'Loja Outra';
  const { plan: p } = await plan(memoryConnector({ raw: shop(), notes: {} }), addCache(), TODAY);
  p.objects = { ...p.objects, ...Object.fromEntries(memoryConnector(null).objectVersions(['element:loja'], { raw: shop() })) };
  const store = memoryConnector({ raw: other, notes: {} });
  await assert.rejects(() => apply(store, p), e => {
    assert.equal(e.code, 'E_STORE_CONFLICT');
    assert.match(e.message, /em 1 objeto\(s\) que ele lê ou grava: "Loja Outra" \(loja\): alterado depois do plano; nada foi gravado/);
    assert.ok(!Object.keys(e).includes('base'), 'a base não vai junto para log nem resposta');
    return true;
  });
  assert.deepEqual(store.calls, ['apply']);
  const base = memoryBase(other);
  const { plan: whole } = await plan(memoryBase(shop()), addCache(), TODAY);
  await assert.rejects(() => apply(base, whole), new RegExp(`a base mudou depois do plano \\(${whole.storeVersion.slice(7, 19)} → ${contentVersion({ raw: other }).slice(7, 19)}\\)`));
  assert.deepEqual(base.calls, ['apply']);
});

test('conflito e possível duplicata juntos aparecem na mesma mensagem', async () => {
  const { plan: p } = await plan(memoryConnector({ raw: shop(), notes: {} }), addCache(), TODAY);
  p.objects = { ...p.objects, ...Object.fromEntries(memoryConnector(null).objectVersions(['element:loja'], { raw: shop() })) };
  const other = shop();
  find(other, 'loja').name = 'Loja Outra';
  other.model.elements.push({ ...find(other, 'loja.api'), id: 'loja.cache2', name: 'Cache' });
  await assert.rejects(() => apply(memoryConnector({ raw: other, notes: {} }), p), e => {
    assert.match(e.message, /em 2 objeto\(s\) que ele lê ou grava: "Loja Outra" \(loja\): alterado depois do plano; "Cache" \(loja\.cache\): possível duplicata de "Cache" \(loja\.cache2\), que não estava na base do plano; nada foi gravado/);
    assert.equal(e.conflicts.length, 2);
    return true;
  });
});

test('the preview of a final plan has its changes and no pending questions', async () => {
  const store = memoryBase(shop());
  const p = await finalPlan(store, addCache());
  assert.ok(isFinal(p));
  store.calls.length = 0;
  const res = await preview(store, { plan: p });
  assert.equal(res.preview.pending.size, 0);
  assert.ok(p.entry.added.length);
  for (const id of p.entry.added) assert.equal(res.preview.changes.get(id)?.kind, 'added', id);
  assert.ok(!store.calls.includes('apply'));
  assert.equal(res.warning, undefined);
  await store.apply(p.ops, { baseVersion: await store.version() });
  assert.match((await preview(store, { plan: p })).warning, /base mudou/);
});

// --- Documentation of a node: over a real vault, the only connector family that keeps it. ---
const API_PAGE = 'application-component/loja.api.md';
const docVault = async (docs = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-doc-'));
  writeFileSync(join(dir, 'archlens.json'), JSON.stringify({ archlens: '2.0', name: 'x', store: { kind: 'markdown' } }));
  const c = openStore(resolveBase(dir));
  await c.apply(diffRaw(await c.read(), { raw: shop(), notes: {}, docs }), { baseVersion: await c.version() });
  return { dir, store: () => openStore(resolveBase(dir)) };
};
const docOfPage = (dir, rel = API_PAGE) => { const t = readFileSync(join(dir, rel), 'utf8'); return t.slice(t.indexOf(END) + END.length).trim(); };
/** What a person does in the editor: only the part after the archlens block changes. */
const editPage = (dir, text, rel = API_PAGE) => {
  const t = readFileSync(join(dir, rel), 'utf8');
  writeFileSync(join(dir, rel), `${t.slice(0, t.indexOf(END) + END.length)}\n\n${text}\n`);
};
const docDelta = (text, id = 'loja.api', extra = {}, model = {}) => delta(model, { docs: [{ id, text }], ...extra });
const docKey = (text, id = 'loja.api') => `doc:${id}:${docHash(text).slice(7, 19)}`;
const replan = async (store, d, p, map) => (await plan(store, d, { ...TODAY, answers: answersOf(answer(structuredClone(p), map)).answers })).plan;

test('nó sem texto: plano final direto, grava e registra na rodada', async () => {
  const { dir, store } = await docVault();
  const { plan: p } = await plan(store(), docDelta('Texto novo'), TODAY);
  assert.equal(p.state, 'final');
  assert.equal(openQuestions(p).length, 0);
  assert.deepEqual(p.ops.map(o => o.op), ['putDoc', 'appendHistory']);
  assert.ok('doc:loja.api' in p.objects && p.objects['doc:loja.api'] === null);
  const res = await apply(store(), p);
  assert.deepEqual(res.entry.docs, ['loja.api']);
  assert.ok(!JSON.stringify(res.entry).includes('Texto novo'), 'a rodada não copia o texto');
  assert.equal(docOfPage(dir), 'Texto novo');
  assert.deepEqual((await store().read()).raw.changelog.at(-1).docs, ['loja.api']);
});

test('trocar texto existente abre pergunta com a diferença', async () => {
  const { store } = await docVault({ 'loja.api': 'A' });
  const { plan: p } = await plan(store(), docDelta('B'), TODAY);
  assert.equal(p.state, 'open');
  const [q] = openQuestions(p);
  assert.equal(q.key, `doc:loja.api:${docHash('A').slice(7, 19)}`);
  assert.equal(q.base, 'A');
  assert.equal(q.delta, 'B');
});

test('keep não grava; take grava', async () => {
  const { dir, store } = await docVault({ 'loja.api': 'A' });
  const d = docDelta('B');
  const open = (await plan(store(), d, TODAY)).plan;
  const kept = await replan(store(), d, open, { [docKey('A')]: 'keep' });
  assert.equal(kept.state, 'final');
  assert.deepEqual(kept.ops, []);
  assert.equal(kept.entry, null);
  assert.equal((await apply(store(), kept)).entry, null);
  assert.equal(docOfPage(dir), 'A');
  const taken = await replan(store(), d, open, { [docKey('A')]: 'take' });
  assert.deepEqual(taken.ops.map(o => o.op), ['putDoc', 'appendHistory']);
  await apply(store(), taken);
  assert.equal(docOfPage(dir), 'B');
});

test('um plano que toca a documentação de um nó não emite putDoc para os outros', async () => {
  const { dir, store } = await docVault({ 'loja.api': 'A', 'loja.web': 'Texto da web' });
  const d = docDelta('B');
  const p = await replan(store(), d, (await plan(store(), d, TODAY)).plan, { [docKey('A')]: 'take' });
  assert.deepEqual(p.ops.filter(o => o.op === 'putDoc').map(o => o.id), ['loja.api']);
  await apply(store(), p);
  assert.equal(docOfPage(dir, 'application-component/loja.web.md'), 'Texto da web');
  const fields = (await plan(store(), renameApi(), { ...TODAY, answers: new Map([['el:loja.api:name', 'take']]) })).plan;
  assert.ok(!fields.ops.some(o => o.op === 'putDoc'), 'um plano sem docs no delta não mexe em documentação nenhuma');
});

test('limpar é explícito e conta como troca', async () => {
  const { dir, store } = await docVault({ 'loja.api': 'A' });
  const d = docDelta('');
  const open = (await plan(store(), d, TODAY)).plan;
  assert.equal(open.state, 'open');
  assert.equal(openQuestions(open)[0].key, docKey('A'));
  const res = await apply(store(), await replan(store(), d, open, { [docKey('A')]: 'take' }));
  assert.deepEqual(res.entry.docs, ['loja.api']);
  assert.equal(docOfPage(dir), '');
  assert.equal(await store().readDoc('loja.api'), null);
});

test('edição depois do plano final recusa com E_STORE_CONFLICT e preserva o texto', async () => {
  const { dir, store } = await docVault({ 'loja.api': 'A' });
  const d = docDelta('B');
  const p = await replan(store(), d, (await plan(store(), d, TODAY)).plan, { [docKey('A')]: 'take' });
  editPage(dir, 'Editado à mão');
  await assert.rejects(() => apply(store(), p), e => e.code === 'E_STORE_CONFLICT' && /documentação de "API" \(loja\.api\)/.test(e.message) && !e.message.includes('doc:loja.api'));
  assert.equal(docOfPage(dir), 'Editado à mão');
});

test('nó vazio ao planejar e preenchido depois também recusa', async () => {
  const { dir, store } = await docVault();
  const { plan: p } = await plan(store(), docDelta('Novo'), TODAY);
  editPage(dir, 'Escrito à mão');
  await assert.rejects(() => apply(store(), p), e => e.code === 'E_STORE_CONFLICT');
  assert.equal(docOfPage(dir), 'Escrito à mão');
});

test('resposta antiga não vale para texto que mudou: replanejar reabre a pergunta', async () => {
  const { dir, store } = await docVault({ 'loja.api': 'A' });
  const d = docDelta('B');
  const open = (await plan(store(), d, TODAY)).plan;
  const answered = answer(structuredClone(open), { [docKey('A')]: 'take' });
  editPage(dir, 'A2');
  const again = (await plan(store(), d, { ...TODAY, answers: answersOf(answered).answers })).plan;
  assert.equal(again.state, 'open');
  assert.equal(openQuestions(again)[0].key, docKey('A2'));
  await assert.rejects(() => finalize(store(), answered, TODAY), e => e.code === 'E_PLAN_REPLAN', 'fechar o plano antigo sobre o texto novo também recusa');
});

test('plano aberto com nó vazio e preenchido antes de fechar não sobrescreve', async () => {
  const { dir, store } = await docVault();
  const d = docDelta('Novo', 'loja.api', {}, { elements: [{ id: 'loja.api', type: 'c4:container', name: 'API Nova' }] });
  const open = (await plan(store(), d, TODAY)).plan;
  assert.equal(open.state, 'open');
  const answered = answer(structuredClone(open), { 'el:loja.api:name': 'take' });
  editPage(dir, 'Escrito à mão');
  await assert.rejects(() => finalize(store(), answered, TODAY), e => e.code === 'E_PLAN_REPLAN');
  assert.equal((await plan(store(), d, { ...TODAY, answers: answersOf(answered).answers })).plan.state, 'open');
  assert.equal(docOfPage(dir), 'Escrito à mão');
});

for (const answerGiven of ['keep', 'take']) {
  test(`texto esvaziado à mão depois de responder ${answerGiven}: fechar o plano recusa e nada é gravado`, async () => {
    const { dir, store } = await docVault({ 'loja.api': 'A' });
    const d = docDelta('B');
    const answered = answer(structuredClone((await plan(store(), d, TODAY)).plan), { [docKey('A')]: answerGiven });
    editPage(dir, '');
    await assert.rejects(() => finalize(store(), answered, TODAY), e => e.code === 'E_PLAN_REPLAN' && /documentação de "loja\.api" mudou/.test(e.message) && !e.message.includes('same'));
    assert.equal(docOfPage(dir), '');
  });

  test(`texto esvaziado à mão depois de responder ${answerGiven}: replanejar reabre a decisão`, async () => {
    const { dir, store } = await docVault({ 'loja.api': 'A' });
    const d = docDelta('B');
    const answered = answer(structuredClone((await plan(store(), d, TODAY)).plan), { [docKey('A')]: answerGiven });
    editPage(dir, '');
    const again = (await plan(store(), d, { ...TODAY, answers: answersOf(answered).answers })).plan;
    assert.equal(again.state, 'open');
    const [q] = openQuestions(again);
    assert.equal(q.key, docKey(''));
    assert.equal(q.base, '');
    assert.match(describeItem(q), /documentação de loja\.api: o texto foi esvaziado depois da resposta anterior; gravar o texto novo\? {2}→ keep \| take/);
  });
}

test('a decisão reaberta sobre o texto esvaziado vale: keep não grava, take grava', async () => {
  const { dir, store } = await docVault({ 'loja.api': 'A' });
  const d = docDelta('B');
  const answered = answer(structuredClone((await plan(store(), d, TODAY)).plan), { [docKey('A')]: 'keep' });
  editPage(dir, '');
  const again = (await plan(store(), d, { ...TODAY, answers: answersOf(answered).answers })).plan;
  const kept = await replan(store(), d, again, { [docKey('')]: 'keep' });
  assert.equal(kept.state, 'final');
  assert.deepEqual(kept.ops, []);
  const taken = await replan(store(), d, again, { [docKey('')]: 'take' });
  assert.deepEqual(taken.ops.map(o => o.op), ['putDoc', 'appendHistory']);
  assert.equal(taken.objects['doc:loja.api'], null);
  await apply(store(), taken);
  assert.equal(docOfPage(dir), 'B');
});

test('texto igual ao do delta na revisão e esvaziado à mão depois: fechar o plano recusa', async () => {
  const { dir, store } = await docVault({ 'loja.api': 'A' });
  const d = docDelta('A', 'loja.api', {}, { elements: [{ id: 'loja.api', type: 'c4:container', name: 'API Nova' }] });
  const answered = answer(structuredClone((await plan(store(), d, TODAY)).plan), { 'el:loja.api:name': 'take' });
  editPage(dir, '');
  await assert.rejects(() => finalize(store(), answered, TODAY), e => e.code === 'E_PLAN_REPLAN');
  assert.equal(docOfPage(dir), '');
});

test('plano que só muda campo do nó aplica depois de edição direta e mantém o texto', async () => {
  const { dir, store } = await docVault({ 'loja.api': 'A' });
  const p = (await plan(store(), renameApi(), { ...TODAY, answers: new Map([['el:loja.api:name', 'take']]) })).plan;
  assert.equal(p.state, 'final');
  assert.ok(!Object.keys(p.objects).some(r => r.startsWith('doc:')));
  editPage(dir, 'Editado à mão');
  await apply(store(), p);
  assert.equal((await store().read()).raw.model.elements.find(e => e.id === 'loja.api').name, 'API Nova');
  assert.equal(docOfPage(dir), 'Editado à mão');
});

test('base JSON recusa delta com docs com E_STORE_DOC', async () => {
  const store = openStore(resolveBase(fileURLToPath(new URL('../examples/loja-online/architecture', import.meta.url))));
  assert.equal(store.supportsDocs, false);
  const refused = e => e.code === 'E_STORE_DOC' && e.message.includes('store convert');
  const d = docDelta('Texto');
  await assert.rejects(() => plan(store, d, TODAY), refused);
  await assert.rejects(() => preview(store, { delta: d }), refused);
  // A plan made elsewhere (a vault that was converted): neither its delta nor its ops get past the JSON base.
  const { plan: p } = await plan((await docVault()).store(), d, TODAY);
  await assert.rejects(() => preview(store, { plan: p }), refused);
  await assert.rejects(() => preview(store, { plan: { ...p, delta: delta() } }), refused);
  await assert.rejects(async () => finalize(store, { ...p, storeVersion: await store.version() }, TODAY), refused);
});

test('id desconhecido, elemento sendo removido e marcador recusam com E_DELTA_DOC', async () => {
  const { dir, store } = await docVault();
  const blocked = async (d, re) => {
    const { plan: p } = await plan(store(), d, TODAY);
    assert.equal(p.blocked, true);
    assert.equal(p.state, 'open');
    const err = p.errors.find(e => e.code === 'E_DELTA_DOC');
    assert.match(err.message, re);
    assert.ok(!err.message.startsWith('E_DELTA_DOC'));
  };
  await blocked(docDelta('x', 'nao.existe'), /"nao\.existe" não existe/);
  await blocked(docDelta('x', 'loja.api', { ops: [{ op: 'remove', id: 'loja.api' }] }), /removido/);
  await blocked(docDelta('x', 'loja.api.checkout', { ops: [{ op: 'remove', id: 'loja.api' }] }), /removido/);
  await blocked(docDelta('antes <!-- archlens:end --> depois'), /marcador/);
  await blocked(docDelta('<!-- archlens:begin -->'), /marcador/);
  await blocked(delta({}, { docs: [{ id: 'loja.api', text: 'a' }, { id: 'loja.api', text: 'b' }] }), /mais de uma vez/);
  assert.equal(docOfPage(dir), '');
});

test('documentação de elemento novo do mesmo delta', async () => {
  const { dir, store } = await docVault();
  const d = docDelta('Texto do cache', 'loja.cache', {}, { elements: [{ id: 'loja.cache', type: 'c4:container', name: 'Cache', parent: 'loja' }] });
  const { plan: p } = await plan(store(), d, TODAY);
  assert.equal(p.state, 'final');
  assert.deepEqual(p.items.filter(i => i.kind === 'doc').map(i => [i.key, i.class]), [['doc:loja.cache', 'enrich']]);
  const res = await apply(store(), p);
  assert.deepEqual(res.entry.added, ['loja.cache']);
  assert.deepEqual(res.entry.docs, ['loja.cache']);
  const [{ type }] = (await store().read()).raw.model.elements.filter(e => e.id === 'loja.cache');
  assert.equal(docOfPage(dir, `${type}/loja.cache.md`), 'Texto do cache');
});

test('a documentação segue o id final: alias do delta chega ao elemento da base', async () => {
  const { dir, store } = await docVault();
  const d = delta({}, { docs: [{ id: 'API de vendas', text: 'Texto' }], ops: [{ op: 'alias', id: 'loja.api', add: ['API de vendas'] }] });
  const { plan: p } = await plan(store(), d, TODAY);
  assert.deepEqual(p.items.filter(i => i.kind === 'doc').map(i => i.target), ['loja.api']);
  await apply(store(), p);
  assert.equal(docOfPage(dir), 'Texto');
});

test('um plano que grava documentação sem "objects" recusa: a versão da base não vê o texto', async () => {
  const { dir, store } = await docVault();
  const { objects, ...p } = (await plan(store(), docDelta('Novo'), TODAY)).plan;
  assert.ok(objects);
  await assert.rejects(() => apply(store(), p), e => e.code === 'E_PLAN_SCHEMA' && e.message.includes('objects'));
  assert.equal(docOfPage(dir), '');
});

test('a prévia de um delta com docs mostra a pergunta pendente sobre o texto da base', async () => {
  const { store } = await docVault({ 'loja.api': 'A' });
  const { preview: p } = await preview(store(), { delta: docDelta('B') });
  assert.deepEqual(p.pending.get('loja.api').map(q => [q.key, q.options]), [[docKey('A'), ['keep', 'take']]]);
  assert.match(p.pending.get('loja.api')[0].question, /documentação de loja\.api: o texto existente será trocado/);
});

test('plan sobre base com listas malformadas sai bloqueado com E_SCHEMA, sem erro de JavaScript', async () => {
  const d = { 'archlens-delta': '1.0', assumptions: ['y'], views: [{ key: 'v', notation: 'c4', level: 'landscape' }] };
  for (const [field, wrongs] of Object.entries({ views: [{}, 'x', [null]], assumptions: [{}, 'x'], changelog: [{}, [null]] })) {
    for (const wrong of wrongs) {
      const { plan: p } = await plan(memoryBase({ ...shop(), [field]: wrong }), d);
      assert.equal(p.blocked, true, field);
      assert.ok(p.errors.some(e => e.code === 'E_SCHEMA' && e.path.startsWith(field)), `${field} = ${JSON.stringify(wrong)}`);
    }
  }
});

test('base com lista vazia escrita como "", false ou 0 recebe o que o delta traz', async () => {
  const d = { 'archlens-delta': '1.0', assumptions: ['y'], views: [{ key: 'v', notation: 'c4', level: 'landscape' }] };
  for (const empty of ['', false, 0, null]) {
    const mem = memoryBase({ ...shop(), views: empty, assumptions: empty });
    const { plan: p } = await plan(mem, d);
    assert.equal(p.blocked, false);
    await apply(mem, p);
    const { raw } = await mem.read();
    assert.deepEqual(raw.assumptions, ['y'], JSON.stringify(empty));
    assert.deepEqual(raw.views.map(v => v.key), ['v'], JSON.stringify(empty));
  }
});

test('as formas puras dão o mesmo que as que leem, sem tocar no conector', async () => {
  const s = memoryBase(shop());
  const base = await s.read();
  const { plan: final } = planOn(s, base, addCache(), TODAY);
  assert.equal(final.state, 'final');
  assert.deepEqual(final, (await plan(s, addCache(), TODAY)).plan);
  assert.deepEqual(finalizeOn(s, base, final, TODAY), await finalize(s, final, TODAY));
  assert.deepEqual(previewOn(s, base, { plan: final }).raw, (await preview(s, { plan: final })).raw);
  assert.equal(showOn(s, base, final), await show(s, final));
  assert.equal(queryOn(base, { element: 'loja.api' }), await query(s, { element: 'loja.api' }));
  s.calls.length = 0;
  planOn(s, base, addCache(), TODAY); finalizeOn(s, base, final, TODAY); previewOn(s, base, { plan: final }); showOn(s, base, final); queryOn(base, { element: 'loja.api' });
  assert.deepEqual(s.calls, []);
});

test('cada operação lê a base uma vez', async () => {
  const { plan: final } = await plan(memoryBase(shop()), addCache(), TODAY);
  const spec = { notation: 'c4', level: 'container', scope: 'loja' };
  for (const run of [s => plan(s, addCache(), TODAY), s => finalize(s, final, TODAY), s => preview(s, { plan: final }), s => show(s, final),
    s => query(s, { element: 'loja.api' }), s => query(s, { spec }), s => assert.rejects(() => query(s, { element: 'loja.apis' }), { code: 'E_UNKNOWN_REF' })]) {
    const s = memoryBase(shop());
    await run(s);
    assert.deepEqual(s.calls, ['read'], String(run));
  }
});
