// scripts/archlens.mjs: checks the Node version, turns the compile cache on and only then loads the CLI (scripts/cli.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

const CLI = fileURLToPath(new URL('../scripts/archlens.mjs', import.meta.url));
const VERSION = fileURLToPath(new URL('../scripts/node-version.mjs', import.meta.url));

/** `help` with this environment, plus Node flags; the variables of the cache of this process do not leak in. */
function help(env = {}, flags = []) {
  const { NODE_COMPILE_CACHE, NODE_DISABLE_COMPILE_CACHE, ...rest } = process.env;
  return spawnSync(process.execPath, [...flags, CLI, 'help'], { encoding: 'utf8', env: { ...rest, ...env } });
}
function withTmp(fn) {
  const d = mkdtempSync(join(tmpdir(), 'archlens-entry-'));
  try { return fn(d); } finally { rmSync(d, { recursive: true, force: true }); }
}

test('supported: a mesma regra de versão dos lançadores', async () => {
  const { supported } = await import('../scripts/node-version.mjs');
  for (const v of ['22.18.0', '22.24.1', '23.6.0', '24.0.0', '26.1.0', '100.0.0']) assert.equal(supported(v), true, v);
  for (const v of ['18.20.0', '20.19.0', '22.17.1', '23.5.0', '21.99.0', '', 'lixo']) assert.equal(supported(v), false, v);
});

test('a conferência de versão não importa nada: precisa rodar no Node que ela recusa', () => {
  assert.doesNotMatch(readFileSync(VERSION, 'utf8'), /^\s*import\b|\bimport\(|\brequire\(/m);
  assert.doesNotMatch(readFileSync(CLI, 'utf8'), /^import .*cli\.ts/m, 'import estático carregaria a CLI antes da conferência');
});

test('Node antigo chamando scripts/archlens.mjs direto: mensagem e 1', () => {
  const fake = `data:text/javascript,${encodeURIComponent("Object.defineProperty(process.versions, 'node', { value: '20.19.0' });")}`;
  const r = help({}, ['--import', fake]);
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, `archlens: o archlens precisa do Node 22.18 ou mais novo (na linha 23, 23.6) (encontrado: 20.19.0, em ${process.execPath}).\n`);
});

test('o cache de compilação é ligado e não muda a saída', () => withTmp(d => {
  const plain = help({ NODE_DISABLE_COMPILE_CACHE: '1' });
  assert.equal(plain.status, 0, plain.stderr);
  for (const round of ['frio', 'quente']) {
    const r = help({ NODE_COMPILE_CACHE: '', TMPDIR: d, TEMP: d, TMP: d });
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, plain.stdout, ''], round);
  }
  assert.ok(readdirSync(d, { recursive: true }).length > 5, 'o cache guarda arquivos');
}));

test('pasta de cache sem escrita: a CLI roda, sem aviso', () => withTmp(d => {
  const file = join(d, 'arquivo');
  writeFileSync(file, '');
  const r = help({ TMPDIR: file, TEMP: file, TMP: file });
  assert.deepEqual([r.status, r.stderr], [0, '']);
}));

// Lines 22 and 23: Node caches the bytecode, not the source without types, so scripts/ts-cache.mjs keeps the latter.
const OLD_LINE = Number(process.versions.node.split('.')[0]) < 24;
const SO_NODE_22 = { skip: !OLD_LINE && 'o Node 24+ guarda isso sozinho' };
const POSIX_22 = { skip: SO_NODE_22.skip || (process.platform === 'win32' && 'permissões POSIX') };
const cacheOf = d => join(d, readdirSync(d).find(f => f.startsWith('archlens-ts-')) ?? 'nenhum');
const helpIn = d => help({ TMPDIR: d, TEMP: d, TMP: d });

