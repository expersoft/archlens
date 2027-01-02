import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, spawnSync as sp } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, chmodSync, renameSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { saveFolder, loadFolder } from '../scripts/lib/store/folder.ts';
import { hashRaw } from '../scripts/lib/merge.ts';
import { contentVersion } from '../scripts/lib/store/ops.ts';
import { asBase, setOutputs } from './helpers.mjs';

const CLI = fileURLToPath(new URL('../scripts/archlens.mjs', import.meta.url));
const run = (args, cwd) => spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
const shop = () => JSON.parse(readFileSync(new URL('./fixtures/shop.json', import.meta.url)));
const setup = () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  saveFolder(join(dir, 'architecture'), asBase(shop()), { notes: { notes: 'Nota à mão.' } });
  const r = run(['doc', 'architecture'], dir);
  assert.equal(r.status, 0, r.stderr);
  return dir;
};
const changelog = dir => JSON.parse(readFileSync(join(dir, 'architecture', 'changelog.json'), 'utf8'));
const model = dir => JSON.parse(readFileSync(join(dir, 'architecture', 'model.json'), 'utf8'));
/** [path, content] of every file under architecture/ (Node 18 has no recursive readdir with file types). */
const snapshot = dir => {
  const out = [];
  const walk = d => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p); else out.push([p, readFileSync(p, 'utf8')]);
    }
  };
  walk(join(dir, 'architecture'));
  return out.sort((a, b) => a[0].localeCompare(b[0]));
};
const legacyMd = raw => ['---', `name: ${raw.name}`, '---', '', '<!-- keep:notes -->', 'Nota antiga.', '<!-- /keep:notes -->', '',
  '```archlens-json', JSON.stringify(raw, null, 2), '```', ''].join('\n');

const previewDelta = { 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'r' },
  model: { elements: [{ id: 'loja.worker', type: 'c4:container', name: 'Worker', parent: 'loja' }] }, ops: [{ op: 'remove', id: 'loja.db' }] };

test('merge --plan lists pending decisions and --apply refuses until they are answered', () => {
  const dir = setup();
  setOutputs(join(dir, 'architecture'), ['document']);
  writeFileSync(join(dir, 'delta.json'), JSON.stringify({
    'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'rodada 1' }, summary: 'API migra para Kotlin',
    model: {
      elements: [
        { id: 'loja.api', type: 'c4:container', technology: 'Kotlin' },
        { id: 'loja.worker', type: 'c4:container', name: 'Worker', parent: 'loja', technology: 'Kotlin' },
      ],
      relationships: [{ from: 'loja.worker', to: 'loja.db', type: 'uses' }],
    },
  }));
  const p = run(['merge', 'ARCHITECTURE.md', 'delta.json', '--plan', 'plano.json'], dir);
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stdout, /conflito loja\.api\.technology/);
  const plan = JSON.parse(readFileSync(join(dir, 'plano.json'), 'utf8'));
  const refused = run(['merge', 'ARCHITECTURE.md', '--apply', 'plano.json'], dir);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /E_PLAN_PENDING/);
  plan.items.find(i => i.class === 'conflict').resolution = 'take';
  writeFileSync(join(dir, 'plano.json'), JSON.stringify(plan));
  const ok = run(['merge', 'ARCHITECTURE.md', '--apply', 'plano.json'], dir);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /commit sugerido/);
  const md = readFileSync(join(dir, 'ARCHITECTURE.md'), 'utf8');
  assert.equal(changelog(dir).length, 1);
  assert.match(md, /Nota à mão\./, 'notes survive the merge');
  assert.match(md, /Worker/);
  assert.match(ok.stdout, /git add architecture ARCHITECTURE\.md/);
});

test('merge creates a missing base; the same delta again changes nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  writeFileSync(join(dir, 'delta.json'), JSON.stringify({
    'archlens-delta': '1.0', name: 'Nova', source: { kind: 'manual', ref: 'kickoff' },
    model: { elements: [{ id: 'sis', type: 'c4:softwareSystem', name: 'Sistema' }, { id: 'u', type: 'c4:person', name: 'Usuário' }], relationships: [{ from: 'u', to: 'sis' }] },
  }));
  assert.equal(run(['merge', 'ARCHITECTURE.md', 'delta.json', '--plan', 'p.json'], dir).status, 0);
  assert.equal(run(['merge', 'ARCHITECTURE.md', '--apply', 'p.json'], dir).status, 0);
  assert.ok(!existsSync(join(dir, 'ARCHITECTURE.md')), 'the document comes out when asked');
  assert.equal(run(['doc', 'architecture'], dir).status, 0);
  assert.ok(existsSync(join(dir, 'architecture', 'archlens.json')));
  assert.doesNotMatch(readFileSync(join(dir, 'ARCHITECTURE.md'), 'utf8'), /archlens-json/);
  const again = run(['merge', 'ARCHITECTURE.md', 'delta.json', '--plan', 'p2.json', '--json'], dir);
  assert.deepEqual(Object.keys(JSON.parse(again.stdout).summary), ['unchanged']);
  const r = run(['merge', 'ARCHITECTURE.md', '--apply', 'p2.json'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /nada mudou/);
});

test('merge --plan --answers reuses the answers of an earlier plan (duplicate answered same)', () => {
  const dir = setup();
  writeFileSync(join(dir, 'delta.json'), JSON.stringify({
    'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'rodada 2' },
    model: {
      elements: [{ id: 'gateway-pag', type: 'c4:softwareSystem', name: 'Gateway Pagamentos', external: true }],
      relationships: [{ from: 'loja.api.checkout', to: 'gateway-pag', type: 'uses', description: 'Captura' }],
    },
  }));
  assert.equal(run(['merge', 'ARCHITECTURE.md', 'delta.json', '--plan', 'p1.json'], dir).status, 0);
  const p1 = JSON.parse(readFileSync(join(dir, 'p1.json'), 'utf8'));
  for (const it of p1.items) {
    if (it.key === 'dup:gateway-pag') it.resolution = 'same';
    else if (it.key === 'el:gateway-pag:name') it.resolution = 'keep';
  }
  writeFileSync(join(dir, 'p1.json'), JSON.stringify(p1));
  const stale = run(['merge', 'ARCHITECTURE.md', '--apply', 'p1.json'], dir);
  assert.equal(stale.status, 2);
  assert.match(stale.stderr, /E_PLAN_REPLAN[\s\S]*--answers/);
  const p = run(['merge', 'ARCHITECTURE.md', 'delta.json', '--plan', 'p2.json', '--answers', 'p1.json'], dir);
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stdout, /possível duplicata[^\n]*respondido: same/);
  assert.match(p.stdout, /conflito pagamentos-serving-loja\.api\.checkout\.description/);
  const p2 = JSON.parse(readFileSync(join(dir, 'p2.json'), 'utf8'));
  p2.items.find(i => i.key === 'rel:0:description').resolution = 'take';
  writeFileSync(join(dir, 'p2.json'), JSON.stringify(p2));
  const ok = run(['merge', 'ARCHITECTURE.md', '--apply', 'p2.json'], dir);
  assert.equal(ok.status, 0, ok.stderr);
  const raw = { model: model(dir) };
  assert.equal(raw.model.relationships.find(r => r.from === 'pagamentos' && r.to === 'loja.api.checkout').description, 'Captura');
  const bad = run(['merge', 'ARCHITECTURE.md', 'delta.json', '--plan', 'p3.json', '--answers', 'delta.json'], dir);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /E_PLAN_SCHEMA/);
});

test('a blocked plan exits with 2 and shows the errors', () => {
  const dir = setup();
  writeFileSync(join(dir, 'delta.json'), JSON.stringify({ 'archlens-delta': '1.0', model: { relationships: [{ from: 'loja.api', to: 'pagamentoz' }] } }));
  const p = run(['merge', 'ARCHITECTURE.md', 'delta.json', '--plan', 'p.json'], dir);
  assert.equal(p.status, 2);
  assert.match(p.stdout, /bloqueado[\s\S]*E_UNKNOWN_REF/);
});

test('doc regenerates ARCHITECTURE.md from the folder, with the notes; a hand edit is overwritten', () => {
  const dir = setup();
  writeFileSync(join(dir, 'ARCHITECTURE.md'), readFileSync(join(dir, 'ARCHITECTURE.md'), 'utf8') + '\nEditado à mão.\n');
  const r = run(['doc', 'ARCHITECTURE.md'], dir);
  assert.equal(r.status, 0, r.stderr);
  const md = readFileSync(join(dir, 'ARCHITECTURE.md'), 'utf8');
  assert.match(md, /Nota à mão\./);
  assert.doesNotMatch(md, /Editado à mão/);
});

test('commands that write refuse an old-format base and point to migrate; reading still works', () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  writeFileSync(join(dir, 'ARCHITECTURE.md'), legacyMd(asBase(shop())));
  for (const args of [['doc', 'ARCHITECTURE.md'], ['build', 'ARCHITECTURE.md']]) {
    const r = run(args, dir);
    assert.equal(r.status, 1, args.join(' '));
    assert.match(r.stderr, /E_STORE_LEGACY[\s\S]*archlens migrate/);
  }
  assert.equal(run(['build', 'ARCHITECTURE.md', '--out-dir', 'out'], dir).status, 1);
  assert.ok(!existsSync(join(dir, 'out')), 'a refused build creates no output directory');
  assert.equal(run(['validate', 'ARCHITECTURE.md'], dir).status, 0);
  assert.equal(run(['views', 'ARCHITECTURE.md', '--json'], dir).status, 0);
  writeFileSync(join(dir, 'd.json'), JSON.stringify(previewDelta));
  const p = run(['merge', 'ARCHITECTURE.md', 'd.json', '--plan', 'p.json'], dir);
  assert.equal(p.status, 0, p.stderr);
  const plan = JSON.parse(readFileSync(join(dir, 'p.json'), 'utf8'));
  for (const it of plan.items) if (it.resolution == null) it.resolution = 'yes';
  writeFileSync(join(dir, 'p.json'), JSON.stringify(plan));
  const a = run(['merge', 'ARCHITECTURE.md', '--apply', 'p.json'], dir);
  assert.equal(a.status, 1);
  assert.match(a.stderr, /E_STORE_LEGACY/);
  assert.ok(!existsSync(join(dir, 'architecture')));
  assert.equal(run(['render', 'ARCHITECTURE.md', '--delta', 'd.json', '--out', 'p.html'], dir).status, 0);
});

test('merge --apply refuses a non-empty architecture/ folder without manifest', () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  writeFileSync(join(dir, 'delta.json'), JSON.stringify({ 'archlens-delta': '1.0', model: { elements: [{ id: 'sis', type: 'c4:softwareSystem', name: 'S' }] } }));
  run(['merge', 'ARCHITECTURE.md', 'delta.json', '--plan', 'p.json'], dir);
  mkdirSync(join(dir, 'architecture'));
  writeFileSync(join(dir, 'architecture', 'leia-me.txt'), 'x');
  const r = run(['merge', 'ARCHITECTURE.md', '--apply', 'p.json'], dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /E_STORE_NOT_BASE/);
  assert.ok(!existsSync(join(dir, 'architecture', 'archlens.json')));
});

