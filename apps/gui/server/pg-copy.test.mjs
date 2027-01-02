// A whole base from a folder to a database and back: what goes, what stops it, and what is left when it fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertFolder } from '../../../scripts/lib/store/convert.ts';
import { openStore, resolveBase } from '../../../scripts/lib/store/index.ts';
import { relationshipsById } from '../../../scripts/lib/store/ops.ts';
import { backupBase, BACKUP_FILE, DOCS_FILE } from '../../../scripts/lib/backup.ts';
import { initBase } from '../../../scripts/lib/store/config.ts';
import { gerarModelo } from '../../../bench/gerar.mjs';
import { startServer } from './app.ts';
import { scripted } from './ask/scripted.ts';
import { compare, copyIn, copyOut } from './database/copy.ts';
import { newDraft } from './plan/draft.ts';
import { testBases } from './test-database-base.ts';
import { testDatabase } from './test-postgres.ts';
import { testProxy } from './test-proxy.ts';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const CLI = join(ROOT, 'scripts/cli.ts');
const BASES = ['tests/fixtures/loja-online/architecture', ...readdirSync(join(ROOT, 'examples')).map(n => `examples/${n}/architecture`)].filter(p => existsSync(join(ROOT, p, 'archlens.json')));
const temp = () => mkdtempSync(join(tmpdir(), 'archlens-copy-'));
const readAll = async dir => { const s = await openStore(resolveBase(dir)).read(); return { version: s.version, notes: s.notes, docs: s.docs ?? {}, elements: s.raw.model.elements.map(e => e.id), relationships: [...relationshipsById(s.raw).keys()], views: (s.raw.views ?? []).map(v => v.key) }; };
const outputsOf = dir => JSON.parse(readFileSync(join(dir, 'archlens.json'), 'utf8')).outputs;
/** Every file with its bytes and its times. */
const filesOf = dir => readdirSync(dir, { recursive: true }).map(String).sort().filter(f => statSync(join(dir, f)).isFile()).map(f => { const s = statSync(join(dir, f)); return [f, s.mtimeMs, s.ctimeMs, readFileSync(join(dir, f), 'hex')]; });
/** A copy of a base, in `as`; in markdown, two elements have documentation. */
async function folder(from = BASES[0], as = 'json') {
  const dir = join(temp(), 'architecture');
  cpSync(join(ROOT, from), dir, { recursive: true });
  const manifest = join(dir, 'archlens.json');
  const now = JSON.parse(readFileSync(manifest, 'utf8'));
  if ((now.store?.kind ?? 'json') !== as) await convertFolder(resolveBase(dir), as, { force: true });
  writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, 'utf8')), outputs: ['document'] }, null, 2));
  if (as === 'markdown') await change(dir, s => s.raw.model.elements.slice(0, 2).map(e => ({ op: 'putDoc', id: e.id, text: `Texto de **${e.name}**\n\n- item` })));
  return dir;
}
const change = async (dir, ops) => { const store = openStore(resolveBase(dir)); const s = await store.read(); await store.apply(ops(s), { baseVersion: s.version }); };
const renameFirst = name => s => [{ op: 'upsertElement', element: { ...s.raw.model.elements[0], name } }];
async function start(t) {
  const d = await testDatabase(t);
  if (!d) return null;
  const bases = testBases(t, d.app);
  return { ...d, ...bases, there: { db: bases.db, name: 'principal', base: 'corporativo' }, count: async () => (await d.sql('select count(*)::int as n from archlens.base'))[0].n };
}
/** "archlens store copy" over the database; nothing of its address may come out. */
function command(d) {
  const dir = temp(), file = join(dir, 'gui.json');
  writeFileSync(file, JSON.stringify({ databases: { principal: { urlEnv: 'T_APP' } }, bases: [] }));
  return (...args) => new Promise(ok => {
    execFile(process.execPath, [CLI, 'store', 'copy', ...args, '--config', file], { cwd: dir, env: { PATH: process.env.PATH, T_APP: d.url('app') } }, (e, stdout, stderr) => {
      for (const secret of [d.app.user, d.app.password, d.app.host]) assert.ok(!(stdout + stderr).includes(secret), stdout + stderr);
      ok({ status: e ? e.code : 0, stdout, stderr });
    }).stdin.end();
  });
}

