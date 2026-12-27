import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, chmodSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore, resolveBase } from '../scripts/lib/store/index.ts';
import { checkConnector, CONNECTOR_METHODS, fileConnector } from '../scripts/lib/store/contract.ts';
import { readVault, vaultContents } from '../scripts/lib/store/markdown.ts';
import { readSubgraph } from '../scripts/lib/store/snapshot.ts';
import { writeFilesAtomically } from '../scripts/lib/store/atomic.ts';
import { diffRaw, contentVersion } from '../scripts/lib/store/ops.ts';
import { planMerge, applyPlan } from '../scripts/lib/merge.ts';
import { plan as planOf, finalize, apply } from '../scripts/lib/api.ts';
import { validateModel } from '../scripts/lib/validate.ts';
import { asBase } from './helpers.mjs';

const CLI = fileURLToPath(new URL('../scripts/archlens.mjs', import.meta.url));
const shop = () => asBase(JSON.parse(readFileSync(new URL('./fixtures/shop.json', import.meta.url))));
const sample = () => ({ raw: { ...shop(), changelog: [{ id: '2026-10-01-01', date: '2026-10-01', summary: 'início', added: [], changed: [], status: {}, removed: [], decisions: [] }] },
  notes: { overview: 'Propósito.', notes: 'Riscos.' } });

// Connector factories: an empty folder ready to become a base of that kind.
export const KINDS = [
  ['json', dir => dir],
  ['json com model/', dir => { writeFileSync(join(dir, 'archlens.json'), JSON.stringify({ archlens: '2.0', name: 'x', layout: { model: 'model/' } })); return dir; }],
  ['markdown', dir => { writeFileSync(join(dir, 'archlens.json'), JSON.stringify({ archlens: '2.0', name: 'x', store: { kind: 'markdown' } })); return dir; }],
];
const fresh = prepare => { const dir = mkdtempSync(join(tmpdir(), 'archlens-contract-')); prepare(dir); return dir; };
const connectorAt = dir => checkConnector(openStore(resolveBase(dir, { create: true })));
const create = (dir, base = sample()) => {
  const c = connectorAt(dir);
  const cur = c.read();
  c.apply(diffRaw(cur, base), { baseVersion: c.version() });
  return connectorAt(dir);
};
const snapshot = dir => {
  const out = [];
  const walk = d => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else out.push([p, readFileSync(p, 'utf8')]); } };
  walk(dir);
  return out.sort((a, b) => a[0].localeCompare(b[0]));
};
const TODAY = { today: '2026-10-17' };
const mergedWith = (base, delta) => {
  const plan = planMerge(base.raw, delta, TODAY);
  for (const it of plan.items) if ('resolution' in it && it.resolution == null) it.resolution = it.class === 'op' ? 'yes' : 'take';
  return { raw: applyPlan(base.raw, plan, TODAY).raw, notes: base.notes };
};