test('render --delta draws the preview and leaves ARCHITECTURE.md untouched', () => {
  const dir = setup();
  const before = readFileSync(join(dir, 'ARCHITECTURE.md'), 'utf8');
  const files = snapshot(dir);
  writeFileSync(join(dir, 'd.json'), JSON.stringify(previewDelta));
  const r = run(['render', 'ARCHITECTURE.md', '--delta', 'd.json', '--out', 'p.html'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /prévia de d\.json · \+1 ~0 −1 · relações \+0 ~0 −1, 1 decisão\(ões\) pendente\(s\)/);
  assert.match(readFileSync(join(dir, 'p.html'), 'utf8'), /PRÉVIA · não é a base oficial — d\.json/);
  assert.equal(readFileSync(join(dir, 'ARCHITECTURE.md'), 'utf8'), before);
  assert.deepEqual(snapshot(dir), files, 'the preview never touches architecture/');
});

test('build --delta writes <delta>-preview.html and never the knowledge base', () => {
  const dir = setup();
  const before = readFileSync(join(dir, 'ARCHITECTURE.md'), 'utf8');
  writeFileSync(join(dir, 'd.json'), JSON.stringify(previewDelta));
  const r = run(['build', 'ARCHITECTURE.md', '--delta', 'd.json'], dir);
  assert.ok([0, 3].includes(r.status), r.stderr);
  assert.ok(existsSync(join(dir, 'architecture', 'diagrams', 'd-preview.html')));
  assert.equal(readFileSync(join(dir, 'ARCHITECTURE.md'), 'utf8'), before);
});

test('render --plan uses the plan answers; --delta with --plan is refused', () => {
  const dir = setup();
  writeFileSync(join(dir, 'd.json'), JSON.stringify(previewDelta));
  assert.equal(run(['merge', 'ARCHITECTURE.md', 'd.json', '--plan', 'p.json'], dir).status, 0);
  const viaPlan = run(['render', 'ARCHITECTURE.md', '--plan', 'p.json', '--out', 'q.html'], dir);
  assert.equal(viaPlan.status, 0, viaPlan.stderr);
  const both = run(['render', 'ARCHITECTURE.md', '--delta', 'd.json', '--plan', 'p.json', '--out', 'x.html'], dir);
  assert.equal(both.status, 1);
  assert.match(both.stderr, /--delta ou --plan/);
  assert.ok(!existsSync(join(dir, 'x.html')));
});

test('in a preview, a view that does not open is skipped with a warning', () => {
  const dir = setup();
  writeFileSync(join(dir, 'd.json'), JSON.stringify(previewDelta));
  const r = run(['render', 'ARCHITECTURE.md', '--delta', 'd.json', '--view', 'ctx', '--spec', '{"key":"x","notation":"c4","level":"context","scope":"nada"}', '--out', 'p.html'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /visão "x" não abre na prévia/);
});

test('resolve --delta prints the annotated IR; a preview of a missing base shows everything as new', () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  writeFileSync(join(dir, 'd.json'), JSON.stringify({ 'archlens-delta': '1.0', model: { elements: [{ id: 'sis', type: 'c4:softwareSystem', name: 'Sistema' }, { id: 'u', type: 'c4:person', name: 'Usuário' }], relationships: [{ from: 'u', to: 'sis' }] } }));
  const r = run(['resolve', 'ARCHITECTURE.md', '--delta', 'd.json', '--spec', '{"key":"l","notation":"c4","level":"landscape"}'], dir);
  assert.equal(r.status, 0, r.stderr);
  const ir = JSON.parse(r.stdout);
  assert.deepEqual(ir.nodes.map(n => n.change).sort(), ['added', 'added']);
  assert.ok(!existsSync(join(dir, 'ARCHITECTURE.md')));
});

test('views --delta --json prints parseable JSON only', () => {
  const dir = setup();
  writeFileSync(join(dir, 'd.json'), JSON.stringify(previewDelta));
  const r = run(['views', 'ARCHITECTURE.md', '--delta', 'd.json', '--json'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(Array.isArray(JSON.parse(r.stdout).defined));
});

test('without a base argument the base is found from the cwd; with none around, a clear error', () => {
  const dir = setup();
  writeFileSync(join(dir, 'd.json'), JSON.stringify(previewDelta));
  assert.equal(run(['views', '--json'], dir).status, 0);
  const empty = mkdtempSync(join(tmpdir(), 'archlens-'));
  writeFileSync(join(empty, 'd.json'), JSON.stringify(previewDelta));
  const r = run(['build', '--delta', 'd.json'], empty);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /E_STORE_NOT_FOUND/);
});

test('build writes ARCHITECTURE.md next to the folder and the HTML in architecture/diagrams', () => {
  const dir = setup();
  const r = run(['build', 'architecture'], dir);
  assert.ok([0, 3].includes(r.status), r.stderr);
  assert.ok(existsSync(join(dir, 'architecture', 'diagrams', 'architecture.html')));
  assert.match(readFileSync(join(dir, 'ARCHITECTURE.md'), 'utf8'), /^source: architecture\/$/m);
});

test('a view the delta drops still renders in the preview, with the ghost, and is reported', () => {
  const dir = setup();
  writeFileSync(join(dir, 'd.json'), JSON.stringify({ 'archlens-delta': '1.0', ops: [{ op: 'remove', id: 'loja' }] }));
  const r = run(['render', 'ARCHITECTURE.md', '--delta', 'd.json', '--view', 'ctx', '--out', 'p.html'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /visões afetadas pelo delta \(somem ou mudam no apply\): ctx/);
  assert.match(readFileSync(join(dir, 'p.html'), 'utf8'), /class="node c4 [^"]*ch-removed[^"]*" data-node="loja"/);
  const j = run(['resolve', 'ARCHITECTURE.md', '--delta', 'd.json', '--view', 'ctx'], dir);
  assert.equal(j.status, 0, j.stderr);
  assert.equal(JSON.parse(j.stdout).nodes.find(n => n.id === 'loja').change, 'removed');
  assert.match(j.stderr, /visões afetadas pelo delta \(somem ou mudam no apply\): ctx/);
  const v = run(['views', 'ARCHITECTURE.md', '--delta', 'd.json', '--json'], dir);
  assert.ok(JSON.parse(v.stdout).defined.some(x => x.key === 'ctx'));
  assert.match(v.stderr, /visões afetadas/);
});

test('migrate turns an old .md base into a 2.0 architecture/ folder with notes and a generated .md', () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  writeFileSync(join(dir, 'ARCHITECTURE.md'), legacyMd(shop()));
  const r = run(['migrate', 'ARCHITECTURE.md'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /formato 2\.0/);
  const back = loadFolder(join(dir, 'architecture'));
  const { changelog, ...rest } = back.raw;
  // Written by apply: generated relationship ids come back explicit, the same base (Decision 3).
  assert.equal(contentVersion({ raw: rest }), contentVersion({ raw: asBase(shop()) }));
  assert.deepEqual(rest.model.elements, asBase(shop()).model.elements);
  assert.equal(back.notes.notes, 'Nota antiga.');
  assert.match(readFileSync(join(dir, 'ARCHITECTURE.md'), 'utf8'), /^---\n[\s\S]*source: architecture\//);
  const again = run(['migrate', 'ARCHITECTURE.md'], dir);
  assert.notEqual(again.status, 0);
  assert.match(again.stderr, /formato 2\.0/);
});

test('migrate converts a 1.x folder in place, keeping notes and the files that are not the base', () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  saveFolder(join(dir, 'architecture'), shop(), { notes: { notes: 'Nota.' } });
  mkdirSync(join(dir, 'architecture', 'diagrams'));
  writeFileSync(join(dir, 'architecture', 'diagrams', 'architecture.html'), '<html></html>');
  const r = run(['migrate', 'architecture'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /1 banco\(s\)/);
  assert.match(r.stdout, /planos gerados antes/);
  assert.equal(loadFolder(join(dir, 'architecture')).raw.archlens, '2.0');
  assert.equal(loadFolder(join(dir, 'architecture')).notes.notes, 'Nota.');
  assert.ok(existsSync(join(dir, 'architecture', 'diagrams', 'architecture.html')), 'diagrams/ survives');
  assert.ok(!readdirSync(dir).some(n => /\.(migrate|old)-/.test(n)), 'no temporary folder left behind');
  assert.equal(run(['validate', 'architecture'], dir).status, 0);
});

test('in-place migrate that cannot remove the old folder warns and still succeeds', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  saveFolder(join(dir, 'architecture'), shop(), { notes: { notes: 'Nota.' } });
  // A read-only folder of the user's: renaming works, removing the old copy fails (EACCES).
  const locked = join(dir, 'architecture', 'travado');
  mkdirSync(locked);
  writeFileSync(join(locked, 'x.txt'), 'x');
  chmodSync(locked, 0o555);
  try {
    const r = run(['migrate', 'architecture'], dir);
    assert.equal(r.status, 0, r.stderr);
    const old = readdirSync(dir).find(n => /^architecture\.old-/.test(n));
    assert.ok(old, 'the old folder is left');
    assert.match(r.stderr + r.stdout, new RegExp(`aviso: não consegui apagar .*${old.replace('.', '\\.')}.*remova-o à mão`));
    assert.equal(loadFolder(join(dir, 'architecture')).raw.archlens, '2.0');
  } finally {
    for (const n of readdirSync(dir)) if (existsSync(join(dir, n, 'travado'))) chmodSync(join(dir, n, 'travado'), 0o755);
  }
});

test('an old .md that already holds a 2.0 base is moved to a folder without conversion', () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  writeFileSync(join(dir, 'ARCHITECTURE.md'), legacyMd(asBase(shop())));
  const r = run(['migrate', 'ARCHITECTURE.md'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(contentVersion({ raw: loadFolder(join(dir, 'architecture')).raw }), contentVersion({ raw: asBase(shop()) }));
});

test('migrate of a split folder keeps every element in its file; a nested child goes with its parent', () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  const base = join(dir, 'architecture');
  mkdirSync(join(base, 'model'), { recursive: true });
  writeFileSync(join(base, 'archlens.json'), JSON.stringify({ archlens: '1.0', name: 'Split', layout: { model: 'model/' } }));
  writeFileSync(join(base, 'model/b-pag.json'), JSON.stringify({ elements: [{ id: 'pag', type: 'c4:softwareSystem', name: 'Pag', children: [{ id: 'pag.api', type: 'c4:container', name: 'API' }] }], relationships: [] }));
  writeFileSync(join(base, 'model/a-loja.json'), JSON.stringify({ elements: [{ id: 'loja', type: 'c4:softwareSystem', name: 'Loja' }], relationships: [{ from: 'loja', to: 'pag.api', type: 'uses' }] }));
  const r = run(['migrate', 'architecture'], dir);
  assert.equal(r.status, 0, r.stderr);
  const file = f => JSON.parse(readFileSync(join(base, f), 'utf8'));
  assert.deepEqual(file('model/b-pag.json').elements.map(e => [e.id, e.parent ?? null]), [['pag', null], ['pag.api', 'pag']]);
  assert.deepEqual(file('model/a-loja.json').elements.map(e => e.id), ['loja']);
  assert.equal(file('archlens.json').archlens, '2.0');
});

test('migrate in place keeps every file of the user and each relationship in the model file that held it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  const base = join(dir, 'architecture');
  mkdirSync(join(base, 'model'), { recursive: true });
  mkdirSync(join(base, 'notes'), { recursive: true });
  writeFileSync(join(base, 'archlens.json'), JSON.stringify({ archlens: '1.0', name: 'Split', layout: { model: 'model/' } }));
  writeFileSync(join(base, 'model/a-loja.json'), JSON.stringify({ elements: [{ id: 'loja', type: 'c4:softwareSystem', name: 'Loja' }], relationships: [] }));
  writeFileSync(join(base, 'model/b-pag.json'), JSON.stringify({ elements: [{ id: 'pag', type: 'c4:softwareSystem', name: 'Pag', children: [{ id: 'pag.api', type: 'c4:container', name: 'API' }] }], relationships: [] }));
  writeFileSync(join(base, 'model/c-rels.json'), JSON.stringify({ elements: [], relationships: [{ from: 'loja', to: 'pag.api', type: 'uses' }] }));
  writeFileSync(join(base, 'model/README.md'), '# modelo\n');
  writeFileSync(join(base, 'notes/extra.md'), 'Extra.\n');
  writeFileSync(join(base, 'notes/diagram.png'), 'png');
  const r = run(['migrate', 'architecture'], dir);
  assert.equal(r.status, 0, r.stderr);
  const file = f => JSON.parse(readFileSync(join(base, f), 'utf8'));
  assert.deepEqual(file('model/c-rels.json').relationships.map(x => [x.from, x.type, x.to]), [['pag.api', 'serving', 'loja']]);
  assert.deepEqual(file('model/a-loja.json').relationships, []);
  assert.equal(readFileSync(join(base, 'model/README.md'), 'utf8'), '# modelo\n');
  assert.equal(readFileSync(join(base, 'notes/extra.md'), 'utf8'), 'Extra.\n');
  assert.equal(readFileSync(join(base, 'notes/diagram.png'), 'utf8'), 'png');
  assert.equal(file('archlens.json').archlens, '2.0');
});

test('migrate in place refuses a hand-written ARCHITECTURE.md before touching the base', () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  saveFolder(join(dir, 'architecture'), shop());
  writeFileSync(join(dir, 'ARCHITECTURE.md'), '# Nossa arquitetura\n\nTexto escrito à mão.\n');
  const before = snapshot(dir);
  const r = run(['migrate', 'architecture'], dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /E_STORE_DOC_FOREIGN/);
  assert.deepEqual(snapshot(dir), before);
  assert.ok(!readdirSync(dir).some(n => /\.(migrate|old)-/.test(n)));
});

test('migrate writes nothing when the 1.x base is invalid', () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  const bad = shop();
  bad.model.relationships.push({ from: 'loja.api', to: 'nada', type: 'uses' });
  saveFolder(join(dir, 'architecture'), bad);
  const before = snapshot(dir);
  const r = run(['migrate', 'architecture'], dir);
  assert.equal(r.status, 2);
  assert.match(r.stdout + r.stderr, /E_UNKNOWN_REF/);
  assert.deepEqual(snapshot(dir), before);
});

