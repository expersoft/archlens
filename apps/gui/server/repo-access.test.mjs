import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.ts';
import { scripted } from './ask/scripted.ts';
import { closeRepos, gitEnv, openRepo } from './plan/repo.ts';
import { isReleased } from './plan/repo-access.ts';
import { newDraft } from './plan/draft.ts';
import { startWithLogin } from './test-login.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
process.env.TMPDIR = mkdtempSync(join(tmpdir(), 'archlens-acesso-')); // repo.test.mjs watches the clones of the shared one
const tmp = () => mkdtempSync(join(tmpdir(), 'archlens-acesso-'));
const NOT_RELEASED = /este repositório não está liberado para esta base \(plan\.repositories\); fora da lista, só leio repositórios públicos por https/;
test.after(() => closeRepos());

const RULES = {
  '*': ['https://github.com/empresa/comum'],
  varejo: ['https://github.com/empresa/loja-*', 'https://GitHub.com/empresa/varejo-api.git', 'git@git.interno:time/app', 'ssh://git@git.interno/outro/*'],
};

test('liberado: o endereço exato, o prefixo e o que vale para toda base', () => {
  for (const url of [
    'https://github.com/empresa/varejo-api', 'https://github.com/empresa/varejo-api.git', 'https://GITHUB.com/empresa/varejo-api/', 'https://github.com/empresa/loja-web',
    'https://github.com/empresa/comum', 'git@git.interno:time/app.git', 'ssh://git@git.interno/outro/x', 'https://github.com:443/empresa/varejo-api',
  ]) assert.equal(isReleased(RULES, 'varejo', url), true, url);
  assert.equal(isReleased(RULES, 'corporativo', 'https://github.com/empresa/comum'), true);
});

test('não liberado: outra base, outro caminho e endereço que tenta passar por outro', () => {
  for (const url of [
    'https://github.com/empresa/corporativo', 'https://github.com/empresa/varejo-api-2', 'https://github.com/empresa/Varejo-api', 'https://github.com/empresa/loja-x/../corporativo',
    'https://github.com/empresa/loja-x/%2e%2e/corporativo', 'https://github.com/empresa/loja-%2e%2e/x', 'https://github.com/empresa/loja-x/./y', 'https://github.com/empresa/loja-x?y', 'https://github.com/empresa/loja-x#y',
    'https://github.com/empresa/loja-x//y', 'https://github.com/empresa/loja-x\\..\\corporativo', 'https://github.com.mal.example/empresa/loja-x', 'https://github.com@mal.example/empresa/loja-x',
    'https://github.com:8443/empresa/varejo-api', 'ssh://git@github.com/empresa/varejo-api', 'git@git.interno:time/../outro', 'ssh://git@git.interno/outro/../time/app', 'ssh://root@git.interno/outro/x', 'git@git.interno:/time/app', 'ssh://git@git.interno/time/app', 'file:///srv/x', 'nada', '',
  ]) assert.equal(isReleased(RULES, 'varejo', url), false, url);
  assert.equal(isReleased(RULES, 'corporativo', 'https://github.com/empresa/loja-web'), false);
  assert.equal(isReleased(RULES, '__proto__', 'https://github.com/empresa/loja-web'), false);
  assert.equal(isReleased(undefined, 'varejo', 'https://github.com/empresa/comum'), false);
});

test('ssh: caminho da raiz e caminho da pasta da conta são endereços diferentes', () => {
  const rules = { a: ['git@h:/srv/app'], b: ['git@h:srv/app'] };
  assert.equal(isReleased(rules, 'a', 'git@h:/srv/app'), true);
  assert.equal(isReleased(rules, 'a', 'ssh://git@h/srv/app'), true, 'o mesmo endereço, escrito das duas formas');
  assert.equal(isReleased(rules, 'a', 'git@h:srv/app'), false);
  assert.equal(isReleased(rules, 'b', 'git@h:/srv/app'), false);
});

