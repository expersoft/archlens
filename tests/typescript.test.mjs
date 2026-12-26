// The core is TypeScript run by Node; `npm run typecheck` checks it. Files still without types are listed, and the list only shrinks.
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

test('a lista de arquivos sem tipos é a real', () => {
  const unchecked = CORE.filter(f => /^(#!.*\r?\n)?\/\/ @ts-nocheck\r?\n/.test(text(f)));
  assert.deepEqual(unchecked, JSON.parse(text('tests/fixtures/sem-tipos.json')),
    'tests/fixtures/sem-tipos.json só diminui: arquivo novo nasce com tipos, e quem ganhou tipos sai da lista');
  const hidden = CORE.filter(f => !unchecked.includes(f) && /@ts-nocheck/.test(text(f)));
  assert.deepEqual(hidden, [], 'o @ts-nocheck fica na primeira linha, onde a lista o vê');
});

test('o núcleo só importa node:, caminhos relativos e playwright-core', () => {
  for (const f of CORE) {
    const found = [...text(f).matchAll(/^(?:import|export|\})[^'\n]* from '([^']+)'|^import '([^']+)'|\bimport\('([^']+)'\)/gm)];
    for (const spec of found.map(m => m[1] ?? m[2] ?? m[3])) {
      assert.match(spec, /^(node:|\.{1,2}\/|playwright-core$)/, f);
    }
  }
});