test('check: 0 when the document is current, 1 when it was edited by hand or the model is invalid', () => {
  const dir = setup();
  setOutputs(join(dir, 'architecture'), ['document']);
  assert.equal(run(['check'], dir).status, 0);
  const md = join(dir, 'ARCHITECTURE.md');
  writeFileSync(md, readFileSync(md, 'utf8').replace('# Loja Mini', '# Loja Mini editada'));
  const stale = run(['check', 'architecture'], dir);
  assert.equal(stale.status, 1);
  assert.match(stale.stdout, /✗ ARCHITECTURE\.md desatualizado \(revisão 0\): rode "archlens doc architecture"/);
  const j = run(['check', '--json'], dir);
  assert.deepEqual(JSON.parse(j.stdout), { ok: false, errors: [], stale: true,
    behind: [{ output: 'document', path: 'ARCHITECTURE.md', revision: 0, kept: true, missing: false }] });
  run(['doc', 'architecture'], dir);
  const m = JSON.parse(readFileSync(join(dir, 'architecture', 'model.json'), 'utf8'));
  m.relationships.push({ from: 'loja', to: 'nada' });
  writeFileSync(join(dir, 'architecture', 'model.json'), JSON.stringify(m));
  assert.equal(run(['check'], dir).status, 1);
});

const PROSE = '# Nossa arquitetura\n\nTexto escrito à mão.\n';

test('a hand-written ARCHITECTURE.md is never overwritten: merge --apply, doc and build refuse, writing nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  writeFileSync(join(dir, 'ARCHITECTURE.md'), PROSE);
  writeFileSync(join(dir, 'delta.json'), JSON.stringify({ 'archlens-delta': '1.0', name: 'Nova', source: { kind: 'manual', ref: 'k' },
    model: { elements: [{ id: 'sis', type: 'c4:softwareSystem', name: 'Sistema' }] } }));
  const p = run(['merge', 'architecture/', 'delta.json', '--plan', 'p.json'], dir);
  assert.equal(p.status, 0, p.stderr);
  const a = run(['merge', 'architecture/', '--apply', 'p.json'], dir);
  assert.equal(a.status, 0, a.stderr); // the base does not keep the document: nothing to replace
  assert.doesNotMatch(a.stdout, /ARCHITECTURE\.md/);
  assert.equal(readFileSync(join(dir, 'ARCHITECTURE.md'), 'utf8'), PROSE);
  saveFolder(join(dir, 'architecture'), asBase(shop()));
  setOutputs(join(dir, 'architecture'), ['document']);
  planned(dir);
  const before = snapshot(dir);
  const kept = run(['merge', 'architecture/', '--apply', 'xp.json'], dir);
  assert.equal(kept.status, 1);
  assert.match(kept.stderr, /E_STORE_DOC_FOREIGN[\s\S]*source:[\s\S]*--out/);
  assert.deepEqual(snapshot(dir), before, 'the base is not written either');
  for (const args of [['doc', 'architecture'], ['build', 'architecture']]) {
    const r = run(args, dir);
    assert.equal(r.status, 1, args.join(' '));
    assert.match(r.stderr, /E_STORE_DOC_FOREIGN/);
  }
  assert.equal(readFileSync(join(dir, 'ARCHITECTURE.md'), 'utf8'), PROSE);
  assert.ok(!existsSync(join(dir, 'architecture', 'diagrams')));
  const o = run(['doc', 'architecture', '--out', 'other.md'], dir);
  assert.equal(o.status, 0, o.stderr);
  assert.match(readFileSync(join(dir, 'other.md'), 'utf8'), /source: architecture\//);
});

test('migrate of a model .json refuses an unrelated ARCHITECTURE.md next to it, creating nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  writeFileSync(join(dir, 'm.json'), JSON.stringify(asBase(shop())));
  writeFileSync(join(dir, 'ARCHITECTURE.md'), PROSE);
  const r = run(['migrate', 'm.json'], dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /E_STORE_DOC_FOREIGN/);
  assert.ok(!existsSync(join(dir, 'architecture')));
  assert.equal(readFileSync(join(dir, 'ARCHITECTURE.md'), 'utf8'), PROSE);
});

test('merge --apply on a split model writes the document from what is on disk (check passes right after)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  const base = join(dir, 'architecture');
  mkdirSync(join(base, 'model'), { recursive: true });
  writeFileSync(join(base, 'archlens.json'), JSON.stringify({ archlens: '2.0', name: 'Split', layout: { model: 'model/' } }));
  writeFileSync(join(base, 'model', 'a.json'), JSON.stringify({ elements: [{ id: 'a', type: 'application-component', name: 'A', c4: { kind: 'softwareSystem' } }], relationships: [] }));
  writeFileSync(join(base, 'model', 'b.json'), JSON.stringify({ elements: [{ id: 'b', type: 'application-component', name: 'B', c4: { kind: 'softwareSystem' } }],
    relationships: [{ from: 'a', to: 'b', type: 'serving', description: 'b usa a' }] }));
  assert.equal(run(['doc', 'architecture'], dir).status, 0);
  writeFileSync(join(dir, 'delta.json'), JSON.stringify({ 'archlens-delta': '1.0', source: { kind: 'manual', ref: 'r' },
    model: { relationships: [{ from: 'a', to: 'b', type: 'uses', description: 'a usa b' }] } }));
  assert.equal(run(['merge', 'architecture', 'delta.json', '--plan', 'p.json'], dir).status, 0);
  const a = run(['merge', 'architecture', '--apply', 'p.json'], dir);
  assert.equal(a.status, 0, a.stderr);
  const c = run(['check', 'architecture'], dir);
  assert.equal(c.status, 0, c.stdout);
});

test('migrate drops a keep:assumptions block that is only an old copy of the list', () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  const raw = { ...asBase(shop()), assumptions: ['Premissa um', 'Premissa dois'] };
  writeFileSync(join(dir, 'ARCHITECTURE.md'), ['---', `name: ${raw.name}`, '---', '',
    '<!-- keep:assumptions -->', '- Premissa um', '<!-- /keep:assumptions -->', '',
    '```archlens-json', JSON.stringify(raw, null, 2), '```', ''].join('\n'));
  const r = run(['migrate', 'ARCHITECTURE.md'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!existsSync(join(dir, 'architecture', 'notes', 'assumptions.md')));
  const md = readFileSync(join(dir, 'ARCHITECTURE.md'), 'utf8');
  assert.match(md, /- Premissa um\n- Premissa dois/);
});

test('migrate warns when a hand-written assumptions note replaces the manifest list', () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  const raw = { ...asBase(shop()), assumptions: ['Premissa um'] };
  writeFileSync(join(dir, 'ARCHITECTURE.md'), ['---', `name: ${raw.name}`, '---', '',
    '<!-- keep:assumptions -->', 'Premissas discutidas na reunião de 12/03.', '<!-- /keep:assumptions -->', '',
    '```archlens-json', JSON.stringify(raw, null, 2), '```', ''].join('\n'));
  const r = run(['migrate', 'ARCHITECTURE.md'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(dir, 'architecture', 'notes', 'assumptions.md')));
  assert.match(r.stdout + r.stderr, /aviso: notes\/assumptions\.md substitui a lista de premissas do manifesto/);
});

test('check ignores line endings: a CRLF copy of the generated document is current', () => {
  const dir = setup();
  const md = join(dir, 'ARCHITECTURE.md');
  writeFileSync(md, readFileSync(md, 'utf8').replace(/\n/g, '\r\n'));
  const c = run(['check'], dir);
  assert.equal(c.status, 0, c.stdout + c.stderr);
});

test('migrate into a non-empty architecture/ suggests --to', () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  writeFileSync(join(dir, 'ARCHITECTURE.md'), legacyMd(asBase(shop())));
  mkdirSync(join(dir, 'architecture', 'adr'), { recursive: true });
  writeFileSync(join(dir, 'architecture', 'adr', '0001.md'), '# ADR 1\n');
  const r = run(['migrate', 'ARCHITECTURE.md'], dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /E_STORE_NOT_BASE[\s\S]*--to <pasta>/);
});

