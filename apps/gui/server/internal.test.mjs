// The internal port: what Docker, Kubernetes and Prometheus ask, and nobody else.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './app.ts';
import { createBaseRegistry } from './bases.ts';
import { loadConfig } from './config.ts';
import { startInternal } from './internal.ts';
import { createMetrics } from './metrics.ts';
import { startupLines } from './startup.ts';

const example = fileURLToPath(new URL('../../../examples/telemedicina/architecture', import.meta.url));
const internal = { port: 0, host: '127.0.0.1' };
const at = (i, path) => `http://127.0.0.1:${i.port}${path}`;
const status = async (i, path, init) => { const r = await fetch(at(i, path), init); await r.arrayBuffer(); return r.status; };
const ready = async i => { const r = await fetch(at(i, '/readyz')); return [r.status, await r.json()]; };
const temp = () => mkdtempSync(join(tmpdir(), 'archlens-internal-'));

test('/readyz acompanha as bases; o corpo só traz o código do erro', async () => {
  let bases = [{ id: 'a', name: 'A', ok: false, loading: true }, { id: 'b', name: 'B', ok: false, loading: true }];
  const metrics = await createMetrics({ version: '1', bases: () => bases });
  const i = await startInternal({ ...internal, bases: () => bases, metrics });
  try {
    assert.equal(await status(i, '/healthz'), 200);
    assert.deepEqual(await ready(i), [503, { ready: false, bases: [{ id: 'a', loading: true }, { id: 'b', loading: true }] }]);
    bases = [{ id: 'a', name: 'A', ok: true }, { id: 'b', name: 'B', ok: false, loading: true }];
    assert.equal((await ready(i))[0], 503, 'a primeira carga não acabou');
    i.loaded();
    bases = [{ id: 'a', name: 'A', ok: true }, { id: 'b', name: 'B', ok: false, error: 'E_STORE_JSON: /data/b/model.json não é JSON' }];
    assert.deepEqual(await ready(i), [200, { ready: true, bases: [{ id: 'a', ok: true }, { id: 'b', error: 'E_STORE_JSON' }] }]);
    const lost = '2027-01-02T10:00:00.000Z';
    bases = [{ id: 'a', name: 'A', ok: true, lost }, { id: 'b', name: 'B', ok: false, lost, error: 'Sem contato com a base' }];
    assert.deepEqual(await ready(i), [200, { ready: true, bases: [{ id: 'a', ok: true, lost: true }, { id: 'b', lost: true }] }]);
    bases = [bases[1]];
    assert.equal((await ready(i))[0], 200, 'sem contato, e sem cópia');
    bases = [{ id: 'a', name: 'A', ok: false, error: 'deu errado em /data/a' }];
    assert.deepEqual(await ready(i), [503, { ready: false, bases: [{ id: 'a', error: 'erro' }] }]);
    bases = [{ id: 'a', name: 'A', ok: true }];
    assert.equal((await ready(i))[0], 200);
    i.stopping();
    assert.equal((await ready(i))[0], 503);
    assert.equal(await status(i, '/healthz'), 200);
  } finally { await i.close(); }
});

