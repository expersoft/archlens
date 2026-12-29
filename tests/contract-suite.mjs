// The contract of a connector as tests, to run against any of them. readSuite is the part of one that only reads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkConnector, CONNECTOR_METHODS } from '../scripts/lib/store/contract.ts';
import { readSubgraph } from '../scripts/lib/store/snapshot.ts';
import { contentVersion, diffRaw, relationshipsById } from '../scripts/lib/store/ops.ts';
import { objectVersionsOf, refOf, writeSetOf } from '../scripts/lib/store/versions.ts';
import { planMerge, applyPlan } from '../scripts/lib/merge.ts';
import { plan as planOf, apply } from '../scripts/lib/api.ts';
import { validateModel } from '../scripts/lib/validate.ts';
import { asBase } from './helpers.mjs';

export const shop = () => asBase(JSON.parse(readFileSync(new URL('./fixtures/shop.json', import.meta.url))));
const round = (id, summary) => ({ id, date: id.slice(0, 10), summary, added: [], changed: [], status: {}, removed: [], decisions: [] });
/** The base the suite opens the connectors with. */
export const sample = () => ({ raw: { ...shop(), changelog: [round('2026-10-01-01', 'início')] }, notes: { overview: 'Propósito.', notes: 'Riscos.' } });

const TODAY = { today: '2026-10-17' };
const deltaOf = (summary, { ops = [], ...model } = {}) => ({ 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'r' }, summary, model: { elements: [], relationships: [], ...model }, ops });
const nameOf = (raw, id) => raw.model.elements.find(e => e.id === id)?.name;
/** The final plan of `ops`, every question answered with yes. */
async function yesPlan(store, summary, ops) {
  const { plan: open } = await planOf(store, deltaOf(summary, { ops }), TODAY);
  const { plan } = await planOf(store, deltaOf(summary, { ops }), { ...TODAY, answers: new Map(open.items.filter(i => 'resolution' in i).map(i => [i.key, 'yes'])) });
  assert.equal(plan.state, 'final');
  return plan;
}
const renamePlan = (store, id, name) => yesPlan(store, name, [{ op: 'rename', id, name }]);

/**
 * An apply ready to write: calling the result writes, as another machine would. On a connector that never waits, the write
 * is over when the call returns, even from inside another apply.
 */
export const armed = (store, plan) => new Promise((done, fail) => {
  apply({ ...store, apply: (...args) => { done(() => store.apply(...args)); return new Promise(() => {}); } }, plan).catch(fail);
});

/** `store` with `during()` running inside each apply, once it read the base: for the connectors that never wait. */
export const interrupted = (store, during) => (during ? { ...store, apply: (ops, opts) => store.apply(ops, { ...opts, check: (base, next) => {
  const refused = opts?.check?.(base, next) ?? [];
  void during();
  return refused;
} }) } : store);

/** Two plans that do not cross, the second written in the middle of the first: how the first ended and what the base has. */
export async function writeInTheMiddle(open) {
  let write = null;
  const { store, reopen } = await open(sample(), { during: () => { const now = write; write = null; return now?.(); } });
  const first = await renamePlan(store, 'pagamentos', 'Primeiro');
  write = await armed(reopen(), await renamePlan(reopen(), 'k8s', 'Segundo'));
  const [{ status, reason }] = await Promise.allSettled([apply(store, first)]);
  assert.equal(write, null, 'a segunda gravação aconteceu no meio da primeira');
  const { raw } = await reopen().read();
  return { status, code: reason?.code, versioning: store.versioning, names: [nameOf(raw, 'pagamentos'), nameOf(raw, 'k8s')], rounds: raw.changelog.map(e => e.summary) };
}