const repoCopy = name => {
  const dir = mkdtempSync(join(tmpdir(), `archlens-${name}-`));
  cpSync(fileURLToPath(new URL(`./fixtures/repos/${name}/`, import.meta.url)), dir, { recursive: true });
  const g = (...a) => sp('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'init.defaultBranch=main', ...a], { cwd: dir });
  g('init', '-q'); g('add', '-A'); g('commit', '-qm', 'init');
  return dir;
};

test('scan without --as prints the summary (text and pure --json) and writes the inventory with --out', () => {
  const repo = repoCopy('pedidos');
  const dir = setup();
  const r = run(['scan', repo, '--base', 'architecture', '--out', 'inv.json'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /papel sugerido: service/);
  assert.equal(JSON.parse(readFileSync(join(dir, 'inv.json'), 'utf8'))['archlens-inventory'], '1.0');
  const j = run(['scan', repo, '--base', 'architecture', '--json'], dir);
  assert.equal(JSON.parse(j.stdout).role.suggested, 'service');
});

test('scan --delta needs a role and a system; a target of the wrong kind is refused; nothing is written on error', () => {
  const repo = repoCopy('pedidos');
  const dir = setup();
  const noRole = run(['scan', repo, '--base', 'architecture', '--delta', 'd.json'], dir);
  assert.equal(noRole.status, 1);
  assert.match(noRole.stderr, /E_SCAN_ROLE/);
  const noSys = run(['scan', repo, '--base', 'architecture', '--as', 'service', '--delta', 'd.json'], dir);
  assert.match(noSys.stderr, /E_SCAN_ROLE/);
  const badSys = run(['scan', repo, '--base', 'architecture', '--as', 'service', '--system', 'loja.api', '--delta', 'd.json'], dir);
  assert.equal(badSys.status, 1);
  assert.match(badSys.stderr, /E_SCAN_TARGET/);
  assert.ok(!existsSync(join(dir, 'd.json')));
});

test('scan --system naming a system not in the base: the delta creates it, with a note', () => {
  const repo = repoCopy('pedidos');
  const dir = setup();
  const r = run(['scan', repo, '--base', 'architecture', '--as', 'service', '--system', 'nada', '--delta', 'd.json'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /o sistema nada não existe na base e será criado pelo delta/);
  const d = JSON.parse(readFileSync(join(dir, 'd.json'), 'utf8'));
  assert.deepEqual(d.model.elements.find(e => e.id === 'nada')?.type, 'c4:softwareSystem');
});

test('scan --base pointing at a base not created yet: new-base warning, delta written, base untouched', () => {
  const repo = repoCopy('pedidos');
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  const r = run(['scan', repo, '--base', 'architecture', '--as', 'service', '--system', 'loja', '--delta', 'd.json'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /nenhuma base encontrada/);
  assert.ok(existsSync(join(dir, 'd.json')));
  assert.ok(!existsSync(join(dir, 'architecture')), 'scan never writes the base');
  mkdirSync(join(dir, 'outra'));
  writeFileSync(join(dir, 'outra', 'x.txt'), 'x');
  const bad = run(['scan', repo, '--base', 'outra', '--as', 'service', '--system', 'loja', '--delta', 'd2.json'], dir);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /E_STORE_NOT_BASE/);
});

test('scan → merge → apply on a base; reading the same commit again changes nothing', () => {
  const repo = repoCopy('pedidos');
  const dir = setup();
  const s = run(['scan', repo, '--base', 'architecture', '--as', 'service', '--system', 'loja', '--delta', 'd.json'], dir);
  assert.equal(s.status, 0, s.stderr);
  assert.equal(run(['merge', 'architecture', 'd.json', '--plan', 'p.json'], dir).status, 0);
  const plan = JSON.parse(readFileSync(join(dir, 'p.json'), 'utf8'));
  for (const it of plan.items) if ('resolution' in it && it.resolution == null) it.resolution = it.class === 'possible-duplicate' ? 'different' : 'take';
  writeFileSync(join(dir, 'p.json'), JSON.stringify(plan));
  assert.equal(run(['merge', 'architecture', '--apply', 'p.json'], dir).status, 0);
  assert.equal(run(['check'], dir).status, 0);
  run(['scan', repo, '--base', 'architecture', '--as', 'service', '--system', 'loja', '--delta', 'd2.json'], dir);
  const again = run(['merge', 'architecture', 'd2.json', '--plan', 'p2.json', '--json'], dir);
  assert.deepEqual(Object.keys(JSON.parse(again.stdout).summary), ['unchanged']);
});

test('scan reads a git url (file://) and --from reuses an inventory; no base found → warning', () => {
  const repo = repoCopy('pedidos');
  const empty = mkdtempSync(join(tmpdir(), 'archlens-'));
  const r = run(['scan', `file://${repo}`, '--out', 'inv.json', '--as', 'service', '--system', 'loja', '--delta', 'd.json'], empty);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /nenhuma base encontrada/);
  const d = JSON.parse(readFileSync(join(empty, 'd.json'), 'utf8'));
  assert.equal(d.source.ref.startsWith(`file://${repo}@`), true);
  const again = run(['scan', '--from', 'inv.json', '--as', 'service', '--system', 'loja', '--delta', 'd2.json'], empty);
  assert.equal(again.status, 0, again.stderr);
  assert.deepEqual(JSON.parse(readFileSync(join(empty, 'd2.json'), 'utf8')), d);
  const bad = run(['scan', '/nao/existe'], empty);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /E_SCAN_SOURCE/);
});

test('re-reading at a new commit with no fact changes: only the new commit stays in the repo provenance (item 5)', () => {
  const repo = repoCopy('pedidos');
  const dir = setup();
  const g = (...a) => sp('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: repo, encoding: 'utf8' });
  const read = (n) => {
    assert.equal(run(['scan', repo, '--base', 'architecture', '--as', 'service', '--system', 'loja', '--delta', `d${n}.json`], dir).status, 0);
    assert.equal(run(['merge', 'architecture', `d${n}.json`, '--plan', `p${n}.json`], dir).status, 0);
    const plan = JSON.parse(readFileSync(join(dir, `p${n}.json`), 'utf8'));
    for (const it of plan.items) if ('resolution' in it && it.resolution == null) it.resolution = it.class === 'possible-duplicate' ? 'different' : 'take';
    writeFileSync(join(dir, `p${n}.json`), JSON.stringify(plan));
    const r = run(['merge', 'architecture', '--apply', `p${n}.json`], dir);
    assert.equal(r.status, 0, r.stderr);
  };
  read(1);
  writeFileSync(join(repo, 'README.md'), 'nada de arquitetura\n');
  g('add', '-A'); g('commit', '-qm', 'readme');
  const head = g('rev-parse', 'HEAD').stdout.trim().slice(0, 7);
  read(2);
  const refs = [];
  const walk = list => list.forEach(e => { for (const s of e.sources ?? []) if (s.kind === 'repo') refs.push(s.ref); walk(e.children ?? []); });
  const m = model(dir);
  walk(m.elements);
  for (const r of m.relationships) for (const s of r.sources ?? []) if (s.kind === 'repo') refs.push(s.ref);
  assert.ok(refs.length > 5);
  assert.deepEqual([...new Set(refs.map(r => r.slice(r.lastIndexOf('@') + 1)))], [head]);
});

test('a placeholder created by this repository follows the latest commit on a re-read (follow-up 2)', () => {
  const repo = repoCopy('pedidos');
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  const g = (...a) => sp('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: repo, encoding: 'utf8' });
  const read = (n) => {
    assert.equal(run(['scan', repo, '--base', 'architecture', '--as', 'service', '--system', 'loja', '--delta', `d${n}.json`], dir).status, 0);
    assert.equal(run(['merge', 'architecture', `d${n}.json`, '--plan', `p${n}.json`], dir).status, 0);
    const plan = JSON.parse(readFileSync(join(dir, `p${n}.json`), 'utf8'));
    for (const it of plan.items) if ('resolution' in it && it.resolution == null) it.resolution = it.class === 'possible-duplicate' ? 'different' : 'take';
    writeFileSync(join(dir, `p${n}.json`), JSON.stringify(plan));
    const r = run(['merge', 'architecture', '--apply', `p${n}.json`], dir);
    assert.equal(r.status, 0, r.stderr);
  };
  const placeholder = () => model(dir).elements.find(e => e.id === 'ext.pagamentos');
  read(1);
  const first = g('rev-parse', 'HEAD').stdout.trim().slice(0, 7);
  assert.ok(placeholder(), 'the base had no pagamentos: the reading created the placeholder');
  assert.deepEqual([...new Set(placeholder().sources.map(s => s.ref.slice(s.ref.lastIndexOf('@') + 1)))], [first]);
  writeFileSync(join(repo, 'README.md'), 'nada de arquitetura\n');
  g('add', '-A'); g('commit', '-qm', 'readme');
  const head = g('rev-parse', 'HEAD').stdout.trim().slice(0, 7);
  read(2);
  assert.deepEqual([...new Set(placeholder().sources.map(s => s.ref.slice(s.ref.lastIndexOf('@') + 1)))], [head]);
  assert.equal(run(['check', 'architecture'], dir).status, 0);
});

test('wording: an explicit --base not created yet says where it will be created (item 15)', () => {
  const repo = repoCopy('pedidos');
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  const r = run(['scan', repo, '--base', 'architecture', '--as', 'service', '--system', 'loja', '--delta', 'd.json'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /a base será criada em .*architecture/);
  assert.doesNotMatch(r.stderr, /Use --base/);
  const none = run(['scan', repo, '--as', 'service', '--system', 'loja', '--delta', 'd2.json'], dir);
  assert.match(none.stderr, /Use --base/, 'without --base the hint stays');
});

test('every command that reads a 1.x folder fails with E_STORE_FORMAT; scan does not take it for a new base', () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  saveFolder(join(dir, 'architecture'), shop());
  for (const args of [['validate'], ['views'], ['build'], ['merge', 'architecture', 'd.json', '--plan', 'p.json']]) {
    const r = run(args, dir);
    assert.notEqual(r.status, 0, args.join(' '));
    assert.match(r.stderr, /E_STORE_FORMAT[\s\S]*archlens migrate/, args.join(' '));
  }
  const repo = fileURLToPath(new URL('./fixtures/repos/pedidos', import.meta.url));
  const s = run(['scan', repo], dir);
  assert.notEqual(s.status, 0);
  assert.match(s.stderr, /E_STORE_FORMAT/);
});

test('help says 1.x bases are refused and migrate converts them', () => {
  const r = run(['help']);
  assert.equal(r.status, 0);
  assert.doesNotMatch(r.stdout, /são lidas/);
  assert.match(r.stdout, /1\.x[^]*recusadas[^]*archlens migrate <base>[^]*2\.0/);
});

test('merge --apply refuses a plan made before another change to the base, and writes nothing', () => {
  const dir = setup();
  writeFileSync(join(dir, 'a.json'), JSON.stringify({ 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'a' }, model: { elements: [{ id: 'loja.a', type: 'c4:container', name: 'A', parent: 'loja' }] } }));
  writeFileSync(join(dir, 'b.json'), JSON.stringify({ 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'b' }, model: { elements: [{ id: 'loja.b', type: 'c4:container', name: 'B', parent: 'loja' }] } }));
  assert.equal(run(['merge', 'architecture', 'a.json', '--plan', 'pa.json'], dir).status, 0);
  assert.equal(run(['merge', 'architecture', 'b.json', '--plan', 'pb.json'], dir).status, 0);
  assert.match(readFileSync(join(dir, 'pa.json'), 'utf8'), /"storeVersion": "sha256:/);
  assert.equal(run(['merge', 'architecture', '--apply', 'pa.json'], dir).status, 0);
  const before = snapshot(dir), doc = readFileSync(join(dir, 'ARCHITECTURE.md'), 'utf8');
  const r = run(['merge', 'architecture', '--apply', 'pb.json'], dir);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /E_STORE_CONFLICT[\s\S]*merge --plan/);
  assert.deepEqual(snapshot(dir), before);
  assert.equal(readFileSync(join(dir, 'ARCHITECTURE.md'), 'utf8'), doc);
});

test('a plan made by an older archlens (baseHash only) still applies', () => {
  const dir = setup();
  writeFileSync(join(dir, 'a.json'), JSON.stringify({ 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'a' }, model: { elements: [{ id: 'loja.a', type: 'c4:container', name: 'A', parent: 'loja' }] } }));
  assert.equal(run(['merge', 'architecture', 'a.json', '--plan', 'p.json'], dir).status, 0);
  const plan = JSON.parse(readFileSync(join(dir, 'p.json'), 'utf8'));
  delete plan.storeVersion;
  writeFileSync(join(dir, 'p.json'), JSON.stringify(plan));
  const r = run(['merge', 'architecture', '--apply', 'p.json'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(model(dir).elements.some(e => e.id === 'loja.a'));
});

test('migrate of a folder with an unsupported store reports the error, without a stack trace', () => {
  const dir = setup();
  const p = join(dir, 'architecture', 'archlens.json');
  writeFileSync(p, JSON.stringify({ ...JSON.parse(readFileSync(p, 'utf8')), archlens: '1.0', store: { kind: 'neo4j' } }));
  const r = run(['migrate', 'architecture'], dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^archlens: .*E_STORE_UNSUPPORTED|^archlens: .*"store"/);
  assert.doesNotMatch(r.stderr, /\n\s+at /);
});

test('store convert json → markdown → json keeps the base, its version and every file it does not own', () => {
  const dir = setup();
  const arch = join(dir, 'architecture');
  mkdirSync(join(arch, 'diagrams'), { recursive: true }); writeFileSync(join(arch, 'diagrams', 'a.html'), '<html></html>');
  mkdirSync(join(arch, '.obsidian')); writeFileSync(join(arch, '.obsidian', 'app.json'), '{}');
  const v0 = run(['extract', 'architecture'], dir).stdout;
  const r1 = run(['store', 'convert', 'architecture', '--to', 'markdown'], dir);
  assert.equal(r1.status, 0, r1.stderr);
  assert.ok(existsSync(join(arch, 'application-component', 'loja.api.md')));
  assert.ok(!existsSync(join(arch, 'model.json')));
  writeFileSync(join(arch, 'application-component', 'diagrama.png'), 'png');
  assert.equal(run(['check', 'architecture'], dir).status, 0, 'convert regenerates ARCHITECTURE.md');
  const r2 = run(['store', 'convert', 'architecture', '--to', 'json'], dir);
  assert.equal(r2.status, 0, r2.stderr);
  assert.ok(existsSync(join(arch, 'model.json')));
  assert.ok(!existsSync(join(arch, 'application-component', 'loja.api.md')));
  for (const f of ['diagrams/a.html', '.obsidian/app.json', 'application-component/diagrama.png', 'notes/notes.md']) assert.ok(existsSync(join(arch, f)), f);
  assert.equal(JSON.stringify(JSON.parse(run(['extract', 'architecture'], dir).stdout).model.elements.map(e => e.id).sort()),
    JSON.stringify(JSON.parse(v0).model.elements.map(e => e.id).sort()));
  assert.ok(!readdirSync(dir).some(n => /\.(convert|old)-/.test(n)), 'no temporary folder left behind');
  assert.match(run(['store', 'convert', 'architecture', '--to', 'json'], dir).stderr, /E_STORE_CONVERT[\s\S]*json/);
});

test('store convert of a split json base keeps the files the base does not own in model/', () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  const arch = join(dir, 'architecture');
  saveFolder(arch, asBase(shop()), { layout: { model: 'model/' } });
  writeFileSync(join(arch, 'model', 'README.md'), 'leia-me');
  assert.equal(run(['store', 'convert', 'architecture', '--to', 'markdown'], dir).status, 0);
  assert.ok(existsSync(join(arch, 'model', 'README.md')));
  assert.ok(!readdirSync(join(arch, 'model')).some(f => f.endsWith('.json')));
});

test('merge --apply takes the plan version from the same read as the content it merges into', () => {
  // the version comes from the api's single read (plan), never from a second look at the store
  const src = readFileSync(fileURLToPath(new URL('../scripts/lib/api.ts', import.meta.url)), 'utf8');
  assert.ok(!/storeVersion = store\.version\(\)/.test(src));
  assert.match(src, /storeVersion = loaded\.version/);
});

test('store convert to json refuses a vault with human text after the archlens block, unless --force', () => {
  const dir = setup();
  assert.equal(run(['store', 'convert', 'architecture', '--to', 'markdown'], dir).status, 0);
  const page = join(dir, 'architecture', 'application-component', 'loja.api.md');
  writeFileSync(page, readFileSync(page, 'utf8') + '\nNOTA HUMANA\n');
  const before = snapshot(dir);
  const r = run(['store', 'convert', 'architecture', '--to', 'json'], dir);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /E_STORE_CONVERT[\s\S]*loja\.api\.md/);
  assert.deepEqual(snapshot(dir), before, 'nothing written');
  const f = run(['store', 'convert', 'architecture', '--to', 'json', '--force'], dir);
  assert.equal(f.status, 0, f.stderr);
  assert.match(f.stdout + f.stderr, /descartou[\s\S]*loja\.api\.md/);
  assert.ok(existsSync(join(dir, 'architecture', 'model.json')));
});

