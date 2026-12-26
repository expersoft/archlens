import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeModel } from '../scripts/lib/model.ts';
import { validateModel } from '../scripts/lib/validate.ts';
import { canonicalType } from '../scripts/lib/canonical.ts';
import { ELEMENT_TYPES, C4_KIND_TYPES } from '../scripts/lib/registry.ts';
import { asBase } from './helpers.mjs';

const shopRaw = () => JSON.parse(readFileSync(new URL('./fixtures/shop.json', import.meta.url)));
const raw = () => asBase(shopRaw());

test('registry covers ArchiMate 3.2 core layers', () => {
  for (const t of ['business-actor', 'business-process', 'product', 'application-component',
    'application-service', 'data-object', 'node', 'system-software', 'artifact', 'capability',
    'value-stream', 'goal', 'requirement', 'work-package', 'equipment', 'grouping', 'location']) {
    assert.ok(ELEMENT_TYPES[t], `missing ${t}`);
  }
  assert.equal(ELEMENT_TYPES['business-process'].layer, 'business');
  assert.equal(ELEMENT_TYPES['data-object'].aspect, 'passive');
});

test('normalizeModel reads the 2.0 format: flat parents, c4 kinds, external', () => {
  const m = normalizeModel(raw());
  const checkout = m.elements.get('loja.api.checkout');
  assert.equal(checkout.parent, 'loja.api');
  assert.equal(checkout.c4.kind, 'component');
  assert.equal(m.elements.get('loja.api').parent, 'loja');
  assert.equal(m.elements.get('loja.db').type, 'application-component');
  assert.ok(m.elements.get('loja.db').tags.includes('database'));
  assert.equal(m.elements.get('pagamentos').c4.external, true);
  assert.equal(m.elements.get('venda').layer, 'business');
});

test('relationships are read as stored: no uses, no c4 orientation', () => {
  const m = normalizeModel(raw());
  const web = m.relationships.find(r => r.to === 'cliente');
  assert.deepEqual([web.type, web.from, web.technology, 'c4' in web], ['serving', 'loja.web', 'HTTPS', false]);
  const db = m.relationships.find(r => r.from === 'loja.db');
  assert.deepEqual([db.type, db.to], ['serving', 'loja.api.checkout']);
  assert.ok(m.relationships.every(r => r.id), 'every relationship gets an id');
});

test('a 1.x base is refused with E_STORE_FORMAT pointing to migrate', () => {
  const { errors } = validateModel(shopRaw());
  assert.equal(errors.length, 1);
  assert.equal(errors[0].code, 'E_STORE_FORMAT');
  assert.match(errors[0].hint, /archlens migrate/);
});

test('the free vocabulary is an error inside a 2.0 base', () => {
  const r = raw();
  r.model.elements.push({ id: 'x', type: 'c4:container', name: 'X' });
  r.model.elements.push({ id: 'y', type: 'application-component', name: 'Y', children: [] });
  r.model.relationships.push({ from: 'loja.web', to: 'loja.api', type: 'uses' });
  const codes = validateModel(r).errors.map(e => e.code);
  for (const c of ['E_UNKNOWN_TYPE', 'E_SCHEMA', 'E_REL_TYPE']) assert.ok(codes.includes(c), `expected ${c} in ${codes}`);
});

test('c4.kind must fit the ArchiMate type', () => {
  for (const [kind, types] of Object.entries(C4_KIND_TYPES)) {
    const ok = raw();
    ok.model.elements.push({ id: 'k', type: types[0], name: 'K', c4: { kind } });
    assert.ok(!validateModel(ok).errors.some(e => e.code === 'E_C4_TYPE'), kind);
    const bad = raw();
    bad.model.elements.push({ id: 'k', type: 'data-object', name: 'K', c4: { kind } });
    assert.ok(validateModel(bad).errors.some(e => e.code === 'E_C4_TYPE' && /data-object/.test(e.message)), kind);
  }
});