test('as rotas da porta interna, e a pública que não as conhece', async () => {
  const srv = await startServer({ config: { port: 0, bases: [{ id: 'a', path: example }], internal } });
  await srv.ready;
  try {
    const i = srv.internal;
    assert.equal((await ready(i))[0], 200);
    const m = await fetch(at(i, '/metrics'));
    assert.equal(m.status, 200);
    assert.match(m.headers.get('content-type'), /^text\/plain; version=0\.0\.4/);
    assert.match(await m.text(), /archlens_build_info\{version="\d+\.\d+\.\d+[^"]*"\} 1/);
    assert.equal(await status(i, '/'), 404);
    assert.equal(await status(i, '/api/bases'), 404);
    assert.equal(await status(i, '/healthz', { method: 'POST' }), 405);
    assert.equal(await status(i, '/healthz', { method: 'HEAD' }), 200);
    const other = await new Promise((ok, no) => request({ host: '127.0.0.1', port: i.port, path: '/healthz', headers: { host: '10.0.0.7:9464' } }, r => { r.resume(); ok(r.statusCode); }).on('error', no).end());
    assert.equal(other, 200);
    for (const p of ['/healthz', '/readyz', '/metrics']) assert.equal((await fetch(srv.url + p)).status, 404);
    assert.ok(startupLines({ config: { bases: [], internal }, srv }).some(l => l.text === `porta interna: http://127.0.0.1:${i.port} (/healthz, /readyz, /metrics)`));
  } finally { await srv.close(); }
});

test('sem a configuração, não há porta interna', async () => {
  const srv = await startServer({ config: { port: 0, bases: [] } });
  assert.equal(srv.internal, null);
  await srv.close();
});

test('porta interna ocupada: o servidor não sobe, diz qual é, e solta a pública', async () => {
  const taken = createServer();
  await new Promise(ok => taken.listen(0, '127.0.0.1', ok));
  const spare = createServer();
  await new Promise(ok => spare.listen(0, '127.0.0.1', ok));
  const { port } = spare.address();
  await new Promise(ok => spare.close(ok));
  try {
    await assert.rejects(startServer({ config: { port, bases: [], internal: { ...internal, port: taken.address().port } } }), e => e.code === 'E_GUI_CONFIG' && /porta interna.*EADDRINUSE/.test(e.message));
    await new Promise((ok, no) => { spare.once('error', no); spare.listen(port, '127.0.0.1', ok); });
  } finally { taken.close(); spare.close(); }
});

test('encerrando com algo em curso: vivo, e fora de serviço, até o fim', async () => {
  const srv = await startServer({ config: { port: 0, bases: [{ id: 'a', path: example }], internal } });
  await srv.ready;
  let end;
  const closed = srv.close(new Promise(ok => { end = ok; }));
  await new Promise(ok => setTimeout(ok, 200));
  await assert.rejects(fetch(srv.url));
  assert.equal(await status(srv.internal, '/healthz'), 200);
  assert.equal((await ready(srv.internal))[0], 503);
  end();
  await closed;
  await assert.rejects(fetch(at(srv.internal, '/healthz')));
});

test('uma base consertada fica pronta sem ninguém a pedir', async () => {
  const dir = join(temp(), 'architecture');
  mkdirSync(dir);
  writeFileSync(join(dir, 'model.json'), '{ nada');
  const config = { port: 0, bases: [{ id: 'a', path: dir }], internal };
  const registry = createBaseRegistry(config, { retryMs: 50 });
  const srv = await startServer({ config, registry });
  await srv.ready;
  try {
    const [code, body] = await ready(srv.internal);
    assert.equal(code, 503);
    assert.match(body.bases[0].error, /^E_\w+$/);
    cpSync(example, dir, { recursive: true });
    for (let n = 0; n < 100 && (await ready(srv.internal))[0] !== 200; n++) await new Promise(ok => setTimeout(ok, 50));
    assert.equal((await ready(srv.internal))[0], 200);
  } finally { await srv.close(registry.close()); }
});

test('a configuração: padrões, a variável por cima, e o que se recusa', t => {
  const file = join(temp(), 'gui.json');
  const read = part => { writeFileSync(file, JSON.stringify({ bases: [], ...part })); return loadConfig({ file }).internal; };
  const names = ['ARCHLENS_INTERNAL_PORT', 'ARCHLENS_INTERNAL_HOST'];
  const saved = names.map(n => process.env[n]);
  t.after(() => names.forEach((n, i) => { if (saved[i] === undefined) delete process.env[n]; else process.env[n] = saved[i]; }));
  for (const n of names) delete process.env[n];
  assert.equal(read({}), undefined);
  assert.deepEqual(read({ internal: {} }), { port: 9464, host: '127.0.0.1' });
  assert.deepEqual(read({ internal: { port: 1234, host: '0.0.0.0' } }), { port: 1234, host: '0.0.0.0' });
  for (const internal of [9464, { port: '1' }, { port: 70000 }, { host: '' }, { porta: 1 }]) assert.throws(() => read({ internal }), { code: 'E_GUI_CONFIG' });
  process.env.ARCHLENS_INTERNAL_HOST = '0.0.0.0';
  assert.equal(read({}), undefined, 'só o endereço não liga a porta');
  process.env.ARCHLENS_INTERNAL_PORT = '9999';
  assert.deepEqual(read({ internal: { port: 1, host: '127.0.0.1' } }), { port: 9999, host: '0.0.0.0' });
  assert.deepEqual(loadConfig({ base: example }).internal, { port: 9999, host: '0.0.0.0' });
  process.env.ARCHLENS_INTERNAL_PORT = 'abc';
  assert.throws(() => read({}), /ARCHLENS_INTERNAL_PORT/);
});