test('merge --apply on a vault says where the text of a removed page was kept', () => {
  const dir = setup();
  assert.equal(run(['store', 'convert', 'architecture', '--to', 'markdown'], dir).status, 0);
  const page = join(dir, 'architecture', 'application-component', 'loja.db.md');
  writeFileSync(page, readFileSync(page, 'utf8') + '\nTexto humano.\n');
  writeFileSync(join(dir, 'd.json'), JSON.stringify({ 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'r' }, ops: [{ op: 'remove', id: 'loja.db' }] }));
  assert.equal(run(['merge', 'architecture', 'd.json', '--plan', 'p.json'], dir).status, 0);
  const plan = JSON.parse(readFileSync(join(dir, 'p.json'), 'utf8'));
  for (const i of plan.items) i.resolution = 'yes';
  writeFileSync(join(dir, 'p.json'), JSON.stringify(plan));
  const r = run(['merge', 'architecture', '--apply', 'p.json'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!existsSync(page));
  assert.match(r.stdout, /texto da página removida guardado em .*notes\/removidos\/application-component\/loja\.db\.md/);
  assert.match(readFileSync(join(dir, 'architecture', 'notes', 'removidos', 'application-component', 'loja.db.md'), 'utf8'), /Texto humano\./);
});

test('migrate of a markdown vault says it is already in the 2.0 format', () => {
  const dir = setup();
  assert.equal(run(['store', 'convert', 'architecture', '--to', 'markdown'], dir).status, 0);
  const r = run(['migrate', 'architecture'], dir);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /já está no formato 2\.0/);
  assert.doesNotMatch(r.stderr, /não é uma base json/);
});

// ---- plan / apply ----
const addDelta = (dir, id = 'a', file = 'd.json') => writeFileSync(join(dir, file), JSON.stringify({ 'archlens-delta': '1.0', source: { kind: 'prompt', ref: id },
  model: { elements: [{ id: `loja.${id}`, type: 'c4:container', name: id.toUpperCase(), parent: 'loja' }] } }));
const pending = dir => { // a delta whose plan is open (a technology conflict)
  writeFileSync(join(dir, 'open.json'), JSON.stringify({ 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'k' },
    model: { elements: [{ id: 'loja.api', type: 'c4:container', technology: 'Kotlin' }] } }));
};

test('plan writes the same plan as merge --plan', () => {
  const dir = setup();
  addDelta(dir);
  assert.equal(run(['merge', 'architecture', 'd.json', '--plan', 'm.json'], dir).status, 0);
  const r = run(['plan', 'architecture', 'd.json', '--out', 'p.json'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'p.json'), 'utf8')), JSON.parse(readFileSync(join(dir, 'm.json'), 'utf8')));
});

test('plan prints the next step: answers for an open plan, apply for a final one', () => {
  const dir = setup();
  addDelta(dir);
  pending(dir);
  const open = run(['plan', 'architecture', 'open.json', '--out', 'po.json'], dir);
  assert.equal(open.status, 0, open.stderr);
  assert.match(open.stdout, /archlens plan[^\n]*--answers/);
  const fin = run(['plan', 'architecture', 'd.json', '--out', 'pf.json'], dir);
  assert.match(fin.stdout, /archlens apply/);
});

test('plan --answers without a delta reuses the plan\'s delta and comes out final', () => {
  const dir = setup();
  pending(dir);
  assert.equal(run(['plan', 'architecture', 'open.json', '--out', 'p1.json'], dir).status, 0);
  const p1 = JSON.parse(readFileSync(join(dir, 'p1.json'), 'utf8'));
  assert.equal(p1.state, 'open');
  for (const it of p1.items) if (it.key.includes('technology')) it.resolution = 'take';
  writeFileSync(join(dir, 'p1.json'), JSON.stringify(p1));
  const r = run(['plan', 'architecture', '--answers', 'p1.json', '--out', 'p2.json'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(readFileSync(join(dir, 'p2.json'), 'utf8')).state, 'final');
});

test('plan then apply writes the base and the document', () => {
  const dir = setup();
  addDelta(dir);
  const n = existsSync(join(dir, 'architecture', 'changelog.json')) ? changelog(dir).length : 0;
  assert.equal(run(['plan', 'architecture', 'd.json', '--out', 'p.json'], dir).status, 0);
  const r = run(['apply', 'architecture', 'p.json'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(changelog(dir).length, n + 1);
  assert.match(r.stdout, /commit sugerido/);
  assert.equal(run(['check', 'architecture'], dir).status, 0);
});

test('apply imprime as etapas em ordem', () => {
  const dir = setup();
  setOutputs(join(dir, 'architecture'), ['document']);
  addDelta(dir);
  assert.equal(run(['plan', 'architecture', 'd.json', '--out', 'p.json'], dir).status, 0);
  const r = run(['apply', 'architecture', 'p.json'], dir);
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.split('\n').filter(l => l.startsWith('✓ '));
  const at = t => lines.findIndex(l => l.startsWith(`✓ ${t}`));
  assert.ok(at('Conferindo o plano com a base atual') >= 0, r.stdout);
  assert.ok(at('Conferindo o plano com a base atual') < at('Gravando a base'));
  assert.ok(at('Gravando a base') < at('Gerando o ARCHITECTURE.md'));
  assert.match(lines[at('Gravando a base')], /^✓ Gravando a base \(.+\)$/);
  assert.doesNotMatch(r.stdout, /\r|\x1b\[/);
});

test('apply sem mudanças: só = nada mudou', () => {
  const dir = setup();
  writeFileSync(join(dir, 'd.json'), JSON.stringify({ 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'r' }, ops: [] }));
  assert.equal(run(['plan', 'architecture', 'd.json', '--out', 'p.json'], dir).status, 0);
  const r = run(['apply', 'architecture', 'p.json'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /= nada mudou/);
  assert.doesNotMatch(r.stdout, /^✓ (Conferindo|Gravando|Gerando)/m);
});

test('build imprime visão k de n', t => {
  const dir = setup();
  const r = run(['build', 'architecture'], dir);
  if (/checagem visual pulada/.test(r.stderr + r.stdout)) return t.skip('sem Chromium');
  assert.ok([0, 3].includes(r.status), r.stderr);
  assert.match(r.stdout, /^… Regerando as visões salvas$/m);
  assert.match(r.stdout, /^  visão 1 de \d+: \S+ \d+x\d+$/m);
  assert.doesNotMatch(r.stdout, /\r|\x1b\[/);
});

test('apply on a changed base exits 2 and writes nothing', () => {
  const dir = setup();
  addDelta(dir, 'a', 'a.json');
  addDelta(dir, 'b', 'b.json');
  assert.equal(run(['plan', 'architecture', 'a.json', '--out', 'pa.json'], dir).status, 0);
  assert.equal(run(['plan', 'architecture', 'b.json', '--out', 'pb.json'], dir).status, 0);
  assert.equal(run(['apply', 'architecture', 'pa.json'], dir).status, 0);
  const before = snapshot(dir);
  const r = run(['apply', 'architecture', 'pb.json'], dir);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /E_STORE_CONFLICT/);
  assert.match(r.stderr, /--answers/);
  assert.doesNotMatch(r.stderr, /<base>|<plano>|<novo>/);
  assert.deepEqual(snapshot(dir), before);
});

test('apply of a final plan with no changes prints nada mudou and leaves the document alone', () => {
  const dir = setup();
  addDelta(dir);
  assert.equal(run(['plan', 'architecture', 'd.json', '--out', 'p.json'], dir).status, 0);
  assert.equal(run(['apply', 'architecture', 'p.json'], dir).status, 0);
  assert.equal(run(['plan', 'architecture', 'd.json', '--out', 'p2.json'], dir).status, 0);
  const before = statSync(join(dir, 'ARCHITECTURE.md')).mtimeMs, snap = snapshot(dir);
  const r = run(['apply', 'architecture', 'p2.json'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /nada mudou/);
  assert.equal(statSync(join(dir, 'ARCHITECTURE.md')).mtimeMs, before);
  assert.deepEqual(snapshot(dir), snap);
});

test('apply of an open plan or of a delta is refused', () => {
  const dir = setup();
  addDelta(dir);
  pending(dir);
  assert.equal(run(['plan', 'architecture', 'open.json', '--out', 'po.json'], dir).status, 0);
  const before = snapshot(dir);
  const open = run(['apply', 'architecture', 'po.json'], dir);
  assert.equal(open.status, 2);
  assert.match(open.stderr, /E_PLAN_OPEN/);
  assert.doesNotMatch(open.stderr, /<base>|<plano>|<novo>/);
  const delta = run(['apply', 'architecture', 'd.json'], dir);
  assert.notEqual(delta.status, 0);
  assert.match(delta.stderr, /E_PLAN_SCHEMA/);
  assert.deepEqual(snapshot(dir), before);
});

test('apply of an open plan whose questions are all answered says so', () => {
  const dir = setup();
  addDelta(dir);
  pending(dir);
  assert.equal(run(['plan', 'architecture', 'open.json', '--out', 'p1.json'], dir).status, 0);
  const p = JSON.parse(readFileSync(join(dir, 'p1.json'), 'utf8'));
  for (const it of p.items) if ('resolution' in it) it.resolution = it.options?.[0] ?? 'keep';
  writeFileSync(join(dir, 'p1.json'), JSON.stringify(p));
  const before = snapshot(dir);
  const r = run(['apply', 'architecture', 'p1.json'], dir);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /E_PLAN_OPEN/);
  assert.match(r.stderr, /todas as perguntas já têm resposta/);
  assert.match(r.stderr, /archlens plan architecture --answers p1\.json --out p1-2\.json/);
  assert.deepEqual(snapshot(dir), before);
});

test('plan and apply create a missing base', () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  writeFileSync(join(dir, 'd.json'), JSON.stringify({ 'archlens-delta': '1.0', name: 'Nova', source: { kind: 'manual', ref: 'kickoff' },
    model: { elements: [{ id: 'sis', type: 'c4:softwareSystem', name: 'Sistema' }] } }));
  const p = run(['plan', 'architecture', 'd.json', '--out', 'p.json'], dir);
  assert.equal(p.status, 0, p.stderr);
  const a = run(['apply', 'architecture', 'p.json'], dir);
  assert.equal(a.status, 0, a.stderr);
  assert.ok(existsSync(join(dir, 'architecture', 'archlens.json')));
  assert.ok(!existsSync(join(dir, 'ARCHITECTURE.md')), 'the document comes out when asked');
});

test('plan and apply work on a markdown base', () => {
  const dir = setup();
  assert.equal(run(['store', 'convert', 'architecture', '--to', 'markdown'], dir).status, 0);
  addDelta(dir);
  assert.equal(run(['plan', 'architecture', 'd.json', '--out', 'p.json'], dir).status, 0);
  const a = run(['apply', 'architecture', 'p.json'], dir);
  assert.equal(a.status, 0, a.stderr);
  assert.equal(run(['check', 'architecture'], dir).status, 0);
});

test('the CLI no longer imports planMerge or applyPlan', () => {
  const src = readFileSync(CLI, 'utf8');
  for (const line of src.split('\n').filter(l => /^import /.test(l))) assert.doesNotMatch(line, /\b(planMerge|applyPlan)\b/);
});

test('deliver --plan with a final plan writes the preview and never the base', () => {
  const dir = setup();
  writeFileSync(join(dir, 'd.json'), JSON.stringify(previewDelta));
  const pl = run(['plan', 'ARCHITECTURE.md', 'd.json', '--out', 'p.json'], dir);
  assert.equal(pl.status, 0, pl.stderr);
  const plan = JSON.parse(readFileSync(join(dir, 'p.json'), 'utf8'));
  for (const it of plan.items) if ('resolution' in it) it.resolution = it.class === 'op' ? 'yes' : 'take';
  writeFileSync(join(dir, 'p.json'), JSON.stringify(plan));
  const fin = run(['plan', 'ARCHITECTURE.md', '--answers', 'p.json', '--out', 'f.json'], dir);
  assert.equal(fin.status, 0, fin.stderr);
  assert.equal(JSON.parse(readFileSync(join(dir, 'f.json'), 'utf8')).state, 'final');
  const before = snapshot(dir);
  const r = run(['render', 'ARCHITECTURE.md', '--plan', 'f.json', '--out', 'f.html'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(dir, 'f.html')));
  assert.deepEqual(snapshot(dir), before);
});

test('the CLI no longer imports previewModel', () => {
  assert.ok(!/previewModel/.test(readFileSync(new URL('../scripts/archlens.mjs', import.meta.url), 'utf8')));
});

test('help and the remote usage name the session check of a local base about to be converted', () => {
  const r = run(['help']);
  assert.match(r.stdout, /check --server S \[--prefix P\]/);
  const u = run(['remote']);
  assert.notEqual(u.status, 0);
  assert.match(u.stderr, /check --server S \[--prefix P\]/);
});

// ---- serve (GUI) ----
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const fakeDist = () => { const d = mkdtempSync(join(tmpdir(), 'archlens-dist-')); writeFileSync(join(d, 'index.html'), '<!doctype html><title>gui</title>'); return d; };
const serveEnv = dist => ({ ...process.env, ARCHLENS_GUI_DIST: dist });

test('serve: sem a GUI construída sai com 1 e orienta', () => {
  const empty = mkdtempSync(join(tmpdir(), 'archlens-dist-'));
  const r = spawnSync(process.execPath, [CLI, 'serve', 'examples/loja-online/architecture', '--port', '0'],
    { encoding: 'utf8', env: serveEnv(empty), timeout: 20000, cwd: ROOT });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /a GUI não está construída; rode "npm run gui:build" na raiz do archlens/);
});

test('serve: imprime a URL, responde /api/bases e encerra no SIGTERM', { timeout: 30000 }, async () => {
  const child = spawn(process.execPath, [CLI, 'serve', 'examples/loja-online/architecture', '--port', '0'],
    { cwd: ROOT, env: serveEnv(fakeDist()), stdio: ['ignore', 'pipe', 'pipe'] });
  const done = new Promise(res => child.on('exit', code => res(code)));
  let out = '';
  try {
    const url = await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('sem URL: ' + out)), 20000);
      child.stdout.on('data', d => { out += d; const m = out.match(/^archlens GUI: (http:\/\/\S+)$/m); if (m) { clearTimeout(t); res(m[1]); } });
      child.on('exit', () => { clearTimeout(t); rej(new Error('saiu: ' + out)); });
    });
    const bases = await (await fetch(url + '/api/bases')).json();
    assert.equal(bases.length, 1);
    assert.equal((await fetch(`${url}/api/bases/${bases[0].id}/catalog`)).status, 200);
  } finally { child.kill('SIGTERM'); }
  assert.equal(await done, 0);
});

