import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeModel } from '../scripts/lib/model.mjs';
import { resolveView } from '../scripts/lib/query.mjs';
import { nestingSpec, visualParents } from '../scripts/lib/query-archimate.mjs';
import { validateModel } from '../scripts/lib/validate.mjs';
import { suggestViews } from '../scripts/lib/suggest.mjs';
import { asBase } from './helpers.mjs';

const model = () => normalizeModel(asBase(JSON.parse(readFileSync(new URL('./fixtures/shop.json', import.meta.url)))));
const ids = v => v.nodes.map(n => n.id).sort();
const edge = (v, a, b) => v.edges.find(e => e.from === a && e.to === b);

// ---------- C4 ----------

test('c4 landscape shows people and software systems only', () => {
  const v = resolveView(model(), { key: 'l', notation: 'c4', level: 'landscape' });
  assert.deepEqual(ids(v), ['cliente', 'loja', 'pagamentos']);
  assert.ok(edge(v, 'cliente', 'loja'));
  assert.ok(edge(v, 'loja', 'pagamentos'));
});

test('c4 context lifts relationships to the scoped system', () => {
  const v = resolveView(model(), { key: 'c', notation: 'c4', level: 'context', scope: 'loja' });
  assert.deepEqual(ids(v), ['cliente', 'loja', 'pagamentos']);
  const e = edge(v, 'cliente', 'loja');
  assert.equal(e.label, 'Compra');
  assert.equal(v.nodes.find(n => n.id === 'loja').isScope, true);
});

test('c4 container view opens the scope boundary and aggregates lifted edges', () => {
  const v = resolveView(model(), { key: 'k', notation: 'c4', level: 'container', scope: 'loja' });
  assert.deepEqual(ids(v), ['cliente', 'loja.api', 'loja.db', 'loja.web', 'pagamentos']);
  assert.deepEqual(v.boundaries.map(b => b.id), ['loja']);
  assert.equal(v.nodes.find(n => n.id === 'loja.api').boundary, 'loja');
  const e = edge(v, 'loja.web', 'loja.api');
  assert.equal(e.count, 2);
  assert.match(e.label, /Fecha pedido/);
  assert.match(e.label, /Lista produtos/);
  assert.ok(edge(v, 'loja.api', 'loja.db'));
  assert.ok(edge(v, 'loja.api', 'pagamentos'));
  assert.ok(!v.nodes.some(n => n.id === 'k8s'), 'pure ArchiMate elements stay out of C4 views');
});

test('c4 component view shows sibling containers and external systems', () => {
  const v = resolveView(model(), { key: 'p', notation: 'c4', level: 'component', scope: 'loja.api' });
  assert.deepEqual(ids(v), ['loja.api.catalogo', 'loja.api.checkout', 'loja.db', 'loja.web', 'pagamentos']);
  assert.ok(edge(v, 'loja.web', 'loja.api.checkout'));
  assert.ok(edge(v, 'loja.api.checkout', 'loja.db'));
});

test('c4 focus + depth cuts the view down to the neighbourhood', () => {
  const v = resolveView(model(), { key: 'f', notation: 'c4', level: 'container', scope: 'loja', focus: ['loja.db'], depth: 1 });
  assert.deepEqual(ids(v), ['loja.api', 'loja.db']);
  assert.equal(v.nodes.find(n => n.id === 'loja.db').isFocus, true);
});

test('c4 exclude by tag and id', () => {
  const v = resolveView(model(), { key: 'x', notation: 'c4', level: 'container', scope: 'loja', exclude: ['tag:database', 'cliente'] });
  assert.deepEqual(ids(v), ['loja.api', 'loja.web', 'pagamentos']);
});

test('c4 dynamic view numbers the steps', () => {
  const v = resolveView(model(), {
    key: 'd', notation: 'c4', level: 'dynamic', scope: 'loja',
    steps: [
      { from: 'cliente', to: 'loja.web', description: 'Clica em comprar' },
      { from: 'loja.web', to: 'loja.api.checkout' },
      { from: 'loja.api.checkout', to: 'pagamentos' },
    ],
  });
  assert.deepEqual(v.edges.map(e => e.step), [1, 2, 3]);
  assert.equal(v.edges[0].label, 'Clica em comprar');
  assert.equal(v.edges[1].to, 'loja.api', 'step endpoints are lifted to the view level');
});

test('passo dinâmico que não é um objeto falha com E_VIEW_STEP e o número do passo', () => {
  for (const step of [null, 'x']) {
    assert.throws(() => resolveView(model(), { key: 'd', notation: 'c4', level: 'dynamic', scope: 'loja', steps: [step] }),
      e => e.code === 'E_VIEW_STEP' && /passo 1/.test(e.message));
  }
});

test('visão dinâmica com "steps" que não é uma lista falha com E_VIEW_STEP', () => {
  for (const steps of ['x', {}, 5]) {
    assert.throws(() => resolveView(model(), { key: 'd', notation: 'c4', level: 'dynamic', scope: 'loja', steps }), e => e.code === 'E_VIEW_STEP' && /"steps"/.test(e.message));
  }
});

test('passo dinâmico com relação que não é interação pede "from" e "to", com E_VIEW_STEP', () => {
  const raw = asBase(JSON.parse(readFileSync(new URL('./fixtures/shop.json', import.meta.url))));
  raw.model.relationships.push({ id: 'contem', from: 'loja', to: 'loja.api', type: 'composition' });
  const view = step => resolveView(normalizeModel(raw), { key: 'd', notation: 'c4', level: 'dynamic', scope: 'loja', steps: [step] });
  for (const step of [{ rel: 'contem' }, { rel: 'contem', from: 'loja.web' }, { rel: 'contem', to: 'loja.api' }]) {
    assert.throws(() => view(step), e => e.code === 'E_VIEW_STEP' && /passo 1/.test(e.message) && /contem/.test(e.message) && /composition/.test(e.message));
  }
  assert.equal(view({ rel: 'contem', from: 'loja.web', to: 'loja.api' }).edges.length, 1);
});

// ---------- ArchiMate ----------