for (const [kind, prepare] of KINDS) {
  test(`[${kind}] the connector offers the contract`, () => {
    const c = connectorAt(fresh(prepare));
    for (const m of CONNECTOR_METHODS) assert.equal(typeof c[m], 'function', m);
    assert.equal(c.versioning, kind === 'markdown' ? 'object' : 'base');
  });

  test(`[${kind}] removing two of three parallels leaves the third after reading back`, () => {
    const base = sample();
    for (const description of ['um', 'dois', 'três']) base.raw.model.relationships.push({ from: 'pagamentos', to: 'cliente', type: 'serving', description });
    const dir = fresh(prepare);
    create(dir, base);
    // The generated ids a connector writes are optional: a base written by hand (or migrated) has none.
    for (const [file, text] of snapshot(dir)) {
      if (!/model(\.json|\/[^/]+\.json)$/.test(file)) continue;
      const doc = JSON.parse(text);
      for (const r of doc.relationships ?? []) delete r.id;
      writeFileSync(file, JSON.stringify(doc));
    }
    const c = connectorAt(dir);
    const { plan } = planOf(c, { 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'r' }, summary: 's', model: { elements: [], relationships: [] },
      ops: ['', '#2'].map(s => ({ op: 'remove', id: `pagamentos-serving-cliente${s}` })) }, TODAY);
    for (const it of plan.items) if ('resolution' in it) it.resolution = 'yes';
    apply(c, finalize(c, plan, TODAY).plan);
    assert.deepEqual(c.read().raw.model.relationships.filter(r => r.from === 'pagamentos' && r.to === 'cliente').map(r => r.description), ['três']);
  });

  test(`[${kind}] read after apply returns the base, for a new base and for a merge`, () => {
    const dir = fresh(prepare);
    const c = create(dir);
    assert.equal(contentVersion(c.read()), contentVersion(sample()));
    const next = mergedWith(c.read(), { 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'r' }, summary: 's',
      model: { elements: [{ id: 'loja.worker', type: 'c4:container', name: 'Worker', parent: 'loja' }], relationships: [{ from: 'loja.worker', to: 'loja.db', type: 'uses' }] },
      ops: [{ op: 'remove', id: 'pagamentos' }] });
    c.apply(diffRaw(c.read(), next), { baseVersion: c.version() });
    assert.equal(contentVersion(connectorAt(dir).read()), contentVersion(next));
    assert.deepEqual(validateModel(connectorAt(dir).read().raw).errors, []);
  });

  test(`[${kind}] version changes with an effective apply and not with an empty one`, () => {
    const c = create(fresh(prepare));
    const v0 = c.version();
    assert.equal(c.apply([], { baseVersion: v0 }).version, v0);
    assert.equal(c.version(), v0);
    const v1 = c.apply([{ op: 'putNote', name: 'notes', text: 'Outro risco.' }], { baseVersion: v0 }).version;
    assert.notEqual(v1, v0);
    assert.equal(c.version(), v1);
  });

  test(`[${kind}] a stale version, a bad op or a failing write leave every file as it was`, () => {
    const dir = fresh(prepare);
    const c = create(dir);
    const before = snapshot(dir);
    assert.throws(() => c.apply([{ op: 'putNote', name: 'notes', text: 'x' }], { baseVersion: 'sha256:velha' }), e => e.code === 'E_STORE_CONFLICT');
    assert.throws(() => c.apply([{ op: 'putNote', name: 'notes', text: 'x' }, { op: 'apagar' }], { baseVersion: c.version() }), e => e.code === 'E_STORE_OP');
    assert.deepEqual(snapshot(dir), before);
    if (process.platform !== 'win32' && process.getuid?.() !== 0) {
      // Read-only folders (the base and notes/, where the note lives): the first temp file already fails.
      const dirs = [dir, join(dir, 'notes')];
      for (const d of dirs) chmodSync(d, 0o555);
      try { assert.throws(() => c.apply([{ op: 'putNote', name: 'notes', text: 'x' }], { baseVersion: c.version() })); } finally { for (const d of dirs) chmodSync(d, 0o755); }
      assert.deepEqual(snapshot(dir), before);
    }
  });

  test(`[${kind}] history returns the rounds in order`, () => {
    const c = create(fresh(prepare));
    const entry = n => ({ id: `2026-10-17-0${n}`, date: '2026-10-17', summary: `r${n}`, added: [], changed: [], status: {}, removed: [], decisions: [] });
    c.apply([{ op: 'appendHistory', entry: entry(1) }], { baseVersion: c.version() });
    c.apply([{ op: 'appendHistory', entry: entry(2) }], { baseVersion: c.version() });
    assert.deepEqual(c.history().map(e => e.summary), ['início', 'r1', 'r2']);
  });

  test(`[${kind}] readSubgraph follows seeds, depth, via and parents, and the result validates`, () => {
    const c = create(fresh(prepare));
    const ids = q => readSubgraph(c, q).raw.model.elements.map(e => e.id).sort();
    assert.deepEqual(ids({ seeds: ['loja.api.checkout'], depth: 0 }), ['loja', 'loja.api', 'loja.api.checkout']);
    const one = ids({ seeds: ['loja.api.checkout'], depth: 1 });
    for (const id of ['loja.db', 'pagamentos', 'app-svc-checkout', 'loja.api']) assert.ok(one.includes(id), id);
    assert.ok(!ids({ seeds: ['loja.api.checkout'], depth: 1, via: ['realization'] }).includes('pagamentos'));
    assert.deepEqual(validateModel(readSubgraph(c, { seeds: ['loja.api.checkout'], depth: 1 }).raw).errors, []);
    assert.throws(() => readSubgraph(c, { seeds: ['nada'] }), e => e.code === 'E_UNKNOWN_REF');
  });

  test(`[${kind}] files the base does not own survive any apply`, () => {
    const dir = fresh(prepare);
    const c = create(dir);
    mkdirSync(join(dir, 'diagrams')); writeFileSync(join(dir, 'diagrams', 'a.html'), '<html></html>');
    mkdirSync(join(dir, '.obsidian')); writeFileSync(join(dir, '.obsidian', 'app.json'), '{}');
    writeFileSync(join(dir, 'solto.md'), '# Solto\n');
    const empty = { raw: { ...c.read().raw, model: { elements: [], relationships: [] }, views: [] }, notes: c.read().notes };
    c.apply(diffRaw(c.read(), empty), { baseVersion: c.version() });
    for (const f of ['diagrams/a.html', '.obsidian/app.json', 'solto.md']) assert.ok(existsSync(join(dir, f)), f);
  });
}

