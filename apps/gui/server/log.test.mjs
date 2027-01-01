// What the server writes: text as always, or one JSON line for each message; and the code of the request that ties an error
// on screen to its line.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './app.ts';
import { createAudit } from './auth/audit.ts';
import { createBaseRegistry } from './bases.ts';
import { loadConfig } from './config.ts';
import { log, setLogFormat } from './log.ts';
import { requests } from './request-context.ts';
import { scripted } from './ask/scripted.ts';
import { startWithLogin } from './test-login.ts';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const config = { port: 0, bases: [{ id: 'a', path: join(HERE, '../../../examples/telemedicina/architecture') }] };

/** The JSON lines written while `fn` runs. */
async function json(t, fn) {
  const raw = [];
  const write = t.mock.method(process.stdout, 'write', chunk => { raw.push(String(chunk)); return true; });
  setLogFormat('json');
  try { await fn(); } finally { setLogFormat('text'); write.mock.restore(); }
  // the runner of the tests writes there too, in its own binary form
  return raw.filter(l => l.startsWith('{"at"')).map(l => { assert.equal(l.indexOf('\n'), l.length - 1); return JSON.parse(l); });
}

test('em texto, cada nível sai como sempre saiu', t => {
  const out = [];
  for (const k of ['log', 'warn', 'error']) t.mock.method(console, k, (...a) => { out.push([k, ...a]); });
  const e = new Error('x');
  log.info('archlens GUI: http://a');
  log.warn('aviso: b');
  log.error('archlens: falhou:', { error: e });
  log.error('archlens: só texto');
  assert.deepEqual(out, [['log', 'archlens GUI: http://a'], ['warn', 'aviso: b'], ['error', 'archlens: falhou:', e], ['error', 'archlens: só texto']]);
});

test('em JSON, uma linha por mensagem, com o erro, a causa dele e o pedido', async t => {
  const e = Object.assign(new Error('li\nnha', { cause: new Error('por baixo') }), { code: 'E_X' });
  const loop = {}; loop.loop = loop;
  const lines = await json(t, async () => {
    log.warn('aviso: a\nb', { base: 'loja' });
    await requests.run({ id: 'abc', onError() {} }, async () => { await new Promise(ok => setImmediate(ok)); log.error('archlens: falhou:', { error: e }); });
    log.info('circular', { loop });
    log.error('sem erro', { error: undefined });
    log.error('um texto', { error: 'nada' });
  });
  assert.equal(lines.length, 5);
  assert.deepEqual({ ...lines[0], at: 0 }, { at: 0, level: 'warn', msg: 'a\nb', base: 'loja' });
  assert.match(lines[0].at, /^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
  assert.deepEqual([lines[1].msg, lines[1].request, lines[1].code], ['falhou', 'abc', 'E_X']);
  assert.match(lines[1].stack, /li\nnha[\s\S]*por baixo/);
  assert.equal(lines[2].msg, 'circular');
  assert.match(lines[4].stack, /nada/);
});

test('a configuração do formato: o arquivo, a variável por cima, e a recusa do que não existe', t => {
  const file = join(mkdtempSync(join(tmpdir(), 'archlens-log-')), 'gui.json');
  const withLog = logPart => { writeFileSync(file, JSON.stringify({ bases: [], ...logPart })); return loadConfig({ file }).log; };
  const saved = process.env.ARCHLENS_LOG_FORMAT;
  t.after(() => { if (saved === undefined) delete process.env.ARCHLENS_LOG_FORMAT; else process.env.ARCHLENS_LOG_FORMAT = saved; });
  delete process.env.ARCHLENS_LOG_FORMAT;
  assert.equal(withLog({}), undefined);
  assert.deepEqual(withLog({ log: { format: 'json' } }), { format: 'json' });
  for (const log of ['json', { format: 'xml' }, { format: 'json', nivel: 1 }]) assert.throws(() => withLog({ log }), { code: 'E_GUI_CONFIG' });
  process.env.ARCHLENS_LOG_FORMAT = 'text';
  assert.deepEqual(withLog({ log: { format: 'json' } }), { format: 'text' });
  process.env.ARCHLENS_LOG_FORMAT = 'xml';
  assert.throws(() => withLog({}), e => e.code === 'E_GUI_CONFIG' && /ARCHLENS_LOG_FORMAT/.test(e.message));
});

test('um erro interno diz o código do pedido, e o log traz o mesmo; o que vem no cabeçalho é ignorado', async t => {
  const registry = createBaseRegistry(config);
  await registry.ready;
  registry.list = () => { throw new TypeError('por dentro'); };
  const srv = await startServer({ config, registry });
  try {
    let id;
    const lines = await json(t, async () => {
      const r = await fetch(`${srv.url}/api/bases`, { headers: { 'x-request-id': 'forjado' } });
      id = r.headers.get('x-request-id');
      assert.match(id, /^[0-9a-f]{12}$/);
      assert.equal((await r.json()).error, `erro interno do servidor; informe o código ${id} a quem administra`);
    });
    const error = lines.find(l => l.level === 'error');
    assert.equal(error.request, id);
    assert.match(error.stack, /por dentro/);
  } finally { await srv.close(); await registry.close(); }
});

test('cada pedido de /api e /auth vira uma linha em JSON; os arquivos da tela não, e em texto nada', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-log-'));
  writeFileSync(join(dir, 'index.html'), 'oi');
  const s = await startWithLogin({ config, access: { a: { eq: 'leitor' } }, staticDir: dir });
  const get = (path, cookie) => fetch(`${s.url}${path}`, { headers: cookie ? { cookie } : {} }).then(async r => { await r.arrayBuffer(); return r; });
  try {
    const cookie = await s.loginAs({ sub: 'u-1', name: 'Ana Souza', email: 'ana@exemplo.com', groups: ['eq'] });
    const lines = (await json(t, async () => {
      await get('/api/bases/a/catalog?x=segredo', cookie);
      await get('/api/bases/a/catalog');
      await get('/api/nada/aqui', cookie);
      await get('/auth/me', cookie);
      await get('/auth/nada');
      assert.equal((await get('/')).headers.get('x-request-id'), null);
      await new Promise(ok => setTimeout(ok, 50));
    })).filter(l => l.event === 'request');
    assert.deepEqual(lines.map(l => [l.method, l.route, l.status, l.user]), [
      ['GET', '/api/bases/:x/catalog', 200, 'u-1'], ['GET', 'outra', 401, undefined], ['GET', 'outra', 404, 'u-1'],
      ['GET', '/auth/me', 200, undefined], ['GET', 'outra', 404, undefined],
    ]);
    for (const l of lines) { assert.match(l.request, /^[0-9a-f]{12}$/); assert.ok(l.ms >= 0); }
    assert.doesNotMatch(JSON.stringify(lines), /Ana|exemplo\.com|segredo/);
    const printed = t.mock.method(console, 'log', () => {});
    await get('/auth/me', cookie);
    assert.equal(printed.mock.callCount(), 0);
  } finally { await s.close(); }
});

