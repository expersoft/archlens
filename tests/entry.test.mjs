// scripts/archlens.mjs: checks the Node version, turns the compile cache on and only then loads the CLI (scripts/cli.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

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
