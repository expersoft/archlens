import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore, resolveBase } from '../scripts/lib/store/index.ts';
import { diffRaw, contentVersion, applyOps } from '../scripts/lib/store/ops.ts';
import { checkExpect, writeSetOf, objectVersionsOf } from '../scripts/lib/store/versions.ts';
import { docHash } from '../scripts/lib/node-doc.ts';
import { plan, apply } from '../scripts/lib/api.ts';

const TODAY = { today: '2026-10-17' };
const CLI = fileURLToPath(new URL('../scripts/archlens.mjs', import.meta.url));
const run = (args, cwd) => spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });

// Two domains that do not touch: vendas and rh.
const base = () => ({
  raw: {
    archlens: '2.0', name: 'Empresa',
    model: {
      elements: [
        { id: 'vendas', type: 'application-component', name: 'Vendas', c4: { kind: 'softwareSystem' } },
        { id: 'vendas.api', type: 'application-component', name: 'API de Vendas', parent: 'vendas', c4: { kind: 'container' } },
        { id: 'rh', type: 'application-component', name: 'Recursos Humanos', c4: { kind: 'softwareSystem' } },
        { id: 'rh.folha', type: 'application-component', name: 'Folha de Pagamento', parent: 'rh', c4: { kind: 'container' } },
      ],
      relationships: [],
    },
    changelog: [{ id: '2026-10-01-01', date: '2026-10-01', summary: 'início', added: [], changed: [], status: {}, removed: [], decisions: [] }],
  },
  notes: {},
});

const folder = async kind => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-versions-'));
  const at = join(dir, 'architecture');
  mkdirSync(at);
  if (kind === 'markdown') writeFileSync(join(at, 'archlens.json'), JSON.stringify({ archlens: '2.0', name: 'x', store: { kind: 'markdown' } }));
  const c = openStore(resolveBase(at, { create: true }));
  await c.apply(diffRaw(await c.read(), base()), { baseVersion: await c.version() });
  return { dir, at, store: () => openStore(resolveBase(at)) };
};

const delta = (model, extra = {}) => ({ 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'r' }, summary: 's',
  model: { elements: [], relationships: [], ...model }, ...extra });
const container = (id, name, parent) => ({ id, type: 'application-component', name, parent, c4: { kind: 'container' } });

/** The final plan of `d`, answering its questions with `answers` (key → resolution; ops default to yes). */
async function finalPlan(store, d, answers = {}) {
  const { plan: p } = await plan(store, d, TODAY);
  if (p.state === 'final') return p;
  const given = new Map(p.items.filter(i => 'resolution' in i).map(i => [i.key, answers[i.key] ?? i.resolution ?? (i.class === 'op' ? 'yes' : null)]));
  const { plan: f } = await plan(store, d, { ...TODAY, answers: given });
  assert.equal(f.state, 'final', JSON.stringify(f.items.filter(i => 'resolution' in i && i.resolution == null)));
  return f;
}

const snapshot = dir => {
  const out = [];
  const walk = d => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else out.push([p, readFileSync(p, 'utf8')]); } };
  walk(dir);
  return out.sort((a, b) => a[0].localeCompare(b[0]));
};
const conflictOf = async fn => {
  try { await fn(); } catch (e) { assert.equal(e.code, 'E_STORE_CONFLICT', e.message); return e; }
  assert.fail('o apply deveria ser recusado');
};

const addVendas = () => delta({ elements: [container('vendas.cache', 'Cache de Pedidos', 'vendas')] });
const addRh = () => delta({ elements: [container('rh.portal', 'Portal do Colaborador', 'rh')] });

test('parallel plans on disjoint domains both apply', async () => {
  const { store } = await folder('markdown');
  const a = await finalPlan(store(), addVendas());
  const b = await finalPlan(store(), addRh());
  await apply(store(), a);
  await apply(store(), b);
  const ids = (await store().read()).raw.model.elements.map(e => e.id);
  assert.ok(ids.includes('vendas.cache') && ids.includes('rh.portal'), ids.join(', '));
});

