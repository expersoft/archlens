// scripts/forward-merge.mjs: brings develop-v2 (0.x) into next (v1), and the check that CI uses as a lock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { forwardMerge, mergeChangelog, pendingCommits, withVersion } from '../scripts/forward-merge.mjs';

const sec = (v, t) => `## [${v}] — 2026-12-25\n\n- ${t}\n\n`;
const link = v => `[${v}]: https://x/${v}\n`;
const log = (open, ...vs) => `# Changelog\n\n## [Não lançado]\n\n${open}${vs.map(v => sec(v, `nota ${v}`)).join('')}[Não lançado]: https://x/HEAD\n${vs.map(link).join('')}`;

test('withVersion troca só a versão do pacote, no package.json e no lockfile', () => {
  const lock = `${JSON.stringify({ name: 'archlens', version: '0.7.1', packages: { '': { version: '0.7.1' }, 'node_modules/ws': { version: '8.23.2' } } }, null, 2)}\n`;
  const out = JSON.parse(withVersion(lock, '1.0.0-alpha.0'));
  assert.equal(out.version, '1.0.0-alpha.0');
  assert.equal(out.packages[''].version, '1.0.0-alpha.0');
  assert.equal(out.packages['node_modules/ws'].version, '8.23.2');
  assert.equal(withVersion(lock, '0.7.1'), lock);
});

test('withVersion mantém os package*.json reais iguais quando a versão é a mesma', () => {
  for (const name of ['package.json', 'package-lock.json']) {
    const text = readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
    assert.equal(withVersion(text, JSON.parse(text).version), text, name);
  }
});

test('mergeChangelog traz só as seções fechadas que faltam, no lugar certo, com os links', () => {
  const out = mergeChangelog(log('- v1.\n\n', '1.0.0-alpha.0', '0.7.0'), log('- pendente.\n\n', '0.7.2', '0.7.1', '0.7.0'));
  assert.equal(out, log('- v1.\n\n', '1.0.0-alpha.0', '0.7.2', '0.7.1', '0.7.0'));
  assert.doesNotMatch(out, /pendente/);
});

test('mergeChangelog não muda nada quando não falta seção', () => {
  const ours = log('', '1.0.0-alpha.0', '0.7.0');
  assert.equal(mergeChangelog(ours, log('- pendente.\n\n', '0.7.0')), ours);
  const real = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
  assert.equal(mergeChangelog(real, real), real);
});

const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };
for (const who of ['AUTHOR', 'COMMITTER']) Object.assign(ENV, { [`GIT_${who}_NAME`]: 'Teste', [`GIT_${who}_EMAIL`]: 'teste@example.com' });
const json = o => `${JSON.stringify(o, null, 2)}\n`;
const REF = 'portable/archlens-ask/REFERENCE.md';

/** The files a version touches, as the release leaves them. */
const release = (version, ws, changelog) => ({
  'package.json': json({ name: 'archlens', version, description: 'x', license: 'MIT', scripts: { test: 'node --test' } }),
  'package-lock.json': json({ name: 'archlens', version, lockfileVersion: 3, packages: { '': { name: 'archlens', version, license: 'MIT' }, 'node_modules/elkjs': { version: '0.12.0' }, 'node_modules/ws': { version: ws } } }),
  '.claude-plugin/plugin.json': json({ name: 'archlens', version }),
  '.claude-plugin/marketplace.json': json({ name: 'archlens', plugins: [{ version }] }),
  [REF]: `> Gerado a partir do archlens ${version}\n`,
  'CHANGELOG.md': changelog,
});