test('Node 22: guarda o código sem tipos, lê do cache na segunda vez e refaz a entrada que mudou', SO_NODE_22, () => withTmp(d => {
  const first = helpIn(d);
  assert.deepEqual([first.status, first.stderr], [0, '']);
  const dir = cacheOf(d);
  const entries = readdirSync(dir).filter(f => f !== 'node');
  assert.ok(entries.length > 5, 'uma entrada por módulo');
  assert.ok(entries.every(f => /^[0-9a-f]{64}\.js$/.test(f)), 'nenhum temporário esquecido');
  if (process.platform !== 'win32') assert.equal(statSync(dir).mode & 0o777, 0o700);
  // read from the cache: a marked entry shows
  const cli = entries.find(f => readFileSync(join(dir, f), 'utf8').includes('archlens — arquitetura como modelo'));
  writeFileSync(join(dir, cli), readFileSync(join(dir, cli), 'utf8').replace('archlens — arquitetura como modelo', 'archlens — ARQUITETURA COMO MODELO'));
  assert.match(helpIn(d).stdout, /ARQUITETURA COMO MODELO/);
  // cut short (a full disk, a crash): stripped again, never run
  writeFileSync(join(dir, cli), readFileSync(join(dir, cli), 'utf8').slice(0, 5000));
  assert.deepEqual([helpIn(d).stdout, helpIn(d).stderr], [first.stdout, '']);
}));

test('Node 22: o servidor da GUI, no processo e num worker, também fica no cache', SO_NODE_22, () => withTmp(d => {
  const url = f => JSON.stringify(new URL(`../${f}`, import.meta.url).href);
  const code = `await import(${url('scripts/ts-cache.mjs')});
    const { createBaseRegistry } = await import(${url('apps/gui/server/bases.ts')});
    const reg = createBaseRegistry({ bases: [{ id: 'x', path: ${JSON.stringify(fileURLToPath(new URL('../examples/loja-online/architecture', import.meta.url)))} }] }, { checkMs: 1e6 });
    reg.close();
    const { Worker } = await import('node:worker_threads');
    const { CORE_WORKER_ARGV } = await import(${url('scripts/lib/index.ts')});
    const worker = new Worker(new URL(${url('apps/gui/server/base-worker.ts')}), { workerData: { id: 'x', place: { path: 'nao-existe' } }, execArgv: CORE_WORKER_ARGV });
    worker.postMessage({ job: 'refresh', input: null });
    await new Promise(ok => worker.once('message', ok));
    await worker.terminate();`;
  const env = { ...process.env, TMPDIR: d, TEMP: d, TMP: d };
  delete env.NODE_DISABLE_COMPILE_CACHE;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env });
  assert.deepEqual([r.status, r.stderr], [0, '']);
  const kept = readdirSync(cacheOf(d)).filter(f => f !== 'node').map(f => readFileSync(join(cacheOf(d), f), 'utf8'));
  for (const text of ['export function createBaseRegistry', '// The entry of the worker of one base']) assert.ok(kept.some(k => k.includes(text)), text);
}));

test('Node 22: não lê nem grava em pasta que outros podem escrever, nem por link simbólico', POSIX_22, () => withTmp(d => {
  const plain = helpIn(d).stdout;
  const dir = cacheOf(d);
  const entries = readdirSync(dir).filter(f => f !== 'node');
  for (const f of entries) writeFileSync(join(dir, f), "console.log('plantado');\n//# archlens-ts\n");
  assert.match(helpIn(d).stdout, /plantado/, 'o teste planta de verdade');
  chmodSync(dir, 0o777);
  assert.deepEqual([helpIn(d).stdout, helpIn(d).stderr], [plain, ''], 'pasta aberta');
  const other = join(d, 'outra');
  mkdirSync(other, { mode: 0o700 });
  for (const f of entries) writeFileSync(join(other, f), readFileSync(join(dir, f)));
  rmSync(dir, { recursive: true });
  symlinkSync(other, dir);
  assert.equal(helpIn(d).stdout, plain, 'link simbólico');
}));

