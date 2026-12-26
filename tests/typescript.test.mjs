// The core is TypeScript run by Node; `npm run typecheck` checks all of it. The lint refuses `any` without a reason (biome.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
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

test('o núcleo só importa node:, caminhos relativos e playwright-core (e, só como tipo, elkjs)', () => {
  for (const f of CORE) {
    // "import type" some ao rodar: o elkjs é de desenvolvimento, e o que roda é o de vendor/
    const found = [...text(f).replace(/^import type [^'\n]* from 'elkjs';$/gm, '').matchAll(/^(?:import|export|\})[^'\n]* from '([^']+)'|^import '([^']+)'|\bimport\('([^']+)'\)/gm)];
    for (const spec of found.map(m => m[1] ?? m[2] ?? m[3])) {
      assert.match(spec, /^(node:|\.{1,2}\/|playwright-core$)/, f);
    }
  }
});