test('configuração: a lista é conferida', () => {
  const load = repositories => {
    const file = join(tmp(), 'gui.json');
    writeFileSync(file, JSON.stringify({ bases: [{ id: 'varejo', path: 'v' }], llm: { provider: 'anthropic' }, plan: { repositories } }));
    return loadConfig({ file }).plan;
  };
  assert.deepEqual(load(RULES).repositories, RULES);
  assert.equal(load(undefined).repositories, undefined);
  for (const list of [
    [], 'x', { varejo: 'https://github.com/a/b' }, { outra: ['https://github.com/a/b'] }, { varejo: [7] },
    ...['https://*', 'https://github.com*', 'https://github.com/*x/a', 'https://github.com/a/**', 'https://u:p@github.com/a/b', 'file:///srv/x', 'http://github.com/a/b', 'https://github.com/', 'https://github.com/a/../b', '/srv/x'].map(u => ({ varejo: [u] })),
  ]) assert.throws(() => load(list), e => e.code === 'E_GUI_CONFIG' && /plan: repositories/.test(e.message) && !e.message.includes('u:p@'), JSON.stringify(list));
  assert.ok(load({ '*': ['https://github.com/*'] }).repositories, 'um host inteiro pode ser liberado, com a barra');
});

test('clone anônimo: o git não recebe nada da máquina', () => {
  const dir = tmp();
  const settings = { env: { TK: 'segredo' }, plan: { gitTokenEnv: 'TK', gitTokenHosts: ['github.com'], allowFileUrls: true } };
  const before = { ...process.env };
  Object.assign(process.env, { SSH_AUTH_SOCK: '/x', GIT_SSH_COMMAND: 'ssh -i chave', GIT_CONFIG_GLOBAL: '/casa/.gitconfig', XDG_CONFIG_HOME: '/casa/.config' });
  try {
    const env = gitEnv('https://github.com/a/b', { ...settings, credentials: 'none' }, dir);
    assert.ok(!JSON.stringify(env).includes('segredo'));
    for (const k of ['GIT_ASKPASS', 'SSH_AUTH_SOCK', 'SSH_AGENT_PID', 'GIT_SSH', 'GIT_SSH_COMMAND', 'XDG_CONFIG_HOME', 'APPDATA']) assert.equal(env[k], undefined, k);
    assert.equal(env.GIT_CONFIG_GLOBAL, process.platform === 'win32' ? 'NUL' : '/dev/null');
    assert.equal(env.GIT_CONFIG_NOSYSTEM, '1');
    assert.equal(env.GIT_ALLOW_PROTOCOL, 'https');
    assert.equal(env.HOME, env.USERPROFILE);
    assert.ok(env.HOME.startsWith(dir) && existsSync(env.HOME) && readdirSync(env.HOME).length === 0);
    const set = Object.fromEntries(Array.from({ length: Number(env.GIT_CONFIG_COUNT) }, (_, i) => [env[`GIT_CONFIG_KEY_${i}`], env[`GIT_CONFIG_VALUE_${i}`]]));
    assert.deepEqual(set, { 'http.followRedirects': 'false', 'credential.helper': '', 'http.emptyAuth': 'false' });
    assert.ok(gitEnv('https://github.com/a/b', settings, dir).GIT_ASKPASS, 'sem dizer nada, é o de hoje');
  } finally { for (const k of ['SSH_AUTH_SOCK', 'GIT_SSH_COMMAND', 'GIT_CONFIG_GLOBAL', 'XDG_CONFIG_HOME']) if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k]; }
});

test('clone anônimo: só https', async () => {
  for (const url of ['ssh://git@github.com/a/b', 'git@github.com:a/b', 'file:///srv/x']) {
    await assert.rejects(openRepo({ url }, { credentials: 'none', plan: { allowFileUrls: true } }), e => e.code === 'E_GUI_REPO' && NOT_RELEASED.test(e.message), url);
  }
});