test('archimate layer viewpoint without anchor keeps only that layer', () => {
  const v = resolveView(model(), { key: 'b', notation: 'archimate', viewpoint: 'business' });
  assert.deepEqual(ids(v), ['cliente', 'proc-checkout', 'svc-pedido', 'venda']);
  assert.ok(v.edges.every(e => ids(v).includes(e.from) && ids(v).includes(e.to)));
});

test('archimate supporters walks product → business → application → technology', () => {
  const v = resolveView(model(), { key: 's', notation: 'archimate', viewpoint: 'layered', anchor: 'venda', traverse: { mode: 'supporters' } });
  const got = ids(v);
  for (const id of ['venda', 'svc-pedido', 'proc-checkout', 'app-svc-checkout', 'loja.api.checkout', 'loja.api', 'k8s', 'pg', 'loja.db', 'pagamentos']) {
    assert.ok(got.includes(id), `missing ${id}`);
  }
  for (const id of ['loja.api.catalogo', 'cliente', 'loja.web']) {
    assert.ok(!got.includes(id), `should not include ${id}`);
  }
  assert.equal(v.nodes.find(n => n.id === 'venda').isAnchor, true);
  assert.equal(v.nodes.find(n => n.id === 'svc-pedido').distance, 1);
  assert.deepEqual(v.layers, ['business', 'application', 'technology']);
});

test('archimate dependents finds everything impacted by a component', () => {
  const v = resolveView(model(), { key: 'i', notation: 'archimate', viewpoint: 'layered', anchor: 'loja.api', traverse: { mode: 'dependents' } });
  const got = ids(v);
  for (const id of ['loja.api.checkout', 'app-svc-checkout', 'proc-checkout', 'svc-pedido', 'venda', 'loja.web', 'cliente']) {
    assert.ok(got.includes(id), `missing ${id}`);
  }
  assert.ok(!got.includes('k8s'));
});

test('archimate both mode tags roles and builds an impact matrix', () => {
  const v = resolveView(model(), { key: 'm', notation: 'archimate', viewpoint: 'impact', anchor: 'loja.api', traverse: { mode: 'both' }, output: ['diagram', 'matrix'] });
  assert.equal(v.nodes.find(n => n.id === 'k8s').role, 'supporter');
  assert.equal(v.nodes.find(n => n.id === 'venda').role, 'dependent');
  assert.ok(Array.isArray(v.matrix) && v.matrix.length > 0);
  const row = v.matrix.find(r => r.id === 'venda');
  assert.equal(row.layer, 'business');
  assert.equal(row.role, 'dependent');
  assert.ok(row.path.length >= 1);
});

test('archimate derivation bridges hidden layers', () => {
  const v = resolveView(model(), {
    key: 'dv', notation: 'archimate', viewpoint: 'custom', layers: ['business', 'technology'],
    anchor: 'venda', traverse: { mode: 'supporters' }, derive: true,
  });
  assert.ok(!ids(v).includes('loja.api'));
  const d = edge(v, 'k8s', 'proc-checkout');
  assert.ok(d, 'expected derived edge k8s → proc-checkout');
  assert.equal(d.derived, true);
  assert.equal(d.type, 'serving');
  assert.ok(d.via.length >= 2);
});

test('archimate collapse hides a type and derives through it', () => {
  const v = resolveView(model(), {
    key: 'co', notation: 'archimate', viewpoint: 'layered', anchor: 'venda',
    traverse: { mode: 'supporters' }, collapse: ['application-service'],
  });
  assert.ok(!ids(v).includes('app-svc-checkout'));
  const d = edge(v, 'loja.api.checkout', 'proc-checkout');
  assert.ok(d && d.derived && d.type === 'serving');
});

test('unknown anchor or scope raises a helpful error', () => {
  assert.throws(() => resolveView(model(), { key: 'e', notation: 'archimate', anchor: 'zzz' }), /E_UNKNOWN_REF/);
  assert.throws(() => resolveView(model(), { key: 'e', notation: 'c4', level: 'container' }), /E_VIEW_SCOPE/);
});

test('archimate granularity "container" lifts C4 components and hides the enclosing system', () => {
  const v = resolveView(model(), { key: 'g', notation: 'archimate', viewpoint: 'impact', anchor: 'loja.api', traverse: { mode: 'both' } });
  const got = ids(v);
  assert.ok(!got.includes('loja.api.checkout'), 'components hidden at container granularity');
  assert.ok(!got.includes('loja'), 'enclosing software system hidden when its containers are shown');
  const d = edge(v, 'loja.api', 'app-svc-checkout');
  assert.ok(d && d.derived && d.type === 'realization', 'container realizes the service through its hidden component');
  const full = resolveView(model(), { key: 'g2', notation: 'archimate', viewpoint: 'impact', anchor: 'loja.api', traverse: { mode: 'both' }, granularity: 'component' });
  assert.ok(ids(full).includes('loja.api.checkout'));
});

// ---------- relationships of what the granularity hides ----------

const liftBase = (extra = [], more = []) => {
  const el = (id, type, kind, parent) => ({ id, name: id, type, ...(kind ? { c4: { kind } } : {}), ...(parent ? { parent } : {}) });
  const app = 'application-component';
  const rel = s => { const [from, type, to] = s.split(' '); return { from, type, to }; };
  return normalizeModel({ archlens: '2.0', name: 'lift', views: [], model: {
    elements: [el('sis', app, 'softwareSystem'), el('ext', app, 'softwareSystem'), el('outro', app, 'softwareSystem'),
      el('sis.api', app, 'container', 'sis'), el('sis.fila', app, 'container', 'sis'), el('svc', 'application-service'), el('proc', 'business-process'), ...more.map(x => el(...x))],
    relationships: ['sis.api realization svc', 'svc serving proc', 'ext serving sis.api', 'outro serving sis.fila', 'sis.api serving sis.fila', ...extra].map(rel),
  } });
};
const bySystem = (spec = {}, m = liftBase()) => resolveView(m, { key: 'v', notation: 'archimate', viewpoint: 'layered', granularity: 'system', ...spec });
const pairs = v => v.edges.map(e => `${e.from} ${e.type} ${e.to}`).sort();
const between = (v, a, b) => v.edges.filter(e => (e.from === a && e.to === b) || (e.from === b && e.to === a));
const PROC = { anchor: 'proc' };