/** A bare origin with the two lines and a clone of it on develop-v2: a fix and 0.7.1 in the 0.x, 1.0.0-alpha.0 in next. */
function lines({ v1 = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-forward-'));
  const root = join(dir, 'clone');
  const run = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
  run(dir, 'init', '-q', '--bare', 'origin.git');
  run(dir, 'clone', '-q', 'origin.git', 'clone');
  const git = (...args) => run(root, ...args);
  const write = files => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), text);
    }
  };
  const commit = (message, files) => {
    write(files);
    git('add', '-A');
    git('commit', '-q', '-m', message);
  };
  const read = name => readFileSync(join(root, name), 'utf8');
  git('switch', '-q', '-c', 'develop-v2');
  commit('0.7.0', { ...release('0.7.0', '8.0.0', log('', '0.7.0')), 'src.txt': 'um\ndois\ntrês\n' });
  git('switch', '-q', '-c', 'next');
  commit('alpha', { ...release('1.0.0-alpha.0', '8.0.0', log('', '1.0.0-alpha.0', '0.7.0')), ...v1 });
  git('switch', '-q', 'develop-v2');
  commit('fix', { 'src.txt': 'um\ndois corrigido\ntrês\n' });
  commit('0.7.1', release('0.7.1', '8.23.2', log('', '0.7.1', '0.7.0')));
  git('push', '-q', 'origin', 'develop-v2', 'next');
  const calls = [];
  const exec = (cmd, args) => {
    if (cmd === 'git') return git(...args);
    calls.push([cmd, ...args].join(' '));
    if (args.includes('scripts/sync-plugin.mjs')) {
      const { version } = JSON.parse(read('package.json'));
      write({ '.claude-plugin/plugin.json': json({ name: 'archlens', version }), '.claude-plugin/marketplace.json': json({ name: 'archlens', plugins: [{ version }] }) });
    }
    return '';
  };
  return { root, git, commit, write, read, exec, calls, sha: git('rev-parse', '--short=7', 'develop-v2').trim() };
}
const parents = git => git('rev-list', '--parents', '-n', '1', 'HEAD').trim().split(' ').length - 1;
const CONFLICT = { v1: { 'src.txt': 'um\ndois da v1\ntrês\n' } };
const stopped = s => {
  try { forwardMerge(s); } catch (e) { return e; }
  return assert.fail('o comando devia parar');
};

test('forwardMerge traz a correção em um comando, com a versão da next e a dependência da 0.x', () => {
  const s = lines();
  const branch = `chore/forward-merge-${s.sha}`;
  assert.deepEqual(forwardMerge(s), { status: 'merged', branch });
  assert.equal(s.git('branch', '--show-current').trim(), branch);
  assert.match(s.read('src.txt'), /dois corrigido/);
  assert.equal(JSON.parse(s.read('package.json')).version, '1.0.0-alpha.0');
  const lock = JSON.parse(s.read('package-lock.json'));
  assert.equal(lock.version, '1.0.0-alpha.0');
  assert.equal(lock.packages[''].version, '1.0.0-alpha.0');
  assert.equal(lock.packages['node_modules/ws'].version, '8.23.2');
  assert.equal(JSON.parse(s.read('.claude-plugin/plugin.json')).version, '1.0.0-alpha.0');
  assert.equal(s.read('CHANGELOG.md'), log('', '1.0.0-alpha.0', '0.7.1', '0.7.0'));
  assert.match(s.read(REF), /1\.0\.0-alpha\.0/);
  assert.equal(parents(s.git), 2);
  s.git('merge-base', '--is-ancestor', 'origin/develop-v2', 'HEAD');
  assert.equal(s.git('status', '--porcelain'), '');
  assert.equal(s.git('ls-remote', '--heads', 'origin').trim().split('\n').length, 2, 'nada foi enviado');
});

test('a correção chega ao arquivo que a next renomeou e encheu de tipos', () => {
  const s = lines();
  s.git('switch', '-q', 'next');
  s.git('mv', 'src.txt', 'src.ts');
  s.commit('tipos', { 'src.ts': 'um\ndois\ntrês\ntipos novos da linha v1\n' }); // 36% igual: abaixo dos 50% que o git usa
  s.git('push', '-q', 'origin', 'next');
  assert.equal(forwardMerge(s).status, 'merged');
  assert.match(s.read('src.ts'), /dois corrigido[^]*tipos novos/);
  assert.equal(s.git('ls-files', 'src.txt'), '');
});

