// The server over a base that is in a database: everything a person does, and what they see when the database is not there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { loadFolder } from '../../../scripts/lib/store/folder.ts';
import { startServer } from './app.ts';
import { createBaseRegistry } from './bases.ts';
import { scripted } from './ask/scripted.ts';
import { newDraft } from './plan/draft.ts';
import { printStartup } from './startup.ts';
import { testBases } from './test-database-base.ts';
import { startWithLogin } from './test-login.ts';
import { testDatabase } from './test-postgres.ts';
import { testProxy } from './test-proxy.ts';

const PLAN = { maxRounds: 2, timeoutMs: 10000, maxTokens: 1000, gitUser: 'x', cloneTimeoutMs: 1000, cloneMaxMb: 1, allowFileUrls: false };
const example = new URL('../../../examples/loja-online/architecture', import.meta.url).pathname;
const deltaOf = id => ({ 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'teste' }, model: { elements: [{ id, name: `Sistema ${id}`, type: 'application-component' }], relationships: [] } });
const until = async (fn, what = 'não aconteceu') => { for (let i = 0; i < 200; i++) { if (await fn()) return; await wait(25); } assert.fail(what); };
const provider = () => Object.assign(scripted([]), { tools: true });
const QUICK = { checkMs: 0, retryMs: 50, retryMaxMs: 100 };

/** What the process says, all of it. */
function listening(t) {
  const said = [];
  for (const how of ['log', 'warn', 'error']) t.mock.method(console, how, (...args) => { said.push(args.map(a => (a instanceof Error ? a.stack : typeof a === 'string' ? a : JSON.stringify(a))).join(' ')); });
  return () => said.join('\n');
}
/** A database behind a proxy, with the config that names it. */
async function start(t, { migrated } = {}) {
  const d = await testDatabase(t, { migrated });
  if (!d) return null;
  const proxy = await testProxy(d.app);
  const bases = testBases(t, d.app);
  t.after(() => proxy.close());
  const env = { DB_URL: `postgres://${d.app.user}:${d.app.password}@127.0.0.1:${proxy.port}/${d.app.database}` };
  const config = (...list) => ({ port: 0, plan: PLAN, databases: { principal: { urlEnv: 'DB_URL', tls: 'verify' } }, env, bases: list.map(b => ({ id: b.base ?? 'loja', at: { database: 'principal', base: b.base ?? 'loja' }, ...b.entry })) });
  const registry = (cfg, opts) => { const reg = createBaseRegistry(cfg, { ...QUICK, ...opts }); t.after(() => reg.close()); return reg; };
  const serve = async (cfg, opts) => {
    const reg = registry(cfg, opts);
    const srv = await startServer({ config: cfg, registry: reg, provider: provider() });
    t.after(() => srv.close());
    await srv.ready;
    return { ...srv, reg };
  };
  const secrets = [d.app.user, d.app.password, `:${proxy.port}`, '127.0.0.1', d.app.database];
  return { ...d, ...bases, proxy, config, registry, serve, secrets };
}
const loja = () => loadFolder(example);
const client = (url, cookie, id = 'loja') => {
  const ask = (path, init = {}) => fetch(`${url}/api/bases/${id}/${path}`, { ...init, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) } });
  return {
    get: ask,
    post: (path, body) => ask(path, { method: 'POST', body: JSON.stringify(body) }),
    async open(el) { const r = await this.post('plan/open', { draft: { ...newDraft({ id, version: '' }), delta: deltaOf(el) } }); assert.equal(r.status, 200, await r.clone().text()); return r.json(); },
    apply: ({ draft, opsHash }, extra) => ask('plan/apply', { method: 'POST', body: JSON.stringify({ draft, confirm: opsHash, ...extra }) }),
  };
};
const lines = async r => (await r.text()).trim().split('\n').map(l => JSON.parse(l));
const quiet = (text, secrets) => { for (const s of secrets) assert.ok(!text.includes(s), `traz ${s}: ${text}`); };
const rename = name => [{ op: 'upsertElement', element: { id: 'loja', type: 'application-component', name, c4: { kind: 'softwareSystem' } } }];

