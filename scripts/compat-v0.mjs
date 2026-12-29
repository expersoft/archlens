#!/usr/bin/env node
// The compatibility between the lines (P00): while the 0.x exists, it must read a base the v1 wrote and, when it writes
// to that base, lose nothing. A PR of the v1 that adds a field to the format adds it to tests/fixtures/compat-v0/delta-v1.json.
//   node scripts/compat-v0.mjs --v0 <checkout da develop-v2>
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readYaml } from './lib/scan/yaml.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FIXTURES = join(ROOT, 'tests/fixtures/compat-v0');
const isObject = v => v !== null && typeof v === 'object';

/** The paths of `before` that are missing or different in `after`. What `after` adds is fine; lists match by id, or by content. */
export function lostPaths(before, after, path = '') {
  if (Array.isArray(before)) {
    if (!Array.isArray(after)) return [path];
    return before.flatMap((item, i) => {
      if (isObject(item) && item.id !== undefined) {
        const at = `${path}[${item.id}]`;
        const match = after.find(a => a?.id === item.id);
        return match ? lostPaths(item, match, at) : [at];
      }
      return after.some(a => !lostPaths(item, a).length) ? [] : [`${path}[${i}]`];
    });
  }
  if (isObject(before)) {
    if (!isObject(after) || Array.isArray(after)) return [path];
    return Object.entries(before).flatMap(([key, value]) => {
      const at = path ? `${path}.${key}` : key;
      return key in after ? lostPaths(value, after[key], at) : [at];
    });
  }
  return before === after ? [] : [path];
}

/**
 * What the base holds: every .json parsed and, of every page, the frontmatter and the body (description and free text).
 * The generated block of the body stays out: it changes with the relations.
 */
export function snapshot(dir) {
  const out = {};
  for (const name of readdirSync(dir, { recursive: true }).map(String).sort()) {
    if (/(^|[\\/])\./.test(name)) continue;
    if (name.endsWith('.json')) out[name] = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    else if (name.endsWith('.md')) {
      const [, front, body] = /^---\n([^]*?)\n---\n([^]*)$/.exec(readFileSync(join(dir, name), 'utf8'));
      const own = body.replace(/<!-- archlens:begin -->[^]*?<!-- archlens:end -->/, '').replace(/\n{2,}/g, '\n\n').trim();
      out[name] = { ...readYaml(front)[0].data, body: own };
    }
  }
  return out;
}

/**
 * For each store: the v1 creates a base, with the options of manifest-v1.json in its archlens.json, the 0.x validates it and writes to it, the v1 reads it back. `v1` and `v0` are
 * checkouts; `tamper(dir, store)` changes the base between the two (tests only). Returns `[{ store, lost }]`.
 */
export function checkCompat({ v1, v0, tamper = () => {} }) {
  return ['json', 'markdown'].map(store => {
    const work = mkdtempSync(join(tmpdir(), 'archlens-compat-'));
    try {
      const base = join(work, 'architecture');
      const run = (line, root, ...args) => {
        const res = spawnSync(process.execPath, [join(root, 'scripts/archlens.mjs'), ...args], { cwd: work, encoding: 'utf8' });
        if (res.status !== 0) throw new Error(`base ${store}: a ${line} falhou em "${args[0]}":\n${res.stdout}${res.stderr}`);
      };
      const write = (line, root, delta) => {
        const plan = join(work, `${line}.json`);
        run(line, root, 'plan', base, join(FIXTURES, delta), '--out', plan);
        run(line, root, 'apply', base, plan, ...(line === 'v1' ? ['--author', 'Equipe de Arquitetura'] : [])); // the 0.x does not know the option
      };
      run('v1', v1, 'init', base, '--store', store, '--name', 'Compatibilidade');
      write('v1', v1, 'delta-v1.json');
      // the options of the v1 in archlens.json, which a person writes there
      const manifest = join(base, 'archlens.json');
      const read = file => JSON.parse(readFileSync(file, 'utf8'));
      writeFileSync(manifest, `${JSON.stringify({ ...read(manifest), ...read(join(FIXTURES, 'manifest-v1.json')) }, null, 2)}\n`);
      // the free text a person writes in the page that delta-v0 makes the 0.x rewrite
      if (store === 'markdown') appendFileSync(join(base, 'application-component/pedidos.md'), '\n## Notas\n\nTexto livre da equipe.\n');
      tamper(base, store);
      run('0.x', v0, 'validate', base);
      const before = snapshot(base);
      write('0.x', v0, 'delta-v0.json');
      run('v1', v1, 'validate', base);
      return { store, lost: lostPaths(before, snapshot(base)) };
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const i = process.argv.indexOf('--v0');
  try {
    if (i < 0 || !process.argv[i + 1]) throw new Error('uso: node scripts/compat-v0.mjs --v0 <checkout da develop-v2>');
    const bad = checkCompat({ v1: ROOT, v0: resolve(process.argv[i + 1]) }).filter(r => r.lost.length);
    if (bad.length) {
      throw new Error(`a 0.x perdeu dados ao gravar uma base da v1:\n${bad.flatMap(r => r.lost.map(p => `  ${r.store}: ${p}`)).join('\n')}\n`
        + 'campo novo fica em elemento, relação ou rodada, nunca no topo do model.json');
    }
    console.log('✓ a 0.x lê e preserva a base gravada pela v1 (json e markdown)');
  } catch (e) {
    console.error(`archlens compat-v0: ${e.message}`);
    process.exitCode = 1;
  }
}
