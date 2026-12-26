// The core is TypeScript run by Node; `npm run typecheck` checks it. Files still without types are listed, and the list only shrinks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const inLib = readdirSync(join(ROOT, 'scripts/lib'), { recursive: true }).map(f => `scripts/lib/${f.split(sep).join('/')}`);
const CORE = ['scripts/cli.ts', ...inLib.filter(f => f.endsWith('.ts'))].sort();
const UNTYPED_MAX = 1;
const text = f => readFileSync(join(ROOT, f), 'utf8');

test('não há .mjs em scripts/lib', () => {
  const old = inLib.filter(f => f.endsWith('.mjs'));
  assert.deepEqual(old, [], `o núcleo é TypeScript (um forward-merge da 0.x traz .mjs novo): ${old.map(f => `git mv ${f} ${f.replace(/\.mjs$/, '.ts')}`).join('; ')}`);
});

test('em scripts/lib só há .ts, e nenhum erro de tipo é calado linha a linha', () => {
  const files = readdirSync(join(ROOT, 'scripts/lib'), { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => e.name);
  assert.deepEqual(files.filter(f => !/\.ts$/.test(f)), [], 'o tsc não verifica outra extensão');
  assert.deepEqual(CORE.filter(f => /@ts-(ignore|expect-error)/.test(text(f))), []);
});

test('a lista de arquivos sem tipos é a real', () => {
  const unchecked = CORE.filter(f => /^(#!.*\r?\n)?\/\/ @ts-nocheck\r?\n/.test(text(f)));
  assert.deepEqual(unchecked, JSON.parse(text('tests/fixtures/sem-tipos.json')),
    'tests/fixtures/sem-tipos.json só diminui: arquivo novo nasce com tipos, e quem ganhou tipos sai da lista');
  assert.ok(unchecked.length <= UNTYPED_MAX, `eram ${UNTYPED_MAX} arquivos sem tipos: baixe o teto quando um ganhar tipos, nunca suba`);
  const hidden = CORE.filter(f => !unchecked.includes(f) && /@ts-nocheck/.test(text(f)));
  assert.deepEqual(hidden, [], 'o @ts-nocheck fica na primeira linha, onde a lista o vê');
});

test('nos arquivos com tipos, any só com motivo escrito', () => {
  const unchecked = JSON.parse(text('tests/fixtures/sem-tipos.json'));
  const biome = join(ROOT, 'node_modules/@biomejs/biome/bin/biome');
  const args = ['lint', '--only=suspicious/noExplicitAny', '--error-on-warnings', '--colors=off', ...CORE.filter(f => !unchecked.includes(f))];
  assert.doesNotThrow(() => execFileSync(process.execPath, [biome, ...args], { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' }),
    'troque o any por um tipo, ou justifique: // biome-ignore lint/suspicious/noExplicitAny: <motivo>');
});

test('o núcleo só importa node:, caminhos relativos e playwright-core (e, só como tipo, elkjs)', () => {
  for (const f of CORE) {
    // "import type" some ao rodar: o elkjs é de desenvolvimento, e o que roda é o de vendor/
    const found = [...text(f).replace(/^import type [^'\n]* from 'elkjs';$/gm, '').matchAll(/^(?:import|export|\})[^'\n]* from '([^']+)'|^import '([^']+)'|\bimport\('([^']+)'\)/gm)];
    for (const spec of found.map(m => m[1] ?? m[2] ?? m[3])) {
      assert.match(spec, /^(node:|\.{1,2}\/|playwright-core$)/, f);
    }
  }
});