/** A git repository served by https on this machine; `asked`: the requests, with their Authorization. */
async function httpsRepo() {
  const dir = tmp();
  const sh = (cmd, args, cwd = dir) => { const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };
  sh('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'k.pem', '-out', 'c.pem', '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost']);
  const src = join(dir, 'src');
  mkdirSync(src);
  writeFileSync(join(src, 'README.md'), '# Público\n');
  const git = (...a) => sh('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], src);
  git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-q', '-m', 'um');
  const asked = [];
  // the smart protocol through git's own CGI
  const exec = spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout.trim();
  const { spawn } = await import('node:child_process');
  const server = createServer({ key: readFileSync(join(dir, 'k.pem')), cert: readFileSync(join(dir, 'c.pem')) }, (req, res) => {
    const u = new URL(req.url, 'https://localhost');
    asked.push({ path: u.pathname, auth: req.headers.authorization });
    const cgi = spawn(join(exec, 'git-http-backend'), { env: {
      PATH: process.env.PATH, GIT_PROJECT_ROOT: dir, GIT_HTTP_EXPORT_ALL: '1', PATH_INFO: u.pathname, QUERY_STRING: u.search.slice(1), REQUEST_METHOD: req.method,
      CONTENT_TYPE: req.headers['content-type'] ?? '', HTTP_GIT_PROTOCOL: req.headers['git-protocol'] ?? '', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'safe.directory', GIT_CONFIG_VALUE_0: '*',
    } });
    req.pipe(cgi.stdin);
    const out = [];
    cgi.stdout.on('data', d => out.push(d));
    cgi.on('close', () => {
      const all = Buffer.concat(out), at = all.indexOf('\r\n\r\n');
      const headers = Object.fromEntries(all.subarray(0, at).toString().split('\r\n').map(l => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1).trim()]));
      res.writeHead(Number.parseInt(headers.Status ?? '200', 10), headers);
      res.end(all.subarray(at + 4));
    });
  });
  await new Promise(ok => { server.listen(0, 'localhost', ok); });
  const { port } = server.address();
  return { url: `https://localhost:${port}/src/.git`, port, dir, asked, ca: join(dir, 'c.pem'), close: () => new Promise(done => { server.close(done); server.closeAllConnections(); }) };
}
/** The machine's variables that make the clone work on this one, and a home with credentials in it. */
async function onMachine(repo, fn) {
  const home = tmp();
  writeFileSync(join(home, '.netrc'), 'machine localhost login ana password segredo\n', { mode: 0o600 });
  writeFileSync(join(home, '.gitconfig'), `[url "https://localhost:${repo.port}/trocado"]\n  insteadOf = https://localhost:${repo.port}/src\n`);
  const names = ['HOME', 'GIT_SSL_CAINFO', 'NO_PROXY', 'no_proxy', 'GIT_CONFIG_GLOBAL'];
  const before = Object.fromEntries(names.map(k => [k, process.env[k]]));
  Object.assign(process.env, { HOME: home, GIT_SSL_CAINFO: repo.ca, NO_PROXY: 'localhost', no_proxy: 'localhost' });
  delete process.env.GIT_CONFIG_GLOBAL;
  try { await fn(); } finally { for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v; await repo.close(); }
}
const LOCAL = { gitHosts: ['localhost'] }; // the clone guard: this name may be on the server's network

test('clone anônimo: não usa .netrc nem insteadOf da máquina', async () => {
  const repo = await httpsRepo();
  await onMachine(repo, async () => {
    const r = await openRepo({ url: repo.url }, { credentials: 'none', plan: LOCAL });
    assert.ok(existsSync(join(r.dir, 'README.md')));
    assert.ok(repo.asked.length > 0);
    assert.ok(repo.asked.every(a => a.path.startsWith('/src/') && a.auth === undefined), JSON.stringify(repo.asked));
  });
});