test('um endereço que só vira /api depois de normalizado também deixa a linha', async t => {
  const srv = await startServer({ config });
  await srv.ready;
  try {
    const lines = await json(t, async () => {
      // not fetch: it would normalise the address itself
      const res = await new Promise((ok, no) => request(srv.url, { path: '/x/../api/bases' }, r => { r.resume(); r.on('end', () => ok(r)); }).on('error', no).end());
      assert.equal(res.statusCode, 200);
      assert.match(res.headers['x-request-id'], /^[0-9a-f]{12}$/);
      await new Promise(ok => setTimeout(ok, 50));
    });
    assert.deepEqual(lines.filter(l => l.event === 'request').map(l => l.route), ['/api/bases']);
  } finally { await srv.close(); }
});

test('quem sai no meio também deixa a linha', async t => {
  let asked; const began = new Promise(ok => { asked = ok; });
  const provider = { ...scripted([]), open: () => ({ send: () => { asked(); return new Promise(() => {}); } }) };
  const srv = await startServer({ config, provider });
  await srv.ready;
  let id;
  try {
    const lines = await json(t, async () => {
      const req = request(`${srv.url}/api/bases/a/ask`, { method: 'POST', headers: { 'content-type': 'application/json' } });
      req.on('error', () => {}).on('response', r => { id = r.headers['x-request-id']; r.on('error', () => {}); });
      req.end('{"question":"o que há?"}');
      await began;
      req.destroy();
      await new Promise(ok => setTimeout(ok, 100));
    });
    const [line] = lines.filter(l => l.event === 'request');
    assert.deepEqual([line.route, line.status, line.aborted], ['/api/bases/:x/ask', 200, true]);
    assert.match(line.request, /^[0-9a-f]{12}$/);
    if (id) assert.equal(line.request, id);
    assert.doesNotMatch(JSON.stringify(lines), /o que há/);
  } finally { await srv.close(); }
});

test('o registro de acesso: sem arquivo sai em JSON com o nível; um nome que é um email não sai', async t => {
  const user = { org: 'default', id: 'u-1', name: 'Ana Souza', groups: [] };
  const [line, hidden] = await json(t, async () => {
    const audit = createAudit();
    audit.record({ event: 'login', user, result: 'ok' });
    audit.record({ event: 'login', user: { ...user, name: 'ana@exemplo.com' }, result: 'ok' });
  });
  assert.deepEqual({ ...line, at: 0 }, { at: 0, level: 'info', msg: 'registro de acesso', event: 'login', id: 'u-1', name: 'Ana Souza', result: 'ok' });
  assert.equal(hidden.id, 'u-1');
  assert.ok(!('name' in hidden));
  const out = t.mock.method(console, 'log', () => {});
  createAudit({ now: () => new Date(0) }).record({ event: 'login', user: { ...user, name: 'Ana <ana@exemplo.com>' }, result: 'ok' });
  assert.equal(out.mock.calls[0].arguments[0], '{"at":"1970-01-01T00:00:00.000Z","event":"login","id":"u-1","result":"ok"}');
});

test('só o log.ts escreve na saída; fora dele, o erro fatal do index.ts', () => {
  const files = readdirSync(HERE, { recursive: true }).filter(f => f.endsWith('.ts') && !f.startsWith('test-'));
  const own = files.filter(f => /console\.|process\.std(out|err)/.test(readFileSync(join(HERE, f), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '')));
  assert.deepEqual(own.sort(), ['index.ts', 'log.ts']);
  assert.equal(readFileSync(join(HERE, 'index.ts'), 'utf8').match(/console\./g).length, 1);
});