for (const [kind, prepare] of KINDS) {
  test(`[${kind}] o retrato traz a versão e o selo da mesma leitura`, () => {
    const c = create(fresh(prepare));
    const s = c.read();
    assert.equal(s.version, contentVersion(s));
    assert.equal(c.read().stamp, s.stamp, 'reler sem mudança dá o mesmo selo');
    assert.deepEqual(c.readIfChanged(s.stamp), { changed: false });
    assert.equal(c.readIfChanged(null).snapshot.version, s.version);
  });

  test(`[${kind}] alterar um retrato não afeta a leitura seguinte`, () => {
    const c = create(fresh(prepare));
    const { version } = c.read();
    c.read().raw.model.elements.length = 0;
    assert.equal(c.read().version, version);
  });
}

test('readSubgraph usa a leitura parcial do conector, sem ler a base', () => {
  const asked = [];
  const store = { describe: () => 'x', read: () => assert.fail('leu a base inteira'), partial: { readSubgraph: q => { asked.push(q); return { raw: { archlens: '2.0' } }; } } };
  assert.deepEqual(readSubgraph(store, { seeds: ['a'] }), { raw: { archlens: '2.0' } });
  assert.deepEqual(asked, [{ seeds: ['a'] }]);
  assert.throws(() => readSubgraph({ describe: () => 'x', read: () => null }, { seeds: ['a'] }), e => e.code === 'E_STORE_NOT_FOUND');
});

test('check recebe a base lida e o resultado das ops, uma vez por tentativa', () => {
  const { dir, c, rename } = docPlanVault();
  const seen = [];
  let moved = false;
  const check = (base, next) => {
    seen.push([base.raw.model.elements.find(e => e.id === 'b').name, next.raw.model.elements.find(e => e.id === 'a').name]);
    if (!moved) { moved = true; parallelRename(dir, 'B2', 1); }
    return [];
  };
  c.apply([rename('A2')], { expect: {}, check });
  assert.deepEqual(seen.map(([, a]) => a), ['A2', 'A2']);
  assert.equal(seen[1][0], 'B2', 'o recomeço confere sobre a base nova');
});