test('forwardMerge instala, regenera os derivados e roda as checagens, nesta ordem', () => {
  const s = lines();
  forwardMerge(s);
  assert.deepEqual(s.calls, ['npm ci', 'npm --prefix apps/gui ci', 'node scripts/sync-plugin.mjs', 'npm run ask', 'npm run ci']);
});

test('forwardMerge com a next em dia não faz nada', () => {
  const s = lines();
  forwardMerge(s);
  s.git('push', '-q', 'origin', 'HEAD:next');
  s.git('switch', '-q', 'develop-v2');
  const before = s.git('branch');
  assert.deepEqual(forwardMerge(s), { status: 'up-to-date', branch: null });
  assert.equal(s.git('branch'), before);
});

test('entrada em "Não lançado" da 0.x não entra na next, mesmo quando o git mescla sozinho', () => {
  const s = lines();
  forwardMerge(s);
  s.git('push', '-q', 'origin', 'HEAD:next');
  s.git('switch', '-q', 'develop-v2');
  s.commit('fix 2', { 'CHANGELOG.md': log('- pendente.\n\n', '0.7.1', '0.7.0') });
  s.git('push', '-q', 'origin', 'develop-v2');
  forwardMerge(s);
  assert.equal(s.read('CHANGELOG.md'), log('', '1.0.0-alpha.0', '0.7.1', '0.7.0'));
});

test('conflito em código para com a lista de arquivos, e resume conclui', () => {
  const s = lines(CONFLICT);
  const e = stopped(s);
  assert.equal(e.code, 'E_FORWARD_CONFLICT');
  assert.deepEqual(e.files, ['src.txt']);
  s.git('rev-parse', '--verify', 'MERGE_HEAD');
  assert.equal(stopped({ ...s, resume: true }).code, 'E_FORWARD_CONFLICT', 'sem git add continua em conflito');
  s.git('add', 'src.txt');
  assert.deepEqual(stopped({ ...s, resume: true }).files, ['src.txt'], 'marcador esquecido');
  s.write({ 'src.txt': 'um\ndois corrigido na v1\ntrês\n' });
  s.git('add', 'src.txt');
  s.write({ 'rascunho.orig': 'x' });
  assert.equal(forwardMerge({ ...s, resume: true }).status, 'merged');
  assert.equal(s.git('status', '--porcelain'), '?? rascunho.orig\n', 'arquivo solto fica fora do commit');
  assert.equal(parents(s.git), 2);
  assert.equal(JSON.parse(s.read('package.json')).version, '1.0.0-alpha.0');
});

test('conflito de dependência no lockfile entra na lista', () => {
  const s = lines({ v1: { 'package-lock.json': release('1.0.0-alpha.0', '9.0.0', '')['package-lock.json'] } });
  assert.deepEqual(stopped(s).files, ['package-lock.json']);
  assert.match(s.read('package-lock.json'), /<{7}[^]*9\.0\.0[^]*8\.23\.2/);
});

test('estados que impedem o comando são recusados sem mudar nada', () => {
  const s = lines(CONFLICT);
  assert.equal(stopped({ ...s, resume: true }).code, 'E_FORWARD_STATE', 'resume sem merge aberto');
  s.write({ 'solto.txt': 'x' });
  assert.equal(stopped(s).code, 'E_FORWARD_DIRTY');
  assert.equal(s.git('branch', '--show-current').trim(), 'develop-v2');
  s.git('clean', '-qf');
  assert.equal(stopped(s).code, 'E_FORWARD_CONFLICT');
  const open = stopped(s);
  assert.equal(open.code, 'E_FORWARD_STATE', 'início com merge aberto');
  assert.match(open.message, /--continue/);
  s.git('merge', '--abort');
  s.git('switch', '-q', 'develop-v2');
  const branch = `chore/forward-merge-${s.sha}`;
  const at = s.git('rev-parse', branch);
  const e = stopped(s);
  assert.equal(e.code, 'E_FORWARD_STATE');
  assert.match(e.message, new RegExp(branch));
  assert.equal(s.git('rev-parse', branch), at);
});