test('a topic container may keep the application-event type', () => {
  const r = raw();
  r.model.elements.push({ id: 'loja.pedidos', type: 'application-event', name: 'Pedidos', parent: 'loja', tags: ['topic'], c4: { kind: 'container' } });
  const codes = validateModel(r).errors.map(e => e.code);
  assert.ok(!codes.includes('E_C4_TYPE') && !codes.includes('E_C4_HIERARCHY'), `${codes}`);
});

test('validation reports stable codes', () => {
  const r = raw();
  r.model.elements.push({ id: 'cliente', type: 'business-actor', name: 'dup' });
  r.model.elements.push({ id: 'sys2', type: 'application-component', name: 's', c4: { kind: 'softwareSystem' } });
  r.model.elements.push({ id: 'bad', type: 'application-component', name: 'b', c4: { kind: 'component' }, parent: 'sys2' });
  r.model.relationships.push({ from: 'loja.api', to: 'nope', type: 'serving' });
  r.model.relationships.push({ from: 'loja.api', to: 'k8s', type: 'access' });
  r.model.relationships.push({ from: 'proc-checkout', to: 'k8s', type: 'serving' });
  const { errors, warnings } = validateModel(r);
  const codes = errors.map(e => e.code);
  for (const c of ['E_DUPLICATE_ID', 'E_C4_HIERARCHY', 'E_UNKNOWN_REF', 'E_REL_INVALID']) {
    assert.ok(codes.includes(c), `expected ${c} in ${codes}`);
  }
  assert.ok(warnings.some(w => w.code === 'W_REL_DIRECTION'));
  assert.ok(errors.every(e => e.message && e.hint), 'errors carry message + hint');
});

test('a data-object may sit inside a container; a parent cycle is reported', () => {
  const r = raw();
  r.model.elements.push({ id: 'pedidos', type: 'data-object', name: 'Pedidos', parent: 'loja.db' });
  assert.deepEqual(validateModel(r).errors, []);
  const c = raw();
  c.model.elements.find(e => e.id === 'loja').parent = 'loja.api';
  assert.ok(validateModel(c).errors.some(e => e.code === 'E_PARENT_CYCLE'));
});

test('properties take scalars and lists of text; a catalog turns mistakes into W_PROPERTY', () => {
  const r = raw();
  r.model.elements.find(e => e.id === 'loja.api').properties = { squad: 'Checkout', tiers: ['web', 'mobile'], businessUnit: 'Atacadão' };
  r.model.elements.find(e => e.id === 'venda').properties = { squad: 'Vendas' };
  assert.deepEqual(validateModel(r).errors, []);
  assert.ok(!validateModel(r).warnings.some(w => w.code === 'W_PROPERTY'), 'no catalog, no warning');
  r.properties = {
    squad: { label: 'Squad', appliesTo: ['application-component'] },
    tiers: { type: 'string[]' },
    businessUnit: { values: ['Varejo', 'Atacado'] },
  };
  r.model.elements.find(e => e.id === 'loja.web').properties = { time: 'Front' };
  const w = validateModel(r).warnings.filter(x => x.code === 'W_PROPERTY').map(x => x.message);
  assert.equal(w.length, 3, w.join('\n'));
  assert.ok(w.some(m => /"time"/.test(m)) && w.some(m => /Atacadão/.test(m)) && w.some(m => /venda/.test(m)));
  const bad = raw();
  bad.model.elements[0].properties = { x: { nested: true } };
  assert.ok(validateModel(bad).errors.some(e => e.code === 'E_SCHEMA' && /properties\.x/.test(e.path)));
});

test('valid model has no errors', () => {
  const { errors } = validateModel(raw());
  assert.deepEqual(errors, []);
});

import { addSources } from '../scripts/lib/sources.ts';

const findRaw = (r, id) => {
  let hit;
  const walk = list => list.forEach(e => { if (e.id === id) hit = e; walk(e.children || []); });
  walk(r.model.elements);
  return hit;
};
const shopWith = mut => { const r = raw(); mut(r); return r; };