test('abrir, ver, abrir um plano, aplicar e ver o resultado, sem nenhum arquivo', async t => {
  const d = await start(t);
  if (!d) return;
  await d.fill(loja(), 'loja');
  const srv = await d.serve(d.config({}));
  const c = client(srv.url);
  const catalog = await (await c.get('catalog')).json();
  assert.ok(catalog.elements.length > 5);
  assert.equal((await c.get('elements/loja')).status, 200);
  const drafted = await c.open('novo');
  const result = await (await c.apply(drafted)).json();
  assert.ok(result.entry.added.includes('novo'), JSON.stringify(result));
  assert.equal(result.doc, null);
  assert.deepEqual(result.behind, []);
  assert.equal(result.build, null);
  assert.equal(result.commit, undefined);
  assert.ok((await (await c.get('catalog')).json()).elements.some(e => e.id === 'novo'));
  const store = d.open('loja');
  assert.equal((await store.history()).at(-1).id, result.entry.id);
  // the saved files: there is none to bring up to date
  const evs = await lines(await c.post('plan/outputs', {}));
  assert.deepEqual(evs, [{ type: 'result', doc: null, build: null, behind: [] }]);
  const notes = await (await c.post('plan/notes', { notes: 'Riscos novos.' })).json();
  assert.deepEqual(notes, { doc: null, behind: [] });
  assert.equal((await store.read()).notes.notes, 'Riscos novos.');
});

test('uma mudança feita por fora aparece na 1ª ação depois do intervalo; sem uso, nenhuma consulta', async t => {
  const d = await start(t);
  if (!d) return;
  await d.make(rename('Loja'), 'loja');
  const reg = d.registry(d.config({}), { checkMs: 20 });
  await reg.ready;
  const other = d.open('loja');
  const sent = d.proxy.sent;
  await other.apply(rename('Nova'), { baseVersion: await other.version() });
  await wait(300);
  assert.equal(d.proxy.sent, sent, 'ninguém usou');
  assert.equal((await reg.context('loja')).model.elements.get('loja').name, 'Nova');
  await wait(300);
  const after = d.proxy.sent;
  await wait(300);
  assert.equal(d.proxy.sent, after);
});

test('no máximo 2 conexões da thread que atende e 1 por base aberta; paradas, zero', async t => {
  const d = await start(t);
  if (!d) return;
  const names = ['a', 'b', 'c', 'd'];
  for (const n of names) await d.make(rename(n), n);
  const count = async () => Number((await d.sql(`select count(*)::int as n from pg_stat_activity where usename = $1 and pid <> pg_backend_pid()`, [d.app.user]))[0].n);
  const mine = await count();
  const reg = d.registry(d.config(...names.map(base => ({ base }))), { times: { idleMs: 500 } });
  let most = 0;
  const watching = setInterval(() => { void count().then(n => { most = Math.max(most, n); }); }, 15);
  await reg.ready;
  await Promise.all(Array.from({ length: 40 }, (_, n) => reg.context(names[n % 4])));
  most = Math.max(most, await count());
  clearInterval(watching);
  assert.ok(most - mine <= 2 + names.length, `${most - mine}`);
  assert.ok(most - mine >= 2, `${most - mine}`);
  await until(async () => await count() <= mine);
});

test('create: true faz a base vazia uma vez, com o nome da entrada; duas entradas de servidores diferentes não brigam', async t => {
  const d = await start(t);
  if (!d) return;
  const said = listening(t);
  const cfg = d.config({ entry: { name: 'Minha empresa', create: true } });
  const regs = [1, 2, 3].map(() => d.registry(cfg));
  await Promise.all(regs.map(r => r.ready));
  for (const r of regs) assert.deepEqual(r.list(), [{ id: 'loja', name: 'Minha empresa', ok: true }], said());
  assert.deepEqual(await d.sql('select id, name, seq::int as seq from archlens.base'), [{ id: 'loja', name: 'Minha empresa', seq: 1 }]);
  const srv = await d.serve(cfg);
  const c = client(srv.url);
  assert.equal((await c.apply(await c.open('primeiro'))).status, 200);
  const again = d.registry(cfg);
  await again.ready;
  assert.ok((await again.context('loja')).model.elements.has('primeiro'), 'não a fez de novo');
});