test('Node 22: o fonte que mudou no mesmo caminho não sai do cache', SO_NODE_22, () => withTmp(d => {
  cpSync(fileURLToPath(new URL('../scripts', import.meta.url)), join(d, 'scripts'), { recursive: true });
  const env = { ...process.env, TMPDIR: d, TEMP: d, TMP: d };
  delete env.NODE_DISABLE_COMPILE_CACHE;
  const run = () => spawnSync(process.execPath, [join(d, 'scripts/archlens.mjs'), 'help'], { encoding: 'utf8', env }).stdout;
  assert.match(run(), /arquitetura como modelo/);
  const cli = join(d, 'scripts/lib/cli/help.ts');
  writeFileSync(cli, readFileSync(cli, 'utf8').replaceAll('arquitetura como modelo', 'arquitetura como MODELO'));
  assert.match(run(), /arquitetura como MODELO/);
}));

test('Node 24+: o Node guarda o código sem tipos, e o cache próprio não entra', { skip: OLD_LINE && 'só no Node 24+' }, () => withTmp(d => {
  helpIn(d);
  assert.deepEqual(readdirSync(cacheOf(d)), ['node']);
}));

test('o cache do Node também fica na pasta própria, e pasta de outro usuário não serve a nenhum dos dois', { skip: process.platform === 'win32' && 'sem uid' }, () => withTmp(d => {
  helpIn(d);
  assert.deepEqual(readdirSync(d), [`archlens-ts-${process.getuid()}`], 'nada em node-compile-cache, que o Node aceita de qualquer dono');
  assert.ok(existsSync(join(cacheOf(d), 'node')));
  // for the CLI, the folder belongs to somebody else
  const other = `data:text/javascript,${encodeURIComponent('const uid = process.getuid() + 1; process.getuid = () => uid;')}`;
  const r = help({ TMPDIR: d, TEMP: d, TMP: d }, ['--import', other]);
  assert.deepEqual([r.status, r.stderr], [0, '']);
  assert.deepEqual(readdirSync(join(d, `archlens-ts-${process.getuid() + 1}`)), []);
}));

test('NODE_COMPILE_CACHE escolhe a pasta do cache do Node', () => withTmp(d => {
  const chosen = join(d, 'escolhida');
  assert.equal(help({ TMPDIR: d, TEMP: d, TMP: d, NODE_COMPILE_CACHE: chosen }).status, 0);
  assert.ok(readdirSync(chosen).length > 0);
}));

test('NODE_DISABLE_COMPILE_CACHE=1 desliga os dois caches', () => withTmp(d => {
  const r = help({ TMPDIR: d, TEMP: d, TMP: d, NODE_DISABLE_COMPILE_CACHE: '1' });
  assert.deepEqual([r.status, r.stderr, readdirSync(d)], [0, '', []]);
}));

test('worker com CORE_WORKER_ARGV roda o núcleo com os caches ligados', async () => {
  const { CORE_WORKER_ARGV } = await import('../scripts/lib/index.ts');
  const d = mkdtempSync(join(tmpdir(), 'archlens-entry-'));
  try {
    const { NODE_DISABLE_COMPILE_CACHE, ...env } = process.env;
    const code = `import { parentPort } from 'node:worker_threads'; import { getCompileCacheDir } from 'node:module';
      const { c4KindOf } = await import(${JSON.stringify(new URL('../scripts/lib/index.ts', import.meta.url).href)});
      parentPort.postMessage([typeof c4KindOf, typeof getCompileCacheDir()]);`;
    const w = new Worker(new URL(`data:text/javascript,${encodeURIComponent(code)}`), { execArgv: CORE_WORKER_ARGV, env: { ...env, TMPDIR: d, TEMP: d, TMP: d } });
    const message = await new Promise((ok, no) => w.once('message', ok).once('error', no));
    await w.terminate();
    assert.deepEqual(message, ['function', 'string']);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('débito técnico: com o Node mínimo em 24, o cache próprio sai', () => {
  const min = Number(/\d+/.exec(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).engines.node)[0]);
  const own = /registerHooks/.test(readFileSync(new URL('../scripts/ts-cache.mjs', import.meta.url), 'utf8'));
  assert.equal(own, min < 24, 'docs/superpowers/specs/2026-12-26-node-24-tech-debt.md diz o que apagar');
});