test('sem base: read é null e readIfChanged compara com nada', () => {
  const c = connectorAt(fresh(dir => dir));
  assert.equal(c.read(), null);
  assert.deepEqual(c.readIfChanged(null), { changed: false });
  assert.deepEqual(c.readIfChanged('sha256:x'), { changed: true, snapshot: null });
});

test('texto de um nó editado à mão muda o selo, não a versão', () => {
  const { dir, c } = docPlanVault();
  const before = c.read();
  const page = join(dir, 'node/a.md');
  writeFileSync(page, `${readFileSync(page, 'utf8').trimEnd()}\n\nEscrito no Obsidian\n`);
  const now = c.readIfChanged(before.stamp);
  assert.equal(now.changed, true);
  assert.equal(now.snapshot.version, before.version);
  assert.match(now.snapshot.docs.a, /Escrito no Obsidian/);
});

test('base antiga com o modelo fora de forma: é lida, e o validate a descreve', () => {
  const file = join(fresh(() => {}), 'antiga.json');
  writeFileSync(file, '{"archlens":"2.0","name":"x","model":{"elements":{},"relationships":[]}}');
  const s = openStore(resolveBase(file)).read();
  assert.match(s.version, /^sha256:/);
  assert.match(s.stamp, /^sha256:/);
  const r = spawnSync(process.execPath, [CLI, 'validate', file], { encoding: 'utf8' });
  assert.match(r.stdout + r.stderr, /E_SCHEMA {2}"model\.elements" não é uma lista/);
  assert.equal(r.status, 2);
});

test('checkConnector aceita um conector de outro tipo, não um sem nome', () => {
  const c = openStore(resolveBase(fresh(dir => dir), { create: true }));
  assert.doesNotThrow(() => checkConnector({ ...c, kind: 'postgres' }));
  assert.throws(() => checkConnector({ ...c, kind: '' }), /tipo/);
  assert.throws(() => checkConnector({ ...c, readIfChanged: undefined }), /readIfChanged/);
});

test('checkConnector requires versioning and objectVersions', () => {
  const c = openStore(resolveBase(fresh(dir => dir), { create: true }));
  assert.ok(CONNECTOR_METHODS.includes('objectVersions'));
  assert.throws(() => checkConnector({ ...c, versioning: undefined }), /versioning/);
  assert.throws(() => checkConnector({ ...c, versioning: 'page' }), /versioning/);
  assert.throws(() => checkConnector({ ...c, objectVersions: undefined }), /objectVersions/);
  assert.throws(() => checkConnector({ ...c, readDoc: undefined }), /readDoc/);
  assert.throws(() => checkConnector({ ...c, supportsDocs: undefined }), /supportsDocs/);
  assert.doesNotThrow(() => checkConnector(c));
});

test('o conector json não guarda documentação: supportsDocs falso e putDoc recusa', () => {
  const dir = fresh(dir => dir);
  const c = create(dir);
  assert.equal(c.supportsDocs, false);
  assert.equal(c.read().docs, undefined);
  assert.equal(c.readDoc('loja'), null);
  const before = snapshot(dir);
  assert.throws(() => c.apply([{ op: 'putDoc', id: 'loja', text: 'Texto' }], { baseVersion: c.version() }),
    e => e.code === 'E_STORE_DOC' && e.message.includes('documentação do nó exige uma base markdown ou gbrain; converta com "archlens store convert"'));
  assert.deepEqual(snapshot(dir), before, 'nada foi gravado');
  assert.throws(() => c.apply('nao-lista', { baseVersion: c.version() }), e => e.code === 'E_STORE_OP');
});

test('o conector markdown declara supportsDocs', () => {
  const c = connectorAt(fresh(KINDS.find(([k]) => k === 'markdown')[1]));
  assert.equal(c.supportsDocs, true);
  assert.equal(c.readDoc('x'), null);
});

test('a manifest with an unknown store kind is refused', () => {
  const dir = fresh(d => writeFileSync(join(d, 'archlens.json'), JSON.stringify({ archlens: '2.0', name: 'x', store: { kind: 'neo4j' } })));
  assert.throws(() => openStore(resolveBase(dir)), e => e.code === 'E_STORE_UNSUPPORTED');
});