test('checagem que falha depois do commit avisa que o merge já está na branch', () => {
  const s = lines();
  const exec = (cmd, args) => {
    if (args.join(' ') === 'run ci') throw new Error('vermelho');
    return s.exec(cmd, args);
  };
  const e = stopped({ ...s, exec });
  assert.equal(e.code, 'E_FORWARD_CI');
  assert.match(e.message, new RegExp(`chore/forward-merge-${s.sha}`));
  assert.equal(parents(s.git), 2);
});

test('pendingCommits trava o PR da next até o forward-merge entrar nela', () => {
  const s = lines();
  s.git('switch', '-q', '-c', 'feat/v1', 'origin/next');
  s.commit('feat', { 'novo.txt': 'x' });
  assert.equal(pendingCommits(s), 2, 'PR da next sem a correção');
  s.git('switch', '-q', 'develop-v2');
  forwardMerge(s);
  assert.equal(pendingCommits(s), 0, 'o próprio PR do forward-merge');
  s.git('push', '-q', 'origin', 'HEAD:next');
  s.git('switch', '-q', 'feat/v1');
  assert.equal(pendingCommits(s), 0, 'o PR parado, rodado de novo');
});

test('pendingCommits continua travando depois de um squash', () => {
  const s = lines();
  forwardMerge(s);
  const tree = s.git('rev-parse', 'HEAD^{tree}').trim();
  const squash = s.git('commit-tree', tree, '-p', 'origin/next', '-m', 'squash').trim();
  s.git('push', '-q', 'origin', `${squash}:next`);
  s.git('switch', '-q', '--detach', squash);
  assert.equal(pendingCommits(s), 2);
});

test('resolver os package*.json com o lado da 0.x não leva a versão dela para a next', () => {
  const s = lines({ v1: { 'package-lock.json': release('1.0.0-alpha.0', '9.0.0', '')['package-lock.json'] } });
  assert.equal(stopped(s).code, 'E_FORWARD_CONFLICT');
  s.git('checkout', '--theirs', 'package-lock.json');
  s.write({ 'package.json': s.git('show', 'MERGE_HEAD:package.json') });
  s.git('add', 'package.json', 'package-lock.json');
  assert.equal(forwardMerge({ ...s, resume: true }).status, 'merged');
  assert.equal(JSON.parse(s.read('package.json')).version, '1.0.0-alpha.0');
  const lock = JSON.parse(s.read('package-lock.json'));
  assert.deepEqual([lock.version, lock.packages[''].version, lock.packages['node_modules/ws'].version], ['1.0.0-alpha.0', '1.0.0-alpha.0', '8.23.2']);
  assert.match(s.git('show', 'HEAD:.claude-plugin/plugin.json'), /1\.0\.0-alpha\.0/);
});

test('falha ao instalar ou gerar deixa o merge aberto e diz como sair', () => {
  const s = lines();
  let broken = true;
  const exec = (cmd, args) => {
    if (broken && args.join(' ') === 'run ask') throw new Error('Command failed: npm run ask');
    return s.exec(cmd, args);
  };
  const e = stopped({ ...s, exec });
  assert.equal(e.code, 'E_FORWARD_STEP');
  assert.match(e.message, /npm run ask[^]*--continue[^]*git merge --abort/);
  broken = false;
  assert.equal(forwardMerge({ ...s, exec, resume: true }).status, 'merged');
});