test('relationships of hidden containers rise to their system, with no anchor', () => {
  const v = bySystem();
  assert.deepEqual(pairs(v), ['ext serving sis', 'outro serving sis', 'sis realization svc', 'svc serving proc']);
  assert.ok(v.edges.every(e => e.from !== e.to), 'no edge from the system to itself');
  const e = edge(v, 'sis', 'svc');
  assert.deepEqual([e.derived, e.viaIds, e.via, e.chain, e.relIds], [true, ['sis.api'], ['sis.api'], ['realization'], ['sis.api-realization-svc']]);
  assert.ok(v.edges.filter(x => x.from === 'ext' || x.from === 'outro').every(x => x.derived));
});

test('with an anchor, what rises replaces the shortcuts and brings no sibling in', () => {
  const v = bySystem(PROC);
  assert.deepEqual(pairs(v), ['ext serving sis', 'sis realization svc', 'svc serving proc']);
  assert.deepEqual(v.nodes.map(n => [n.id, n.distance, n.role]).sort(), [['ext', 3, 'supporter'], ['proc', 0, 'anchor'], ['sis', 3, 'supporter'], ['svc', 1, 'supporter']]);
});

test('derive: false turns off what rises too', () => {
  assert.deepEqual(pairs(bySystem({ derive: false })), ['svc serving proc']);
  assert.deepEqual(pairs(bySystem({ derive: false, ...PROC })), ['svc serving proc']);
});

test('only what the granularity hides rises: an excluded container does not', () => {
  assert.equal(between(bySystem({ exclude: ['sis.api'] }), 'sis', 'svc').length, 0);
});

test('one line per pair: a real relationship wins, then the strongest, then the first', () => {
  const real = between(bySystem({}, liftBase(['ext serving sis'])), 'ext', 'sis');
  assert.deepEqual(real.map(e => e.derived), [false]);
  const strongest = between(bySystem({}, liftBase(['sis.fila serving svc'])), 'sis', 'svc');
  assert.deepEqual(strongest.map(e => e.type), ['realization']);
  const first = between(bySystem({}, liftBase(['sis.fila serving ext'])), 'ext', 'sis');
  assert.deepEqual(first.map(e => [e.from, e.to]), [['ext', 'sis']]);
});

test('a lifted access keeps its direction and access type', () => {
  const m = liftBase([], [['dado', 'data-object']]);
  m.relationships.push({ id: 'acc', from: 'sis.api', to: 'dado', type: 'access', accessType: 'read' });
  const e = edge(bySystem({}, m), 'sis', 'dado');
  assert.deepEqual([e.type, e.accessType, e.derived], ['access', 'read', true]);
});

test('one part reads and another writes the same data: the lifted access says both', () => {
  const m = liftBase([], [['dado', 'data-object']]);
  m.relationships.push({ id: 'r', from: 'sis.api', to: 'dado', type: 'access', accessType: 'read' }, { id: 'w', from: 'sis.fila', to: 'dado', type: 'access', accessType: 'write' });
  assert.deepEqual(between(bySystem({}, m), 'sis', 'dado').map(e => e.accessType), ['readwrite']);
});

test('granularity "container" lifts from the component to its container', () => {
  const m = liftBase(['sis.fila.c realization svc'], [['sis.fila.c', 'application-component', 'component', 'sis.fila']]);
  for (const spec of [{}, PROC]) {
    const e = edge(bySystem({ granularity: 'container', ...spec }, m), 'sis.fila', 'svc');
    assert.deepEqual([e?.type, e?.derived, e?.viaIds], ['realization', true, ['sis.fila.c']]);
  }
});

test('a chain through a layer-hidden element still ends at the visible system', () => {
  // no "ext serving sis" of its own: ext reaches sis.api through a technology service the view leaves out
  const m = liftBase(['tec serving sis.api', 'longe serving tec'], [['tec', 'technology-service'], ['longe', 'application-component', 'softwareSystem']]);
  const e = edge(bySystem({ ...PROC, layers: ['business', 'application'] }, m), 'longe', 'sis');
  assert.deepEqual([e?.type, e?.viaIds], ['serving', ['tec', 'sis.api']]);
});

test('nothing rises between a system and a part of it kept on the view', () => {
  const m = liftBase(['sis.fila.b serving sis.fila.a'], [['sis.fila.a', 'application-component', 'component', 'sis.fila'], ['sis.fila.b', 'application-component', 'component', 'sis.fila']]);
  const anchored = between(bySystem({ anchor: 'sis.fila.a' }, m), 'sis', 'sis.fila.a');
  assert.deepEqual(anchored.map(e => e.type), ['composition']);
  assert.deepEqual(between(bySystem({ include: ['sis.fila.a'] }, m), 'sis', 'sis.fila.a'), []);
});

test('granularity "component" lifts nothing', () => {
  assert.ok(bySystem({ granularity: 'component' }).edges.every(e => !e.derived));
});

const findRaw = (r, id) => {
  let hit;
  const walk = list => list.forEach(e => { if (e.id === id) hit = e; walk(e.children || []); });
  walk(r.model.elements);
  return hit;
};
const modelWith = mut => {
  const r = JSON.parse(readFileSync(new URL('./fixtures/shop.json', import.meta.url)));
  mut(r);
  return normalizeModel(asBase(r));
};

test('views hide retired elements by default and show them on request', () => {
  const m = modelWith(r => { findRaw(r, 'loja.db').status = 'retired'; findRaw(r, 'pagamentos').status = 'deprecated'; });
  const v = resolveView(m, { key: 'c', notation: 'c4', level: 'container', scope: 'loja' });
  assert.ok(!ids(v).includes('loja.db'));
  assert.equal(v.nodes.find(n => n.id === 'pagamentos').status, 'deprecated');
  assert.equal(v.nodes.find(n => n.id === 'loja.web').status, 'active');
  const all = resolveView(m, { key: 'c2', notation: 'c4', level: 'container', scope: 'loja', status: ['planned', 'active', 'deprecated', 'retired'] });
  assert.ok(ids(all).includes('loja.db'));
});

test('children of a hidden element are hidden too (C4 and ArchiMate)', () => {
  const m = modelWith(r => { findRaw(r, 'loja').status = 'retired'; });
  assert.deepEqual(ids(resolveView(m, { key: 'l', notation: 'c4', level: 'landscape' })), ['cliente', 'pagamentos']);
  const s = resolveView(m, { key: 's', notation: 'archimate', viewpoint: 'layered', anchor: 'venda', traverse: { mode: 'supporters' } });
  assert.ok(!ids(s).some(id => id.startsWith('loja')));
});