test('apagada no banco com o servidor no ar: erro, e não renasce, nem com create; de volta como era, abre', async t => {
  const d = await start(t);
  if (!d) return;
  const said = listening(t);
  await d.make(rename('Loja'), 'loja');
  const reg = d.registry(d.config({ entry: { create: true } }));
  await reg.ready;
  const kept = {};
  for (const table of ['base', 'element', 'change']) kept[table] = await d.sql(`select * from archlens.${table}`);
  await d.sql('delete from archlens.change; delete from archlens.element; delete from archlens.base');
  await assert.rejects(reg.context('loja'), /não existe no banco "principal"/);
  await wait(300); // it was tried again meanwhile
  assert.deepEqual(await d.sql('select 1 from archlens.base'), []);
  assert.match(said(), /base "loja" não existe no banco "principal"; crie com "create": true ou traga com "archlens store copy"/);
  for (const [table, rows] of Object.entries(kept)) for (const row of rows) await d.sql(`insert into archlens.${table} select * from json_populate_record(null::archlens.${table}, $1)`, [JSON.stringify(row)]);
  await until(() => reg.list()[0].ok, said());
  assert.equal((await reg.context('loja')).model.elements.get('loja').name, 'Loja');
});

test('base que não existe: a tela diz que não há; o log diz o banco, a base e os dois caminhos, mesmo sendo a única', async t => {
  const d = await start(t);
  if (!d) return;
  const said = listening(t);
  const srv = await d.serve(d.config({ base: 'x' }));
  const [b] = await (await fetch(`${srv.url}/api/bases`)).json();
  assert.equal(b.ok, false);
  assert.match(b.error, /a base "x" não existe no banco "principal"/);
  assert.doesNotMatch(b.error, /store copy/);
  assert.match(said(), /base "x" não existe no banco "principal"; crie com "create": true ou traga com "archlens store copy"/);
});

test('esquema antigo: a tela diz quem resolve; o log, o comando; com o banco atualizado, abre sozinha', async t => {
  const d = await start(t, { migrated: false });
  if (!d) return;
  const said = listening(t);
  const srv = await d.serve(d.config({ entry: { create: true } }));
  const [b] = await (await fetch(`${srv.url}/api/bases`)).json();
  assert.match(b.error, /O banco precisa ser atualizado por quem administra o servidor\.$/);
  assert.equal(b.error.match(/E_STORE_SCHEMA/g).length, 1);
  assert.match(said(), /archlens db migrate --config/);
  const { migrate } = await import('./database/schema.ts');
  await migrate(d.admin, d.app);
  await until(() => srv.reg.list()[0].ok, said());
});

for (const internal of [undefined, { port: 0, host: '127.0.0.1' }]) {
  test(`banco fora ao subir, ${internal ? 'com' : 'sem'} porta interna: sobe, diz sem contato, nada é criado, e abre sozinha na volta`, async t => {
    const d = await start(t);
    if (!d) return;
    const said = listening(t);
    d.proxy.down();
    const config = { ...d.config({ entry: { create: true } }), ...(internal ? { internal } : {}) };
    const srv = await d.serve(config);
    printStartup({ config, srv });
    const [b] = await (await fetch(`${srv.url}/api/bases`)).json();
    assert.deepEqual([b.ok, typeof b.lost], [false, 'string']);
    assert.equal((await client(srv.url).get('catalog')).status, 503);
    if (internal) assert.equal((await fetch(`http://127.0.0.1:${srv.internal.port}/readyz`)).status, 200);
    assert.deepEqual(await d.sql('select 1 from archlens.base'), []);
    d.proxy.up();
    await until(() => srv.reg.list()[0].ok, said());
    assert.equal((await client(srv.url).get('catalog')).status, 200);
    assert.match(said(), /"archlens db check" diz o motivo/);
    quiet(said() + JSON.stringify(b), d.secrets.slice(0, 3));
  });
}

