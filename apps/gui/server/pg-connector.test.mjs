// What the connector of PostgreSQL adds to the contract: it reads only what changed, writes only what changes, and who writes waits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { contentVersion, diffRaw, relationshipsById } from '../../../scripts/lib/store/ops.ts';
import { objectVersionsOf } from '../../../scripts/lib/store/versions.ts';
import { apply, plan as planOf } from '../../../scripts/lib/api.ts';
import { sample } from '../../../tests/contract-suite.mjs';
import { randomOps, seeded } from '../../../tests/random-ops.mjs';
import { gerarModelo } from '../../../bench/gerar.mjs';
import { testBases } from './test-database-base.ts';
import { testDatabase } from './test-postgres.ts';

const start = async (t, opts) => { const d = await testDatabase(t, opts); return d && { ...d, ...testBases(t, d.app) }; };
const withDocs = () => ({ ...sample(), docs: { loja: 'texto' } });
const el = (base, id) => base.raw.model.elements.find(e => e.id === id);
const rename = (base, id, name) => [{ op: 'upsertElement', element: { ...el(base, id), name } }];
const write = async (store, ops, opts = {}) => store.apply(ops, { baseVersion: await store.version(), ...opts });
/** The same content, in the same order, down to the keys. */
const same = (a, b, why) => { const text = s => JSON.stringify([s.raw, Object.entries(s.notes).sort(), Object.entries(s.docs).sort()]); assert.equal(text(a), text(b), why); assert.equal(a.stamp, b.stamp, why); };
/** A database that notes what is asked of it. */
const noting = (asked, change = x => x) => db => ({ ...db, withOrg: (org, mode, work) => db.withOrg(org, mode, q => work(async (text, values) => { asked.push(text); return change(await q(text, values), text); })) });

test('a leitura por diferenças é igual à completa, e a de quem gravou também', async t => {
  const d = await start(t);
  if (!d) return;
  const random = seeded(11);
  const base = withDocs();
  base.raw.model.relationships = [...relationshipsById(base.raw).values()]; // randomOps names them by id
  const name = await d.make(diffRaw(null, base));
  const writer = d.open(name), reader = d.open(name);
  let seen = await reader.read();
  for (let n = 0; n < 150;) {
    for (const until = n + 1 + Math.floor(random() * 5); n < until; n++) await write(writer, randomOps(await writer.read(), random, 1 + Math.floor(random() * 6), n));
    const { changed, snapshot } = await reader.readIfChanged(seen.stamp);
    if (!changed) { assert.equal((await writer.read()).stamp, seen.stamp); continue; }
    const whole = await d.open(name).read();
    same(snapshot, whole, `depois de ${n}`);
    same(await writer.read(), whole, `quem gravou, depois de ${n}`);
    seen = snapshot;
  }
  assert.ok(seen.raw.changelog.length > 3);
});

test('mudar o pai e desfazer: a ordem é a da leitura completa', async t => {
  const d = await start(t);
  if (!d) return;
  const name = await d.make(diffRaw(null, sample()));
  const store = d.open(name);
  const was = await store.read();
  const child = el(was, 'loja.db');
  await write(store, [{ op: 'upsertElement', element: { ...el(was, 'loja'), parent: 'pagamentos' } }]);
  await write(store, [{ op: 'upsertElement', element: el(was, 'loja') }, { op: 'upsertElement', element: child }]);
  same(await store.read(), await d.open(name).read());
  assert.deepEqual((await store.read()).raw.model.elements.map(e => e.id), was.raw.model.elements.map(e => e.id));
});

test('quem já leu não lê tudo de novo, nem quem conferiu sem mudança', async t => {
  const d = await start(t);
  if (!d) return;
  const name = await d.make(diffRaw(null, sample()));
  const asked = [];
  const reader = d.open(name, { through: noting(asked) }), writer = d.open(name);
  const seen = await reader.read();
  asked.length = 0;
  assert.deepEqual(await reader.readIfChanged(seen.stamp), { changed: false });
  assert.equal(asked.length, 1);
  await write(writer, rename(seen, 'loja', 'Nova'));
  asked.length = 0;
  assert.equal(el((await reader.readIfChanged(seen.stamp)).snapshot, 'loja').name, 'Nova');
  assert.ok(asked.length <= 4, asked.join('\n'));
  assert.ok(asked.filter(q => /from archlens\.(element|relationship|view|doc|note)/.test(q)).every(q => q.includes('any(')), asked.join('\n'));
});