test('a view scoped on a hidden element explains the status filter', () => {
  const m = modelWith(r => { findRaw(r, 'loja').status = 'retired'; });
  assert.throws(() => resolveView(m, { key: 'c', notation: 'c4', level: 'context', scope: 'loja' }), /E_VIEW_STATUS.*oculto/);
  assert.throws(() => resolveView(m, { key: 'x', notation: 'c4', level: 'landscape', status: ['vivo'] }), /E_VIEW_STATUS/);
});

test('a view whose status is not an array is refused with E_VIEW_STATUS, not a crash', () => {
  assert.throws(() => resolveView(model(), { key: 'x', notation: 'c4', level: 'landscape', status: 'planned' }), /E_VIEW_STATUS/);
});

test('draft items are visible by default and carry their status and reason', () => {
  const m = modelWith(r => {
    Object.assign(findRaw(r, 'loja.web'), { status: 'draft', statusReason: 'em discussão com o time de canais' });
    r.model.relationships.find(x => x.from === 'k8s').status = 'draft';
  });
  const v = resolveView(m, { key: 'c', notation: 'c4', level: 'container', scope: 'loja' });
  const web = v.nodes.find(n => n.id === 'loja.web');
  assert.equal(web.status, 'draft');
  assert.equal(web.statusReason, 'em discussão com o time de canais');
  const s = resolveView(m, { key: 's', notation: 'archimate', viewpoint: 'layered', anchor: 'venda', traverse: { mode: 'supporters' } });
  assert.equal(s.edges.find(e => e.from === 'k8s').status, 'draft');
  const asIs = resolveView(m, { key: 'a', notation: 'c4', level: 'container', scope: 'loja', status: ['active', 'deprecated'] });
  assert.ok(!ids(asIs).includes('loja.web'));
});

test('resolveView can keep ids visible that the status filter would hide (preview ghosts)', () => {
  const m = modelWith(r => { findRaw(r, 'loja.db').status = 'retired'; });
  assert.ok(!ids(resolveView(m, { key: 'c', notation: 'c4', level: 'container', scope: 'loja' })).includes('loja.db'));
  assert.ok(ids(resolveView(m, { key: 'c', notation: 'c4', level: 'container', scope: 'loja' }, { keep: new Set(['loja.db']) })).includes('loja.db'));
});

test('dynamic steps over parallel relationships use them in order', () => {
  const m = modelWith(r => r.model.relationships.push(
    { from: 'loja.api.checkout', to: 'pagamentos', description: 'Captura', technology: 'POST /captures' },
  ));
  const v = resolveView(m, { key: 'd', notation: 'c4', level: 'dynamic', scope: 'loja', steps: [
    { from: 'loja.api.checkout', to: 'pagamentos', description: 'Autoriza' },
    { from: 'loja.api.checkout', to: 'pagamentos', description: 'Captura' },
  ] });
  assert.deepEqual(v.edges.map(e => e.technology), ['HTTPS', 'POST /captures']);
});

// ---------- groupings ----------


const plat = () => normalizeModel(asBase(JSON.parse(readFileSync(new URL('./fixtures/platforms.json', import.meta.url)))));
const BOTH = ['plat-aut', 'plat-cred'];

test('groups.only keeps the members of the listed groups and the relations among them, with frames', () => {
  const v = resolveView(plat(), { key: 'g', notation: 'c4', level: 'landscape', groups: { only: BOTH } });
  assert.deepEqual(ids(v), ['autorizador', 'limites', 'motor', 'tokenizacao']);
  assert.ok(edge(v, 'autorizador', 'tokenizacao'));
  assert.ok(edge(v, 'autorizador', 'motor'), 'container relation lifted to the systems');
  assert.ok(edge(v, 'motor', 'limites'));
  assert.deepEqual(v.groups.map(g => g.id).sort(), BOTH);
  assert.equal(v.groups.find(g => g.id === 'plat-aut').name, 'Plataforma de Autorização');
  assert.equal(v.nodes.find(n => n.id === 'motor').group, 'plat-cred');
});

test('groups.crossOnly keeps only what crosses between the listed groups', () => {
  const v = resolveView(plat(), { key: 'g', notation: 'c4', level: 'landscape', groups: { only: BOTH, crossOnly: true } });
  assert.deepEqual(ids(v), ['autorizador', 'motor']);
  assert.deepEqual(v.edges.map(e => `${e.from}>${e.to}`), ['autorizador>motor']);
});

test('groups.only with depth brings the direct neighbours outside the groups', () => {
  const v = resolveView(plat(), { key: 'g', notation: 'c4', level: 'landscape', groups: { only: ['plat-aut'] }, depth: 1 });
  assert.deepEqual(ids(v), ['autorizador', 'bandeira', 'motor', 'portador', 'tokenizacao']);
});

test('frames: off by default, on with only, forced either way by the view', () => {
  const m = plat();
  const nodeKeys = v => v.nodes.filter(n => !('group' in n)).map(n => n.id).sort();
  const plain = resolveView(m, { key: 'a', notation: 'c4', level: 'landscape' });
  assert.equal(plain.groups, undefined);
  assert.deepEqual(nodeKeys(plain), ['bandeira', 'portador'], 'only members carry "group"');
  const forced = resolveView(m, { key: 'b', notation: 'c4', level: 'landscape', groups: { frames: true } });
  assert.deepEqual(forced.groups.map(g => g.id).sort(), BOTH);
  assert.equal(forced.nodes.length, plain.nodes.length, 'frames alone do not cut');
  const off = resolveView(m, { key: 'c', notation: 'c4', level: 'landscape', groups: { only: BOTH, frames: false } });
  assert.equal(off.groups, undefined);
  assert.equal(off.nodes.length, 4);
});

test('container view: the opened boundary carries the group of its system', () => {
  const v = resolveView(plat(), { key: 'c', notation: 'c4', level: 'container', scope: 'autorizador', groups: { frames: true } });
  assert.equal(v.boundaries[0].group, 'plat-aut');
  assert.equal(v.nodes.find(n => n.id === 'motor').group, 'plat-cred');
  assert.deepEqual(v.groups.map(g => g.id).sort(), BOTH);
});