test('a plan that writes what another wrote is refused, listing the object', async () => {
  const { at, store } = await folder('markdown');
  const a = await finalPlan(store(), delta({ relationships: [{ from: 'vendas.api', to: 'rh.folha', type: 'serving' }] }));
  const b = await finalPlan(store(), delta({ relationships: [{ from: 'vendas.api', to: 'rh', type: 'flow' }] }));
  await apply(store(), a);
  const before = snapshot(at);
  const e = await conflictOf(() => apply(store(), b));
  const c = e.conflicts.find(x => x.ref === 'element:vendas.api');
  assert.ok(c, JSON.stringify(e.conflicts));
  assert.equal(c.planned, b.objects['element:vendas.api']);
  assert.equal(c.current, store().objectVersions(['element:vendas.api'], await store().read()).get('element:vendas.api'));
  assert.notEqual(c.planned, c.current);
  assert.match(e.message, /API de Vendas/);
  assert.match(e.message, /archlens plan <base> --answers <plano> --out <novo>/);
  assert.deepEqual(snapshot(at), before);
});

test('a plan whose duplicate answer relied on an element another renamed is refused', async () => {
  const { store } = await folder('markdown');
  const d = delta({ elements: [container('rh.folha2', 'Folha de Pagamentos', 'rh')] });
  const { plan: open } = await plan(store(), d, TODAY);
  const dup = open.items.find(i => i.class === 'possible-duplicate');
  assert.equal(dup?.candidate, 'rh.folha');
  const b = await finalPlan(store(), d, { [dup.key]: 'different' });
  assert.ok(!b.ops.some(o => o.op === 'upsertElement' && o.element.id === 'rh.folha')); // read, not written
  const rename = delta({ elements: [{ id: 'rh.folha', type: 'application-component', name: 'Sistema de Holerites', parent: 'rh', c4: { kind: 'container' } }] });
  const { plan: ro } = await plan(store(), rename, TODAY);
  const a = await finalPlan(store(), rename, Object.fromEntries(ro.items.filter(i => i.class === 'conflict').map(i => [i.key, 'take'])));
  await apply(store(), a);
  assert.equal((await store().read()).raw.model.elements.find(x => x.id === 'rh.folha').name, 'Sistema de Holerites');
  const e = await conflictOf(() => apply(store(), b));
  assert.deepEqual(e.conflicts.map(x => x.ref), ['element:rh.folha']);
});

test('a new relationship to an element another removed is refused', async () => {
  const { store } = await folder('markdown');
  const b = await finalPlan(store(), delta({ relationships: [{ from: 'vendas.api', to: 'rh.folha', type: 'serving' }] }));
  const a = await finalPlan(store(), delta({}, { ops: [{ op: 'remove', id: 'rh.folha' }] }));
  await apply(store(), a);
  const e = await conflictOf(() => apply(store(), b));
  const c = e.conflicts.find(x => x.ref === 'element:rh.folha');
  assert.ok(c, JSON.stringify(e.conflicts));
  assert.equal(c.current, null);
  assert.ok(!e.conflicts.some(x => x.ref === 'element:vendas.api')); // A did not touch the origin
});

test('two plans creating the same concept with different ids: the second is refused as possible-duplicate', async () => {
  const { store } = await folder('markdown');
  const da = delta({ elements: [container('vendas.crm', 'CRM de Clientes', 'vendas')] });
  const db = delta({ elements: [container('rh.crm', 'CRM de Clientes', 'rh')] });
  const a = await finalPlan(store(), da);
  const b = await finalPlan(store(), db);
  await apply(store(), a);
  const e = await conflictOf(() => apply(store(), b));
  assert.deepEqual(e.conflicts, [{ ref: 'element:rh.crm', reason: 'possible-duplicate', candidate: 'vendas.crm' }]);
  assert.match(e.message, /CRM de Clientes/);
  assert.match(e.message, /--answers/);
  assert.ok(!(await store().read()).raw.model.elements.some(x => x.id === 'rh.crm'));
  // Redone with the answers, the new plan asks about the duplicate.
  const { plan: again } = await plan(store(), db, { ...TODAY, answers: new Map() });
  assert.ok(again.items.some(i => i.class === 'possible-duplicate' && i.candidate === 'vendas.crm'));
});