test('um número que falta: lê tudo', async t => {
  const d = await start(t);
  if (!d) return;
  const name = await d.make(diffRaw(null, sample()));
  const reader = d.open(name), writer = d.open(name);
  await reader.read();
  for (const n of ['A', 'B']) await write(writer, rename(await writer.read(), 'loja', n));
  await d.sql('delete from archlens.change where base_id = $1 and seq = 3', [name]);
  await d.sql(`update archlens.element set data = '{"id":"loja","name":"à mão","type":"c4:softwareSystem"}' where base_id = $1 and id = 'pagamentos'`, [name]);
  same(await reader.read(), await d.open(name).read());
});

test('o banco voltou no tempo e o seq alcançou o que o leitor tinha: ele percebe', async t => {
  const d = await start(t);
  if (!d) return;
  const name = await d.make(diffRaw(null, sample()));
  const writer = d.open(name);
  await write(writer, rename(await writer.read(), 'loja', 'Um'));
  const keep = Object.fromEntries(await Promise.all(['base', 'element', 'change'].map(async table => [table, await d.sql(`select * from archlens.${table}`)])));
  await write(writer, rename(await writer.read(), 'loja', 'Perdida no backup'));
  const reader = d.open(name);
  const seen = await reader.read();
  await d.sql('delete from archlens.change; delete from archlens.element');
  for (const [table, rows] of Object.entries(keep)) {
    if (table === 'base') await d.sql('update archlens.base set (seq, apply_id, version) = ($1, $2, $3)', [rows[0].seq, rows[0].apply_id, rows[0].version]);
    else for (const row of rows) await d.sql(`insert into archlens.${table} select * from json_populate_record(null::archlens.${table}, $1)`, [JSON.stringify(row)]);
  }
  await write(d.open(name), rename(await d.open(name).read(), 'pagamentos', 'Outra')); // the same seq, another write
  const { changed, snapshot } = await reader.readIfChanged(seen.stamp);
  assert.equal(changed, true);
  assert.deepEqual([el(snapshot, 'loja').name, el(snapshot, 'pagamentos').name], ['Um', 'Outra']);
  same(snapshot, await d.open(name).read());
});

test('duas gravações juntas se esperam: as que não se cruzam entram, a que se cruza é recusada com a mensagem de hoje', async t => {
  const d = await start(t);
  if (!d) return;
  const name = await d.make(diffRaw(null, sample()));
  const planned = async (id, text) => {
    const store = d.open(name);
    const delta = { 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'r' }, summary: text, model: { elements: [], relationships: [] }, ops: [{ op: 'rename', id, name: text }] };
    const { plan: open } = await planOf(store, delta, { today: '2026-10-17' });
    const { plan } = await planOf(store, delta, { today: '2026-10-17', answers: new Map(open.items.map(i => [i.key, 'yes'])) });
    return () => apply(store, plan);
  };
  const names = ['pagamentos', 'k8s', 'loja', 'pagamentos'];
  const done = await Promise.allSettled((await Promise.all(names.map((id, n) => planned(id, `Nome ${n}`)))).map(go => go()));
  assert.deepEqual(done.slice(1, 3).map(r => r.status), ['fulfilled', 'fulfilled']);
  const [lost, ...others] = done.filter(r => r.status === 'rejected');
  assert.equal(others.length, 0);
  assert.equal(lost.reason.code, 'E_STORE_CONFLICT');
  assert.deepEqual(lost.reason.conflicts.map(c => c.ref), ['element:pagamentos']);
  const { raw } = await d.open(name).read();
  assert.equal(raw.changelog.length, 4);
  assert.equal(new Set(raw.changelog.map(r => r.id)).size, 4, 'cada rodada com o seu número');
  const seqs = await d.sql('select distinct seq::int as seq from archlens.change where base_id = $1 order by 1', [name]);
  assert.deepEqual(seqs.map(s => s.seq), [2, 3, 4, 5]);
});

