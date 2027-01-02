// The core and the server of the GUI are TypeScript run by Node; `npm run typecheck` checks all of it. The lint refuses `any` without a reason (biome.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const inLib = readdirSync(join(ROOT, 'scripts/lib'), { recursive: true }).map(f => `scripts/lib/${f.split(sep).join('/')}`);
const CORE = ['scripts/cli.ts', ...inLib.filter(f => f.endsWith('.ts'))].sort();
/** What to do with a .mjs that a forward-merge of the 0.x brought. */
function oldModule(f) {
  const ts = f.replace(/\.mjs$/, '.ts');
  return existsSync(join(ROOT, ts)) ? `refaça a correção no arquivo que a tabela do CONTRIBUTING.md indica e rode git rm ${f}` : `git mv ${f} ${ts}`;
}
const text = f => readFileSync(join(ROOT, f), 'utf8');

test('o .mjs que um forward-merge traz: renomeado, ou refeito onde a v1 já dividiu o arquivo', () => {
  assert.equal(oldModule('scripts/lib/novo.mjs'), 'git mv scripts/lib/novo.mjs scripts/lib/novo.ts');
  assert.match(oldModule('scripts/lib/render.mjs'), /CONTRIBUTING\.md.*git rm scripts\/lib\/render\.mjs/);
  assert.doesNotMatch(oldModule('scripts/lib/render.mjs'), /git mv/, 'passaria por cima da entrada de hoje');
});

test('não há .mjs em scripts/lib', () => {
  const old = inLib.filter(f => f.endsWith('.mjs'));
  assert.deepEqual(old, [], `o núcleo é TypeScript (um forward-merge da 0.x traz .mjs novo): ${old.map(oldModule).join('; ')}`);
});

// The server of the GUI, except its tests (.mjs), the prompts (.md) and the schema of the database (.sql).
const SERVER = readdirSync(join(ROOT, 'apps/gui/server'), { recursive: true, withFileTypes: true }).filter(f => f.isFile())
  .map(f => relative(ROOT, join(f.parentPath, f.name)).split(sep).join('/')).filter(f => !/\.(test\.mjs|md|sql)$/.test(f)).sort();

test('no servidor da GUI, todo código que não é teste é .ts', () => {
  const old = SERVER.filter(f => !f.endsWith('.ts'));
  assert.deepEqual(old, [], `o servidor é TypeScript (um forward-merge da 0.x traz .mjs novo): ${old.map(oldModule).join('; ')}`);
});

// what is not code: the tsconfig of the client of the diagram, and its font
const NOT_CODE = ['OFL.txt', 'atkinson-hyperlegible-next-latin-400-normal.woff2', 'atkinson-hyperlegible-next-latin-700-normal.woff2', 'tsconfig.json'];
test('em scripts/lib só há .ts (e o tsconfig e a fonte do diagrama)', () => {
  const files = readdirSync(join(ROOT, 'scripts/lib'), { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => e.name);
  assert.deepEqual(files.filter(f => !f.endsWith('.ts')).sort(), NOT_CODE, 'o tsc não verifica outra extensão');
  const beside = readdirSync(join(ROOT, 'scripts')).filter(f => f.endsWith('.ts'));
  assert.deepEqual(beside, ['cli.ts'], 'módulo novo do núcleo vai em scripts/lib, onde o lint e estes testes o veem');
});

test('no núcleo e no servidor da GUI, nenhum erro de tipo é calado, na linha nem no arquivo', () => {
  const checked = [...CORE, ...SERVER];
  assert.deepEqual(checked.filter(f => f.endsWith('.d.ts')), [], 'o tsc não verifica .d.ts (skipLibCheck)');
  assert.deepEqual(checked.filter(f => /biome-ignore-all/.test(text(f))), [], 'cada exceção do lint leva o seu motivo, na sua linha');
  assert.deepEqual(checked.filter(f => /@ts-(ignore|expect-error|nocheck)/i.test(text(f))), [], 'corrija o tipo: todo arquivo é verificado');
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
