// The exit code of the CLI and its error line: a script or a CI job reads the code, a person the line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { initBase } from '../scripts/lib/store/config.ts';
import { openStore, resolveBase } from '../scripts/lib/store/index.ts';
import { fakeGbrain } from './helpers/fake-gbrain.mjs';
import { setOutputs } from './helpers.mjs';

const CLI = fileURLToPath(new URL('../scripts/archlens.mjs', import.meta.url));
const BASE = fileURLToPath(new URL('../examples/loja-online/architecture', import.meta.url));

/** A folder with the base `architecture`, the gbrain MCP base `mcp` and some bad files. */
const inWorld = fn => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-exit-'));
  try {
    cpSync(BASE, join(dir, 'architecture'), { recursive: true });
    initBase(join(dir, 'mcp'), { name: 'Empresa', store: { kind: 'gbrain', mode: 'mcp', server: 'gbrain' } });
    const { remote } = openStore(resolveBase(join(dir, 'mcp'))), gbrain = fakeGbrain(); // its mirror in step with an empty gbrain
    for (let req = remote.pull(); req;) req = remote.pullIngest([gbrain.run(req)]).request;
    writeFileSync(join(dir, 'quebrado.json'), '{ "a": ');
    mkdirSync(join(dir, 'velha'));
    writeFileSync(join(dir, 'velha', 'archlens.json'), '{ "a": ');
    writeFileSync(join(dir, 'tipo.json'), JSON.stringify({ 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'r' }, model: { elements: [{ id: 'novo', type: 'naoexiste', name: 'Novo' }] } }));
    return fn({ dir, run: args => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', timeout: 60000 }) });
  } finally { rmSync(dir, { recursive: true, force: true }); }
};

const REFUSED = [
  [['plan', 'architecture', 'falta.json', '--out', 'p.json'], 1, /arquivo não encontrado: falta\.json/],
  [['plan', 'architecture', 'quebrado.json', '--out', 'p.json'], 1, /quebrado\.json: JSON inválido/],
  [['plan', 'architecture', '--answers', 'falta.json', '--out', 'p.json'], 1, /arquivo não encontrado: falta\.json/],
  [['plan', 'architecture', 'tipo.json', '--answers', 'tipo.json', '--out', 'p.json'], 2, /E_PLAN_SCHEMA/],
  [['show', 'architecture', 'falta.json'], 1, /arquivo não encontrado: falta\.json/],
  [['show', 'architecture', 'tipo.json'], 2, /E_PLAN_SCHEMA/],
  [['apply', 'architecture', 'falta.json'], 1, /arquivo não encontrado: falta\.json/],
  [['apply', 'architecture', 'tipo.json'], 2, /E_PLAN_SCHEMA/],
  [['merge', 'architecture', 'falta.json', '--plan', 'p.json'], 1, /arquivo não encontrado: falta\.json/],
  [['merge', 'architecture', '--apply', 'falta.json'], 1, /arquivo não encontrado: falta\.json/],
  [['render', 'architecture', '--delta', 'falta.json', '--out', 'x.html'], 1, /arquivo não encontrado: falta\.json/],
  [['render', 'architecture', '--delta', 'quebrado.json', '--out', 'x.html'], 1, /JSON inválido/],
  [['render', 'architecture', '--spec', '{', '--out', 'x.html'], 1, /--spec inválido/],
  [['resolve', 'architecture', '--view', 'naoexiste'], 1, /visão "naoexiste" não existe/],
  [['apply', 'mcp', '--receipts', 'falta.json'], 1, /arquivo não encontrado: falta\.json/],
  [['apply', 'mcp', '--receipts', 'tipo.json'], 2, /E_/],
  [['remote', 'mcp', 'pull', '--ingest', 'falta.json'], 1, /arquivo não encontrado: falta\.json/],
  [['scan', '--from', 'falta.json'], 1, /arquivo não encontrado: falta\.json/],
  [['scan', '--from', 'quebrado.json'], 1, /JSON inválido/],
  [['query', 'architecture', '--element', 'loja', '--depth', '0'], 1, /--depth aceita/],
  [['query', 'architecture', '--spec', '{'], 1, /--spec inválido/],
  [['migrate', 'velha'], 1, /JSON inválido/],
  [['naoexiste'], 1, /comando desconhecido "naoexiste"/],
];