for (const as of ['json', 'markdown']) {
  test(`${as} → PostgreSQL → ${as}: a mesma base, na mesma ordem, e a origem idêntica`, async t => {
    const d = await start(t);
    if (!d) return;
    for (const [n, from] of BASES.entries()) {
      const dir = await folder(from, as), dest = join(temp(), 'nova');
      const files = filesOf(dir);
      const there = { ...d.there, base: `b${n}` };
      const done = await copyIn({ source: dir, ...there });
      assert.deepEqual(filesOf(dir), files, from);
      assert.equal(done.counts.docs, Object.keys((await readAll(dir)).docs).length);
      assert.ok(as === 'json' || done.counts.docs >= 2);
      assert.deepEqual(await compare({ source: dir, ...there }), [], from);
      await copyOut({ ...there, dest, as });
      assert.deepEqual(await readAll(dest), await readAll(dir), from);
      assert.deepEqual(outputsOf(dest), ['document']);
      assert.deepEqual(readdirSync(join(dest, '..')), ['nova']);
    }
    assert.deepEqual(await d.sql('select 1 from archlens.change'), []);
  });
}

test('a base de 14 mil elementos vai e volta', async t => {
  const d = await start(t);
  if (!d) return;
  const dir = join(temp(), 'grande'), dest = join(temp(), 'nova'), m = gerarModelo('grande');
  initBase(dir, { name: 'Grande', store: { kind: 'json' } });
  writeFileSync(join(dir, 'model.json'), JSON.stringify({ elements: m.elementos, relationships: m.relacoes }));
  writeFileSync(join(dir, 'views.json'), JSON.stringify(m.visoes));
  await copyIn({ source: dir, ...d.there });
  await copyOut({ ...d.there, dest, as: 'json' });
  assert.deepEqual(await readAll(dest), await readAll(dir));
});

test('o fluxo do administrador: ensaio, cópia, --verify; o aviso e o que ficou são os do spec', async t => {
  const d = await start(t);
  if (!d) return;
  const dir = await folder(), copy = command(d);
  mkdirSync(join(dir, 'diagrams'));
  mkdirSync(join(dir, 'notes/removidos'), { recursive: true });
  for (const f of ['diagrams/a.html', 'diagrams/b.html', 'notes/removidos/x.md', 'rascunho.txt']) writeFileSync(join(dir, f), 'x');
  const rehearsed = await copy(dir, '--to', 'principal/corporativo', '--dry-run');
  assert.match(rehearsed.stdout, /nada foi gravado/, rehearsed.stderr);
  assert.doesNotMatch(rehearsed.stdout, /Atenção/);
  assert.equal(await d.count(), 0);
  const { stdout, stderr } = await copy(dir, '--to', 'principal/corporativo');
  assert.match(stdout, /^✓ corporativo: \d+ elementos, \d+ relações, \d+ visões, \d+ rodadas?, 0 documentações\n✓ conferido: o banco devolve a mesma base \(versão [0-9a-f]{12}\)\n {2}ficaram na origem: 4 arquivos que não são da base \(diagrams\/, notes\/removidos\/, rascunho\.txt\)\n\nAtenção: \S*architecture continua funcionando para a CLI e as skills, mas não é mais a base oficial\.\nO que for editado nela não chega ao banco\. Arquive a pasta quando confirmar que está tudo certo\.\n$/, stderr);
  assert.equal((await copy(dir, '--to', 'principal/corporativo', '--verify')).status, 0);
  const store = d.open('corporativo');
  const s = await store.read(), first = s.raw.model.elements[0];
  await store.apply([{ op: 'upsertElement', element: { ...first, name: 'Editado na tela' } }], { baseVersion: s.version });
  const verified = await copy(dir, '--to', 'principal/corporativo', '--verify');
  assert.equal(verified.status, 1);
  assert.match(verified.stderr, new RegExp(`diferem em \\d+ ite[mn].*\\n(.*\\n)*  elemento ${first.id}`));
  const out = await copy('--from', 'principal/corporativo', 'de-volta', '--as', 'json');
  assert.match(out.stdout, /✓ conferido: a pasta devolve a mesma base/, out.stderr);
});