test('a failed atomic write removes the folders it created for its temp files, and only those', () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-atomic-'));
  mkdirSync(join(dir, 'node'));
  const fail = () => { throw new Error('mudou'); };
  assert.throws(() => writeFilesAtomically(dir, new Map([['device/a.md', 'a'], ['x/y/z/b.md', 'b'], ['node/c.md', 'c']]), { check: fail }), /mudou/);
  assert.deepEqual(readdirSync(dir).sort(), ['node']);
  assert.deepEqual(readdirSync(join(dir, 'node')), [], 'the folder that was there stays, without temp files');
});

// check runs after apply read the base and before it builds the pages: an edit there comes before the file list.
const editedBeforePages = (dir, rel, text) => {
  let done = false;
  return () => {
    if (!done) { done = true; writeFileSync(join(dir, rel), `${readFileSync(join(dir, rel), 'utf8')}\n${text}\n`); }
    return [];
  };
};
const docPlanVault = () => {
  const dir = fresh(KINDS.find(([k]) => k === 'markdown')[1]);
  const c = connectorAt(dir);
  const raw = { archlens: '2.0', name: 'x', model: { elements: [{ id: 'a', type: 'node', name: 'A' }, { id: 'b', type: 'node', name: 'B' }], relationships: [] } };
  c.apply(diffRaw(c.read(), { raw, notes: {} }), { baseVersion: c.version() });
  const rename = name => ({ op: 'upsertElement', element: { id: 'a', type: 'node', name } });
  return { dir, c: connectorAt(dir), rename };
};

test('edição direta entre a leitura e a troca recusa um plano só de campos e preserva o texto', () => {
  const { dir, c, rename } = docPlanVault();
  assert.throws(() => c.apply([rename('A2')], { expect: {}, check: editedBeforePages(dir, 'node/a.md', 'Escrito agora') }),
    e => e.code === 'E_STORE_CONFLICT' && e.conflicts.some(x => x.ref === 'doc:a'));
  assert.match(readFileSync(join(dir, 'node/a.md'), 'utf8'), /Escrito agora/);
  assert.equal(c.read().raw.model.elements.find(e => e.id === 'a').name, 'A');
});

test('edição direta em outra página antes de montar os arquivos recusa, porque a página seria regravada com o texto velho', () => {
  const { dir, c, rename } = docPlanVault();
  assert.throws(() => c.apply([rename('A2')], { expect: {}, check: editedBeforePages(dir, 'node/b.md', 'Escrito agora') }),
    e => e.code === 'E_STORE_CONFLICT' && e.conflicts.some(x => x.ref === 'doc:b'));
  assert.equal(c.readDoc('b'), 'Escrito agora');
});

test('edição direta numa página que o plano não grava, com os arquivos já montados, não atrapalha', () => {
  const { dir, c: real, rename } = docPlanVault();
  // A generator: apply walks it to build the set of files, so what follows the yield runs after the set is closed and
  // before the check right before the swap reads the base again.
  const contents = function* (next, cur) {
    yield* vaultContents(dir, next, cur);
    writeFileSync(join(dir, 'node/b.md'), `${readFileSync(join(dir, 'node/b.md'), 'utf8')}\nEscrito agora\n`);
  };
  const c = fileConnector({ kind: 'markdown', dir, locator: real.locator, describe: 'x', versioning: 'object', docs: true, load: () => readVault(dir), contents });
  c.apply([rename('A2')], { expect: {} });
  assert.equal(real.read().raw.model.elements.find(e => e.id === 'a').name, 'A2');
  assert.equal(real.readDoc('b'), 'Escrito agora');
});