test('two applies on the same day get -01 and -02', async () => {
  const { store } = await folder('markdown');
  const a = await finalPlan(store(), addVendas());
  const b = await finalPlan(store(), addRh());
  assert.equal(a.entry.id, '2026-10-17-01');
  assert.equal(b.entry.id, '2026-10-17-01'); // provisional
  await apply(store(), a);
  await apply(store(), b);
  assert.deepEqual((await store().history()).map(e => e.id), ['2026-10-01-01', '2026-10-17-01', '2026-10-17-02']);
});

test('the apply returns the final entry id', async () => {
  const { store } = await folder('markdown');
  const a = await finalPlan(store(), addVendas());
  const b = await finalPlan(store(), addRh());
  assert.equal((await apply(store(), a)).entry.id, '2026-10-17-01');
  const res = await apply(store(), b);
  assert.equal(res.entry.id, '2026-10-17-02');
  assert.deepEqual(res.entry, (await store().history()).at(-1));
});

test('appendHistory numbers the round over the history it is appended to', () => {
  const cur = base();
  const entry = { id: '2026-10-01-01', date: '2026-10-01', summary: 'outra', added: [], changed: [], status: {}, removed: [], decisions: [] };
  const next = applyOps(cur, [{ op: 'appendHistory', entry }, { op: 'appendHistory', entry: { ...entry, id: '2026-10-01-01' } }]);
  assert.deepEqual(next.raw.changelog.map(e => e.id), ['2026-10-01-01', '2026-10-01-02', '2026-10-01-03']);
  // A history copied as it is (store convert) keeps its ids.
  assert.deepEqual(applyOps(null, diffRaw(null, cur)).raw.changelog, cur.raw.changelog);
});

test('a copied gapped history keeps its ids, and a new round after a gap does not collide', () => {
  const round = (id, date = '2026-10-17') => ({ id, date, summary: id, added: [], changed: [], status: {}, removed: [], decisions: [] });
  const gapped = { raw: { ...base().raw, changelog: [round('2026-10-17-01'), round('2026-10-17-03'), round('2026-10-17-1'), round('2026-10-16-05', '2026-10-16')] }, notes: {} };
  const copied = applyOps(null, diffRaw(null, gapped));
  assert.deepEqual(copied.raw.changelog, gapped.raw.changelog);
  assert.equal(contentVersion(copied), contentVersion(gapped));
  const next = applyOps(gapped, [{ op: 'appendHistory', entry: round('2026-10-17-03') }]);
  assert.equal(next.raw.changelog.at(-1).id, '2026-10-17-04');
  assert.equal(new Set(next.raw.changelog.map(e => e.id)).size, next.raw.changelog.length);
});

test('the json connector keeps whole-base versioning', async () => {
  const { at, store } = await folder('json');
  assert.equal(store().versioning, 'base');
  const a = await finalPlan(store(), addVendas());
  const b = await finalPlan(store(), addRh());
  await apply(store(), a);
  const before = snapshot(at);
  await conflictOf(() => apply(store(), b));
  assert.deepEqual(snapshot(at), before);
});

test('a plan without objects (older archlens) is checked against the whole base on an object connector', async () => {
  const { store } = await folder('markdown');
  assert.equal(store().versioning, 'object');
  const strip = ({ objects, knownCandidates, ...rest }) => rest;
  const a = strip(await finalPlan(store(), addVendas()));
  const b = strip(await finalPlan(store(), addRh()));
  await apply(store(), a);
  await conflictOf(() => apply(store(), b));
});