test('uma gravação muda só as linhas dos objetos dela', async t => {
  const d = await start(t);
  if (!d) return;
  const name = await d.make(diffRaw(null, withDocs()));
  const xmin = async () => Object.fromEntries((await d.sql(`select 'element:' || id as ref, xmin::text as x from archlens.element union all select 'relationship:' || id, xmin::text from archlens.relationship union all select 'view:' || key, xmin::text from archlens.view union all select 'doc:' || element_id, xmin::text from archlens.doc`)).map(r => [r.ref, r.x]));
  const before = await xmin();
  const store = d.open(name);
  await write(store, rename(await store.read(), 'pagamentos', 'Cobrança'));
  const after = await xmin();
  const leaves = [...relationshipsById((await store.read()).raw).values()].filter(r => r.from === 'pagamentos').map(r => `relationship:${r.id}`); // their version is the one of the element
  assert.deepEqual(Object.keys(after).filter(ref => after[ref] !== before[ref]).sort(), ['element:pagamentos', ...leaves].sort());
});

/** Every column against what the base says. */
async function checkColumns(d, name) {
  const s = await d.open(name).read();
  const of = (kind, rows, key) => objectVersionsOf(s, rows.map(r => `${kind}:${r[key]}`));
  const table = t => d.sql(`select * from archlens.${t} where base_id = $1`, [name]);
  const n = v => v ?? null;
  const elements = await table('element'), relationships = await table('relationship'), views = await table('view'), docs = await table('doc'), notes = await table('note');
  const versions = new Map([...of('element', elements, 'id'), ...of('relationship', relationships, 'id'), ...of('view', views, 'key'), ...of('doc', docs, 'element_id'), ...of('note', notes, 'name')]);
  for (const e of elements) assert.deepEqual([e.id, e.type, e.name, e.parent_id, e.group_id, e.status, e.version], [e.data.id, e.data.type, n(e.data.name), n(e.data.parent), n(e.data.group), n(e.data.status), versions.get(`element:${e.id}`)]);
  for (const r of relationships) assert.deepEqual([r.id, r.type, r.from_id, r.to_id, r.status, r.version], [r.data.id, r.data.type, r.data.from, r.data.to, n(r.data.status), versions.get(`relationship:${r.id}`)]);
  for (const v of views) assert.deepEqual([v.key, v.version], [v.data.key, versions.get(`view:${v.key}`)]);
  for (const v of docs) assert.equal(v.version, versions.get(`doc:${v.element_id}`));
  for (const v of notes) assert.equal(v.version, versions.get(`note:${v.name}`));
  for (const r of await table('round')) assert.deepEqual([r.id, r.date, r.author, r.summary, r.data], [r.data.id, r.data.date, n(r.data.author), n(r.data.summary), s.raw.changelog[r.position]]);
  const [b] = await d.sql('select * from archlens.base where id = $1', [name]);
  assert.deepEqual([b.name, b.version], [s.raw.name, contentVersion(s)]);
}
test('as colunas batem com data, e as versões com objectVersionsOf, depois de cada operação', async t => {
  const d = await start(t);
  if (!d) return;
  const base = withDocs();
  base.raw.model.relationships = [...relationshipsById(base.raw).values()];
  const name = await d.make(diffRaw(null, base));
  await checkColumns(d, name);
  const random = seeded(5), store = d.open(name);
  for (let n = 0; n < 40; n++) { await write(store, randomOps(await store.read(), random, 1 + Math.floor(random() * 3), n)); await checkColumns(d, name); }
});

