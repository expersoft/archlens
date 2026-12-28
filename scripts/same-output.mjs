#!/usr/bin/env node
// npm run same-output [-- <ref>] [--ignore-client] [--only views|cli]: proves that archlens still produces what it does in `ref` (origin/next by
// default, where this branch left it): the pages, what their script shows, the layouts, and the output, exit code and files of the commands. For the PRs
// that move code and may not change anything. --ignore-client leaves out the text of the script of the diagram and its hash, not what it does. Exit 1
// lists what differs and says where both versions are; exit 2 when `ref` does not exist.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCENES } from './same-output/cli-scenes.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
// the bases of collect.mjs, the slow ones first
const BASES = ['loja-online', 'previa', 'telemedicina', 'loja-online-vault', 'fixture-loja-online', 'repos', 'platforms', 'shop', 'mapa'];
const PARTS = { views: BASES, cli: SCENES.map(s => `cli:${s.name}`) };

const withoutClient = html => html.replace(/<script>[\s\S]*?<\/script>/g, '<script></script>').replace(/'sha256-[^']*'/g, "'sha256-'");

/** The items that differ, or that only one side has, in order. @param {Record<string, string>} a @param {Record<string, string>} b */
export function compare(a, b, { ignoreClient = false } = {}) {
  const text = (side, key) => (side[key] !== undefined && ignoreClient && key.startsWith('html/') ? withoutClient(side[key]) : side[key]);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().filter(k => text(a, k) !== text(b, k));
}

const collect = (tree, out, job) => new Promise((ok, no) => {
  const child = spawn(process.execPath, [join(ROOT, 'scripts/same-output/collect.mjs'), tree, out, job], { stdio: 'inherit' });
  child.on('error', no).on('close', status => (status ? no(new Error(`"${job}" em ${tree} terminou com ${status}`)) : ok(JSON.parse(readFileSync(out, 'utf8')))));
});

/** Where what `ref` produces is kept: it only changes with the commit, the input (bases, scenes) or this tool. */
function cacheOf(ref, part) {
  const hash = createHash('sha256').update(`${ref} ${part} ${process.version}`);
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'scripts/same-output', 'scripts/same-output.mjs', 'tests/page.mjs', 'tests/helpers', 'tests/fixtures', 'examples', 'bench/gerar.mjs'], { cwd: ROOT, encoding: 'utf8' });
  for (const f of files.split('\n').filter(f => f && existsSync(join(ROOT, f)))) hash.update(f).update(readFileSync(join(ROOT, f)));
  return join(ROOT, 'node_modules/.cache/same-output', `${hash.digest('hex').slice(0, 16)}.json`);
}

async function main(argv) {
  const only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1] : null;
  if (only !== null && !Object.hasOwn(PARTS, only)) { console.error(`--only aceita ${Object.keys(PARTS).join(', ')}`); return 2; }
  const name = argv.find((a, i) => !a.startsWith('--') && argv[i - 1] !== '--only') ?? 'origin/next';
  let ref;
  try { ref = execFileSync('git', ['merge-base', 'HEAD', name], { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' }).trim(); } catch { console.error(`não encontrei "${name}" no git`); return 2; }
  const work = mkdtempSync(join(tmpdir(), 'same-output-'));
  let keep = false;
  try {
    const before = join(work, 'antes'), cache = cacheOf(ref, only ?? 'tudo');
    const cached = existsSync(cache);
    if (!cached) {
      mkdirSync(before);
      execFileSync('tar', ['-x', '-C', before], { input: execFileSync('git', ['archive', ref], { cwd: ROOT, maxBuffer: 1 << 30 }) });
      for (const dir of ['node_modules', 'apps/gui/node_modules']) symlinkSync(join(ROOT, dir), join(before, dir));
    }
    const a = cached ? JSON.parse(readFileSync(cache, 'utf8')) : {}, b = {};
    const jobs = (only ? PARTS[only] : Object.values(PARTS).flat()).flatMap(job => [...(cached ? [] : [[before, a, job]]), [ROOT, b, job]]);
    const worker = async n => { for (let next = jobs.shift(); next; next = jobs.shift()) Object.assign(next[1], await collect(next[0], join(work, `${n}.json`), next[2])); };
    await Promise.all(Array.from({ length: Math.min(4, availableParallelism()) }, (_, n) => worker(n)));
    if (!cached) {
      rmSync(join(cache, '..'), { recursive: true, force: true }); // one is enough
      mkdirSync(join(cache, '..'), { recursive: true });
      writeFileSync(cache, JSON.stringify(a));
    }
    const differ = compare(a, b, { ignoreClient: argv.includes('--ignore-client') });
    for (const k of differ) console.log(`  ${a[k] === undefined ? 'só aqui' : b[k] === undefined ? `só em ${name}` : 'difere'}: ${k}`);
    if (differ.length) {
      keep = true;
      for (const [i, k] of differ.slice(0, 20).entries()) for (const [side, items] of [['antes', a], ['depois', b]]) writeFileSync(join(work, `${i}.${side}.txt`), `${k}\n${items[k] ?? ''}`);
      rmSync(before, { recursive: true, force: true });
      console.log(`✗ ${differ.length} de ${Object.keys(b).length} itens diferentes de ${name}; os primeiros estão em ${work}`);
      return 1;
    }
    console.log(`✓ ${Object.keys(b).length} itens iguais aos de ${name}`);
    return 0;
  } finally { if (!keep) rmSync(work, { recursive: true, force: true }); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