const serveFails = (base, cwd, expected) => {
  const r = spawnSync(process.execPath, [CLI, 'serve', base, '--port', '0'],
    { encoding: 'utf8', cwd, env: serveEnv(fakeDist()), timeout: 20000 });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, expected);
  assert.match(r.stdout, /^archlens GUI: http/, 'o endereço sai antes de a base carregar');
};

test('serve: base única 1.x sai com 1 e a mensagem do conector', () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  mkdirSync(join(dir, 'old'));
  writeFileSync(join(dir, 'old', 'model.json'), JSON.stringify({ name: 'x', elements: [] }));
  serveFails('old', dir, /E_STORE_NOT_BASE: .*não é uma base archlens/);
});

test('serve: base única inexistente sai com 1 e a mensagem do conector', () => {
  serveFails('nao-existe', mkdtempSync(join(tmpdir(), 'archlens-')), /E_STORE_NOT_FOUND: .*base não encontrada/);
});

test('serve --config: uma base ruim não derruba; todas ruins saem com 1 e o erro da primeira', { timeout: 30000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  const cfg = join(dir, 'archlens-gui.json');
  const bases = [{ id: 'sumiu', path: 'nao-existe' }, { id: 'loja', path: join(ROOT, 'examples/loja-online/architecture') }];
  writeFileSync(cfg, JSON.stringify({ bases }));
  const { child, url, done } = await serving(['--config', cfg]);
  try {
    assert.equal((await fetch(`${url}/api/bases/sumiu/catalog`)).status, 400);
    assert.equal((await fetch(`${url}/api/bases/loja/catalog`)).status, 200);
    await new Promise(r => setTimeout(r, 200));
    assert.equal(child.exitCode, null, 'continua no ar');
  } finally { child.kill('SIGTERM'); }
  assert.equal(await done, 0);
  writeFileSync(cfg, JSON.stringify({ bases: [bases[0], { id: 'outra', path: 'tambem-nao' }] }));
  const r = spawnSync(process.execPath, [CLI, 'serve', '--config', cfg, '--port', '0'], { encoding: 'utf8', cwd: dir, env: serveEnv(fakeDist()), timeout: 20000 });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /E_STORE_NOT_FOUND: .*nao-existe/);
});

test('serve com a porta interna: sem base que abra fica de pé, e a base consertada entra sozinha', { timeout: 60000 }, async () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'archlens-')), 'architecture');
  mkdirSync(dir);
  writeFileSync(join(dir, 'model.json'), '{ nada');
  const { child, seen, done } = await serving([dir], { env: { ARCHLENS_INTERNAL_PORT: '0' } });
  try {
    while (!/porta interna: /.test(seen.out) || !/continua tentando/.test(seen.out)) await new Promise(r => setTimeout(r, 20));
    const internal = /porta interna: (http:\/\/\S+)/.exec(seen.out)[1];
    assert.equal((await fetch(`${internal}/healthz`)).status, 200);
    assert.equal((await fetch(`${internal}/readyz`)).status, 503);
    assert.equal(child.exitCode, null);
    cpSync(join(ROOT, 'examples/telemedicina/architecture'), dir, { recursive: true });
    while ((await fetch(`${internal}/readyz`)).status !== 200) await new Promise(r => setTimeout(r, 200));
  } finally { child.kill('SIGTERM'); }
  assert.equal(await done, 0);
});

test('serve com a base sem contato ao subir: avisa, fica de pé, e ela abre sozinha', { timeout: 60000 }, async () => {
  const top = mkdtempSync(join(tmpdir(), 'archlens-longe-'));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', LC_ALL: 'C' };
  const git = (...args) => { const r = spawnSync('git', args, { cwd: top, encoding: 'utf8', env }); assert.equal(r.status, 0, r.stderr); };
  git('init', '-q', '--bare', '-b', 'main', 'remoto.git');
  git('clone', '-q', join(top, 'remoto.git'), 'clone');
  git('-C', 'clone', 'config', 'user.name', 'x');
  git('-C', 'clone', 'config', 'user.email', 'x@example.com');
  mkdirSync(join(top, 'base'));
  writeFileSync(join(top, 'base/archlens.json'), JSON.stringify({ archlens: '2.0', name: 'Longe', store: { kind: 'gbrain', mode: 'git', repo: '../clone', branch: 'main' } }));
  git('-C', 'clone', 'commit', '-q', '--allow-empty', '-m', 'início');
  git('-C', 'clone', 'push', '-q', 'origin', 'HEAD:main');
  renameSync(join(top, 'remoto.git'), join(top, 'fora.git'));
  const { child, url, seen, done } = await serving([join(top, 'base')], { env });
  try {
    while (!/aviso: sem contato com a base "\S+"; o servidor continua tentando/.test(seen.out)) { assert.equal(child.exitCode, null, seen.out); await new Promise(r => setTimeout(r, 20)); }
    const list = async () => (await (await fetch(`${url}/api/bases`)).json())[0];
    const lost = await list();
    assert.deepEqual([lost.ok, typeof lost.lost], [false, 'string']);
    renameSync(join(top, 'fora.git'), join(top, 'remoto.git'));
    while ((await list()).lost) await new Promise(r => setTimeout(r, 100));
    assert.equal(child.exitCode, null);
  } finally { child.kill('SIGTERM'); }
  assert.equal(await done, 0);
});

test('serve na rede: só com login ou com --no-auth; com login, mostra o endereço público e quem ficou sem acesso', { timeout: 60000 }, async () => {
  const base = join(ROOT, 'examples/loja-online/architecture');
  const r = spawnSync(process.execPath, [CLI, 'serve', base, '--host', '0.0.0.0', '--port', '0'], { encoding: 'utf8', cwd: ROOT, env: serveEnv(fakeDist()), timeout: 20000 });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /sem login.*--no-auth/);
  assert.doesNotMatch(r.stdout, /archlens GUI/);

  const open = await serving(['--no-auth', base, '--host', '0.0.0.0']);
  open.child.kill('SIGTERM');
  await open.ended;

  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  const cfg = join(dir, 'archlens-gui.json');
  const auth = { issuer: 'https://login.exemplo.com', clientId: 'a', clientSecretEnv: 'T_SECRET', sessionKeyEnv: 'T_KEY', publicUrl: 'http://localhost:4321' };
  writeFileSync(cfg, JSON.stringify({ bases: [{ id: 'loja', path: base }], auth, access: { loja: {} } }));
  const { child, url, seen, ended } = await serving(['--config', cfg], { env: { T_SECRET: 'segredo-x', T_KEY: 'k'.repeat(32) } });
  while (!/aviso: ninguém/.test(seen.out)) await new Promise(r => setTimeout(r, 20)); // it comes after the address; the test's timeout ends a wait in vain
  child.kill('SIGTERM');
  await ended;
  assert.equal(url, 'http://localhost:4321');
  assert.match(seen.out, /aviso: ninguém tem acesso à base "loja"/);
  assert.match(seen.out, /login: https:\/\/login\.exemplo\.com/);
  assert.doesNotMatch(seen.out, /segredo-x|kkkk/);
});