/** `open(base)` → { store }, over a new base with that content. */
export function readSuite(name, open) {
  test(`[${name}] o conector oferece o contrato`, async () => {
    const { store } = await open(sample());
    checkConnector(store);
    for (const m of CONNECTOR_METHODS) assert.equal(typeof store[m], 'function', m);
    assert.equal(typeof store.describe(), 'string');
  });

  test(`[${name}] ler devolve promise, e o que foi gravado`, async () => {
    const { store } = await open(sample());
    for (const p of [store.read(), store.readIfChanged(null), store.readDoc('pagamentos'), store.version(), store.history()]) { assert.ok(p instanceof Promise); await p; }
    assert.equal(contentVersion(await store.read()), contentVersion(sample()));
    assert.deepEqual((await store.history()).map(e => e.summary), ['início']);
    assert.equal(await store.readDoc('pagamentos'), null);
  });

  test(`[${name}] sem escrita, recusa até um apply vazio: é assim que se pede a recusa`, async () => {
    const { store } = await open(sample());
    if (!store.writable) await assert.rejects(store.apply([]), /E_/);
  });

  test(`[${name}] o retrato traz a versão e o selo da mesma leitura`, async () => {
    const { store } = await open(sample());
    const s = await store.read();
    assert.equal(s.version, contentVersion(s));
    assert.equal(await store.version(), s.version);
    assert.equal((await store.read()).stamp, s.stamp, 'reler sem mudança dá o mesmo selo');
    assert.deepEqual(await store.readIfChanged(s.stamp), { changed: false });
    assert.equal((await store.readIfChanged(null)).snapshot.version, s.version);
  });

  test(`[${name}] alterar um retrato não afeta a leitura seguinte`, async () => {
    const { store } = await open(sample());
    const { version } = await store.read();
    (await store.read()).raw.model.elements.length = 0;
    assert.equal((await store.read()).version, version);
  });

  test(`[${name}] objectVersions responde pelo retrato, sem esperar`, async () => {
    const { store } = await open(sample());
    const versions = store.objectVersions(['element:loja', 'element:nada'], await store.read());
    assert.ok(versions instanceof Map);
    assert.deepEqual([...versions.keys()], ['element:loja', 'element:nada']);
    assert.ok(versions.get('element:loja'));
    if (store.versioning === 'object') assert.equal(versions.get('element:nada'), null);
  });

  test(`[${name}] readSubgraph follows seeds, depth, via and parents, and the result validates`, async () => {
    const { store } = await open(sample());
    const ids = async q => (await readSubgraph(store, q)).raw.model.elements.map(e => e.id).sort();
    assert.deepEqual(await ids({ seeds: ['loja.api.checkout'], depth: 0 }), ['loja', 'loja.api', 'loja.api.checkout']);
    const one = await ids({ seeds: ['loja.api.checkout'], depth: 1 });
    for (const id of ['loja.db', 'pagamentos', 'app-svc-checkout', 'loja.api']) assert.ok(one.includes(id), id);
    assert.ok(!(await ids({ seeds: ['loja.api.checkout'], depth: 1, via: ['realization'] })).includes('pagamentos'));
    assert.deepEqual(validateModel((await readSubgraph(store, { seeds: ['loja.api.checkout'], depth: 1 })).raw).errors, []);
    await assert.rejects(() => readSubgraph(store, { seeds: ['nada'] }), e => e.code === 'E_UNKNOWN_REF');
  });
}

/**
 * `open(base, { during })` → { store, reopen(), files?() }, over a new base with that content. `reopen()`: another connector
 * over the same base. `during()` runs inside each apply of `store`, after it read the base and before it writes; a connector
 * that waits awaits it. `files()`: everything a failed write could leave behind, for a store that is made of files.
 */