test('normalizeModel reads status, aliases and sources, accepting the legacy source string', () => {
  const m = normalizeModel(shopWith(r => {
    Object.assign(findRaw(r, 'loja.api'), { status: 'deprecated', statusReason: 'migração', aliases: ['orders-service'],
      sources: [{ kind: 'repo', ref: 'github.com/x/orders@a1b2c3d', path: 'compose.yml' }] });
    findRaw(r, 'loja.web').source = 'a vitrine é em Next.js';
  }));
  const api = m.elements.get('loja.api');
  assert.equal(api.status, 'deprecated');
  assert.equal(api.statusReason, 'migração');
  assert.deepEqual(api.aliases, ['orders-service']);
  assert.equal(api.sources[0].kind, 'repo');
  assert.deepEqual(m.elements.get('loja.web').sources, [{ kind: 'prompt', excerpt: 'a vitrine é em Next.js' }]);
  assert.equal(m.elements.get('cliente').status, 'active');
  assert.deepEqual(m.elements.get('cliente').sources, []);
  assert.equal(m.relationships[0].status, 'active');
});

test('validate flags invalid status, sources and alias conflicts', () => {
  const codes = validateModel(shopWith(r => {
    findRaw(r, 'loja.api').status = 'morto';
    findRaw(r, 'loja.web').sources = [{ kind: 'git', ref: 'x' }, { kind: 'repo' }];
    findRaw(r, 'loja.db').aliases = ['Loja API']; // aliasKey("Loja API") === aliasKey("loja.api")
    r.model.relationships[0].status = 'zumbi';
  })).errors.map(e => e.code);
  assert.equal(codes.filter(c => c === 'E_STATUS').length, 2);
  assert.equal(codes.filter(c => c === 'E_SOURCE').length, 2);
  assert.ok(codes.includes('E_ALIAS_CONFLICT'));
});

test('validate warns when something active depends on a retired element', () => {
  const w = validateModel(shopWith(r => { findRaw(r, 'k8s').status = 'retired'; })).warnings.filter(x => x.code === 'W_RETIRED_DEPENDENCY');
  assert.equal(w.length, 1);
  assert.match(w[0].message, /loja\.api/);
});

test('addSources deduplicates by kind+ref+path and migrates a legacy source string', () => {
  const el = { id: 'x', source: 'trecho antigo' };
  assert.equal(addSources(el, [{ kind: 'repo', ref: 'r@1', path: 'a.yml' }, { kind: 'repo', ref: 'r@1', path: 'a.yml', date: '2026-10-01' }]), 1);
  assert.equal(el.source, undefined);
  assert.deepEqual(el.sources, [{ kind: 'prompt', excerpt: 'trecho antigo' }, { kind: 'repo', ref: 'r@1', path: 'a.yml' }]);
  assert.equal(addSources(el, []), 0);
});

test('validate reports a saved view whose where cannot be read', () => {
  const r = raw();
  const views = r.views.length;
  r.views.push({ key: 'w1', notation: 'c4', level: 'landscape', where: 'squad' });
  r.views.push({ key: 'w2', notation: 'c4', level: 'landscape', where: { squad: [] } });
  r.views.push({ key: 'w3', notation: 'c4', level: 'landscape', where: { squad: 'Checkout' } });
  const found = validateModel(r).errors.filter(e => e.code === 'E_VIEW_WHERE');
  assert.deepEqual(found.map(e => e.path), [`views[${views}].where`, `views[${views + 1}].where`]);
  assert.match(found[0].message, /"w1"/);
  assert.ok(found[0].hint);
});

test('validate reports a saved view whose status is not a list of known statuses', () => {
  const r = raw();
  r.views.push({ key: 's1', notation: 'c4', level: 'landscape', status: 'planned' });
  r.views.push({ key: 's2', notation: 'c4', level: 'landscape', status: ['vivo'] });
  r.views.push({ key: 's3', notation: 'c4', level: 'landscape', status: ['planned', 'active'] });
  const { errors } = validateModel(r);
  assert.deepEqual(errors.filter(e => e.code === 'E_VIEW_STATUS').map(e => e.path), ['views[2].status', 'views[3].status']);
});

