// A base of the config that is missing: created when the config asks for it, and never over anything.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBaseRegistry } from './bases.ts';
import { loadConfig } from './config.ts';
import { startServer } from './app.ts';

const example = fileURLToPath(new URL('../../../examples/telemedicina/architecture', import.meta.url));
const temp = () => mkdtempSync(join(tmpdir(), 'archlens-create-'));
const manifest = dir => JSON.parse(readFileSync(join(dir, 'archlens.json'), 'utf8'));
async function opened(bases, fn) {
  const registry = createBaseRegistry({ bases });
  await registry.ready;
  try { return await fn(registry); } finally { await registry.close(); }
}

test('cria a que não existe e a de pasta vazia, com o conector e o nome pedidos, e dá para gravar nela', async () => {
  const top = temp();
  const empty = join(top, 'vazia');
  mkdirSync(empty);
  const bases = [
    { id: 'nova', name: 'Loja nova', path: join(top, 'nova/architecture'), create: 'json' },
    { id: 'vazia', path: empty, create: 'markdown' },
  ];
  await opened(bases, registry => {
    assert.deepEqual(registry.list(), [{ id: 'nova', name: 'Loja nova', ok: true }, { id: 'vazia', name: 'vazia', ok: true }]);
  });
  assert.deepEqual([manifest(bases[0].path).name, manifest(bases[0].path).store.kind], ['Loja nova', 'json']);
  assert.deepEqual([manifest(empty).name, manifest(empty).store.kind], ['vazia', 'markdown']);
  const plan = { maxRounds: 4, timeoutMs: 60000, maxTokens: 1e6, gitUser: 'x', cloneTimeoutMs: 1000, cloneMaxMb: 1, allowFileUrls: false };
  const srv = await startServer({ config: { port: 0, bases, plan } });
  await srv.ready;
  try {
    for (const { id } of bases) {
      const post = async (path, body) => { const r = await fetch(`${srv.url}/api/bases/${id}/plan/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return [r.status, await r.json()]; };
      const [, edited] = await post('edit', { edit: { op: 'create', names: ['Loja'], type: 'application-component' } });
      assert.ok(edited.opsHash, JSON.stringify(edited));
      assert.equal((await post('apply', { draft: edited.draft, confirm: edited.opsHash }))[0], 200);
      assert.match(await (await fetch(`${srv.url}/api/bases/${id}/catalog`)).text(), /"Loja"/);
    }
  } finally { await srv.close(); }
});

test('uma pasta com qualquer arquivo não é tocada, e o erro é o de sempre', async () => {
  const dir = temp();
  writeFileSync(join(dir, 'leia.txt'), 'meu');
  await opened([{ id: 'a', path: dir, create: 'json' }], r => assert.match(r.list()[0].error, /^E_STORE_/));
  assert.deepEqual(readdirSync(dir), ['leia.txt']);
});

test('uma base que já existe fica como está', async () => {
  const dir = join(temp(), 'architecture');
  cpSync(example, dir, { recursive: true });
  const times = () => readdirSync(dir, { recursive: true }).sort().map(f => [f, statSync(join(dir, f), { bigint: true }).mtimeNs]);
  const before = times();
  await opened([{ id: 'a', name: 'Outro nome', path: dir, create: 'markdown' }], r => assert.equal(r.list()[0].ok, true));
  assert.deepEqual(times(), before);
});

test('sem create, nada é criado', async () => {
  const dir = join(temp(), 'architecture');
  await opened([{ id: 'a', path: dir }], r => assert.match(r.list()[0].error, /E_STORE_NOT_FOUND/));
  assert.equal(existsSync(dir), false);
});

test('a que não dá para criar fica com erro, dito no log, e as outras abrem', async t => {
  const warned = [];
  t.mock.method(console, 'error', (...a) => { warned.push(a); });
  const top = temp();
  writeFileSync(join(top, 'arquivo'), ''); // no folder can be made inside a file, whoever runs the test
  await opened([{ id: 'a', path: join(top, 'arquivo/architecture'), create: 'json' }, { id: 'b', path: example }], r => {
    assert.deepEqual(r.list().map(b => b.ok), [false, true]);
  });
  assert.equal(warned.length, 2);
  assert.match(warned[0][0], /não consegui criar a base "a"/);
  assert.match(warned[1][0], /a base "a" não abriu/);
});

test('sem permissão na pasta, o mesmo', { skip: process.getuid?.() === 0 && 'o root escreve em qualquer pasta' }, async t => {
  t.mock.method(console, 'error', () => {});
  const top = temp();
  chmodSync(top, 0o500);
  await opened([{ id: 'a', path: join(top, 'architecture'), create: 'json' }], r => assert.equal(r.list()[0].ok, false));
  chmodSync(top, 0o700);
});

test('create só aceita json e markdown', () => {
  const file = join(temp(), 'gui.json');
  const read = create => { writeFileSync(file, JSON.stringify({ bases: [{ id: 'a', path: 'x', create }] })); return loadConfig({ file }).bases[0].create; };
  assert.deepEqual([read('json'), read('markdown')], ['json', 'markdown']);
  for (const v of ['gbrain', true, '', null, { kind: 'json' }]) assert.throws(() => read(v), e => e.code === 'E_GUI_CONFIG' && /create/.test(e.message));
});