// Two processes over the same base: `parallel` writes through its own connector while `c.apply` is under way.
const HISTORY = n => ({ op: 'appendHistory', entry: { id: `2026-10-18-0${n}`, date: '2026-10-18', summary: `r${n}`, added: [], changed: [], status: {}, removed: [], decisions: [] } });
const parallelRename = (dir, name, n) => {
  const other = connectorAt(dir);
  const base = other.read();
  other.apply([{ op: 'upsertElement', element: { ...base.raw.model.elements.find(e => e.id === 'b'), name } }, HISTORY(n)],
    { expect: Object.fromEntries(other.objectVersions(['element:b'], base)) });
};
const afterBothApplies = c => {
  const { raw } = c.read();
  return { names: raw.model.elements.map(e => e.name).sort(), rounds: raw.changelog.map(e => e.summary) };
};

test('outro apply gravado antes de montar os arquivos não se perde: as duas edições e as duas rodadas ficam', () => {
  const { dir, c, rename } = docPlanVault();
  let done = false;
  const check = () => { if (!done) { done = true; parallelRename(dir, 'B2', 1); } return []; };
  c.apply([rename('A2'), HISTORY(2)], { expect: Object.fromEntries(c.objectVersions(['element:a'], c.read())), check });
  assert.deepEqual(afterBothApplies(c), { names: ['A2', 'B2'], rounds: ['r1', 'r2'] });
});

// See the generator above: what follows the yield runs with the files already made, before the check.
const interrupted = (dir, real, during) => fileConnector({ kind: 'markdown', dir, locator: real.locator, describe: 'x', versioning: 'object', docs: true, load: () => readVault(dir),
  contents: function* (next, cur) { yield* vaultContents(dir, next, cur); during(); } });

test('outro apply gravado com os arquivos já montados não se perde', () => {
  const { dir, c: real, rename } = docPlanVault();
  let done = false;
  const c = interrupted(dir, real, () => { if (!done) { done = true; parallelRename(dir, 'B2', 1); } });
  const res = c.apply([rename('A2'), HISTORY(2)], { expect: Object.fromEntries(real.objectVersions(['element:a'], real.read())) });
  assert.deepEqual(afterBothApplies(real), { names: ['A2', 'B2'], rounds: ['r1', 'r2'] });
  assert.equal(res.version, real.version(), 'a versão devolvida é a do que ficou gravado');
});

test('base que muda a cada tentativa: o apply desiste com E_STORE_CONFLICT, sem gravar nem deixar temporários', () => {
  const { dir, c: real, rename } = docPlanVault();
  let n = 0, last;
  const c = interrupted(dir, real, () => { n++; parallelRename(dir, `B${n}`, n); last = snapshot(dir); });
  assert.throws(() => c.apply([rename('A2')], { expect: {} }), e => e.code === 'E_STORE_CONFLICT');
  assert.equal(n, 4, 'a primeira tentativa e três recomeços');
  assert.deepEqual(snapshot(dir), last);
});

test('dois applies que não se cruzam mas juntos dariam uma base inválida: o segundo é recusado', () => {
  const { dir, c, rename } = docPlanVault();
  c.apply([rename('A')], { expect: {} });
  const { plan } = planOf(c, { 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'r' }, summary: 's', model: { elements: [], relationships: [] }, ops: [{ op: 'remove', id: 'a' }] }, TODAY);
  for (const it of plan.items) it.resolution = 'yes';
  const final = finalize(c, plan, TODAY).plan;
  let done = false;
  const store = { ...c, apply: (ops, opts) => {
    const check = (base, next) => { const found = opts.check(base, next); if (!done) { done = true; connectorAt(dir).apply([{ op: 'upsertRelationship', relationship: { id: 'r', from: 'b', to: 'a', type: 'association' } }], { expect: {} }); } return found; };
    return c.apply(ops, { ...opts, check });
  } };
  assert.throws(() => apply(store, final), e => e.code === 'E_MERGE_INVALID');
  assert.deepEqual(c.read().raw.model.elements.map(e => e.id), ['a', 'b']);
  assert.equal(c.read().raw.model.relationships.length, 1);
});