test('aliases that are not a list are a schema error, not a crash', () => {
  const r = raw();
  r.model.elements[0].aliases = 'cliente final';
  let res;
  assert.doesNotThrow(() => { res = validateModel(r); });
  const e = res.errors.find(x => x.code === 'E_SCHEMA');
  assert.equal(e?.path, 'model.elements[0].aliases');
  assert.match(e.hint, /lista/);
  assert.deepEqual(res.model.elements.get('cliente').aliases, []);
});

test('draft is a valid status for elements and relationships', () => {
  const r = shopWith(r => { findRaw(r, 'loja.api').status = 'draft'; r.model.relationships[0].status = 'draft'; });
  assert.deepEqual(validateModel(r).errors, []);
  assert.equal(normalizeModel(r).elements.get('loja.api').status, 'draft');
});

const platformsRaw = () => JSON.parse(readFileSync(new URL('./fixtures/platforms.json', import.meta.url)));
const platforms = () => asBase(platformsRaw());

test('group: direct membership, inheritance down the hierarchy, groupings have none', () => {
  const m = normalizeModel(platforms());
  assert.equal(m.elements.get('autorizador').group, 'plat-aut');
  assert.equal(m.elements.get('autorizador').groupId, 'plat-aut');
  assert.equal(m.elements.get('autorizador.api').group, null);
  assert.equal(m.elements.get('autorizador.api').groupId, 'plat-aut', 'containers inherit');
  assert.equal(m.elements.get('pg').groupId, null);
  assert.equal(m.elements.get('plat-aut').groupId, null);
  assert.deepEqual(validateModel(platforms()).errors, []);
});

test('a container may override the inherited group', () => {
  const r = platforms();
  r.model.elements.find(e => e.id === 'autorizador.regras').group = 'plat-cred';
  const m = normalizeModel(r);
  assert.equal(m.elements.get('autorizador.regras').groupId, 'plat-cred');
});

test('group errors: unknown or non-grouping target, nested groupings, relationships with a grouping', () => {
  const codes = r => validateModel(r).errors.map(e => e.code);
  const a = platforms(); a.model.elements.find(e => e.id === 'pg').group = 'nada';
  assert.ok(codes(a).includes('E_GROUP_REF'));
  const b = platforms(); b.model.elements.find(e => e.id === 'pg').group = 'motor';
  assert.ok(codes(b).includes('E_GROUP_REF'));
  const c = platforms(); c.model.elements.find(e => e.id === 'plat-cred').group = 'plat-aut';
  assert.ok(codes(c).includes('E_GROUP_NESTED'));
  const d = platforms(); d.model.relationships.push({ from: 'motor', to: 'plat-aut', type: 'association' });
  assert.ok(codes(d).includes('E_GROUP_REL'));
});

test('an empty grouping is a warning, and groupings are never reported as orphans', () => {
  const r = platforms();
  r.model.elements.push({ id: 'plat-vazia', type: 'grouping', name: 'Vazia' });
  const { warnings } = validateModel(r);
  assert.ok(warnings.some(w => w.code === 'W_GROUP_EMPTY' && /plat-vazia/.test(w.message)));
  assert.ok(!warnings.some(w => w.code === 'W_ORPHAN' && /plat-(aut|cred|vazia)/.test(w.message)));
});

test('schemas accept "group" on elements', async () => {
  const { buildSchemas } = await import('../scripts/gen-schemas.mjs');
  const s = buildSchemas();
  assert.deepEqual(s.model.$defs.element.properties.group, { type: ['string', 'null'] });
  assert.deepEqual(s.delta.$defs.element.properties.group, { type: ['string', 'null'] });
});

