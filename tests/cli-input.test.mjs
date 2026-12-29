// Command lines and files the CLI has to refuse, or survive, with its own message.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from '../scripts/lib/cli/args.ts';

const CLI = fileURLToPath(new URL('../scripts/archlens.mjs', import.meta.url));
const BASE = fileURLToPath(new URL('../examples/loja-online/architecture', import.meta.url));
const world = () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-input-'));
  cpSync(BASE, join(dir, 'architecture'), { recursive: true });
  const write = (name, value) => { writeFileSync(join(dir, name), JSON.stringify(value)); return name; };
  const run = (args, env) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, ...env }, timeout: 60000 });
  return { dir, write, run };
};
const noTrace = r => { assert.doesNotMatch(r.stderr, /TypeError|\n\s+at |Cannot |is not (iterable|a function)/); assert.notEqual(r.status, 0); };

test('--no-auth e --open não tomam o argumento seguinte como valor', () => {
  assert.deepEqual(parseArgs(['serve', '--no-auth', 'base']), { _: ['serve', 'base'], 'no-auth': true });
  assert.deepEqual(parseArgs(['serve', '--open', 'base']), { _: ['serve', 'base'], open: true });
  assert.deepEqual(parseArgs(['serve', 'base', '--port', '1']), { _: ['serve', 'base'], port: '1' });
});

test('query --via refuses a relationship type that does not exist, naming the valid ones', () => {
  const { run } = world();
  const r = run(['query', 'architecture', '--element', 'loja.pedidos', '--via', 'serving,naoexiste']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /E_QUERY_VIA.*"naoexiste".*serving/);
  assert.equal(r.stdout, '');
  assert.equal(run(['query', 'architecture', '--element', 'loja.pedidos', '--via', 'serving, flow']).status, 0);
});

test('scan --from refuses a file that is not an inventory', () => {
  const { write, run } = world();
  const head = { 'archlens-inventory': '1.0', repo: { path: '/r', name: 'r' }, files: {}, skipped: [], facts: [] };
  const wrong = [null, {}, [], 't', { ...head, facts: 'x' }, { ...head, facts: [null] }, { ...head, repo: null }, { ...head, files: null }, { ...head, skipped: 1 }];
  for (const v of wrong) {
    const from = write('inv.json', v);
    for (const more of [[], ['--as', 'system', '--delta', 'd.json']]) {
      const r = run(['scan', '--from', from, '--base', 'architecture', ...more]);
      noTrace(r);
      assert.match(r.stderr, /E_SCAN_INVENTORY/, JSON.stringify(v));
    }
  }
});

test('a plan or delta file of another shape is refused with its code', () => {
  const { write, run } = world();
  for (const v of [null, {}, [], 't', { 'archlens-plan': '1.0' }, { 'archlens-plan': '1.0', items: [null], delta: { 'archlens-delta': '1.0' } }]) {
    const f = write('p.json', v);
    for (const args of [['merge', 'architecture', '--apply', f], ['render', 'architecture', '--plan', f, '--out', 'x.html'],
      ['apply', 'architecture', f], ['show', 'architecture', f]]) {
      const r = run(args);
      noTrace(r);
      assert.match(r.stderr, /E_PLAN_SCHEMA/, `${args[0]} ${JSON.stringify(v)}: ${r.stderr}`);
    }
    if (v === null || !v['archlens-plan']) {
      const r = run(['render', 'architecture', '--delta', f, '--out', 'x.html']);
      noTrace(r);
      assert.match(r.stderr, /E_DELTA_SCHEMA/, `--delta ${JSON.stringify(v)}: ${r.stderr}`);
    }
  }
});

test('resolve --spec with an invalid view says why, without a stack', () => {
  const { run } = world();
  for (const spec of ['null', '3', '{"key":"x","notation":"nada"}']) {
    const r = run(['resolve', 'architecture', '--spec', spec]);
    noTrace(r);
    assert.match(r.stderr, /^archlens: E_VIEW_/);
  }
});

test('a plan whose round lost its lists is written and reported as written', () => {
  const { dir, write, run } = world();
  write('d.json', { 'archlens-delta': '1.0', summary: 'x', model: { elements: [{ id: 'loja.pedidos', description: 'Texto novo' }] } });
  assert.equal(run(['plan', 'architecture', 'd.json', '--out', 'p.json']).status, 0);
  let plan = JSON.parse(readFileSync(join(dir, 'p.json'), 'utf8'));
  if (plan.state !== 'final') {
    for (const it of plan.items) if (it.class === 'conflict') it.resolution = 'take';
    write('q.json', plan);
    assert.equal(run(['plan', 'architecture', '--answers', 'q.json', '--out', 'p.json']).status, 0);
    plan = JSON.parse(readFileSync(join(dir, 'p.json'), 'utf8'));
  }
  assert.equal(plan.state, 'final');
  for (const e of [plan.entry, plan.ops.find(o => o.op === 'appendHistory').entry]) for (const k of ['status', 'added', 'changed', 'removed']) delete e[k];
  write('p.json', plan);
  const r = run(['apply', 'architecture', 'p.json']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\+0 ~0 −0/);
  assert.match(r.stdout, /commit sugerido/);
});

test('serve --port without a value is refused before the server starts', () => {
  const { dir, run } = world();
  mkdirSync(join(dir, 'dist'));
  writeFileSync(join(dir, 'dist', 'index.html'), '');
  const r = run(['serve', 'architecture', '--port'], { ARCHLENS_GUI_DIST: join(dir, 'dist') });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--port aceita um número/);
});

test('--title without a value keeps the default title', () => {
  const { dir, run } = world();
  assert.equal(run(['render', 'architecture', '--view', 'landscape', '--out', 'x.html', '--title']).status, 0);
  assert.doesNotMatch(readFileSync(join(dir, 'x.html'), 'utf8'), /<title>true/);
});

test('"--_" is refused, not read as the list of arguments', () => {
  const r = world().run(['validate', '--_', 'x', 'architecture']);
  noTrace(r);
  assert.match(r.stderr, /opção desconhecida "--_"/);
});
