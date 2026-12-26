#!/usr/bin/env node
// Brings develop-v2 (0.x, fixes only) into next (v1) in one command: a real merge, with the files where the two lines always
// diverge (version, plugin manifests, archlens-ask, changelog) solved by rule. No push, no PR. See CONTRIBUTING.md.
//   node scripts/forward-merge.mjs              starts it, on a new branch from origin/next
//   node scripts/forward-merge.mjs --continue   finishes it after the conflicts are solved by hand
//   node scripts/forward-merge.mjs --check      the lock in the CI of next: exit 1 while a commit of develop-v2 is missing
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FROM = 'develop-v2';
const TO = 'next';
const PREFIX = 'chore/forward-merge-';
const VERSIONED = ['package.json', 'package-lock.json'];
// Generated from the rest: next keeps its own until the generators run on the merged tree.
const GENERATED = ['.claude-plugin/plugin.json', '.claude-plugin/marketplace.json', 'portable/archlens-ask/REFERENCE.md', 'portable/archlens-ask/eval/gabarito'];

const forwardError = (code, message, extra) => Object.assign(new Error(message), { code }, extra);
const list = out => out.split('\n').filter(Boolean);

/** package.json or package-lock.json text with the package version (and nothing else) replaced. */
export function withVersion(text, version) {
  const json = JSON.parse(text);
  json.version = version;
  if (json.packages?.['']) json.packages[''].version = version;
  return `${JSON.stringify(json, null, 2)}\n`;
}

const SECTION = /^## \[(\d[^\]]*)\]/;
const LINK = /^\[(\d[^\]]*)\]: /;

/** The versions of `lines` in order, each with its [start, end) lines. */
function blocks(lines, re) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = re.exec(lines[i]);
    if (!m) continue;
    let end = i + 1;
    if (re === SECTION) while (end < lines.length && !lines[end].startsWith('## ') && !/^\[[^\]]+\]: /.test(lines[end])) end++;
    out.push({ version: m[1], start: i, end });
  }
  return out;
}

/**
 * `ours` plus the closed version sections (and their links) that only `theirs` has, each right above the section that
 * follows it in `theirs`. "[Não lançado]" of `theirs` stays out: its entries arrive with the release that closes them.
 */
export function mergeChangelog(ours, theirs) {
  const lines = ours.split('\n');
  const from = theirs.split('\n');
  for (const re of [SECTION, LINK]) {
    let next = null; // the version that follows in theirs, already in lines
    for (const b of blocks(from, re).reverse()) {
      const mine = blocks(lines, re);
      if (!mine.some(m => m.version === b.version)) {
        const anchor = mine.find(m => m.version === next) ?? { start: mine.at(-1)?.end ?? lines.length };
        lines.splice(anchor.start, 0, ...from.slice(b.start, b.end));
      }
      next = b.version;
    }
  }
  return lines.join('\n');
}

/** Whether a git command that answers by exit code (0 yes, 1 no) says yes. Any other failure goes up. */
function says(exec, ...args) {
  try {
    exec('git', args);
    return true;
  } catch (e) {
    if (e.status === 1) return false;
    throw e;
  }
}

const fetchLines = exec => exec('git', ['fetch', '-q', 'origin', ...[FROM, TO].map(b => `+refs/heads/${b}:refs/remotes/origin/${b}`)]);
const contains = (exec, commit) => says(exec, 'merge-base', '--is-ancestor', `origin/${FROM}`, commit);