test('schemas: the model is strict 2.0, the delta keeps the free vocabulary, views take nesting', async () => {
  const { buildSchemas } = await import('../scripts/gen-schemas.mjs');
  const s = buildSchemas();
  const el = s.model.$defs.element.properties;
  assert.ok(!el.type.enum.some(t => t.includes(':')));
  assert.ok(!('children' in el) && !('archimate' in el));
  assert.deepEqual(Object.keys(el.c4.properties), ['kind']);
  assert.ok(!s.model.$defs.relationship.properties.type.enum.includes('uses'));
  assert.equal(s.model.properties.archlens.pattern, '^2\\.\\d+$');
  assert.ok(s.model.properties.properties, 'property catalog');
  assert.ok(s.delta.$defs.element.properties.type.enum.includes('c4:container'));
  assert.ok(s.delta.$defs.relationship.properties.type.enum.includes('uses'));
  assert.ok(s.view.properties.nesting);
});

// A base where the credit systems sit inside their grouping (nested, or with "parent") instead of using "group".
const nestedInGrouping = form => {
  const r = platformsRaw();
  const cred = r.model.elements.find(e => e.id === 'plat-cred');
  const take = id => { const i = r.model.elements.findIndex(e => e.id === id); return r.model.elements.splice(i, 1)[0]; };
  const motor = take('motor'), limites = take('limites');
  delete motor.group; delete limites.group;
  if (form === 'nested') cred.children = [motor, limites];
  else { motor.parent = 'plat-cred'; limites.parent = 'plat-cred'; r.model.elements.push(motor, limites); }
  return asBase(r);
};

for (const form of ['nested', 'parent']) {
  test(`elements under a grouping (${form}) are treated as its members, with W_GROUP_CHILD`, () => {
    const r = nestedInGrouping(form);
    const m = normalizeModel(r);
    assert.equal(m.elements.get('motor').parent, null);
    assert.equal(m.elements.get('motor').group, 'plat-cred');
    assert.equal(m.elements.get('limites').groupId, 'plat-cred');
    const { errors, warnings } = validateModel(r);
    assert.deepEqual(errors, []);
    assert.ok(warnings.some(w => w.code === 'W_GROUP_CHILD' && /motor/.test(w.message) && /plat-cred/.test(w.message)));
  });
}

test('a grouping nested in another grouping is still E_GROUP_NESTED', () => {
  const r = platformsRaw();
  const cred = r.model.elements.find(e => e.id === 'plat-cred');
  r.model.elements.splice(r.model.elements.indexOf(cred), 1);
  r.model.elements.find(e => e.id === 'plat-aut').children = [cred];
  assert.ok(validateModel(asBase(r)).errors.some(e => e.code === 'E_GROUP_NESTED'));
});

test('"group": null means no group (not a schema error)', async () => {
  const r = platforms();
  r.model.elements.find(e => e.id === 'pg').group = null;
  assert.deepEqual(validateModel(r).errors, []);
  assert.equal(normalizeModel(r).elements.get('pg').groupId, null);
  const { buildSchemas } = await import('../scripts/gen-schemas.mjs');
  assert.deepEqual(buildSchemas().delta.$defs.element.properties.group, { type: ['string', 'null'] });
});

test('scripts/lib/formats.ts está em dia com os schemas e só tem tipos', async () => {
  const { buildFormats } = await import('../scripts/gen-schemas.mjs');
  const onDisk = readFileSync(new URL('../scripts/lib/formats.ts', import.meta.url), 'utf8');
  assert.equal(onDisk, await buildFormats(), 'desatualizado: rode npm run schemas');
  const names = [...onDisk.matchAll(/^export interface (\w+)/gm)].map(m => m[1]);
  assert.deepEqual(names.sort(), ['Delta', 'DeltaElement', 'DeltaRelationship', 'MergePlan', 'RawChangelogEntry', 'RawElement', 'RawModel', 'RawRelationship', 'RawSource', 'ViewSpec']);
  assert.deepEqual(Object.keys(await import('../scripts/lib/formats.ts')), []);
});

const pair = (el = {}, rel = {}, top = {}) => ({ archlens: '2.0', model: {
  elements: [{ id: 'a', type: 'node', ...el }, { id: 'b', type: 'node' }], relationships: [{ from: 'a', to: 'b', type: 'association', ...rel }] }, ...top });
