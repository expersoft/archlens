// The public boundary of the core: the server of the GUI imports scripts/lib/index.ts, its screen only types from scripts/lib/browser.ts, and nothing else of scripts/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

// Adding a name here is a decision: the boundary is what the core promises to its consumers.
const NAMES = `
  MANIFEST openStore resolveBase initBase backupsIn backupSnapshot renewBackup sourceParts filesOutsideBase writeWhole readJson docsUnsupported storeError contentVersion manifestOf relationshipsById prepareWrite storedSnapshot sortParentsFirst
  normalizeModel c4KindOf ELEMENT_TYPES C4_LABELS LAYER_LABELS RELATIONSHIP_TYPES canonicalRelationship checkRelationship supportDirection similarity aliasKey findCandidates describe inferKind ICONS
  queryOn filterByStatus resolveView nestingSpec visualParents groupOf emptyViewMessage whereEmptyNote viewAnswer
  formatViewAnswer suggestViews explainEdge
  layoutView renderHtml hostData CLIENT_SCRIPT_HASH buildView drawSummary drawWhole resolveFilled sizeAlerts
  viewAlertInfo fitsView isHeavy summarizeView tooLargeNote buildDiagrams
  isUnreachable probeStore unreachableError baseVersions planOn previewOn showOn answersOf isFinal objectVersionsOf authorName applyAndDocument refreshDocument writeNotes behindAfter keptOutputs savedFiles openQuestions relationshipIds resolutionKind
  validResolution describeItem annotateView previewSummary
  scanDir normalizeRepoUrl summarize formatSummary toDelta
  checkDocText lineDiff plainWikilinks
  CORE_WORKER_ARGV
`.trim().split(/\s+/).sort();

test('a fronteira exporta exatamente o que a GUI usa', async () => {
  const boundary = await import('../scripts/lib/index.ts');
  assert.deepEqual(Object.keys(boundary).sort(), NAMES);
  for (const n of NAMES) assert.notEqual(boundary[n], undefined, n);
});

test('todo nome da fronteira é usado pelo código de produção da GUI, que não cita outro módulo do núcleo', () => {
  const server = join(ROOT, 'apps/gui/server');
  const used = new Set();
  for (const f of readdirSync(server, { recursive: true }).filter(x => x.endsWith('.ts') && !x.startsWith('test-'))) {
    const text = readFileSync(join(server, f), 'utf8');
    // what the lint does not see: require, new URL, a template literal
    assert.doesNotMatch(text, /scripts\/lib\/(?!index\.ts')/, f);
    for (const m of text.matchAll(/import \{([^}]+)\} from '(?:\.\.\/)+scripts\/lib\/index\.ts'/g))
      for (const n of m[1].split(',')) if (n.trim()) used.add(n.trim().split(/\s+/)[0]);
  }
  assert.deepEqual([...used].sort(), NAMES);
});

test('browser.ts, a entrada da tela, só tem tipos, e nada do que ela alcança depende do Node', async () => {
  const seen = new Set();
  const reach = f => {
    if (seen.has(f)) return;
    seen.add(f);
    const code = readFileSync(join(ROOT, 'scripts/lib', f), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
    for (const [, from] of code.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
      assert.match(from, /^\./, `${f} importa ${from}`);
      reach(join(dirname(f), from));
    }
    for (const line of code.split('\n').filter(l => /^(import|export)\b/.test(l))) assert.match(line, /^(import type|export type|export interface) /, f);
  };
  reach('browser.ts');
  assert.ok(seen.size > 1);
  assert.deepEqual(Object.keys(await import('../scripts/lib/browser.ts')), []);
});

test('a tela só cita browser.ts do núcleo', () => {
  const screen = join(ROOT, 'apps/gui/web/src');
  const cited = readdirSync(screen, { recursive: true }).filter(f => /(?<!\.test)\.tsx?$/.test(f)).flatMap(f => [...readFileSync(join(screen, f), 'utf8').matchAll(/^(.*)['"`][./]*scripts\/lib\/([\w./-]+)/gm)].map(m => [f, m[1], m[2]]));
  assert.ok(cited.length > 0);
  for (const [f, before, module] of cited) { assert.equal(module, 'browser.ts', f); assert.match(before, /^(import|export) type /, f); }
});

test('todo worker da GUI nasce com os caches do núcleo', () => {
  const server = join(ROOT, 'apps/gui/server');
  let found = 0;
  for (const f of readdirSync(server, { recursive: true }).filter(x => x.endsWith('.ts'))) {
    for (const line of readFileSync(join(server, f), 'utf8').split('\n').filter(l => l.includes('new Worker('))) {
      found++;
      assert.match(line, /execArgv: CORE_WORKER_ARGV/, f);
    }
  }
  assert.ok(found >= 3);
});

test('import profundo do núcleo reprova o lint da GUI', () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-lint-'));
  copyFileSync(join(ROOT, 'biome.json'), join(dir, 'biome.json'));
  const deep = "'../../../scripts/lib/model.ts'";
  const files = {
    'apps/gui/server/estatico.ts': `import { a } from ${deep};\na();\n`,
    'apps/gui/server/dinamico.ts': `await import(${deep});\n`,
    'apps/gui/server/reexporta.ts': `export { a } from ${deep};\n`,
    'apps/gui/server/script.ts': "import { a } from '../../../scripts/gen-ask.mjs';\na();\n",
    'apps/gui/server/outro-index.ts': "import { a } from '../../../scripts/lib/store/index.ts';\na();\n",
    'apps/gui/web/src/front.ts': "import { a } from '../../../../scripts/lib/model.ts';\na();\n",
    'apps/gui/web/src/ponte.ts': "import type { HostMessage } from '../../../../scripts/lib/browser.ts';\nexport type A = HostMessage;\n",
    'apps/gui/server/fronteira.ts': "import { a } from '../../../scripts/lib/index.ts';\na();\n",
    'apps/gui/server/x.test.mjs': `import { a } from ${deep};\na();\n`,
  };
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), text);
  }
  const biome = join(ROOT, 'node_modules/@biomejs/biome/bin/biome');
  const r = spawnSync(process.execPath, [biome, 'lint', '--vcs-enabled=false', '--reporter=json', '.'], { cwd: dir, encoding: 'utf8' });
  const text = r.stdout + r.stderr;
  assert.equal(r.status, 1, text);
  const accused = new Set(JSON.parse(r.stdout).diagnostics.filter(d => d.category === 'lint/style/noRestrictedImports')
    .map(d => String(d.location.path?.file ?? d.location.path).replace(/^\.\//, '')));
  assert.deepEqual([...accused].sort(), Object.keys(files).slice(0, 6).sort());
});

test('carregar a fronteira não carrega o ELK: quem não desenha não paga por ele', () => {
  const code = `
    import { createRequire } from 'node:module';
    const { layoutView } = await import(${JSON.stringify(new URL('../scripts/lib/index.ts', import.meta.url).href)});
    const loaded = () => Object.keys(createRequire(import.meta.url).cache).some(f => f.endsWith('elk.bundled.js'));
    console.log(typeof layoutView, loaded());`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(r.stdout, 'function false\n', r.stderr);
});
