// The public boundary of the core: the GUI imports scripts/lib/index.ts and nothing else of scripts/.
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
  MANIFEST openStore resolveBase readJson contentVersion subgraphOf docsUnsupported
  normalizeModel c4KindOf ELEMENT_TYPES C4_LABELS LAYER_LABELS supportDirection similarity
  query filterByStatus resolveView nestingSpec visualParents groupOf emptyViewMessage whereEmptyNote viewAnswer
  formatViewAnswer suggestViews explainEdge
  layoutView renderHtml viewData CLIENT_SCRIPT_HASH buildView drawSummary drawWhole resolveFilled sizeAlerts
  viewAlertInfo fitsView isHeavy summarizeView tooLargeNote buildDiagrams
  plan preview show answersOf isFinal applyAndDocument writeNotes openQuestions relationshipIds resolutionKind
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
  for (const f of readdirSync(server, { recursive: true }).filter(x => x.endsWith('.mjs') && !x.endsWith('.test.mjs') && x !== 'test-bases.mjs')) {
    const text = readFileSync(join(server, f), 'utf8');
    // what the lint does not see: require, new URL, a template literal
    assert.doesNotMatch(text, /scripts\/lib\/(?!index\.ts')/, f);
    for (const m of text.matchAll(/import \{([^}]+)\} from '(?:\.\.\/)+scripts\/lib\/index\.ts'/g))
      for (const n of m[1].split(',')) if (n.trim()) used.add(n.trim().split(/\s+/)[0]);
  }
  assert.deepEqual([...used].sort(), NAMES);
});

test('todo worker da GUI nasce com os caches do núcleo', () => {
  const server = join(ROOT, 'apps/gui/server');
  let found = 0;
  for (const f of readdirSync(server, { recursive: true }).filter(x => x.endsWith('.mjs') && !x.endsWith('.test.mjs'))) {
    for (const line of readFileSync(join(server, f), 'utf8').split('\n').filter(l => l.includes('new Worker('))) {
      found++;
      assert.match(line, /execArgv: CORE_WORKER_ARGV/, f);
    }
  }
  assert.ok(found >= 4);
});

test('import profundo do núcleo reprova o lint da GUI', () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-lint-'));
  copyFileSync(join(ROOT, 'biome.json'), join(dir, 'biome.json'));
  const deep = "'../../../scripts/lib/model.ts'";
  const files = {
    'apps/gui/server/estatico.mjs': `import { a } from ${deep};\na();\n`,
    'apps/gui/server/dinamico.mjs': `await import(${deep});\n`,
    'apps/gui/server/reexporta.mjs': `export { a } from ${deep};\n`,
    'apps/gui/server/script.mjs': "import { a } from '../../../scripts/gen-ask.mjs';\na();\n",
    'apps/gui/server/outro-index.mjs': "import { a } from '../../../scripts/lib/store/index.ts';\na();\n",
    'apps/gui/web/src/front.ts': "import { a } from '../../../../scripts/lib/model.ts';\na();\n",
    'apps/gui/server/fronteira.mjs': "import { a } from '../../../scripts/lib/index.ts';\na();\n",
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
