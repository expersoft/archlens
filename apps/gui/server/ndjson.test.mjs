// The answers in lines: an empty one goes when nothing was said for a while, so that nobody on the way takes the connection
// for dead.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scripted } from './ask/scripted.ts';
import { startServer } from './app.ts';
import { openLines } from './ndjson.ts';

const loja = fileURLToPath(new URL('../../../examples/loja-online/', import.meta.url));
/** A response as openLines uses it, and what it was given. */
const fake = () => {
  const on = {};
  const res = { destroyed: false, writableEnded: false, out: [], writeHead(status, headers) { res.head = [status, headers]; }, flushHeaders() {}, write: s => res.out.push(s), end() { res.writableEnded = true; on.close?.(); }, on: (k, f) => { on[k] = f; }, leave() { res.destroyed = true; on.close?.(); } };
  return res;
};

test('uma linha vazia a cada 15 s parados; escrever recomeça a conta', t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const res = fake();
  const lines = openLines(res);
  assert.equal(res.head[0], 200);
  assert.match(res.head[1]['content-type'], /^application\/x-ndjson/);
  t.mock.timers.tick(14_999);
  assert.deepEqual(res.out, []);
  lines.write({ a: 1 });
  t.mock.timers.tick(14_999);
  assert.deepEqual(res.out, ['{"a":1}\n']);
  t.mock.timers.tick(1);
  t.mock.timers.tick(15_000);
  assert.deepEqual(res.out, ['{"a":1}\n', '\n', '\n']);
  lines.end();
  t.mock.timers.tick(60_000);
  assert.equal(res.out.length, 3);
});

test('quem fecha a aba: nada mais é escrito e não sobra temporizador', t => {
  const timers = () => process.getActiveResourcesInfo().filter(r => r === 'Timeout').length;
  const before = timers();
  const res = fake();
  const lines = openLines(res, 5);
  assert.equal(timers(), before + 1);
  res.leave();
  assert.equal(timers(), before);
  lines.write({ a: 1 });
  assert.equal(timers(), before, 'escrever depois não liga o temporizador de novo');
  assert.deepEqual(res.out, []);
  const other = fake();
  openLines(other, 5).end();
  assert.equal(timers(), before);
});

const copy = () => { const top = mkdtempSync(join(tmpdir(), 'archlens-ndjson-')); cpSync(loja, top, { recursive: true }); return join(top, 'architecture'); };
const plan = { maxRounds: 4, timeoutMs: 60000, maxTokens: 1e6, gitUser: 'x', cloneTimeoutMs: 1000, cloneMaxMb: 1, allowFileUrls: false };
/** What `fn` gets: post(path, body) → the raw lines of the answer. */
async function serving(keepAliveMs, provider, fn) {
  const srv = await startServer({ config: { port: 0, bases: [{ id: 'loja', path: copy() }], plan }, provider, keepAliveMs });
  await srv.ready;
  const post = async (path, body) => {
    const r = await fetch(`${srv.url}/api/bases/loja/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(r.status, 200);
    return (await r.text()).split('\n');
  };
  try { await fn(post, srv); } finally { await srv.close(); }
}
const slow = reply => scripted([async () => { await new Promise(ok => setTimeout(ok, 300)); return reply; }]);
const said = raw => raw.filter(Boolean).map(l => JSON.parse(l));
const beats = raw => raw.slice(0, -1).filter(l => l === '').length;

test('a pergunta e a mensagem do planejamento trazem o sinal enquanto o modelo pensa', async () => {
  for (const [path, body] of [['ask', { question: 'o que há?' }], ['plan', { message: 'o que há?' }]]) {
    const reply = { text: 'nada', calls: [] };
    let quiet;
    await serving(60_000, slow(reply), async post => { const raw = await post(path, body); assert.equal(beats(raw), 0); quiet = said(raw); });
    await serving(50, slow(reply), async post => {
      const raw = await post(path, body);
      assert.ok(beats(raw) >= 2, `${path}: ${beats(raw)}`);
      assert.deepEqual(said(raw).map(e => e.type), quiet.map(e => e.type));
    });
  }
});

test('aplicar e refazer os arquivos também', () => serving(1, null, async post => {
  const r = await post('plan/edit', { edit: { op: 'properties', id: 'loja.pedidos', properties: { dono: 'ana' } } });
  const edited = JSON.parse(r.join('\n') || '{}');
  const applied = await post('plan/apply', { draft: edited.draft, confirm: edited.opsHash, stream: true });
  assert.ok(beats(applied) > 0);
  assert.equal(said(applied)[0].step, 'check');
  assert.equal(said(applied).at(-1).type, 'result');
  const redone = await post('plan/outputs', {});
  assert.ok(beats(redone) > 0);
  assert.equal(said(redone).at(-1).type, 'result');
}));