/** `serve` running: its address, what it wrote and how it ends ([code, signal]). */
async function serving(args, { cwd = ROOT, env = {} } = {}) {
  const child = spawn(process.execPath, [CLI, 'serve', ...args, '--port', '0'], { cwd, env: { ...serveEnv(fakeDist()), ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const seen = { out: '' };
  const ended = new Promise(res => child.on('exit', (code, signal) => res([code, signal])));
  child.stderr.on('data', d => { seen.out += d; });
  const url = await new Promise((res, rej) => {
    child.stdout.on('data', d => { seen.out += d; const m = seen.out.match(/^archlens GUI: (http:\/\/\S+)$/m); if (m) res(m[1]); });
    void ended.then(() => rej(new Error('saiu: ' + seen.out)));
  });
  return { child, url, seen, ended, done: ended.then(([code]) => code) };
}

/** `serve` over a gbrain base whose push does not end: it waits for `solta` to exist. The write is under way when it returns. */
async function stuckWrite() {
  const top = mkdtempSync(join(tmpdir(), 'archlens-preso-'));
  const at = f => join(top, f);
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', LC_ALL: 'C' };
  const git = (cwd, ...args) => {
    const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git(top, 'init', '-q', '--bare', '-b', 'main', at('remoto.git'));
  git(top, 'clone', '-q', at('remoto.git'), at('clone'));
  git(at('clone'), 'config', 'user.name', 'ana');
  cpSync(join(ROOT, 'examples/telemedicina/architecture'), at('base'), { recursive: true });
  git(at('clone'), 'config', 'user.email', 'ana@example.com');
  const r = spawnSync(process.execPath, [CLI, 'store', 'convert', at('base'), '--to', 'gbrain', '--mode', 'git', '--repo', at('clone')], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const real = spawnSync('which', ['git'], { encoding: 'utf8' }).stdout.trim();
  mkdirSync(at('bin'));
  writeFileSync(at('bin/git'), `#!/bin/sh
for a in "$@"; do if [ "$a" = push ]; then
  touch '${at('preso')}'
  i=0; while [ ! -e '${at('solta')}' ] && [ $i -lt 200 ]; do sleep 0.1; i=$((i+1)); done
fi; done
exec '${real}' "$@"
`);
  chmodSync(at('bin/git'), 0o755);
  const before = git(at('remoto.git'), 'rev-parse', 'main');
  const srv = await serving([at('base'), '--llm', 'anthropic', '--plan'], { cwd: top, env: { ...env, ANTHROPIC_API_KEY: 'x', PATH: `${at('bin')}:${process.env.PATH}` } });
  const [{ id }] = await (await fetch(`${srv.url}/api/bases`)).json();
  const post = (path, body) => fetch(`${srv.url}/api/bases/${id}/plan/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const edited = await (await post('edit', { edit: { op: 'properties', id: 'tele.api', properties: { dono: 'ana' } } })).json();
  assert.ok(edited.opsHash, JSON.stringify(edited));
  post('apply', { draft: edited.draft, confirm: edited.opsHash }).catch(() => {}); // the connection is cut when the server closes
  for (let i = 0; i < 200 && !existsSync(at('preso')); i++) await new Promise(ok => setTimeout(ok, 50));
  assert.ok(existsSync(at('preso')), 'a gravação chegou ao push');
  return { ...srv, release: () => writeFileSync(at('solta'), ''), pushed: () => git(at('remoto.git'), 'rev-parse', 'main') !== before };
}
const POSIX = { skip: process.platform === 'win32' && 'sinais e git de mentira só no POSIX', timeout: 60000 };

test('serve: Ctrl+C durante uma gravação espera ela terminar', POSIX, async () => {
  const { child, seen, ended, release, pushed } = await stuckWrite();
  child.kill('SIGINT');
  await new Promise(r => setTimeout(r, 1500));
  assert.deepEqual([child.exitCode, child.signalCode], [null, null], 'espera a gravação');
  assert.match(seen.out, /Ctrl\+C de novo/);
  release();
  assert.deepEqual(await ended, [0, null]);
  assert.ok(pushed(), 'a gravação terminou');
});

test('serve: o segundo Ctrl+C sai na hora, mesmo com a gravação presa', POSIX, async () => {
  const { child, ended, release } = await stuckWrite();
  try {
    child.kill('SIGINT');
    await new Promise(r => setTimeout(r, 500));
    assert.deepEqual([child.exitCode, child.signalCode], [null, null]);
    const t0 = performance.now();
    child.kill('SIGINT');
    const how = await ended;
    assert.ok(performance.now() - t0 < 2000, `levou ${Math.round(performance.now() - t0)} ms`);
    assert.deepEqual(how, [null, 'SIGINT'], 'o shell mostra 130');
  } finally { release(); }
});

test('serve --llm: sem chave (ambiente vazio e sem .env) sai com 1 citando ANTHROPIC_API_KEY e .env', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'archlens-'));
  const r = spawnSync(process.execPath, [CLI, 'serve', join(ROOT, 'examples/loja-online/architecture'), '--port', '0', '--llm', 'anthropic'],
    { encoding: 'utf8', cwd, env: { ...serveEnv(fakeDist()), ANTHROPIC_API_KEY: '' }, timeout: 20000 });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /ANTHROPIC_API_KEY/);
  assert.match(r.stderr, /\.env/);
  assert.doesNotMatch(r.stdout, /archlens GUI/);
});

test('serve --config com llm e sem chave: sobe com a busca desligada e avisa a variável', { timeout: 30000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  const cfg = join(dir, 'archlens-gui.json');
  writeFileSync(cfg, JSON.stringify({ bases: [{ id: 'loja', path: join(ROOT, 'examples/loja-online/architecture') }], llm: { provider: 'anthropic' } }));
  const child = spawn(process.execPath, [CLI, 'serve', '--config', cfg, '--port', '0'],
    { cwd: dir, env: { ...serveEnv(fakeDist()), ANTHROPIC_API_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stderr.on('data', d => { out += d; });
  try {
    const url = await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('sem URL: ' + out)), 20000);
      child.stdout.on('data', d => { out += d; const m = out.match(/^archlens GUI: (http:\/\/\S+)$/m); if (m) { clearTimeout(t); res(m[1]); } });
      child.on('exit', () => { clearTimeout(t); rej(new Error('saiu: ' + out)); });
    });
    const info = (await (await fetch(url + '/api/info')).json()).ask;
    assert.equal(info.enabled, false);
    assert.match(info.reason, /ANTHROPIC_API_KEY/);
    await new Promise(r => setTimeout(r, 100));
  } finally { child.kill('SIGTERM'); }
  assert.match(out, /aviso: busca em texto desligada: defina ANTHROPIC_API_KEY/);
});

test('serve --llm --env-file: sobe, cita o arquivo e nunca a chave', { timeout: 30000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  const envFile = join(dir, 'chave.env');
  writeFileSync(envFile, 'ANTHROPIC_API_KEY=sk-x\n');
  const child = spawn(process.execPath, [CLI, 'serve', join(ROOT, 'examples/loja-online/architecture'), '--port', '0', '--llm', 'anthropic', '--env-file', envFile],
    { cwd: dir, env: { ...serveEnv(fakeDist()), ANTHROPIC_API_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stderr.on('data', d => { out += d; });
  try {
    const url = await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('sem URL: ' + out)), 20000);
      child.stdout.on('data', d => { out += d; const m = out.match(/^archlens GUI: (http:\/\/\S+)$/m); if (m) { clearTimeout(t); res(m[1]); } });
      child.on('exit', () => { clearTimeout(t); rej(new Error('saiu: ' + out)); });
    });
    assert.equal((await (await fetch(url + '/api/info')).json()).ask.enabled, true);
  } finally { child.kill('SIGTERM'); }
  assert.ok(out.includes(`busca em texto: anthropic claude-haiku-5-5 (chave de ANTHROPIC_API_KEY, ${envFile})`), out);
  assert.ok(!out.includes('sk-x'));
});

test('check de um vault: editar o texto de uma página pede archlens build; build deixa em dia', () => {
  const dir = setup();
  const arch = join(dir, 'architecture');
  setOutputs(arch, ['document', 'diagrams']);
  assert.ok([0, 3].includes(run(['build', 'architecture'], dir).status));
  assert.equal(run(['store', 'convert', 'architecture', '--to', 'markdown'], dir).status, 0);
  assert.equal(run(['check', 'architecture'], dir).status, 0);
  const page = join(arch, 'application-component', 'loja.api.md');
  writeFileSync(page, readFileSync(page, 'utf8').trimEnd() + '\n\nTexto escrito à mão.\n');
  const c = run(['check', 'architecture'], dir);
  assert.equal(c.status, 1);
  assert.match(c.stdout, /architecture\.html desatualizado[^\n]*rode "archlens build architecture"/);
  assert.match(c.stdout, /ARCHITECTURE\.md desatualizado/);
  const b = run(['build', 'architecture'], dir);
  assert.ok([0, 3].includes(b.status), b.stderr);
  assert.match(readFileSync(join(dir, 'ARCHITECTURE.md'), 'utf8'), /Texto escrito à mão\./);
  assert.equal(run(['check', 'architecture'], dir).status, 0);
});

test('render e deliver de um vault com texto levam o bloco da documentação; base JSON não', () => {
  const dir = setup();
  const page = join(dir, 'architecture', 'application-component', 'loja.api.md');
  const docsOf = f => { const m = readFileSync(f, 'utf8').match(/<script id="archlens-docs" type="application\/json">([\s\S]*?)<\/script>/); return m ? JSON.parse(m[1]) : undefined; };
  assert.equal(run(['render', 'architecture', '--out', 'json.html'], dir).status, 0);
  assert.equal(docsOf(join(dir, 'json.html')), undefined);
  assert.equal(run(['store', 'convert', 'architecture', '--to', 'markdown'], dir).status, 0);
  writeFileSync(page, readFileSync(page, 'utf8').trimEnd() + '\n\nTexto **da API** escrito à mão.\n');
  const r = run(['render', 'architecture', '--out', 'vault.html'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(docsOf(join(dir, 'vault.html'))['loja.api'], /<strong>da API<\/strong>/);
  const d = run(['deliver', 'architecture', '--out', 'deliver.html', '--shots', 'false'], dir);
  assert.ok([0, 3].includes(d.status), d.stderr);
  assert.match(docsOf(join(dir, 'deliver.html'))['loja.api'], /<strong>da API<\/strong>/);
});

/** Uma base com `views`, sem Chromium à vista: o build só grava a página. */
const buildSetup = (raw, views) => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-'));
  saveFolder(join(dir, 'architecture'), asBase({ ...raw, views }), { notes: {} });
  return dir;
};
const runNoBrowser = (args, cwd) => spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: join(cwd, 'sem-navegador') } });
const pageOf = dir => join(dir, 'architecture', 'diagrams', 'architecture.html');
const GOOD = { key: 'boa', notation: 'c4', level: 'context', scope: 'loja' };

test('CLI build: página com falha é gravada, o aviso nomeia a visão e a saída é 1', () => {
  const dir = buildSetup(shop(), [GOOD, { ...GOOD, key: 'velha', level: 'container', scope: 'cliente' }]);
  const r = runNoBrowser(['build', 'architecture'], dir);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /aviso: visão "velha" ficou fora da página: E_VIEW_SCOPE/);
  assert.match(readFileSync(pageOf(dir), 'utf8'), /class="failed-views"/);
  assert.equal(runNoBrowser(['render', 'architecture', '--out', 'r.html'], dir).status, 1);
  assert.ok(existsSync(join(dir, 'r.html')));
  assert.equal(runNoBrowser(['deliver', 'architecture', '--out', 'd.html'], dir).status, 1);
  assert.ok(existsSync(join(dir, 'd.html')));
  const none = runNoBrowser(['render', 'architecture', '--view', 'velha', '--out', 'n.html'], dir);
  assert.equal(none.status, 2);
  assert.ok(!existsSync(join(dir, 'n.html')));
});

test('CLI --strict: visão que falhou não substitui a página boa e a saída é 3', () => {
  const dir = buildSetup(shop(), [GOOD, { ...GOOD, key: 'velha', level: 'container', scope: 'cliente' }]);
  mkdirSync(join(dir, 'architecture', 'diagrams'), { recursive: true });
  const build = pageOf(dir), deliver = join(dir, 'd.html');
  // sem Chromium não há checagem visual, mas a visão que falhou já basta para recusar
  for (const [out, args] of [[build, ['build', 'architecture']], [deliver, ['deliver', 'architecture', '--out', 'd.html']]]) {
    writeFileSync(out, 'página boa');
    const r = runNoBrowser([...args, '--strict'], dir);
    assert.equal(r.status, 3, r.stderr);
    assert.match(r.stderr, /1 visão\(ões\) fora da página; saída anterior mantida \(--strict\)/);
    assert.equal(readFileSync(out, 'utf8'), 'página boa');
    assert.match(readFileSync(out.replace('.html', '.rejected.html'), 'utf8'), /class="failed-views"/);
  }
  const withBrowser = run(['deliver', 'architecture', '--out', 'd.html', '--strict'], dir);
  assert.equal(withBrowser.status, 3, withBrowser.stderr);
  assert.equal(readFileSync(deliver, 'utf8'), 'página boa');
});

test('CLI build: visão resumida avisa e sai com 0 ou 3, como hoje', () => {
  // 160 sistemas em duas unidades, cada um ligado aos três anteriores: linhas acima do limite da C4, e rápido de desenhar com --full
  const elements = [{ id: 'u0', type: 'grouping', name: 'Vendas' }, { id: 'u1', type: 'grouping', name: 'Frete' },
    ...Array.from({ length: 160 }, (_, i) => ({ id: `s${i}`, type: 'application-component', name: `S${i}`, group: `u${i % 2}`, c4: { kind: 'softwareSystem' } }))];
  const relationships = [1, 2, 3].flatMap(step => Array.from({ length: 160 - step }, (_, i) => ({ id: `r${i}-${step}`, from: `s${i + step}`, to: `s${i}`, type: 'serving' })));
  const dir = buildSetup({ name: 'Grande', model: { elements, relationships } }, [{ key: 'tudo', notation: 'c4', level: 'landscape' }]);
  const r = run(['build', 'architecture'], dir);
  assert.ok([0, 3].includes(r.status), r.stderr);
  assert.match(r.stderr, /aviso: "tudo": Mapa resumido: a visão completa tem 160 caixas e 474 ligações.*--full/);
  assert.match(readFileSync(pageOf(dir), 'utf8'), /class="summary-note"/);
  for (const [out, args] of [[join(dir, 'f.html'), ['render', 'architecture', '--out', 'f.html']],
    [join(dir, 'g.html'), ['deliver', 'architecture', '--out', 'g.html']], [pageOf(dir), ['build', 'architecture']]]) {
    const full = runNoBrowser([...args, '--full'], dir);
    assert.equal(full.status, 0, full.stderr);
    assert.doesNotMatch(full.stderr, /Mapa resumido/);
    assert.match(readFileSync(out, 'utf8'), /data-node="s159"/, args[0]);
  }
});

test('check: cada arquivo só falha na base que o mantém; nas outras é aviso', () => {
  const page = v => `<!doctype html><head><meta name="archlens-source" content="revision=0 version=${v}"></head>`;
  const cases = [
    { what: 'sem opção e sem arquivos', doc: null, status: 0, out: /✓/ },
    { what: 'sem opção, documento diferente', doc: 'velho', status: 0, out: /aviso: ARCHITECTURE\.md desatualizado[^\n]*"archlens doc architecture"/ },
    { what: 'sem opção, HTML antigo', html: page('sha256:0'), status: 0, out: /aviso: architecture\/diagrams\/architecture\.html desatualizado[^\n]*"archlens build architecture"/ },
    { what: 'document, falta', outputs: ['document'], doc: null, status: 1, out: /✗ ARCHITECTURE\.md não existe[^\n]*"archlens doc architecture"/ },
    { what: 'document, difere', outputs: ['document'], doc: 'velho', status: 1, out: /✗ ARCHITECTURE\.md desatualizado/ },
    { what: 'diagrams, falta', outputs: ['diagrams'], status: 1, out: /✗ architecture\/diagrams\/architecture\.html não existe[^\n]*"archlens build architecture"/ },
    { what: 'diagrams, sem marca', outputs: ['diagrams'], html: '<!doctype html>', status: 1, out: /✗ [^\n]*desatualizado \(revisão desconhecida\)/ },
    { what: 'diagrams, marca antiga', outputs: ['diagrams'], html: page('sha256:0'), status: 1, out: /✗ [^\n]*desatualizado \(revisão 0\)/ },
    { what: 'valor desconhecido', outputs: ['pdf'], status: 1, out: /ERRO[^\n]*pdf/ },
  ];
  for (const { what, outputs, doc, html, status, out } of cases) {
    const dir = setup();
    const md = join(dir, 'ARCHITECTURE.md');
    setOutputs(join(dir, 'architecture'), outputs);
    if (doc === null) rmSync(md); else if (doc) writeFileSync(md, readFileSync(md, 'utf8') + doc);
    if (html) { mkdirSync(join(dir, 'architecture', 'diagrams')); writeFileSync(join(dir, 'architecture', 'diagrams', 'architecture.html'), html); }
    const r = run(['check', 'architecture'], dir);
    assert.equal(r.status, status, `${what}: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout + r.stderr, out, what);
    if (outputs?.[0] === 'pdf') assert.match(JSON.parse(run(['check', 'architecture', '--json'], dir).stdout).errors[0].message, /pdf/);
  }
});

const planned = (dir, id = 'zz-xisto', name = 'Xisto Quartzo') => {
  writeFileSync(join(dir, 'x.json'), JSON.stringify({ 'archlens-delta': '1.0', source: { kind: 'manual', ref: 'x' }, summary: 'xisto',
    model: { elements: [{ id, type: 'node', name }] } }));
  assert.equal(run(['plan', 'architecture', 'x.json', '--out', 'xp.json'], dir).status, 0);
};

test('documento fora do lugar padrão: o comando sugerido é o que o atualiza', () => {
  const dir = setup();
  mkdirSync(join(dir, 'docs'));
  assert.equal(run(['doc', 'architecture', '--out', 'docs/ARQ.md'], dir).status, 0);
  rmSync(join(dir, 'ARCHITECTURE.md'));
  planned(dir);
  assert.match(run(['apply', 'docs/ARQ.md', 'xp.json'], dir).stdout, /ficaram para trás: docs\/ARQ\.md \(revisão 0\)\n {2}para atualizar: archlens doc docs\/ARQ\.md\n/);
  assert.match(run(['check', 'docs/ARQ.md'], dir).stdout, /rode "archlens doc docs\/ARQ\.md"/);
  assert.equal(run(['doc', 'docs/ARQ.md'], dir).status, 0);
  assert.match(run(['check', 'docs/ARQ.md'], dir).stdout, /✓ docs\/ARQ\.md em dia/);
  assert.ok(!existsSync(join(dir, 'ARCHITECTURE.md')));
});

test('base nova: um architecture.html alheio ao lado dela não é citado', () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-cli-'));
  writeFileSync(join(dir, 'architecture.html'), '<!doctype html>');
  writeFileSync(join(dir, 'x.json'), JSON.stringify({ 'archlens-delta': '1.0', source: { kind: 'manual', ref: 'x' }, summary: 'xisto',
    model: { elements: [{ id: 'zz-xisto', type: 'node', name: 'Xisto Quartzo' }] } }));
  assert.equal(run(['merge', 'architecture', 'x.json', '--plan', 'xp.json'], dir).status, 0);
  const r = run(['merge', 'architecture', '--apply', 'xp.json'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(dir, 'architecture', 'archlens.json')));
  assert.doesNotMatch(r.stdout, /para trás/);
});

test('apply sem a opção grava só a base e diz o que ficou para trás', () => {
  for (const how of [['apply', 'architecture', 'xp.json'], ['merge', 'architecture', '--apply', 'xp.json']]) {
    const dir = setup();
    const md = readFileSync(join(dir, 'ARCHITECTURE.md'), 'utf8');
    const html = join(dir, 'architecture', 'diagrams', 'architecture.html');
    planned(dir);
    let r = run(how, dir);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /ficaram para trás: ARCHITECTURE\.md \(revisão 0\)\n {2}para atualizar: archlens doc architecture\n/);
    assert.match(r.stdout, /git add architecture && git commit/);
    assert.doesNotMatch(r.stdout, /Gerando o ARCHITECTURE/);
    assert.equal(readFileSync(join(dir, 'ARCHITECTURE.md'), 'utf8'), md);
    assert.ok(!existsSync(html));

    mkdirSync(join(dir, 'architecture', 'diagrams'));
    writeFileSync(html, '<!doctype html>');
    planned(dir, 'zz-gnaisse', 'Gnaisse Feldspato');
    r = run(how, dir);
    assert.match(r.stdout, /ficaram para trás: ARCHITECTURE\.md \(revisão 0\), architecture\/diagrams\/architecture\.html \(revisão desconhecida\)\n {2}para atualizar: archlens build architecture\n/);
    assert.equal(readFileSync(html, 'utf8'), '<!doctype html>');

    rmSync(html); rmSync(join(dir, 'ARCHITECTURE.md'));
    planned(dir, 'zz-basalto', 'Olivina');
    r = run(how, dir);
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /para trás|para atualizar/);
    assert.ok(!existsSync(join(dir, 'ARCHITECTURE.md')));
  }
});