const view = v => pair({}, {}, { views: [{ key: 'v', notation: 'c4', level: 'landscape', ...v }] });

test('campo que devia ser lista e não é vira E_SCHEMA com o caminho, não um erro de JavaScript', () => {
  const cases = {
    'model.elements[0].tags': v => pair({ tags: v }), 'model.relationships[0].tags': v => pair({}, { tags: v }),
    'model.elements': v => ({ archlens: '2.0', model: { elements: v } }), 'model.relationships': v => ({ archlens: '2.0', model: { elements: [], relationships: v } }),
    views: v => pair({}, {}, { views: v }), 'views[0].focus': v => view({ focus: v }), 'views[0].expand': v => view({ expand: v }),
    'views[0].nesting.except': v => view({ nesting: { mode: 'nested', except: v } }),
  };
  for (const [path, raw] of Object.entries(cases)) {
    for (const wrong of ['texto', 5, { a: 1 }, true]) {
      const { errors } = validateModel(raw(wrong));
      assert.deepEqual(errors.map(e => [e.code, e.path]), [['E_SCHEMA', path]], `${path} = ${JSON.stringify(wrong)}`);
      assert.match(errors[0].message, /não é uma lista/);
      assert.ok(errors[0].hint);
    }
    assert.doesNotThrow(() => validateModel(raw(null)), `${path} nulo é o mesmo que ausente`);
  }
});

test('visão que não é objeto é apontada, e as outras mantêm o caminho', () => {
  const raw = pair({}, {}, { views: [null, 'x', { notation: 'c4' }] });
  assert.deepEqual(validateModel(raw).errors.map(e => [e.code, e.path]), [['E_SCHEMA', 'views[0]'], ['E_SCHEMA', 'views[1]'], ['E_VIEW_KEY', 'views[2]']]);
  assert.equal(normalizeModel(raw).views.length, 1);
});

test('nome que todo objeto do JavaScript tem não é tipo, kind nem propriedade do catálogo', () => {
  const codes = raw => validateModel(raw).errors.map(e => e.code);
  for (const name of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
    assert.deepEqual(codes({ archlens: '2.0', model: { elements: [{ id: 'a', type: name }] } }), ['E_UNKNOWN_TYPE'], name);
    assert.deepEqual(codes(pair({}, { type: name })), ['E_REL_TYPE'], name);
    assert.deepEqual(codes(pair({ c4: { kind: name } })), ['E_C4_TYPE'], name);
    for (const free of [name, `c4:${name}`, `archimate:${name}`]) assert.deepEqual(canonicalType(free), { error: 'E_UNKNOWN_TYPE' }, free);
    assert.doesNotThrow(() => validateModel(pair({ properties: { q: 1 } }, {}, { properties: { q: { type: name } } })), name);
  }
  const { warnings } = validateModel(pair({ properties: { toString: 1 } }, {}, { properties: { squad: {} } }));
  assert.ok(warnings.some(w => w.code === 'W_PROPERTY' && w.path.endsWith('.toString')));
});

test('histórico, premissas e fontes malformados são apontados na validação', () => {
  const at = raw => validateModel(raw).errors.map(e => [e.code, e.path]);
  for (const wrong of ['texto', 5, { a: 1 }]) {
    assert.deepEqual(at(pair({}, {}, { changelog: wrong })), [['E_SCHEMA', 'changelog']]);
    assert.deepEqual(at(pair({}, {}, { assumptions: wrong })), [['E_SCHEMA', 'assumptions']]);
  }
  assert.deepEqual(at(pair({}, {}, { changelog: [{ id: 'r' }, null, 'x'] })), [['E_SCHEMA', 'changelog[1]'], ['E_SCHEMA', 'changelog[2]']]);
  assert.deepEqual(at(pair({}, {}, { changelog: null, assumptions: null })), []);
  assert.deepEqual(at(pair({ sources: [null, { kind: 'prompt', ref: 'r' }, 5] })), [['E_SOURCE', 'model.elements[0].sources[0]'], ['E_SOURCE', 'model.elements[0].sources[2]']]);
});