test('senha vencida: sem contato, com a última leitura; nada é criado', async t => {
  const d = await start(t);
  if (!d) return;
  const said = listening(t);
  await d.make(rename('Loja'), 'loja');
  const reg = d.registry(d.config({ entry: { create: true } }, { base: 'outra', entry: { create: true } }), { times: { idleMs: 20 } });
  await reg.ready;
  await d.sql(`alter role ${d.app.user} password 'outra-senha'`);
  await d.sql('select pg_terminate_backend(pid) from pg_stat_activity where usename = $1', [d.app.user]);
  await reg.refresh();
  for (const b of reg.list()) assert.ok(b.ok && b.lost, JSON.stringify(b));
  assert.equal((await reg.context('loja')).model.elements.get('loja').name, 'Loja');
  await assert.rejects(reg.write('loja', 'writeNotes', { notes: { notes: 'x' } }), { code: 'E_GUI_UNREACHABLE' });
  assert.match(said(), /\(28P01\)/, 'o código distingue');
  assert.match(said(), /Uma senha vencida .* "archlens db check" diz o motivo/);
  quiet(said(), [...d.secrets, 'outra-senha']);
});

test('cai durante Aplicar: 503 com a hora, e nada muda; a confirmação perdida diz que não sabe, e o registro anota "incerto"', async t => {
  const d = await start(t);
  if (!d) return;
  const said = listening(t);
  await d.fill(loja(), 'loja');
  const file = join(mkdtempSync(join(tmpdir(), 'archlens-pg-')), 'acesso.jsonl');
  const config = { ...d.config({}), audit: { file } };
  const registry = d.registry(config, { checkMs: 1e6, retryMs: 1e6, times: { findMs: 300 } });
  const s = await startWithLogin({ config, registry, access: { loja: { e: 'editor' } }, provider: provider() });
  t.after(() => s.close());
  const c = client(s.url, await s.loginAs({ sub: 'u-ana', name: 'Ana Souza', email: 'ana@exemplo.com', groups: ['e'] }));
  const drafted = await c.open('novo');
  const before = await d.open('loja').version();

  d.proxy.down();
  const down = await c.apply(drafted);
  assert.equal(down.status, 503);
  const told = await down.json();
  assert.equal(told.code, 'E_GUI_UNREACHABLE');
  assert.ok(Date.parse(told.since));
  d.proxy.up();
  await registry.refresh();
  assert.equal(await d.open('loja').version(), before);

  d.proxy.loseCommit();
  const evs = await lines(await c.apply(drafted, { stream: true }));
  const last = evs.at(-1);
  assert.deepEqual([last.type, last.code, last.written], ['error', 'E_STORE_UNCERTAIN', false]);
  assert.equal(last.error, 'Não consegui confirmar se a mudança entrou. Quando o contato voltar, confira o histórico antes de aplicar de novo. Seu rascunho está guardado.');
  d.proxy.up();
  await registry.refresh();
  assert.ok((await registry.context('loja')).model.elements.has('novo'), 'desta vez, tinha entrado');
  const writes = readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(l => l.event === 'write').map(l => l.result);
  assert.deepEqual(writes, ['E_GUI_UNREACHABLE', 'incerto']);
  quiet(said() + JSON.stringify([told, evs]) + readFileSync(file, 'utf8'), d.secrets.slice(0, 3));
});

test('a trava presa por outro: 503, com a mensagem para tentar de novo', async t => {
  const d = await start(t);
  if (!d) return;
  await d.fill(loja(), 'loja');
  const srv = await d.serve(d.config({}), { times: { lockMs: 200 } });
  const c = client(srv.url);
  const drafted = await c.open('novo');
  let free;
  const held = d.db.withOrg('default', 'write', async q => { await q('select 1 from archlens.base for update'); await new Promise(done => { free = done; }); });
  await until(() => free);
  const r = await c.apply(drafted);
  assert.deepEqual([r.status, await r.json()], [503, { error: 'O banco não respondeu a tempo; nada foi gravado. Tente de novo', code: 'E_STORE_BUSY' }]);
  free();
  await held;
  assert.equal((await c.apply(drafted)).status, 200);
});

test('parada na memória, a base volta inteira, e o worker de novo lê só se mudou', async t => {
  const d = await start(t);
  if (!d) return;
  await d.make(rename('Loja'), 'loja');
  const reg = d.registry(d.config({}), { parkMs: 60, idleMs: 20 });
  await reg.ready;
  await wait(200);
  assert.throws(() => reg.get('loja'), /carregando/);
  assert.equal((await reg.context('loja')).model.elements.get('loja').name, 'Loja');
});