test('recusa: o código de sempre e uma linha "archlens: …" só', () => inWorld(({ dir, run }) => {
  for (const [args, code, message] of REFUSED) {
    const r = run(args), name = args.join(' ');
    assert.equal(r.status, code, `${name}: ${r.stderr}`);
    assert.match(r.stderr, message, name);
    assert.equal(r.stderr.match(/^archlens: /gm)?.length, 1, `${name}: ${r.stderr}`);
    assert.doesNotMatch(r.stderr, /\n\s+at /, name);
  }
  assert.ok(!existsSync(join(dir, 'p.json')), 'nenhum plano gravado');
}));

test('plano bloqueado: sai gravado, com 2 e sem linha de erro', () => inWorld(({ dir, run }) => {
  for (const args of [['plan', 'architecture', 'tipo.json', '--out', 'p.json'], ['merge', 'architecture', 'tipo.json', '--plan', 'p.json']]) {
    const r = run(args);
    assert.deepEqual([r.status, r.stderr], [2, ''], args[0]);
    assert.ok(JSON.parse(readFileSync(join(dir, 'p.json'), 'utf8')).blocked);
    rmSync(join(dir, 'p.json'));
  }
}));

test('validate: 0 numa base válida e 2 com erro; check: 1 com o documento mantido atrasado', () => inWorld(({ dir, run }) => {
  assert.equal(run(['validate', 'architecture']).status, 0);
  const base = join(dir, 'architecture');
  setOutputs(base, []);
  assert.equal(run(['doc', 'architecture']).status, 0);
  writeFileSync(join(dir, 'ARCHITECTURE.md'), readFileSync(join(dir, 'ARCHITECTURE.md'), 'utf8') + '\neditado\n');
  assert.equal(run(['check', 'architecture']).status, 0, 'atrasado, mas não mantido');
  setOutputs(base, ['document']);
  const r = run(['check', 'architecture']);
  assert.deepEqual([r.status, r.stderr], [1, '']);
  const file = join(base, 'model.json');
  const model = JSON.parse(readFileSync(file, 'utf8'));
  model.elements[0].type = 'naoexiste';
  writeFileSync(file, JSON.stringify(model));
  assert.equal(run(['validate', 'architecture']).status, 2);
}));

// An error is an exception that only main turns into an exit code: a process.exit inside a `try` would end there, and a
// `catch` that made a new error of a CliError would change its code.
const SCRIPTS = fileURLToPath(new URL('../scripts', import.meta.url));
const code = f => readFileSync(join(SCRIPTS, f), 'utf8').replace(/^\s*(\/\/|\/?\*).*$/gm, '');
const parts = () => readdirSync(join(SCRIPTS, 'lib/cli'), { recursive: true }).filter(f => f.endsWith('.ts')).map(f => `lib/cli/${f.replaceAll('\\', '/')}`);

test('só o main encerra o processo; no lib/cli, só o Ctrl+C do serve', () => {
  assert.ok(parts().length > 10);
  assert.equal(code('cli.ts').match(/process\.exit\(/g).length, 1);
  assert.deepEqual(parts().filter(f => /process\.exit\(/.test(code(f)) && f !== 'lib/cli/commands/serve.ts'), []);
  assert.deepEqual(parts().filter(f => /process\.exitCode/.test(code(f))), []);
});

test('nenhum catch chama fail: é failFrom, que repassa um CliError; fora o de um JSON.parse, que não lança nenhum', () => {
  const wrong = [];
  for (const f of ['cli.ts', ...parts()]) {
    const visit = n => {
      if (ts.isTryStatement(n) && n.catchClause && /\bfail\(/.test(n.catchClause.block.getText()) && !/^\{ (return|v =) JSON\.parse\([^;]*; \}$/.test(n.tryBlock.getText())) wrong.push(`${f}: ${n.catchClause.getText()}`);
      ts.forEachChild(n, visit);
    };
    visit(ts.createSourceFile(f, readFileSync(join(SCRIPTS, f), 'utf8'), ts.ScriptTarget.Latest, true));
  }
  assert.deepEqual(wrong, []);
});

test('failFrom repassa um CliError intacto e dá o código ao resto', async () => {
  const { CliError, fail, failFrom } = await import('../scripts/lib/cli/errors.ts');
  assert.throws(() => { try { fail('x', 3); } catch (e) { failFrom(e, 2); } }, e => e instanceof CliError && e.exitCode === 3 && e.message === 'x');
  assert.throws(() => failFrom(new Error('y'), 2), e => e instanceof CliError && e.exitCode === 2 && e.message === 'y');
  assert.throws(() => failFrom(new Error('y')), e => e.exitCode === 1);
});