/** Three-way merge of a package file with the version of next on the three sides. Returns `{ text, clean }`. */
function mergeVersioned(exec, file, base) {
  const show = ref => exec('git', ['show', `${ref}:${file}`]);
  const ours = show('HEAD');
  const { version } = JSON.parse(ours);
  const dir = mkdtempSync(join(tmpdir(), 'archlens-merge-'));
  try {
    const paths = [[TO, ours], ['base', withVersion(show(base), version)], [FROM, withVersion(show('MERGE_HEAD'), version)]].map(([name, text]) => {
      writeFileSync(join(dir, name), text);
      return join(dir, name);
    });
    try {
      return { text: exec('git', ['merge-file', '-p', '-L', TO, '-L', 'base', '-L', FROM, ...paths]), clean: true };
    } catch (e) {
      // merge-file exits with the number of conflicts, and with 255 on a real error
      if (!(e.status > 0 && e.status < 128)) throw e;
      return { text: String(e.stdout), clean: false };
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Solves the files where the two lines always diverge. Returns the package files that still have a real conflict. */
function solveKnown(root, exec) {
  const base = exec('git', ['merge-base', 'HEAD', 'MERGE_HEAD']).trim();
  const left = [];
  for (const file of VERSIONED) {
    const { text, clean } = mergeVersioned(exec, file, base);
    writeFileSync(join(root, file), text);
    if (clean) exec('git', ['add', file]);
    else left.push(file);
  }
  const log = ref => exec('git', ['show', `${ref}:CHANGELOG.md`]);
  writeFileSync(join(root, 'CHANGELOG.md'), mergeChangelog(log('HEAD'), log('MERGE_HEAD')));
  exec('git', ['add', 'CHANGELOG.md']);
  const mine = GENERATED.filter(path => exec('git', ['ls-tree', '--name-only', 'HEAD', path]).trim());
  exec('git', ['checkout', 'HEAD', '--', ...mine]);
  return left;
}

const unmerged = exec => list(exec('git', ['diff', '--name-only', '--diff-filter=U']));

/** Staged files that still carry a conflict marker. */
function marked(root, exec) {
  const staged = list(exec('git', ['-c', 'core.quotePath=false', 'diff', '--cached', '--name-only', '--diff-filter=d', 'HEAD']));
  return staged.filter(file => /^(<{7}|>{7}) /m.test(readFileSync(join(root, file), 'utf8')));
}

function refuseConflicts(files) {
  if (!files.length) return;
  throw forwardError('E_FORWARD_CONFLICT', `falta resolver à mão:\n${files.map(f => `  ${f}`).join('\n')}\n`
    + 'resolva, marque com "git add" e rode "npm run forward-merge -- --continue" ("git merge --abort" desiste)', { files });
}

/**
 * Merges origin/develop-v2 into a new branch from origin/next, or finishes (`resume`) one that stopped on conflicts.
 * `exec(cmd, args)` runs a command in `root`, returns its stdout and throws with `status` when it fails.
 * Returns `{ status: 'up-to-date' | 'merged', branch }`.
 */
export function forwardMerge({ root, exec, resume = false }) {
  const open = says(exec, 'rev-parse', '-q', '--verify', 'MERGE_HEAD');
  let branch = exec('git', ['branch', '--show-current']).trim();
  if (resume) {
    if (!open || !branch.startsWith(PREFIX)) throw forwardError('E_FORWARD_STATE', 'não há forward-merge aberto nesta branch: rode "npm run forward-merge" sem --continue');
    refuseConflicts(unmerged(exec));
  } else {
    if (open) throw forwardError('E_FORWARD_STATE', 'há um merge aberto: conclua com "npm run forward-merge -- --continue" ou desista com "git merge --abort"');
    if (exec('git', ['status', '--porcelain']).trim()) throw forwardError('E_FORWARD_DIRTY', 'a árvore tem mudanças não commitadas: rode a partir de um checkout limpo');
    fetchLines(exec);
    if (contains(exec, `origin/${TO}`)) return { status: 'up-to-date', branch: null };
    branch = `${PREFIX}${exec('git', ['rev-parse', '--short=7', `origin/${FROM}`]).trim()}`;
    if (says(exec, 'show-ref', '--verify', '-q', `refs/heads/${branch}`)) {
      throw forwardError('E_FORWARD_STATE', `a branch ${branch} já existe: envie-a, se o merge já está nela, ou apague-a para recomeçar`);
    }
    exec('git', ['switch', '-q', '-c', branch, '--no-track', `origin/${TO}`]);
    // 30%: a module of next is the .mjs of the 0.x renamed and full of types; below git's 50% the fix would stay in the .mjs
    says(exec, 'merge', '-q', '--no-ff', '--no-commit', '-X', 'find-renames=30%', `origin/${FROM}`); // exit 1 is a conflict: solved below, or listed
    const left = solveKnown(root, exec);
    refuseConflicts([...new Set([...left, ...unmerged(exec)])]);
  }
  exec('git', ['add', '-u']);
  refuseConflicts(marked(root, exec));
  // Again, because a package file solved by hand may have come with the version of the 0.x: the checks would not notice.
  const { version } = JSON.parse(exec('git', ['show', 'HEAD:package.json']));
  for (const file of VERSIONED) writeFileSync(join(root, file), withVersion(readFileSync(join(root, file), 'utf8'), version));
  // node_modules is from whatever branch was checked out before: the generators need the dependencies of the merged tree.
  for (const [cmd, ...args] of [['npm', 'ci'], ['npm', '--prefix', 'apps/gui', 'ci'], ['node', 'scripts/sync-plugin.mjs'], ['npm', 'run', 'ask']]) {
    try {
      exec(cmd, args);
    } catch (e) {
      throw forwardError('E_FORWARD_STEP', `"${[cmd, ...args].join(' ')}" falhou, e o merge continua aberto em ${branch}: corrija, marque com "git add" `
        + 'e rode "npm run forward-merge -- --continue" ("git merge --abort" desiste)', { cause: e });
    }
  }
  exec('git', ['add', '-u']);
  exec('git', ['add', '--', ...GENERATED.filter(path => existsSync(join(root, path)))]); // new ones too; a loose file of the user stays out
  exec('git', ['commit', '-q', '-m', `chore(forward-merge): ${FROM} ${branch.slice(PREFIX.length)} na ${TO}`]);
  try {
    exec('npm', ['run', 'ci']);
  } catch (e) {
    throw forwardError('E_FORWARD_CI', `o merge está commitado em ${branch}, mas "npm run ci" falhou: corrija num commit novo antes de enviar`, { cause: e });
  }
  return { status: 'merged', branch };
}

/**
 * How many commits of develop-v2 are missing. Zero when HEAD or the current origin/next has them all: the second lets a
 * PR opened before the forward-merge pass with a re-run, which GitHub runs on the same commit as before.
 */
export function pendingCommits({ exec }) {
  fetchLines(exec);
  if (contains(exec, 'HEAD') || contains(exec, `origin/${TO}`)) return 0;
  return Number(exec('git', ['rev-list', '--count', `HEAD..origin/${FROM}`]).trim());
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const exec = (cmd, args) => execFileSync(cmd, args, {
    cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', cmd === 'git' ? 'pipe' : 'inherit', 'inherit'],
  });
  try {
    if (process.argv.includes('--check')) {
      const n = pendingCommits({ exec });
      if (n) throw forwardError('E_FORWARD_PENDING', `faltam ${n} commit(s) da ${FROM} na ${TO}: rode "npm run forward-merge"; depois do merge dele, rode este job de novo`);
      console.log(`✓ a ${TO} tem tudo da ${FROM}`);
      process.exit(0);
    }
    const { status, branch } = forwardMerge({ root, exec, resume: process.argv.includes('--continue') });
    if (status === 'up-to-date') console.log(`= a ${TO} já tem tudo da ${FROM}`);
    else console.log(`✓ ${FROM} mesclada na branch ${branch}\n  próximo: git push -u origin ${branch}\n  e um PR para a ${TO}, com merge commit (nunca squash nem rebase)`);
  } catch (e) {
    console.error(`archlens forward-merge: ${e.message}`);
    process.exitCode = 1;
  }
}