test('o clone de uma base não atende outra, nem com os dois pedidos ao mesmo tempo', async () => {
  const repo = await httpsRepo();
  await onMachine(repo, async () => {
    writeFileSync(join(process.env.HOME, '.gitconfig'), '');
    const [mine, theirs] = await Promise.all([openRepo({ url: repo.url }, { plan: LOCAL }), openRepo({ url: repo.url }, { plan: LOCAL, credentials: 'none' })]);
    assert.notEqual(mine.dir, theirs.dir);
    assert.equal((await openRepo({ url: repo.url }, { plan: LOCAL })).dir, mine.dir);
    assert.equal((await openRepo({ url: repo.url }, { plan: LOCAL, credentials: 'none' })).dir, theirs.dir);
  });
});

test('com login: a base sem o repositório liberado não o lê, nem pelo rascunho; a que o libera lê', async () => {
  const src = tmp();
  const git = (...a) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd: src, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };
  writeFileSync(join(src, 'README.md'), '# Corporativo\n');
  git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-q', '-m', 'um');
  const commit = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: src, encoding: 'utf8' }).stdout.trim();
  const url = 'ssh://git@git.interno/corporativo';
  // `git` of the machine: the ssh address leads to the repository on disk, as a key would
  const cfg = join(tmp(), 'gitconfig');
  const sshScript = join(tmp(), 'ssh.sh');
  writeFileSync(sshScript, `#!/bin/sh\nexec git-upload-pack '${src}'\n`, { mode: 0o755 });
  writeFileSync(cfg, '[safe]\n  directory = *\n');
  const before = { a: process.env.GIT_CONFIG_GLOBAL, b: process.env.GIT_SSH_COMMAND, c: process.env.GIT_SSH_VARIANT };
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: cfg, GIT_SSH_COMMAND: sshScript, GIT_SSH_VARIANT: 'simple' });
  const say = (name, input) => ({ text: '', calls: [{ id: name, name, input }], ms: 1, usage: { input: 1, output: 1, cacheRead: 0 } });
  const scan = () => [say('scan_repo', { url: url.replace('git@', 'root@') }), say('reply', { text: 'ok' })];
  const provider = scripted([...scan(), ...scan(), say('read_file', { path: 'README.md' }), say('reply', { text: 'ok' })]);
  const PLAN = { maxRounds: 4, timeoutMs: 20000, maxTokens: 100000, gitUser: 'x', cloneTimeoutMs: 20000, cloneMaxMb: 10, allowFileUrls: false, gitHosts: ['git.interno'], repositories: { corporativo: [url] } };
  const at = join(root, 'examples/loja-online/architecture');
  const s = await startWithLogin({ provider, access: { '*': { e: 'editor' } }, config: { port: 0, bases: [{ id: 'corporativo', path: at }, { id: 'varejo', path: at }], env: {}, plan: PLAN } });
  try {
    const cookie = await s.loginAs({ groups: ['e'] });
    const plan = async (b, body) => {
      const r = await fetch(`${s.url}/api/bases/${b}/plan`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ history: [], message: 'leia', ...body }) });
      assert.equal(r.status, 200, await r.clone().text());
      return (await r.text()).trim().split('\n').map(l => JSON.parse(l));
    };
    const answers = () => provider.seen.flatMap(x => x.input.results ?? []);
    const mine = await plan('corporativo', { attach: { url } });
    assert.match(answers().at(-1).content, /Repositório corporativo/);
    assert.equal(mine.find(e => e.type === 'result').draft.repo.commit, commit);
    await plan('varejo', { attach: { url } });
    assert.match(answers().at(-1).content, NOT_RELEASED);
    const { version } = await (await fetch(`${s.url}/api/bases/varejo/plan/edit`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ edit: { op: 'properties', id: 'loja', properties: { a: '1' } } }) })).json().then(o => o.draft.base);
    await plan('varejo', { draft: { ...newDraft({ id: 'varejo', version }), repo: { url, commit } } });
    assert.match(answers().at(-1).content, NOT_RELEASED);
  } finally {
    await s.close();
    for (const [k, v] of [['GIT_CONFIG_GLOBAL', before.a], ['GIT_SSH_COMMAND', before.b], ['GIT_SSH_VARIANT', before.c]]) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});