test('apply com a opção gera os mesmos arquivos do build, mesmo sem Chromium', () => {
  const dir = setup();
  setOutputs(join(dir, 'architecture'), ['document', 'diagrams']);
  planned(dir);
  const files = () => [join(dir, 'ARCHITECTURE.md'), join(dir, 'architecture', 'diagrams', 'architecture.html')].map(f => readFileSync(f, 'utf8'));
  const r = runNoBrowser(['apply', 'architecture', 'xp.json'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /checagem visual pulada/);
  assert.doesNotMatch(r.stdout, /para trás/);
  assert.match(r.stdout, /git add architecture ARCHITECTURE\.md &&/);
  const applied = files();
  assert.match(applied[1], /revisão 1 · /);
  assert.equal(runNoBrowser(['build', 'architecture'], dir).status, 0);
  assert.deepEqual(files(), applied);
  assert.equal(run(['check', 'architecture'], dir).status, 0);
});

test('apply: diagramas que falham não escondem a gravação', () => {
  const dir = setup();
  setOutputs(join(dir, 'architecture'), ['diagrams']);
  writeFileSync(join(dir, 'architecture', 'diagrams'), 'não é uma pasta');
  planned(dir);
  const r = runNoBrowser(['apply', 'architecture', 'xp.json'], dir);
  assert.equal(r.status, 1);
  assert.equal(changelog(dir).length, 1);
  assert.match(r.stderr, /a base foi gravada, mas[^\n]*diagramas[^]*archlens build architecture/);
});

test('apply e store convert com opção inválida não gravam nada', () => {
  const dir = setup();
  planned(dir);
  setOutputs(join(dir, 'architecture'), ['pdf']);
  const before = snapshot(dir);
  for (const args of [['apply', 'architecture', 'xp.json'], ['store', 'convert', 'architecture', '--to', 'markdown']]) {
    const r = run(args, dir);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /E_STORE_CONFIG[^]*pdf/);
    assert.deepEqual(snapshot(dir), before);
  }
  assert.equal(run(['query', 'architecture', '--element', 'loja'], dir).status, 0);
});

test('store convert sem a opção não toca o documento, e só avisa do que ficou diferente', () => {
  const dir = setup();
  const md = readFileSync(join(dir, 'ARCHITECTURE.md'), 'utf8');
  const r = run(['store', 'convert', 'architecture', '--to', 'markdown'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(join(dir, 'ARCHITECTURE.md'), 'utf8'), md);
  const same = !/desatualizado/.test(run(['check', 'architecture'], dir).stdout);
  assert.equal(/para trás/.test(r.stdout), !same);
});

test('apply com a opção: alerta de legibilidade nas visões é avisado e não muda o código de saída', t => {
  // the same crowded view on which build exits 3
  const elements = Array.from({ length: 60 }, (_, i) => ({ id: `s${i}`, type: 'application-component', name: `Sistema de nome comprido ${i}`, c4: { kind: 'softwareSystem' } }));
  const relationships = [1, 7].flatMap(step => Array.from({ length: 60 - step }, (_, i) => ({ id: `r${i}-${step}`, from: `s${i + step}`, to: `s${i}`, type: 'serving', description: 'consulta' })));
  const dir = buildSetup({ name: 'Cheia', model: { elements, relationships } }, [{ key: 'tudo', notation: 'c4', level: 'landscape' }]);
  const built = run(['build', 'architecture'], dir);
  if (/checagem visual pulada/.test(built.stderr + built.stdout)) return t.skip('sem Chromium'); // it runs in the CI job that has the browser
  assert.equal(built.status, 3);
  setOutputs(join(dir, 'architecture'), ['diagrams']);
  planned(dir);
  const r = run(['apply', 'architecture', 'xp.json'], dir);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(changelog(dir).length, 1);
});

test('--author: grava na rodada quem fez a mudança, em apply e em merge --apply', () => {
  const write = (command, ...extra) => {
    const dir = setup();
    writeFileSync(join(dir, 'd.json'), JSON.stringify(previewDelta));
    run(['plan', 'architecture', 'd.json', '--out', 'aberto.json'], dir);
    const plan = JSON.parse(readFileSync(join(dir, 'aberto.json'), 'utf8'));
    for (const it of plan.items) if ('resolution' in it && it.resolution == null) it.resolution = 'yes';
    writeFileSync(join(dir, 'aberto.json'), JSON.stringify(plan));
    assert.equal(run(['plan', 'architecture', '--answers', 'aberto.json', '--out', 'p.json'], dir).status, 0);
    const before = snapshot(dir);
    const r = run([...command, ...extra], dir);
    return { ...r, dir, intact: JSON.stringify(snapshot(dir)) === JSON.stringify(before) };
  };
  for (const command of [['apply', 'architecture', 'p.json'], ['merge', 'architecture', '--apply', 'p.json']]) {
    const signed = write(command, '--author', 'Ana Souza');
    assert.equal(signed.status, 0, signed.stderr);
    assert.equal(changelog(signed.dir).at(-1).author, 'Ana Souza');
    const plain = write(command);
    assert.equal(plain.status, 0, plain.stderr);
    assert.ok(!('author' in changelog(plain.dir).at(-1)));
    for (const [args, why] of [[[], /--author pede um nome/], [[' '], /--author pede um nome/],
      [['Ana <ana@exemplo.com>'], /--author leva só o nome, sem o email/], [['ana@exemplo.com'], /--author leva só o nome, sem o email/],
      [['Ana (ana@exemplo.com)'], /--author leva só o nome, sem o email/]]) {
      const refused = write(command, '--author', ...args);
      assert.equal(refused.status, 1);
      assert.match(refused.stderr, why);
      assert.ok(refused.intact);
    }
  }
});
