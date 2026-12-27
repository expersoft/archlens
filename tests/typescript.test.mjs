// The core is TypeScript run by Node; `npm run typecheck` checks all of it. The lint refuses `any` without a reason (biome.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const inLib = readdirSync(join(ROOT, 'scripts/lib'), { recursive: true }).map(f => `scripts/lib/${f.split(sep).join('/')}`);
const CORE = ['scripts/cli.ts', ...inLib.filter(f => f.endsWith('.ts'))].sort();
const text = f => readFileSync(join(ROOT, f), 'utf8');

test('não há .mjs em scripts/lib', () => {
  const old = inLib.filter(f => f.endsWith('.mjs'));
  assert.deepEqual(old, [], `o núcleo é TypeScript (um forward-merge da 0.x traz .mjs novo): ${old.map(f => `git mv ${f} ${f.replace(/\.mjs$/, '.ts')}`).join('; ')}`);
});

test('em scripts/lib só há .ts, e nenhum erro de tipo é calado, na linha nem no arquivo', () => {
  const files = readdirSync(join(ROOT, 'scripts/lib'), { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => e.name);
  assert.deepEqual(files.filter(f => !/(?<!\.d)\.ts$/.test(f)), [], 'o tsc não verifica outra extensão, nem .d.ts (skipLibCheck)');
  const beside = readdirSync(join(ROOT, 'scripts')).filter(f => f.endsWith('.ts'));
  assert.deepEqual(beside, ['cli.ts'], 'módulo novo do núcleo vai em scripts/lib, onde o lint e estes testes o veem');
  assert.deepEqual(CORE.filter(f => /biome-ignore-all/.test(text(f))), [], 'cada exceção do lint leva o seu motivo, na sua linha');
  assert.deepEqual(CORE.filter(f => /@ts-(ignore|expect-error|nocheck)/i.test(text(f))), [], 'corrija o tipo: o núcleo é todo verificado');
});

// The server of the GUI gets its types file by file; the list of those still without them only shrinks (plan 3 of P02).
const SERVER = readdirSync(join(ROOT, 'apps/gui/server'), { recursive: true, withFileTypes: true }).filter(f => f.isFile())
  .map(f => relative(ROOT, join(f.parentPath, f.name)).split(sep).join('/'));
const SERVER_UNTYPED = 20;

test('no servidor da GUI, todo código que não é teste é .ts', () => {
  const old = SERVER.filter(f => !/\.(ts|test\.mjs|md)$/.test(f));
  assert.deepEqual(old, [], `o servidor é TypeScript (um forward-merge da 0.x traz .mjs novo): ${old.map(f => `git mv ${f} ${f.replace(/\.mjs$/, '.ts')}`).join('; ')}`);
});

test('no servidor da GUI, a lista de arquivos sem tipos é a real', () => {
  const files = SERVER.filter(f => f.endsWith('.ts')).sort();
  const unchecked = files.filter(f => /^(#!.*\r?\n)?\/\/ @ts-nocheck\r?\n/.test(text(f)));
  assert.deepEqual(unchecked, JSON.parse(text('tests/fixtures/servidor-sem-tipos.json')),
    'servidor-sem-tipos.json só diminui: arquivo novo nasce com tipos, e quem ganhou tipos sai da lista');
  assert.equal(unchecked.length, SERVER_UNTYPED, 'baixe SERVER_UNTYPED quando um ganhar tipos, nunca suba');
  assert.deepEqual(files.filter(f => !unchecked.includes(f) && /@ts-nocheck/i.test(text(f))), [], 'o @ts-nocheck fica na primeira linha, onde a lista o vê');
  assert.deepEqual(files.filter(f => /@ts-(ignore|expect-error)|biome-ignore-all/i.test(text(f))), []);
  assert.deepEqual(files.filter(f => f.endsWith('.d.ts')), [], 'o tsc não verifica .d.ts (skipLibCheck)');
  const lenient = JSON.parse(text('biome.json')).overrides.filter(o => o.linter.rules.suspicious?.noImplicitAnyLet).flatMap(o => o.includes);
  assert.deepEqual(lenient.filter(f => !unchecked.includes(f)), [], 'quem ganhou tipos sai também da exceção de noImplicitAnyLet no biome.json');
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
