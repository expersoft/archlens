// What the server counts: the names and labels of the design, and nothing in them that says who or what.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './app.ts';
import { scripted } from './ask/scripted.ts';
import { counted, createMetrics, measured } from './metrics.ts';
import { startWithLogin } from './test-login.ts';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const example = join(HERE, '../../../examples/telemedicina/architecture');
const BASES = [{ id: 'a', name: 'A', ok: true }, { id: 'b', name: 'B', ok: false, loading: true }];
const create = (bases = () => BASES) => createMetrics({ version: '9.9.9', bases });
/** Every series as `name{labels}` → value, without the ones of the process. */
const series = async m => new Map((await m.text()).split('\n').filter(l => l.startsWith('archlens_')).map(l => { const at = l.lastIndexOf(' '); return [l.slice(0, at), Number(l.slice(at + 1))]; }));
const post = (url, body, cookie) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) }).then(async r => { await r.text(); return r; });
const settle = () => new Promise(ok => setTimeout(ok, 30));

test('a base sem contato: no ar se há cópia, e marcada', async () => {
  const lost = '2027-01-02T10:00:00.000Z';
  const s = await series(await create(() => [{ id: 'com', ok: true, lost }, { id: 'sem', ok: false, lost }, { id: 'boa', ok: true }]));
  const of = id => [s.get(`archlens_base_up{base="${id}"}`), s.get(`archlens_base_stale{base="${id}"}`)];
  assert.deepEqual([of('com'), of('sem'), of('boa')], [[1, 1], [0, 0], [1, 0]]);
});

test('os nomes e rótulos do desenho', async () => {
  const m = await create();
  m.request('GET', '/api/bases', 200, 0.2);
  m.error('E_X');
  m.write('a', 'ok');
  m.login('recusado');
  m.llm('anthropic', 'ok', 3, { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 });
  m.backup('a', new Date(1_000_000));
  const s = await series(m);
  const has = (k, v) => assert.equal(s.get(k), v, `${k}\n${[...s.keys()].join('\n')}`);
  has('archlens_http_requests_total{method="GET",route="/api/bases",status="200"}', 1);
  has('archlens_http_request_duration_seconds_count{method="GET",route="/api/bases",status="200"}', 1);
  has('archlens_errors_total{code="E_X"}', 1);
  has('archlens_errors_total{code="interno"}', 0); // from the start: born at 1, an alert on the increase would not see the first
  has('archlens_base_up{base="a"}', 1);
  has('archlens_base_up{base="b"}', 0);
  has('archlens_writes_total{base="a",result="ok"}', 1);
  has('archlens_logins_total{result="recusado"}', 1);
  has('archlens_llm_calls_total{provider="anthropic",outcome="ok"}', 1);
  has('archlens_llm_duration_seconds_count{provider="anthropic",outcome="ok"}', 1);
  for (const [kind, n] of [['input', 1], ['output', 2], ['cache_read', 3], ['cache_write', 4]]) has(`archlens_llm_tokens_total{provider="anthropic",kind="${kind}"}`, n);
  has('archlens_backup_last_success_timestamp_seconds{base="a"}', 1000);
  has('archlens_build_info{version="9.9.9"}', 1);
  const les = [...s.keys()].filter(k => k.startsWith('archlens_http_request_duration_seconds_bucket')).map(k => /le="([^"]+)"/.exec(k)[1]);
  assert.deepEqual(les, ['0.05', '0.1', '0.25', '0.5', '1', '2.5', '5', '10', '30', '60', '120', '300', '+Inf']);
  assert.match(await m.text(), /^process_resident_memory_bytes /m);
});

test('uma base que não está na configuração não vira rótulo', async () => {
  const m = await create();
  m.write('inventada', 'E_GUI_BASE');
  assert.doesNotMatch(await m.text(), /inventada/);
});

test('dois servidores no mesmo processo não se misturam', async () => {
  const [one, two] = [await create(), await create()];
  one.error('E_X');
  assert.doesNotMatch(await two.text(), /E_X/);
});

test('endereço inventado não cria rótulo; a tela, /auth e um método estranho têm nome próprio', async () => {
  const metrics = await create();
  const dir = mkdtempSync(join(tmpdir(), 'archlens-metrics-'));
  const srv = await startServer({ config: { port: 0, bases: [{ id: 'a', path: example }] }, metrics, staticDir: dir });
  await srv.ready;
  const labels = async name => [...new Set([...(await metrics.text()).matchAll(new RegExp(`^archlens_http_requests_total.*${name}="([^"]+)"`, 'gm'))].map(m => m[1]))];
  try {
    for (let i = 0; i < 30; i++) await fetch(`${srv.url}/api/${i}/x`).then(r => r.text());
    await settle();
    assert.deepEqual(await labels('route'), ['outra']);
    for (const p of ['/', '/arquivo-9.js', '/auth/me', '/api/bases/a/catalog', '/api/bases/zz9/catalog']) await fetch(`${srv.url}${p}`).then(r => r.text());
    await fetch(`${srv.url}/api/bases`, { method: 'PROPFIND' }).then(r => r.text());
    await settle();
    assert.deepEqual(await labels('route'), ['outra', 'tela', '/auth/me', '/api/bases/:x/catalog']);
    assert.deepEqual(await labels('method'), ['GET', 'OUTRO']);
    assert.doesNotMatch(await metrics.text(), /zz9|arquivo-9/);
  } finally { await srv.close(); }
});