test('archimate: groupings are never nodes; groups.only cuts every layer', () => {
  const m = plat();
  const all = resolveView(m, { key: 'l', notation: 'archimate', viewpoint: 'layered', granularity: 'system' });
  assert.ok(!all.nodes.some(n => n.type === 'grouping'));
  const v = resolveView(m, { key: 'g', notation: 'archimate', viewpoint: 'layered', granularity: 'system', groups: { only: BOTH } });
  assert.deepEqual(ids(v), ['autorizador', 'kafka', 'limites', 'motor', 'proc-autorizar', 'proc-limite', 'tokenizacao']);
  assert.ok(edge(v, 'kafka', 'autorizador'));
  assert.deepEqual(v.groups.map(g => g.id).sort(), BOTH);
});

test('E_VIEW_GROUP: unknown or non-grouping ids, crossOnly with one group; saved views are validated too', () => {
  const m = plat();
  assert.throws(() => resolveView(m, { key: 'x', notation: 'c4', level: 'landscape', groups: { only: ['motor'] } }), /E_VIEW_GROUP/);
  assert.throws(() => resolveView(m, { key: 'x', notation: 'c4', level: 'landscape', groups: { only: ['plat-aut'], crossOnly: true } }), /E_VIEW_GROUP/);
  const r = asBase(JSON.parse(readFileSync(new URL('./fixtures/platforms.json', import.meta.url))));
  r.views = [{ key: 'x', notation: 'c4', level: 'landscape', groups: { only: ['nada'] } }];
  assert.ok(validateModel(r).errors.some(e => e.code === 'E_VIEW_GROUP'));
});

test('a retired grouping draws no frame and cannot be listed in only', () => {
  const r = asBase(JSON.parse(readFileSync(new URL('./fixtures/platforms.json', import.meta.url))));
  r.model.elements.find(e => e.id === 'plat-cred').status = 'retired';
  const m = normalizeModel(r);
  const v = resolveView(m, { key: 'a', notation: 'c4', level: 'landscape', groups: { frames: true } });
  assert.deepEqual(v.groups.map(g => g.id), ['plat-aut']);
  assert.ok(v.nodes.some(n => n.id === 'motor'), 'members stay, loose');
  assert.ok(!('group' in v.nodes.find(n => n.id === 'motor')), 'no dangling group reference');
  assert.throws(() => resolveView(m, { key: 'b', notation: 'c4', level: 'landscape', groups: { only: ['plat-cred'] } }), /E_VIEW_GROUP[\s\S]*status/);
});

test('crossOnly with no relation between the groups gives an empty view, not an error', () => {
  const r = asBase(JSON.parse(readFileSync(new URL('./fixtures/platforms.json', import.meta.url))));
  r.model.relationships = r.model.relationships.filter(x => !(x.from === 'motor' && x.to === 'autorizador.regras'));
  const v = resolveView(normalizeModel(r), { key: 'x', notation: 'c4', level: 'landscape', groups: { only: BOTH, crossOnly: true } });
  assert.deepEqual(v.nodes, []);
});

test('views without groups resolve exactly as before', () => {
  const m = model();
  for (const spec of [{ key: 'l', notation: 'c4', level: 'landscape' }, { key: 's', notation: 'archimate', viewpoint: 'layered', anchor: 'venda', traverse: { mode: 'supporters' } }]) {
    const v = resolveView(m, spec);
    assert.equal(v.groups, undefined);
    assert.ok(v.nodes.every(n => !('group' in n)));
  }
});

test('context scope stays even when it is outside groups.only', () => {
  const v = resolveView(plat(), { key: 'x', notation: 'c4', level: 'context', scope: 'autorizador', groups: { only: ['plat-cred'] } });
  assert.ok(v.nodes.some(n => n.id === 'autorizador'));
  assert.ok(v.nodes.some(n => n.id === 'motor'));
});

test('with two or more groupings, views suggests framed panoramas', () => {
  const keys = suggestViews(plat()).map(s => s.key);
  assert.ok(keys.includes('landscape-plataformas'));
  assert.ok(keys.includes('aplicacao-plataformas'));
  assert.equal(suggestViews(plat()).find(s => s.key === 'aplicacao-plataformas').granularity, 'container');
  assert.ok(!suggestViews(model()).some(s => s.key === 'landscape-plataformas'));
});

for (const form of ['nested', 'parent']) {
  test(`systems under a grouping (${form}) appear in the landscape as its members`, () => {
    const r = JSON.parse(readFileSync(new URL('./fixtures/platforms.json', import.meta.url)));
    const cred = r.model.elements.find(e => e.id === 'plat-cred');
    const take = id => { const i = r.model.elements.findIndex(e => e.id === id); return r.model.elements.splice(i, 1)[0]; };
    const motor = take('motor'), limites = take('limites');
    delete motor.group; delete limites.group;
    if (form === 'nested') cred.children = [motor, limites];
    else { motor.parent = 'plat-cred'; limites.parent = 'plat-cred'; r.model.elements.push(motor, limites); }
    const v = resolveView(normalizeModel(asBase(r)), { key: 'l', notation: 'c4', level: 'landscape', groups: { frames: true } });
    assert.equal(v.nodes.find(n => n.id === 'motor')?.group, 'plat-cred');
    assert.equal(v.nodes.find(n => n.id === 'limites')?.group, 'plat-cred');
    assert.ok(edge(v, 'motor', 'limites'));
    assert.ok(edge(v, 'autorizador', 'motor'));
  });
}