export function contractSuite(name, open) {
  readSuite(name, open);

  test(`[${name}] gravar recusado rejeita a promise, sem lançar na chamada`, async () => {
    const { store } = await open(sample());
    const refused = store.apply([{ op: 'nada' }], { baseVersion: await store.version() });
    assert.ok(refused instanceof Promise);
    await assert.rejects(refused, { code: 'E_STORE_OP' });
  });

  test(`[${name}] read after apply returns the base after a merge`, async () => {
    const { store, reopen } = await open(sample());
    const base = await store.read();
    const plan = planMerge(base.raw, deltaOf('s', { elements: [{ id: 'loja.worker', type: 'c4:container', name: 'Worker', parent: 'loja' }],
      relationships: [{ from: 'loja.worker', to: 'loja.db', type: 'uses' }], ops: [{ op: 'remove', id: 'pagamentos' }] }), TODAY);
    for (const it of plan.items) if ('resolution' in it && it.resolution == null) it.resolution = it.class === 'op' ? 'yes' : 'take';
    const next = { raw: applyPlan(base.raw, plan, TODAY).raw, notes: base.notes };
    await store.apply(diffRaw(base, next), { baseVersion: base.version });
    assert.equal(contentVersion(await reopen().read()), contentVersion(next));
    assert.deepEqual(validateModel((await reopen().read()).raw).errors, []);
  });

  test(`[${name}] version changes with an effective apply and not with an empty one`, async () => {
    const { store } = await open(sample());
    const v0 = await store.version();
    assert.equal((await store.apply([], { baseVersion: v0 })).version, v0);
    assert.equal(await store.version(), v0);
    const v1 = (await store.apply([{ op: 'putNote', name: 'notes', text: 'Outro risco.' }], { baseVersion: v0 })).version;
    assert.notEqual(v1, v0);
    assert.equal(await store.version(), v1);
  });

  test(`[${name}] history returns the rounds in order`, async () => {
    const { store } = await open(sample());
    for (const n of [1, 2]) await store.apply([{ op: 'appendHistory', entry: round(`2026-10-17-0${n}`, `r${n}`) }], { baseVersion: await store.version() });
    assert.deepEqual((await store.history()).map(e => e.summary), ['início', 'r1', 'r2']);
  });

  const ANA = { name: 'Ana\nSouza', email: 'ana@exemplo.com' };
  const addNote = [{ op: 'rename', id: 'pagamentos', name: 'Cobrança' }];

  test(`[${name}] a rodada guarda o nome de quem gravou, e não o email`, async () => {
    const { store, reopen } = await open(sample());
    const { entry } = await apply(store, await yesPlan(store, 'com autor', addNote), { author: ANA });
    assert.equal(entry.author, 'Ana Souza');
    assert.equal((await reopen().history()).at(-1).author, 'Ana Souza');
    assert.doesNotMatch(JSON.stringify(await reopen().read()), /ana@exemplo/);
  });

  test(`[${name}] autor escrito no plano não vale: só o de quem grava`, async () => {
    const forged = async store => {
      const plan = await yesPlan(store, 'sem autor', addNote);
      return { ...plan, entry: { ...plan.entry, author: 'Outra' }, ops: plan.ops.map(o => (o.op === 'appendHistory' ? { ...o, entry: { ...o.entry, author: 'Outra' } } : o)) };
    };
    const one = await open(sample());
    await apply(one.store, await forged(one.store));
    assert.ok(!('author' in (await one.store.history()).at(-1)));
    const two = await open(sample());
    await apply(two.store, await forged(two.store), { author: ANA });
    assert.equal((await two.store.history()).at(-1).author, 'Ana Souza');
  });

  test(`[${name}] recusa ou falha ao preparar: nada muda, nem fica arquivo temporário`, async () => {
    const { store, files } = await open(sample());
    const before = [await store.version(), files?.()];
    const note = { op: 'putNote', name: 'notes', text: 'x' };
    await assert.rejects(() => store.apply([note], { baseVersion: 'sha256:velha' }), e => e.code === 'E_STORE_CONFLICT');
    await assert.rejects(() => store.apply([note, { op: 'apagar' }], { baseVersion: before[0] }), e => e.code === 'E_STORE_OP');
    await assert.rejects(() => store.apply([note], { baseVersion: before[0], check: () => { throw new Error('parou'); } }), /parou/);
    await assert.rejects(() => store.apply([note], { baseVersion: before[0], check: () => [{ ref: 'note:notes', planned: null, current: null }] }), e => e.code === 'E_STORE_CONFLICT');
    assert.deepEqual([await store.version(), files?.()], before);
  });

  test(`[${name}] um plano que deixaria a base inválida é recusado, e nada muda`, async () => {
    const { store, files } = await open(sample());
    const before = [await store.version(), files?.()];
    const plan = await renamePlan(store, 'pagamentos', 'A');
    const bad = { ...plan, ops: [...plan.ops, { op: 'upsertRelationship', relationship: { id: 'solta', from: 'pagamentos', to: 'nao-existe', type: 'serving' } }] };
    await assert.rejects(() => apply(store, bad), e => e.code === 'E_MERGE_INVALID' && e.errors.length > 0);
    assert.deepEqual([await store.version(), files?.()], before);
  });

  test(`[${name}] dois planos que se cruzam ao mesmo tempo: um grava, o outro é recusado`, async () => {
    const { store, reopen } = await open(sample());
    const [a, b] = [await renamePlan(store, 'pagamentos', 'A'), await renamePlan(store, 'pagamentos', 'B')];
    const done = await Promise.allSettled([apply(store, a), apply(reopen(), b)]);
    assert.deepEqual(done.map(d => d.status).sort(), ['fulfilled', 'rejected']);
    assert.equal(done.find(d => d.status === 'rejected').reason.code, 'E_STORE_CONFLICT');
    const { raw } = await reopen().read();
    assert.equal(nameOf(raw, 'pagamentos'), done[0].status === 'fulfilled' ? 'A' : 'B');
    assert.equal(raw.changelog.length, 2, 'a rodada inicial e a de quem gravou');
  });

  test(`[${name}] planos que não se cruzam, o segundo gravado no meio do primeiro`, async () => {
    const { versioning, ...found } = await writeInTheMiddle(open);
    assert.deepEqual(found, versioning === 'object'
      ? { status: 'fulfilled', code: undefined, names: ['Primeiro', 'Segundo'], rounds: ['início', 'Segundo', 'Primeiro'] }
      : { status: 'rejected', code: 'E_STORE_CONFLICT', names: ['Gateway de Pagamentos', 'Segundo'], rounds: ['início', 'Segundo'] });
  });

  test(`[${name}] aplicar não muda objeto não citado`, async () => {
    const { store } = await open(sample());
    const change = (id, fields) => ({ raw }) => [{ op: 'upsertElement', element: { ...raw.model.elements.find(e => e.id === id), ...fields } }];
    const OPS_SAMPLE = {
      renomear: change('loja.web', { name: 'Portal' }),
      'mudar o pai': change('loja.db', { parent: 'pagamentos' }),
      'trocar o tipo': change('k8s', { type: 'device' }),
      'criar relação': () => [{ op: 'upsertRelationship', relationship: { id: 'k8s-pg', from: 'k8s', to: 'pg', type: 'association' } }],
      'gravar visão': () => [{ op: 'putView', view: { key: 'nova', notation: 'c4', level: 'context', scope: 'loja' } }],
      'gravar nota': () => [{ op: 'putNote', name: 'notes', text: 'Outra nota.' }],
      remover: async () => (await yesPlan(store, 'remover', [{ op: 'remove', id: 'pagamentos' }])).ops,
    };
    for (const [what, opsOf] of Object.entries(OPS_SAMPLE)) {
      const before = await store.read();
      const ops = await opsOf(before);
      await store.apply(ops, { baseVersion: before.version });
      const after = await store.read();
      const written = writeSetOf(ops, before);
      // a relationship is kept with the element it leaves: its version is that element's
      const touched = ref => written.has(ref) || [before, after].some(({ raw }) => written.has(refOf('element', ref.startsWith('relationship:') ? relationshipsById(raw).get(ref.slice(13))?.from : null)));
      const refs = new Set([before, after].flatMap(({ raw }) => ['manifest', 'note:overview', 'note:notes', ...raw.model.elements.flatMap(e => [`element:${e.id}`, `doc:${e.id}`]),
        ...[...relationshipsById(raw).keys()].map(id => `relationship:${id}`), ...(raw.views ?? []).map(v => `view:${v.key}`)]));
      const others = [...refs].filter(ref => !touched(ref));
      assert.ok(others.length > 10, what);
      assert.deepEqual(objectVersionsOf(after, others), objectVersionsOf(before, others), what);
      assert.notEqual(after.version, before.version, what);
    }
  });
}