test('a resposta em linhas conta até o fim, e os erros contam pelo código', async () => {
  const metrics = await create();
  const slow = { ...scripted([]), open: () => ({ send: async () => { await new Promise(ok => setTimeout(ok, 300)); throw Object.assign(new Error('x'), { code: 'E_LLM_HTTP', spent: { input: 7, output: 0, cacheRead: 0, cacheWrite: 0 } }); } }) };
  const srv = await startServer({ config: { port: 0, bases: [{ id: 'a', path: example }] }, metrics, provider: slow });
  await srv.ready;
  try {
    await post(`${srv.url}/api/bases/a/ask`, { question: 'Quais sistemas?' });
    await post(`${srv.url}/api/bases/a/ask`, {}); // 400 without a code: only the status
    await settle();
    const s = await series(metrics);
    assert.ok(s.get('archlens_http_request_duration_seconds_sum{method="POST",route="/api/bases/:x/ask",status="200"}') >= 0.3);
    assert.equal(s.get('archlens_http_requests_total{method="POST",route="/api/bases/:x/ask",status="400"}'), 1);
    assert.equal(s.get('archlens_errors_total{code="E_LLM_HTTP"}'), 1);
    assert.deepEqual([...s.keys()].filter(k => k.startsWith('archlens_errors_total')).length, 2, 'só ele, além do interno, que está sempre lá');
    assert.equal(s.get(`archlens_llm_calls_total{provider="${slow.name}",outcome="E_LLM_HTTP"}`), 1);
    assert.equal(s.get(`archlens_llm_tokens_total{provider="${slow.name}",kind="input"}`), 7);
  } finally { await srv.close(); }
});

test('um erro inesperado conta como interno; o de um modelo sem código, como erro', async t => {
  t.mock.method(console, 'error', () => {});
  const metrics = await create();
  const srv = await startServer({ config: { port: 0, bases: [{ id: 'a', path: example }] }, metrics, provider: scripted([new Error('EACCES')]) });
  await srv.ready;
  try {
    await post(`${srv.url}/api/bases/a/ask`, { question: 'x' });
    await settle();
    const s = await series(metrics);
    assert.equal(s.get('archlens_errors_total{code="interno"}'), 1);
    assert.equal(s.get(`archlens_llm_calls_total{provider="${srv.provider.name}",outcome="erro"}`), 1);
  } finally { await srv.close(); }
});

test('o modelo medido é o mesmo para quem o usa', async () => {
  const metrics = await create();
  const inner = scripted([{ calls: [], text: 'oi', usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } }]);
  const p = measured(inner, metrics);
  assert.deepEqual([p.name, p.model, p.tools], [inner.name, inner.model, inner.tools]);
  assert.equal((await p.open({ system: [], tools: null }).send({ text: 'x' })).text, 'oi');
});

test('gravações contam com e sem login, antes de o registro descartar o que se repete', async () => {
  const metrics = await create();
  const kept = [];
  const audit = counted({ record: e => kept.push(e) }, metrics);
  const user = { org: 'default', id: 'u-77', name: 'Ana Souza', email: 'ana@exemplo.com', groups: [] };
  audit.record({ event: 'write', user, base: 'a', action: 'apply', result: 'ok' });
  audit.record({ event: 'login', user, result: 'ok' });
  for (let i = 0; i < 3; i++) audit.record({ event: 'login-refused', result: 'expirado' });
  audit.record({ event: 'denied', user, base: 'a', result: 'E_GUI_FORBIDDEN' });
  assert.equal(kept.length, 6);
  counted(undefined, metrics).record({ event: 'write', base: 'a', action: 'notes', result: 'ok' });
  const s = await series(metrics);
  assert.equal(s.get('archlens_writes_total{base="a",result="ok"}'), 2);
  assert.equal(s.get('archlens_logins_total{result="ok"}'), 1);
  assert.equal(s.get('archlens_logins_total{result="expirado"}'), 3);
});

test('depois de entrar, perguntar e gravar, nada da pessoa nem da base aparece', async () => {
  const at = join(mkdtempSync(join(tmpdir(), 'archlens-metrics-')), 'architecture');
  cpSync(example, at, { recursive: true });
  const metrics = await create(() => [{ id: 'a', name: 'A', ok: true }]);
  const s = await startWithLogin({ config: { port: 0, bases: [{ id: 'a', path: at }], plan: { maxRounds: 4, timeoutMs: 60000, maxTokens: 1e6, gitUser: 'x', cloneTimeoutMs: 1000, cloneMaxMb: 1, allowFileUrls: false } },
    access: { a: { eq: 'editor' } }, metrics, audit: { record() {} }, provider: scripted([new Error('segredo-do-erro')]) });
  const silent = console.error;
  console.error = () => {};
  try {
    const cookie = await s.loginAs({ sub: 'u-77', name: 'Ana Souza', email: 'ana@exemplo.com', groups: ['eq'] });
    await post(`${s.url}/api/bases/a/ask`, { question: 'pergunta-reconhecivel' }, cookie);
    const r = await post(`${s.url}/api/bases/a/plan/notes`, { overview: 'texto-reconhecivel' }, cookie);
    await settle();
    const text = await metrics.text();
    assert.match(text, /archlens_logins_total\{result="ok"\} 1/);
    assert.match(text, /archlens_writes_total\{base="a",result="[^"]+"\} 1/, String(r.status));
    assert.doesNotMatch(text, /u-77|Ana|exemplo\.com|reconhecivel|segredo-do-erro/);
  } finally { console.error = silent; await s.close(); }
});

test('sem métricas, a biblioteca nem é carregada', () => {
  const code = `import { startServer } from ${JSON.stringify(join(HERE, 'app.ts'))};
    const s = await startServer({ config: { port: 0, bases: [] } }); await s.close();
    const { createRequire } = await import('node:module');
    const require = createRequire(${JSON.stringify(join(HERE, 'app.ts'))});
    console.log(Object.keys(require.cache).some(k => k.includes('prom-client')));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
  assert.equal(r.stdout.trim(), 'false', r.stderr);
});