test('the connector checks the expected versions itself, before writing', async () => {
  const { at, store } = await folder('markdown');
  const s = store();
  const refs = ['element:vendas.api', 'element:rh.novo'];
  const expect = Object.fromEntries(s.objectVersions(refs, await s.read()));
  assert.equal(expect['element:rh.novo'], null);
  assert.deepEqual(checkExpect(s.objectVersions(refs, await s.read()), expect), []);
  const stale = { ...expect, 'element:vendas.api': 'sha256:velha' };
  assert.deepEqual(checkExpect(s.objectVersions(refs, await s.read()), stale), [{ ref: 'element:vendas.api', planned: 'sha256:velha', current: expect['element:vendas.api'] }]);
  const before = snapshot(at);
  const e = await conflictOf(() => s.apply([{ op: 'putNote', name: 'notes', text: 'x' }], { expect: stale }));
  assert.deepEqual(e.conflicts.map(c => c.ref), ['element:vendas.api']);
  assert.deepEqual(snapshot(at), before);
  assert.equal(contentVersion(await store().read()), contentVersion(await s.read()));
});

test('CLI: a conflict names the objects and how to redo the plan with --answers', async () => {
  const { dir } = await folder('markdown');
  writeFileSync(join(dir, 'a.json'), JSON.stringify(delta({ relationships: [{ from: 'vendas.api', to: 'rh.folha', type: 'serving' }] })));
  writeFileSync(join(dir, 'b.json'), JSON.stringify(delta({ relationships: [{ from: 'vendas.api', to: 'rh', type: 'flow' }] })));
  writeFileSync(join(dir, 'c.json'), JSON.stringify(addRh()));
  for (const x of ['a', 'b', 'c']) assert.equal(run(['plan', 'architecture', `${x}.json`, '--out', `p${x}.json`], dir).status, 0);
  let r = run(['apply', 'architecture', 'pa.json'], dir);
  assert.equal(r.status, 0, r.stderr);
  r = run(['apply', 'architecture', 'pc.json'], dir); // disjoint: applies, and says its final round
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\d{4}-\d\d-\d\d-02/);
  r = run(['apply', 'architecture', 'pb.json'], dir);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /E_STORE_CONFLICT/);
  assert.match(r.stderr, /API de Vendas/);
  assert.match(r.stderr, /archlens plan architecture --answers pb\.json --out pb-2\.json/);
  assert.doesNotMatch(r.stderr, /<base>|<plano>|<novo>/);
});

test('doc:<id> is written only by putDoc', () => {
  const el = base().raw.model.elements[0];
  assert.ok(!writeSetOf([{ op: 'upsertElement', element: el }]).has(`doc:${el.id}`));
  assert.deepEqual([...writeSetOf([{ op: 'putDoc', id: el.id, text: 'x' }])], [`doc:${el.id}`]);
});

test('doc:<id> changes with the text and leaves element:<id> alone', () => {
  const b = base();
  const refs = ['doc:vendas', 'element:vendas'];
  const versions = docs => objectVersionsOf({ ...b, docs }, refs);
  assert.equal(versions({}).get('doc:vendas'), null);
  assert.equal(objectVersionsOf(b, refs).get('doc:vendas'), null);
  assert.equal(versions({ vendas: 'A' }).get('doc:vendas'), docHash('A'));
  assert.notEqual(versions({ vendas: 'A' }).get('doc:vendas'), versions({ vendas: 'B' }).get('doc:vendas'));
  assert.equal(versions({ vendas: 'A' }).get('element:vendas'), versions({ vendas: 'B' }).get('element:vendas'));
  assert.equal(objectVersionsOf({ ...b, docs: {} }, ['doc:constructor']).get('doc:constructor'), null);
});

test('a plan that writes a text changed by hand is refused, and nothing is written', async () => {
  const { at, store } = await folder('markdown');
  const page = join(at, 'application-component', 'vendas.md');
  writeFileSync(page, `${readFileSync(page, 'utf8')}\nVisto\n`);
  const expect = Object.fromEntries(store().objectVersions(['doc:vendas'], await store().read()));
  const edited = `${readFileSync(page, 'utf8')}\nEditado depois\n`;
  writeFileSync(page, edited);
  await assert.rejects(() => store().apply([{ op: 'putDoc', id: 'vendas', text: 'Novo' }], { expect }), e => e.code === 'E_STORE_CONFLICT');
  assert.equal(readFileSync(page, 'utf8'), edited);
});