test('usos errados dizem o uso; banco que não está no arquivo, quais há', async t => {
  const d = await start(t);
  if (!d) return;
  const copy = command(d);
  for (const args of [['x'], ['x', '--to', 'principal'], ['x', '--to', '/b'], ['x', '--to', 'principal/'], ['--to', 'principal/b'], ['x', '--from', 'principal/b'], ['x', '--from', 'principal/b', '--as', 'xml'],
    ['x', '--to', 'principal/b', '--verify', '--replace'], ['x', '--to', 'principal/b', '--from', 'principal/b']]) assert.match((await copy(...args)).stderr, /uso: archlens store copy/, args.join(' '));
  assert.match((await copy('x', '--to', 'outro/b')).stderr, /"outro" não está em "databases".*há: principal/);
  assert.match((await copy('nada', '--to', 'principal/a/b')).stderr, /E_STORE_NOT_FOUND/); // the first slash divides: base "a/b"
});

test('destino com conteúdo: recusa; num script, --replace pede --yes; vazio, aceita', async t => {
  const d = await start(t);
  if (!d) return;
  const dir = await folder(), copy = command(d), to = ['--to', 'principal/corporativo'];
  await copyIn({ source: dir, ...d.there });
  const version = await d.open('corporativo').version();
  await change(dir, renameFirst('Mudou'));
  assert.match((await copy(dir, ...to)).stderr, /E_STORE_EXISTS: .*já tem conteúdo.*--replace/);
  assert.match((await copy(dir, ...to, '--replace')).stderr, /acrescente --yes/);
  assert.match((await copy(dir, ...to, '--replace', '--dry-run')).stdout, /no lugar de: \d+ elementos.*\nensaio: nada foi gravado/);
  await assert.rejects(copyIn({ source: dir, ...d.there, replace: true, confirm: async n => { assert.ok(n.elements > 0); return false; } }), { code: 'E_STORE_EXISTS' });
  assert.equal(await d.open('corporativo').version(), version);
  const done = await copy(dir, ...to, '--replace', '--yes');
  assert.equal(done.status, 0, done.stderr);
  assert.deepEqual(await compare({ source: dir, ...d.there }), []);
  await d.make([], 'vazia');
  await copyIn({ source: dir, ...d.there, base: 'vazia' });
});

test('--replace: o histórico vem junto, change de antes fica, e um leitor aberto lê tudo de novo', async t => {
  const d = await start(t);
  if (!d) return;
  const dir = await folder();
  await copyIn({ source: dir, ...d.there });
  const store = d.open('corporativo'), reader = d.open('corporativo');
  await store.apply(renameFirst('Da tela')(await store.read()), { baseVersion: await store.version() });
  const seen = await reader.read();
  const before = await d.sql('select * from archlens.change');
  assert.ok(before.length);
  await copyIn({ source: dir, ...d.there, replace: true });
  assert.deepEqual(await d.sql('select * from archlens.change'), before);
  const { changed, snapshot } = await reader.readIfChanged(seen.stamp);
  assert.ok(changed);
  const source = await openStore(resolveBase(dir)).read();
  assert.equal(snapshot.version, source.version);
  assert.deepEqual(snapshot.raw.changelog, source.raw.changelog);
});