test('E_VIEW_GROUP tells a missing id from a non-grouping one and from one hidden by the status filter', () => {
  const r = asBase(JSON.parse(readFileSync(new URL('./fixtures/platforms.json', import.meta.url))));
  r.model.elements.find(e => e.id === 'plat-cred').status = 'retired';
  const m = normalizeModel(r);
  const spec = only => ({ key: 'x', notation: 'c4', level: 'landscape', groups: { only } });
  assert.throws(() => resolveView(m, spec(['plat-autt'])), /E_VIEW_GROUP[\s\S]*não existe/);
  assert.throws(() => resolveView(m, spec(['motor'])), /E_VIEW_GROUP[\s\S]*não é um agrupamento/);
  assert.throws(() => resolveView(m, spec(['plat-cred'])), /E_VIEW_GROUP[\s\S]*oculto pelo filtro de status/);
  assert.ok(resolveView(m, { ...spec(['plat-cred']), status: ['active', 'retired'] }).groups.some(g => g.id === 'plat-cred'));
  r.views = [spec(['plat-autt']), { ...spec(['motor']), key: 'y' }, { ...spec(['plat-cred']), key: 'z' }, { ...spec(['plat-cred']), key: 'w', status: ['active', 'retired'] }];
  const msgs = validateModel(r).errors.filter(e => e.code === 'E_VIEW_GROUP').map(e => e.message);
  assert.equal(msgs.length, 3);
  assert.match(msgs[0], /não existe/);
  assert.match(msgs[1], /não é um agrupamento/);
  assert.match(msgs[2], /oculto pelo filtro de status/);
});

test('archimate: a grouping is never an anchor (E_VIEW_GROUP) and is ignored in include', () => {
  const m = plat();
  assert.throws(() => resolveView(m, { key: 'a', notation: 'archimate', viewpoint: 'layered', anchor: 'plat-aut' }), /E_VIEW_GROUP[\s\S]*groups\.only/);
  const v = resolveView(m, { key: 'i', notation: 'archimate', viewpoint: 'business', include: ['plat-aut'] });
  assert.ok(!v.nodes.some(n => n.type === 'grouping'));
});

test('dynamic views ignore the group cut (steps are authored) but keep the frames', () => {
  const v = resolveView(plat(), { key: 'd', notation: 'c4', level: 'dynamic', scope: 'autorizador', groups: { only: ['plat-cred'] }, steps: [
    { from: 'portador', to: 'autorizador.api' }, { from: 'autorizador.api', to: 'autorizador.regras' }, { from: 'autorizador.regras', to: 'motor' },
  ] });
  assert.deepEqual(ids(v), ['autorizador.api', 'autorizador.regras', 'motor', 'portador']);
  assert.equal(v.edges.length, 3);
  assert.deepEqual(v.groups.map(g => g.id).sort(), BOTH);
});

test('container view: the opened boundary stays under groups.only', () => {
  const v = resolveView(plat(), { key: 'c', notation: 'c4', level: 'container', scope: 'autorizador', groups: { only: ['plat-cred'] } });
  assert.deepEqual(ids(v), ['autorizador.api', 'autorizador.regras', 'motor']);
});

test('the impact viewpoint follows flow by default; other viewpoints do not', () => {
  const r = JSON.parse(readFileSync(new URL('./fixtures/shop.json', import.meta.url)));
  r.model.elements.push({ id: 'topic.x', type: 'c4:container', name: 'x', tags: ['topic'] }, { id: 'consumidor', type: 'c4:softwareSystem', name: 'Consumidor' });
  r.model.relationships.push({ from: 'loja.api', to: 'topic.x', type: 'archimate:flow' }, { from: 'topic.x', to: 'consumidor', type: 'archimate:flow' });
  const m = normalizeModel(asBase(r));
  assert.ok(resolveView(m, { key: 'i', notation: 'archimate', viewpoint: 'impact', anchor: 'loja.api' }).nodes.some(n => n.id === 'consumidor'));
  assert.ok(!resolveView(m, { key: 'l', notation: 'archimate', viewpoint: 'layered', anchor: 'loja.api', traverse: { mode: 'dependents' } }).nodes.some(n => n.id === 'consumidor'));
});

// ---------- C4 derived through intermediaries ----------

// A 2.0 base written only with ArchiMate types and relationships: no "uses" at all.
const pure = () => normalizeModel({ archlens: '2.0', name: 'Puro', model: {
  elements: [
    { id: 'loja', type: 'application-component', name: 'Loja', c4: { kind: 'softwareSystem' } },
    { id: 'loja.web', type: 'application-component', name: 'Web', parent: 'loja', c4: { kind: 'container' } },
    { id: 'loja.api', type: 'application-component', name: 'API', parent: 'loja', c4: { kind: 'container' } },
    { id: 'loja.db', type: 'application-component', name: 'Banco', parent: 'loja', c4: { kind: 'container' }, tags: ['database'] },
    { id: 'pedidos', type: 'data-object', name: 'Pedidos', parent: 'loja.db' },
    { id: 'pag', type: 'application-component', name: 'Pagamentos', c4: { kind: 'softwareSystem' }, external: true },
    { id: 'svc-pag', type: 'application-service', name: 'Autorização' },
    { id: 'if-api', type: 'application-interface', name: 'REST' },
    { id: 'fn-preco', type: 'application-function', name: 'Precificar' },
    { id: 'svc-preco', type: 'application-service', name: 'Preço' },
    { id: 'orfao', type: 'application-service', name: 'Sem dono' },
  ],
  relationships: [
    { from: 'pag', to: 'svc-pag', type: 'realization' },
    { from: 'svc-pag', to: 'loja.api', type: 'serving', description: 'autoriza' },
    { from: 'loja.api', to: 'if-api', type: 'composition' },
    { from: 'if-api', to: 'loja.web', type: 'serving' },
    { from: 'loja.api', to: 'fn-preco', type: 'assignment' },
    { from: 'fn-preco', to: 'svc-preco', type: 'realization' },
    { from: 'svc-preco', to: 'loja.web', type: 'serving' },
    { from: 'orfao', to: 'loja.web', type: 'serving' },
    { from: 'loja.api', to: 'pedidos', type: 'access', accessType: 'write' },
  ],
} });
const pureEdge = (v, a, b) => v.edges.find(e => e.from === a && e.to === b);

test('C4 from pure ArchiMate: services, interfaces and assigned functions lead to their owners', () => {
  const v = resolveView(pure(), { key: 'k', notation: 'c4', level: 'container', scope: 'loja' });
  const pagamento = pureEdge(v, 'loja.api', 'pag');
  assert.ok(pagamento, JSON.stringify(v.edges));
  assert.equal(pagamento.derived, true);
  assert.deepEqual(pagamento.via, ['Autorização']);
  assert.equal(pagamento.label, 'autoriza');
  const web = pureEdge(v, 'loja.web', 'loja.api');
  assert.ok(web, 'via the interface and via the function chain');
  assert.equal(web.count, 2);
  assert.match(web.label, /Preço/, 'no description: the intermediary name');
  assert.ok(pureEdge(v, 'loja.api', 'loja.db'), 'a data-object inside a container lifts to it');
  assert.ok(!v.edges.some(e => e.from === 'loja.web' && e.to !== 'loja.api'), 'an intermediary without owner is dropped');
  assert.equal(v.nodes.find(n => n.id === 'loja.db').database, true);
});