test('change diz quem, quando, a rodada, o antes e o depois; notas sem rodada também; só a rodada deixa "round:<posição>"', async t => {
  const d = await start(t);
  if (!d) return;
  const name = await d.make(diffRaw(null, withDocs()));
  const store = d.open(name);
  const base = await store.read();
  const rows = seq => d.sql('select ref, op, round_id, author, before, after, at, apply_id from archlens.change where base_id = $1 and seq = $2 order by ref', [name, seq]);
  const entry = { id: '2026-10-02-01', date: '2026-10-02', summary: 's', author: 'Ana', added: [], changed: [], status: {}, removed: [], decisions: [] };
  await write(store, [{ op: 'removeElement', id: 'loja' }, { op: 'appendHistory', entry }], { author: { name: 'Ana', email: 'ana@exemplo.com' } });
  const gone = await rows(3);
  assert.deepEqual(gone.map(r => [r.ref, r.op, r.round_id, r.author]), [['doc:loja', 'delete', entry.id, 'Ana'], ['element:loja', 'delete', entry.id, 'Ana'], ['round:1', 'insert', entry.id, 'Ana']]);
  assert.deepEqual([gone[0].before, gone[1].before, gone[1].after], ['texto', el(base, 'loja'), null]);
  assert.ok(gone[0].at instanceof Date && new Set(gone.map(r => r.apply_id)).size === 1);
  await write(store, [{ op: 'putNote', name: 'notes', text: 'Outra.' }], { author: { name: 'Bia', email: 'bia@exemplo.com' } });
  assert.deepEqual((await rows(4)).map(r => [r.ref, r.op, r.round_id, r.author, r.before, r.after]), [['note:notes', 'update', null, 'Bia', 'Riscos.', 'Outra.']]);
  await write(store, [{ op: 'appendHistory', entry: { ...entry, id: '2026-10-03-01' } }]);
  assert.deepEqual((await rows(5)).map(r => [r.ref, r.round_id]), [['round:2', '2026-10-03-01']]);
  assert.doesNotMatch(JSON.stringify(await d.sql('select * from archlens.change')), /@exemplo/);
});

test('sem mudança, o seq não sobe', async t => {
  const d = await start(t);
  if (!d) return;
  const name = await d.make(diffRaw(null, sample()));
  const store = d.open(name);
  const seen = await store.read();
  await write(store, [{ op: 'upsertElement', element: el(seen, 'loja') }]);
  assert.deepEqual(await d.open(name).readIfChanged(seen.stamp), { changed: false });
});

for (const [what, text] of [['nulo', 'a\u0000b'], ['meio símbolo', 'a\ud83d']]) {
  test(`texto com ${what}: recusa dizendo o objeto, e nada muda`, async t => {
    const d = await start(t);
    if (!d) return;
    const name = await d.make(diffRaw(null, withDocs()));
    const store = d.open(name);
    const seen = await store.read();
    for (const [ops, where] of [
      [[{ op: 'upsertElement', element: { ...el(seen, 'loja'), description: text } }], /no elemento "Loja[^"]*" \(element:loja\)/],
      [[{ op: 'upsertElement', element: { ...el(seen, 'loja'), properties: { [text]: 'x' } } }], /\(element:loja\)/],
      [[{ op: 'putDoc', id: 'loja', text }], /na documentação de "loja" \(doc:loja\)/],
      [[{ op: 'appendHistory', entry: { id: 'x', date: '2026-10-02', summary: text } }], /na rodada do histórico/],
    ]) await assert.rejects(write(store, ops), e => e.code === 'E_STORE_TEXT' && where.test(e.message) && !e.message.includes(text));
    same(await d.open(name).read(), seen);
  });
}

test('ids que não cabem em arquivo, emoji inteiro e a ordem das propriedades voltam como foram', async t => {
  const d = await start(t);
  if (!d) return;
  const element = { id: 'app:loja/web', type: 'c4:container', name: 'Ação 🛒', properties: { zeta: '1', alfa: '2', meio: '3' } };
  const name = await d.make([{ op: 'upsertElement', element }, { op: 'putDoc', id: element.id, text: 'olá "aspas" \\ 🛒\nlinha' }]);
  const s = await d.open(name).read();
  assert.equal(JSON.stringify(el(s, element.id)), JSON.stringify(element));
  assert.equal(s.docs[element.id], 'olá "aspas" \\ 🛒\nlinha');
  assert.equal(await d.open(name).readDoc(element.id), 'olá "aspas" \\ 🛒\nlinha');
});

test('uma base de outra organização, ou que não existe: ler dá null; gravar é recusado e não a cria', async t => {
  const d = await start(t);
  if (!d) return;
  await d.sql(`insert into archlens.base (org_id, id, seq, apply_id) values ('outra', 'x', 1, $1)`, [randomUUID()]);
  const store = d.open('x');
  assert.deepEqual([await store.read(), await store.version(), await store.readDoc('loja'), await store.history()], [null, null, null, []]);
  assert.deepEqual(await store.readIfChanged(null), { changed: false });
  await assert.rejects(store.apply([{ op: 'putNote', name: 'notes', text: 'x' }], { baseVersion: null }), { code: 'E_STORE_NOT_FOUND', message: /base "x" não existe no banco "principal"/ });
  assert.equal((await d.sql('select 1 from archlens.base')).length, 1);
});