test('--replace com um rascunho aberto: Aplicar recusa e mostra o plano novo', async t => {
  const d = await start(t);
  if (!d) return;
  const dir = await folder();
  await copyIn({ source: dir, ...d.there });
  const config = { port: 0, plan: { maxRounds: 2, timeoutMs: 10000, maxTokens: 1000 }, databases: { principal: { urlEnv: 'U', tls: 'verify' } }, env: { U: d.url('app') }, bases: [{ id: 'loja', at: { database: 'principal', base: 'corporativo' } }] };
  const srv = await startServer({ config, provider: Object.assign(scripted([]), { tools: true }) });
  t.after(() => srv.close());
  await srv.ready;
  const post = async (path, body) => { const r = await fetch(`${srv.url}/api/bases/loja/plan/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return [r.status, await r.json()]; };
  const { raw } = await openStore(resolveBase(dir)).read();
  const target = raw.model.elements[0];
  const delta = { 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 't' }, model: { elements: [], relationships: [] }, ops: [{ op: 'rename', id: target.id, name: 'Do rascunho' }] };
  const [, drafted] = await post('open', { draft: { ...newDraft({ id: 'loja', version: '' }), delta } });
  const [, edited] = await post('edit', { draft: null, edit: { op: 'rename', id: target.id, name: 'Do rascunho' } });
  await change(dir, renameFirst('Da pasta'));
  await copyIn({ source: dir, ...d.there, replace: true });
  const use = edited.opsHash ? edited : drafted;
  const [status, told] = await post('apply', { draft: use.draft, confirm: use.opsHash });
  assert.equal(status, 409, JSON.stringify(told).slice(0, 300));
  assert.ok(told.draft, 'vem o plano novo');
  assert.equal((await d.open('corporativo').read()).raw.model.elements[0].name, 'Da pasta');
});

/** `db` with something done inside the transaction that writes, right after the first answer that `when` accepts. */
const meddling = (db, when, act) => {
  let done = false;
  return { ...db, withOrg: (org, mode, work, limits) => db.withOrg(org, mode, q => work(async (text, values) => {
    const rows = await q(text, values);
    if (mode === 'write' && !done && when(text)) { done = true; await act(q); }
    return rows;
  }), limits) };
};
const loaded = text => text.startsWith('update archlens.base set seq');

test('a origem muda durante a cópia, ou o que se lê de volta não confere: desiste, e o banco fica como estava', async t => {
  const d = await start(t);
  if (!d) return;
  const dir = await folder(BASES[0], 'markdown');
  const first = (await openStore(resolveBase(dir)).read()).raw.model.elements[0].id;
  await assert.rejects(copyIn({ source: dir, ...d.there, db: meddling(d.db, loaded, () => change(dir, renameFirst('No meio'))) }), { code: 'E_STORE_CONFLICT', message: /a pasta de origem mudou/ });
  await assert.rejects(copyIn({ source: dir, ...d.there, db: meddling(d.db, loaded, () => change(dir, () => [{ op: 'putDoc', id: first, text: 'outra' }])) }), { code: 'E_STORE_CONFLICT' });
  for (const sql of [`update archlens.element set data = '{"id":"x","type":"node","name":"y"}' where position = 0`, `update archlens.doc set text = 'z'`, 'delete from archlens.round', 'update archlens.element set position = -position']) {
    await assert.rejects(copyIn({ source: dir, ...d.there, db: meddling(d.db, loaded, q => q(sql)) }), { code: 'E_STORE_CONVERT' }, sql);
  }
  assert.equal(await d.count(), 0);
});

test('alguém grava na base entre a pergunta e a troca: desiste', async t => {
  const d = await start(t);
  if (!d) return;
  const dir = await folder();
  await copyIn({ source: dir, ...d.there });
  const store = d.open('corporativo');
  const confirm = async () => { await store.apply(renameFirst('Agora')(await store.read()), { baseVersion: await store.version() }); return true; };
  await assert.rejects(copyIn({ source: dir, ...d.there, replace: true, confirm }), { code: 'E_STORE_CONFLICT', message: /a base do banco mudou/ });
  assert.equal((await store.read()).raw.model.elements[0].name, 'Agora');
});

test('cair no meio da carga não deixa base pela metade; cair na confirmação diz para conferir', async t => {
  const d = await start(t);
  if (!d) return;
  const dir = await folder(), proxy = await testProxy(d.app);
  t.after(() => proxy.close());
  const far = testBases(t, { ...d.app, port: proxy.port }).db;
  for (const n of [15, 30, 45]) {
    proxy.cutBefore(n);
    await assert.rejects(copyIn({ source: dir, ...d.there, db: far }), { code: 'E_STORE_UNREACHABLE' }, String(n));
    assert.equal(await d.count(), 0);
  }
  proxy.up();
  proxy.loseCommit();
  await assert.rejects(copyIn({ source: dir, ...d.there, db: far }), { code: 'E_STORE_UNCERTAIN', message: /--verify/ });
});

test('para json com documentação: recusa sem --force, dizendo quantas; para markdown com id que não é arquivo: recusa dizendo o id', async t => {
  const d = await start(t);
  if (!d) return;
  const dir = await folder(BASES[0], 'markdown'), top = temp(), dest = join(top, 'nova');
  await copyIn({ source: dir, ...d.there });
  await assert.rejects(copyOut({ ...d.there, dest, as: 'json' }), { code: 'E_STORE_CONVERT', message: /2 elemento\(s\) têm documentação.*--force/ });
  assert.equal((await copyOut({ ...d.there, dest, as: 'json', force: true })).counts.docs, 0);
  await d.make([{ op: 'upsertElement', element: { id: 'app:loja/web', type: 'application-component', name: 'Web' } }], 'comum');
  await assert.rejects(copyOut({ ...d.there, base: 'comum', dest: join(top, 'outra'), as: 'markdown' }), { code: 'E_STORE_MD_ID', message: /app:loja\/web/ });
  await copyOut({ ...d.there, base: 'comum', dest: join(top, 'outra'), as: 'json' });
  assert.deepEqual(readdirSync(top).sort(), ['nova', 'outra'], 'nenhuma pasta temporária');
});

test('pasta de destino com conteúdo é recusada; vazia, serve; o ensaio não faz nenhuma', async t => {
  const d = await start(t);
  if (!d) return;
  const dir = await folder(), top = temp(), dest = join(top, 'nova');
  await copyIn({ source: dir, ...d.there });
  await copyOut({ ...d.there, dest, as: 'json', dryRun: true });
  assert.deepEqual(readdirSync(top), []);
  mkdirSync(dest);
  await copyOut({ ...d.there, dest, as: 'json' });
  await assert.rejects(copyOut({ ...d.there, dest, as: 'json' }), { code: 'E_STORE_EXISTS' });
  await assert.rejects(copyOut({ ...d.there, base: 'nada', dest: join(top, 'x'), as: 'json' }), { code: 'E_STORE_NOT_FOUND' });
});

test('formato antigo pede migrate; a pasta de uma cópia de segurança serve de origem, com a documentação de ao lado', async t => {
  const d = await start(t);
  if (!d) return;
  const old = join(temp(), 'velha.json');
  writeFileSync(old, '{"elements":[],"relationships":[]}');
  await assert.rejects(copyIn({ source: old, ...d.there }), /archlens migrate/);
  const dir = await folder();
  const { path } = await backupBase(dir, temp());
  const first = (await openStore(resolveBase(dir)).read()).raw.model.elements[0].id;
  writeFileSync(join(path, DOCS_FILE), JSON.stringify({ [first]: 'De ao lado' }));
  assert.ok(existsSync(join(path, BACKUP_FILE)));
  for (const [n, source] of [path, join(path, 'architecture')].entries()) {
    const done = await copyIn({ source, ...d.there, base: `c${n}` });
    assert.equal(done.counts.docs, 1);
    assert.equal(await d.open(`c${n}`).readDoc(first), 'De ao lado');
  }
  const rewrite = () => writeFileSync(join(path, DOCS_FILE), JSON.stringify({ [first]: 'Outra' }));
  await assert.rejects(copyIn({ source: path, ...d.there, base: 'c9', db: meddling(d.db, loaded, rewrite) }), { code: 'E_STORE_CONFLICT' });
  appendFileSync(join(path, DOCS_FILE), '{');
  await assert.rejects(copyIn({ source: path, ...d.there }), { code: 'E_BACKUP_INVALID' });
});

test('a CLI abre a pasta exportada e planeja sobre ela', async t => {
  const d = await start(t);
  if (!d) return;
  const dir = await folder(BASES[0], 'markdown');
  await copyIn({ source: dir, ...d.there });
  for (const as of ['json', 'markdown']) {
    const dest = join(temp(), 'nova');
    await copyOut({ ...d.there, dest, as, force: true });
    const run = args => new Promise(ok => { execFile(process.execPath, [CLI, ...args], (e, stdout, stderr) => ok({ status: e ? e.code : 0, out: stdout + stderr })); });
    const valid = await run(['validate', dest]);
    assert.equal(valid.status, 0, valid.out);
    await change(dest, renameFirst('De novo'));
  }
});