test('a derived edge joins a direct one between the same pair, which keeps its plain style', () => {
  const m = pure();
  m.relationships.push({ id: 'direta', from: 'pag', to: 'loja.api', type: 'serving', description: 'webhook', tags: [], properties: {}, status: 'active', sources: [] });
  const e = pureEdge(resolveView(m, { key: 'k', notation: 'c4', level: 'container', scope: 'loja' }), 'loja.api', 'pag');
  assert.equal(e.count, 2);
  assert.equal(e.derived, undefined);
  assert.match(e.label, /webhook/);
  assert.match(e.label, /autoriza/);
});

test('"derive": false turns derivation off', () => {
  const v = resolveView(pure(), { key: 'k', notation: 'c4', level: 'container', scope: 'loja', derive: false });
  assert.ok(pureEdge(resolveView(pure(), { key: 'k', notation: 'c4', level: 'container', scope: 'loja' }), 'loja.api', 'pag'), 'derived by default');
  assert.equal(pureEdge(v, 'loja.api', 'pag'), undefined);
  assert.ok(pureEdge(v, 'loja.api', 'loja.db'), 'hierarchy lifting is not derivation');
});

const small = (elements, relationships) => normalizeModel({ archlens: '2.0', name: 'S', model: {
  elements: [
    { id: 's', type: 'application-component', name: 'S', c4: { kind: 'softwareSystem' } },
    ...['a', 'b', 'c'].map(x => ({ id: `s.${x}`, type: 'application-component', name: x.toUpperCase(), parent: 's', c4: { kind: 'container' } })),
    ...elements,
  ], relationships } });
const box = m => resolveView(m, { key: 'k', notation: 'c4', level: 'container', scope: 's' });

test('an intermediary with two C4 owners yields one arrow per owner', () => {
  const v = box(small([{ id: 'svc', type: 'application-service', name: 'Compartilhado' }], [
    { from: 's.a', to: 'svc', type: 'realization' },
    { from: 's.b', to: 'svc', type: 'realization' },
    { from: 'svc', to: 's.c', type: 'serving' },
  ]));
  assert.ok(pureEdge(v, 's.c', 's.a'));
  assert.ok(pureEdge(v, 's.c', 's.b'));
  assert.equal(v.edges.filter(e => e.derived).length, 2);
});

test('a cycle between intermediaries terminates and reaches the owner once', () => {
  const v = box(small([
    { id: 'f1', type: 'application-function', name: 'F1' },
    { id: 'f2', type: 'application-function', name: 'F2' },
  ], [
    { from: 'f1', to: 'f2', type: 'realization' },
    { from: 'f2', to: 'f1', type: 'realization' },
    { from: 's.a', to: 'f1', type: 'assignment' },
    { from: 'f2', to: 's.c', type: 'serving' },
  ]));
  const arrows = v.edges.filter(e => e.from === 's.c' && e.to === 's.a');
  assert.equal(arrows.length, 1);
  assert.equal(arrows[0].derived, true);
  assert.equal(new Set(v.edges.map(e => e.id)).size, v.edges.length);
});

const odin = () => normalizeModel({ archlens: '2.0', name: 'Odin', model: {
  elements: [
    { id: 'odin', type: 'application-component', name: 'Odin', c4: { kind: 'softwareSystem' } },
    { id: 'odin.api', type: 'application-component', name: 'odin-api', parent: 'odin', c4: { kind: 'container' } },
    { id: 'odin.worker', type: 'application-component', name: 'odin-message-worker', parent: 'odin', c4: { kind: 'container' } },
    { id: 'odin.api.rest', type: 'application-component', name: 'REST', parent: 'odin.api', c4: { kind: 'component' } },
    { id: 'crm', type: 'application-component', name: 'CRM', c4: { kind: 'softwareSystem' } },
    { id: 'bus', type: 'application-component', name: 'Barramento' },
    { id: 'bus.adapter', type: 'application-component', name: 'Adapter' },
  ],
  relationships: [
    { from: 'odin.api', to: 'odin.worker', type: 'flow', description: 'mensagem' },
    { from: 'odin.worker', to: 'crm', type: 'serving' },
    { from: 'bus', to: 'bus.adapter', type: 'aggregation', description: 'reúne adaptadores' },
    { from: 'crm', to: 'bus.adapter', type: 'composition' },
  ],
} });
const appView = extra => resolveView(odin(), { key: 'a', notation: 'archimate', viewpoint: 'application', ...extra });
const node = (v, id) => v.nodes.find(n => n.id === id);

test('nesting "edges" (default) keeps today\'s view', () => {
  const v = appView();
  assert.deepEqual(v.nesting, { mode: 'edges', depth: null });
  assert.ok(v.edges.some(e => e.implicit && e.from === 'odin' && e.to === 'odin.api'));
  assert.ok(v.nodes.every(n => n.nestedIn === undefined));
});

test('nesting "nested": parent and composition/aggregation nest, and the edges that made them disappear', () => {
  const v = appView({ nesting: 'nested' });
  assert.equal(node(v, 'odin.api').nestedIn, 'odin');
  assert.equal(node(v, 'odin.api.rest').nestedIn, 'odin.api');
  assert.equal(node(v, 'bus.adapter').nestedIn, 'bus', 'aggregation nests; the later composition from crm stays an edge');
  assert.equal(node(v, 'bus.adapter').nestTip, 'reúne adaptadores');
  assert.ok(!v.edges.some(e => e.type === 'composition' && e.implicit));
  assert.ok(!v.edges.some(e => e.from === 'bus' && e.to === 'bus.adapter'));
  assert.ok(v.edges.some(e => e.from === 'crm' && e.to === 'bus.adapter' && e.type === 'composition'));
  assert.ok(v.edges.some(e => e.from === 'odin.api' && e.to === 'odin.worker'), 'other edges stay');
});