test('encher uma base de uma vez dá as mesmas linhas que as operações, sem nada em change', async t => {
  const d = await start(t);
  if (!d) return;
  const base = withDocs();
  const name = await d.fill(base);
  await checkColumns(d, name);
  assert.equal(JSON.stringify((await d.open(name).read()).raw), JSON.stringify((await d.open(await d.make(diffRaw(null, base))).read()).raw));
  assert.deepEqual(await d.sql('select 1 from archlens.change where base_id = $1', [name]), []);
  const reader = d.open(name);
  await reader.read();
  await write(d.open(name), rename(base, 'loja', 'Nova'));
  same(await reader.read(), await d.open(name).read());
});

test('a base de 14 mil elementos grava, lê e muda', async t => {
  const d = await start(t);
  if (!d) return;
  const m = gerarModelo('grande');
  const raw = { archlens: '2.0', name: 'Grande', model: { elements: m.elementos, relationships: m.relacoes }, views: m.visoes };
  const name = await d.fill({ raw, notes: {}, docs: {} });
  const store = d.open(name);
  const s = await store.read();
  assert.equal(s.raw.model.elements.length, m.elementos.length);
  assert.equal(contentVersion(s), contentVersion({ raw, notes: {} }));
  await write(store, rename(s, m.elementos[5].id, 'Mudou'));
  same(await store.read(), await d.open(name).read());
});

test('o banco é restaurado tabela por tabela: pela metade é sem contato, e inteiro é lido', async t => {
  const d = await start(t);
  if (!d) return;
  const name = await d.make([...diffRaw(null, sample()), { op: 'putDoc', id: 'loja', text: 'texto' }]); // its writes are in `change`
  const before = d.open(name);
  const old = await before.read();
  await write(d.open(name), rename(old, 'loja', 'Depois'));
  const whole = await d.open(name).read();
  const TABLES = ['base', 'change', 'element', 'relationship', 'view', 'doc', 'note', 'round'];
  const keep = [];
  for (const table of TABLES) keep.push([table, await d.sql(`select * from archlens.${table}`)]);
  await d.sql('delete from archlens.base');
  const fresh = d.open(name);
  const loaded = new Set();
  for (const [table, rows] of keep) {
    for (const row of rows) await d.sql(`insert into archlens.${table} select * from json_populate_record(null::archlens.${table}, $1)`, [JSON.stringify(row)]);
    loaded.add(table);
    if (keep.some(([other, left]) => !loaded.has(other) && left.length)) {
      const half = e => e.unreachable === true && /incompleta/.test(e.message) && /restaura/.test(e.admin);
      const over = [{ op: 'upsertElement', element: { id: 'loja', type: 'application-component', name: 'Por cima' } }];
      await assert.rejects(fresh.read(), half, `depois de ${table}`);
      await assert.rejects(fresh.apply(over, { expect: {} }), half, `gravar depois de ${table}`);
      // who goes by the differences had the rest already: it is refused, or has all of it, and never a part
      const [{ value, reason }] = await Promise.allSettled([before.read()]);
      if (table === 'change' || !value) assert.ok(half(reason ?? {}), `pelas diferenças, depois de ${table}`);
      else same(value, whole);
    }
  }
  for (const store of [fresh, before]) same(await store.read(), whole);
});

test('a tabela presa por outro, ao ler: sem contato, e não "nada foi gravado"', async t => {
  const d = await start(t);
  if (!d) return;
  const name = await d.fill(sample());
  const store = d.open(name, { lockMs: 200 });
  await store.read();
  const held = d.sql('begin; lock table archlens.base in access exclusive mode; select pg_sleep(1.5); commit');
  await new Promise(done => setTimeout(done, 300));
  await assert.rejects(store.read(), e => e.unreachable === true && e.sqlstate === '55P03' && !/gravado/.test(e.message));
  await held;
  assert.ok(await store.read());
});