test('nesting depth 1: deeper elements sit in the box of the nearest nested ancestor, linked by the diamond', () => {
  const v = appView({ nesting: { mode: 'nested', depth: 1 } });
  assert.equal(node(v, 'odin.api').nestedIn, 'odin');
  assert.equal(node(v, 'odin.api.rest').nestedIn, 'odin', 'next to odin-api, inside Odin');
  assert.ok(v.edges.some(e => e.implicit && e.from === 'odin.api' && e.to === 'odin.api.rest'));
  assert.deepEqual(v.nesting, { mode: 'nested', depth: 1 });
});

test('an invalid nesting is E_VIEW_NESTING', () => {
  for (const bad of ['dentro', { mode: 'nested', depth: 0 }, { mode: 'x' }]) {
    assert.throws(() => appView({ nesting: bad }), e => e.code === 'E_VIEW_NESTING', JSON.stringify(bad));
  }
});

test('nesting except in nested mode takes one box apart', () => {
  const v = appView({ nesting: { mode: 'nested', except: ['odin.api'] } });
  assert.equal(node(v, 'odin.api').nestedIn, 'odin');
  assert.equal(node(v, 'odin.api.rest').nestedIn, 'odin', 'next to its parent, inside the box where the parent is');
  assert.ok(v.edges.some(e => e.from === 'odin.api' && e.to === 'odin.api.rest' && e.type === 'composition'));
  assert.equal(node(v, 'bus.adapter').nestedIn, 'bus');
});

test('nesting except in edges mode nests only those', () => {
  const v = appView({ nesting: { mode: 'edges', except: ['bus'] } });
  assert.equal(node(v, 'bus.adapter').nestedIn, 'bus');
  assert.deepEqual(v.nodes.filter(n => n.nestedIn).map(n => n.id), ['bus.adapter']);
  assert.ok(!v.edges.some(e => e.from === 'bus' && e.to === 'bus.adapter'));
});

test('nesting except with an unknown id or a bad value', () => {
  assert.throws(() => appView({ nesting: { mode: 'nested', except: ['nao-existe'] } }), e => e.code === 'E_UNKNOWN_REF');
  assert.throws(() => appView({ nesting: { mode: 'nested', except: 'bus' } }), e => e.code === 'E_VIEW_NESTING');
  assert.throws(() => appView({ nesting: { mode: 'nested', except: [1] } }), e => e.code === 'E_VIEW_NESTING');
  const v = appView({ nesting: { mode: 'nested', except: ['crm'], depth: 1 } });
  const w = appView({ nesting: { mode: 'nested', depth: 1 } });
  assert.deepEqual(v.nodes.map(n => n.nestedIn), w.nodes.map(n => n.nestedIn));
  const outside = resolveView(odin(), { key: 'a', notation: 'archimate', viewpoint: 'application', exclude: ['bus'], nesting: { mode: 'nested', except: ['bus'] } });
  assert.ok(outside.nodes.length > 0);
});

test('nestingSpec keeps the old shape without except', () => {
  assert.deepEqual(nestingSpec('nested'), { mode: 'nested', depth: null });
  assert.deepEqual(nestingSpec({ mode: 'edges', except: [] }), { mode: 'edges', depth: null });
  assert.deepEqual(nestingSpec({ mode: 'nested', except: ['a'] }), { mode: 'nested', depth: null, except: ['a'] });
});

test('visualParents matches what nested mode draws', () => {
  const v = appView({ nesting: 'nested' });
  const parents = visualParents(new Set(v.nodes.map(n => n.id)), appView().edges, odin()); // the edges before nesting removes some
  const nested = v.nodes.filter(n => n.nestedIn);
  assert.ok(nested.length > 0);
  for (const n of nested) assert.equal(parents.get(n.id), n.nestedIn);
});

test('C4 containers tagged bucket, storage or data-store draw as a data store; a queue tag still wins', () => {
  const m = normalizeModel({ archlens: '2.0', name: 'Lojas', model: {
    elements: [
      { id: 's', type: 'application-component', name: 'S', c4: { kind: 'softwareSystem' } },
      { id: 's.bucket', type: 'application-component', name: 'Bucket', parent: 's', c4: { kind: 'container' }, tags: ['bucket'] },
      { id: 's.files', type: 'application-component', name: 'Files', parent: 's', c4: { kind: 'container' }, tags: ['storage'] },
      { id: 's.lake', type: 'application-component', name: 'Lake', parent: 's', c4: { kind: 'container' }, tags: ['data-store'] },
      { id: 's.q', type: 'application-component', name: 'Q', parent: 's', c4: { kind: 'container' }, tags: ['queue', 'storage'] },
    ],
    relationships: [],
  } });
  const v = resolveView(m, { key: 'k', notation: 'c4', level: 'container', scope: 's' });
  const n = id => v.nodes.find(x => x.id === id);
  assert.equal(n('s.bucket').database, true);
  assert.equal(n('s.files').database, true);
  assert.equal(n('s.lake').database, true);
  assert.equal(n('s.q').database, false);
  assert.equal(n('s.q').queue, true);
});

// ---------- ordem dos nós ----------

test('resolveView: a ordem dos nós é a do modelo e não custa quadrático', () => {
  const total = 60000;
  // 60 000: com a ordenação antiga (indexOf) cada visão levava ~16 s, o dobro do teto, que tem folga para máquina ocupada.
  // 7919 é primo com o total: os ids saem embaralhados e sem repetição, sempre na mesma ordem.
  const elements = Array.from({ length: total }, (_, i) => ({
    id: `s${(i * 7919) % total}`, type: 'application-component', c4: { kind: 'softwareSystem' },
  }));
  const big = normalizeModel({ archlens: '2.0', name: 'grande', model: { elements, relationships: [] } });
  for (const spec of [{ notation: 'archimate', viewpoint: 'application' }, { notation: 'c4', level: 'landscape' }]) {
    const started = performance.now();
    const view = resolveView(big, { key: 'o', ...spec });
    const ms = performance.now() - started;
    assert.deepEqual(view.nodes.map(n => n.id), [...big.elements.keys()]);
    assert.ok(ms < 8000, `${spec.notation} levou ${Math.round(ms)} ms`);
  }
});
