import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync, rmSync, existsSync, cpSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { openStore, resolveBase } from '../scripts/lib/store/index.ts';
import { gbrainGitConnector, gitEnvFor } from '../scripts/lib/store/gbrain-git.ts';
import { initBase, validateStore } from '../scripts/lib/store/config.ts';
import { parseGbrainPage } from '../scripts/lib/store/gbrain-layout.ts';
import { pageCache } from '../scripts/lib/store/page-cache.ts';
import { diffRaw, contentVersion } from '../scripts/lib/store/ops.ts';
import { plan, apply } from '../scripts/lib/api.ts';
import { writeNotes } from '../scripts/lib/apply-flow.ts';
import { setOutputs } from './helpers.mjs';
import { armed, contractSuite, interrupted } from './contract-suite.mjs';
import { convertToGbrain, convertFromGbrain, convertFolder } from '../scripts/lib/store/convert.ts';
import { canonicalJson } from '../scripts/lib/merge.ts';

// Hermetic git: no global or system config (identity, signing, hooks), messages in English.
Object.assign(process.env, { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', LC_ALL: 'C', LANG: 'C' });

const TODAY = { today: '2026-10-17' };
const sh = (cwd, ...args) => {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const tryGit = (cwd, ...args) => spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });

/** A bare repository as the gbrain's remote; user(name) is a person with a clone of it and a base folder pointing to it. */
function world() {
  const root = mkdtempSync(join(tmpdir(), 'archlens-gbrain-git-'));
  const remote = join(root, 'remote.git');
  sh(root, 'init', '-q', '--bare', '-b', 'main', remote);
  const head = () => { const r = tryGit(remote, 'rev-parse', '-q', '--verify', 'refs/heads/main'); return r.status ? null : r.stdout.trim(); };
  const show = path => sh(remote, 'show', `main:${path}`);
  const user = (name, { identity = true, dir } = {}) => {
    const clone = join(root, `${name}-clone`);
    sh(root, 'clone', '-q', remote, clone);
    if (identity) { sh(clone, 'config', 'user.name', name); sh(clone, 'config', 'user.email', `${name}@example.com`); }
    const at = dir?.(clone) ?? join(root, `${name}-base`);
    initBase(at, { name: 'Empresa', store: { kind: 'gbrain', mode: 'git', repo: relative(at, clone) } });
    const store = opts => (opts
      ? gbrainGitConnector(resolveBase(at), validateStore(JSON.parse(readFileSync(join(at, 'archlens.json'), 'utf8')).store), opts)
      : openStore(resolveBase(at)));
    return { clone, dir: at, store, tip: join(at, '.archlens', 'tip') };
  };
  return { root, remote, head, show, user };
}

// Two domains that do not touch: vendas and rh.
const base = () => ({
  raw: {
    archlens: '2.0', name: 'Empresa',
    model: {
      elements: [
        { id: 'vendas', type: 'application-component', name: 'Vendas', c4: { kind: 'softwareSystem' } },
        { id: 'vendas.api', type: 'application-component', name: 'API de Vendas', parent: 'vendas', c4: { kind: 'container' } },
        { id: 'rh', type: 'application-component', name: 'Recursos Humanos', c4: { kind: 'softwareSystem' } },
        { id: 'rh.folha', type: 'application-component', name: 'Folha de Pagamento', parent: 'rh', c4: { kind: 'container' } },
      ],
      relationships: [],
    },
    changelog: [{ id: '2026-10-01-01', date: '2026-10-01', summary: 'início', added: [], changed: [], status: {}, removed: [], decisions: [] }],
  },
  notes: {},
});
const seed = async s => s.apply(diffRaw(await s.read(), base()), { baseVersion: await s.version() });

const delta = (model, extra = {}) => ({ 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'r' }, summary: 's',
  model: { elements: [], relationships: [], ...model }, ...extra });
const container = (id, name, parent) => ({ id, type: 'application-component', name, parent, c4: { kind: 'container' } });
const addVendas = () => delta({ elements: [container('vendas.cache', 'Cache de Pedidos', 'vendas')] }, { summary: 'cache de pedidos' });
const addRh = () => delta({ elements: [container('rh.portal', 'Portal do Colaborador', 'rh')] });

/** The final plan of `d`, answering its questions with `answers` (key → resolution; ops default to yes). */
async function finalPlan(store, d, answers = {}) {
  const { plan: p } = await plan(store, d, TODAY);
  if (p.state === 'final') return p;
  const given = new Map(p.items.filter(i => 'resolution' in i).map(i => [i.key, answers[i.key] ?? i.resolution ?? (i.class === 'op' ? 'yes' : null)]));
  const { plan: f } = await plan(store, d, { ...TODAY, answers: given });
  assert.equal(f.state, 'final', JSON.stringify(f.items.filter(i => 'resolution' in i && i.resolution == null)));
  return f;
}
const refused = async (fn, code) => {
  try { await fn(); } catch (e) { assert.equal(e.code, code, e.message); return e; }
  assert.fail(`deveria falhar com ${code}`);
};
const ids = async s => (await s.read()).raw.model.elements.map(e => e.id);

contractSuite('gbrain git', async (content, { during } = {}) => {
  const w = world();
  const a = w.user('a');
  await a.store().apply(diffRaw(null, content), { baseVersion: null });
  return { store: interrupted(a.store(), during), reopen: () => a.store(),
    files: () => [w.head(), sh(a.clone, 'status', '--porcelain'), sh(a.tip, 'status', '--porcelain'), readdirSync(a.dir).sort()] };
});

test('read of an empty remote is null; the first apply creates the base in one commit', async () => {
  const w = world();
  const a = w.user('a');
  assert.equal(a.store().kind, 'gbrain');
  assert.equal(a.store().versioning, 'object');
  assert.equal(await a.store().read(), null);
  assert.equal(await a.store().version(), null);
  assert.deepEqual(await a.store().history(), []);
  const res = await seed(a.store());
  assert.equal(w.head() !== null, true);
  assert.equal(sh(w.remote, 'rev-list', '--count', 'main'), '1');
  assert.match(sh(w.remote, 'log', '-1', '--format=%s', 'main'), /^docs\(arquitetura\): /);
  assert.equal(sh(w.remote, 'log', '-1', '--format=%an <%ae>', 'main'), 'a <a@example.com>');
  const files = sh(w.remote, 'ls-tree', '-r', '--name-only', 'main').split('\n');
  for (const f of ['archlens/manifest.md', 'archlens/changelog.md', 'archlens/application-component/vendas.api.md', 'archlens/gbrain-pack.yaml']) assert.ok(files.includes(f), files.join(', '));
  assert.ok(files.every(f => f.startsWith('archlens/')), files.join(', '));
  assert.doesNotMatch(w.show('archlens/manifest.md'), /"store"/);
  // Another person reads the same base from the remote.
  const b = w.user('b');
  assert.equal(contentVersion(await b.store().read()), res.version);
  assert.equal((await b.store().read()).raw.name, 'Empresa');
  assert.deepEqual((await b.store().history()).map(e => e.id), ['2026-10-01-01']);
  assert.equal(b.store().objectVersions(['element:vendas.api'], await b.store().read()).get('element:vendas.api'),
    a.store().objectVersions(['element:vendas.api'], await a.store().read()).get('element:vendas.api'));
});

test('criterion 1: plans on disjoint domains made on the same version both apply, one commit each', async () => {
  const w = world();
  const a = w.user('a');
  const b = w.user('b');
  await seed(a.store());
  const pa = await finalPlan(a.store(), addVendas());
  const pb = await finalPlan(b.store(), addRh());
  await apply(a.store(), pa);
  await apply(b.store(), pb);
  assert.equal(sh(w.remote, 'rev-list', '--count', 'main'), '3');
  assert.equal(sh(w.remote, 'log', '-1', '--format=%s', 'main~1'), 'docs(arquitetura): cache de pedidos');
  assert.ok((await ids(a.store())).includes('vendas.cache') && (await ids(a.store())).includes('rh.portal'));
  assert.deepEqual((await a.store().history()).map(e => e.id), ['2026-10-01-01', '2026-10-17-01', '2026-10-17-02']);
});

test('criterion 2: a plan that writes what another wrote is refused and nothing reaches the remote', async () => {
  const w = world();
  const a = w.user('a');
  const b = w.user('b');
  await seed(a.store());
  const pa = await finalPlan(a.store(), delta({ relationships: [{ from: 'vendas.api', to: 'rh.folha', type: 'serving' }] }));
  const pb = await finalPlan(b.store(), delta({ relationships: [{ from: 'vendas.api', to: 'rh', type: 'flow' }] }));
  await apply(a.store(), pa);
  const head = w.head();
  const e = await refused(() => apply(b.store(), pb), 'E_STORE_CONFLICT');
  assert.ok(e.conflicts.some(c => c.ref === 'element:vendas.api'), JSON.stringify(e.conflicts));
  assert.match(e.message, /API de Vendas/);
  assert.match(e.message, /--answers/);
  assert.equal(w.head(), head);
});

test('criterion 2: a plan that relies on an element another removed is refused', async () => {
  const w = world();
  const a = w.user('a');
  const b = w.user('b');
  await seed(a.store());
  const pb = await finalPlan(b.store(), delta({ relationships: [{ from: 'vendas.api', to: 'rh.folha', type: 'serving' }] }));
  const pa = await finalPlan(a.store(), delta({}, { ops: [{ op: 'remove', id: 'rh.folha' }] }));
  await apply(a.store(), pa);
  const head = w.head();
  const e = await refused(() => apply(b.store(), pb), 'E_STORE_CONFLICT');
  const c = e.conflicts.find(x => x.ref === 'element:rh.folha');
  assert.ok(c, JSON.stringify(e.conflicts));
  assert.equal(c.current, null);
  assert.ok(!e.conflicts.some(x => x.ref === 'element:vendas.api'));
  assert.equal(w.head(), head);
});

test('a rejected push is retried over the new tip when the objects did not cross', async () => {
  const w = world();
  const a = w.user('a');
  const b = w.user('b');
  await seed(a.store());
  const start = w.head();
  const pa = await finalPlan(a.store(), addVendas());
  const pb = await finalPlan(b.store(), addRh());
  const push = await armed(b.store(), pb);
  let pushes = 0;
  // B pushes between A's fetch and A's push.
  const racing = a.store({ beforePush: () => { if (!pushes++) push(); } });
  const res = await apply(racing, pa);
  assert.equal(pushes, 2);
  assert.equal(sh(w.remote, 'rev-list', '--count', `${start}..main`), '2');
  assert.equal(sh(w.remote, 'log', '-1', '--format=%s', 'main'), 'docs(arquitetura): cache de pedidos');
  assert.ok((await ids(a.store())).includes('vendas.cache') && (await ids(a.store())).includes('rh.portal'));
  assert.equal(res.entry.id, '2026-10-17-02'); // numbered over the history B wrote first
  assert.deepEqual((await a.store().history()).map(e => e.id), ['2026-10-01-01', '2026-10-17-01', '2026-10-17-02']);
});

test('a retried push checks the plan again: crossing objects and parallel duplicates are refused', async () => {
  const w = world();
  const a = w.user('a');
  const b = w.user('b');
  await seed(a.store());
  const crossA = await finalPlan(a.store(), delta({ relationships: [{ from: 'vendas.api', to: 'rh.folha', type: 'serving' }] }));
  const crossB = await finalPlan(b.store(), delta({ relationships: [{ from: 'vendas.api', to: 'rh', type: 'flow' }] }));
  let push = await armed(b.store(), crossB);
  let head;
  let racing = a.store({ beforePush: () => { if (!head) { push(); head = w.head(); } } });
  let e = await refused(() => apply(racing, crossA), 'E_STORE_CONFLICT');
  assert.ok(e.conflicts.some(c => c.ref === 'element:vendas.api'), JSON.stringify(e.conflicts));
  assert.equal(w.head(), head);

  const dupA = await finalPlan(a.store(), delta({ elements: [container('vendas.crm', 'CRM de Clientes', 'vendas')] }));
  const dupB = await finalPlan(b.store(), delta({ elements: [container('rh.crm', 'CRM de Clientes', 'rh')] }));
  push = await armed(b.store(), dupB);
  head = null;
  racing = a.store({ beforePush: () => { if (!head) { push(); head = w.head(); } } });
  e = await refused(() => apply(racing, dupA), 'E_STORE_CONFLICT');
  assert.deepEqual(e.conflicts, [{ ref: 'element:vendas.crm', reason: 'possible-duplicate', candidate: 'rh.crm' }]);
  assert.equal(w.head(), head);
  assert.ok(!(await ids(a.store())).includes('vendas.crm'));
});

test('a failure before the push leaves the remote unchanged', async () => {
  const w = world();
  const a = w.user('a');
  await seed(a.store());
  const head = w.head();
  // An id the gbrain would file under another name: refused before anything is committed.
  const s = a.store();
  await refused(async () => s.apply([{ op: 'upsertElement', element: { id: 'Loja', type: 'application-component', name: 'Loja' } }], { baseVersion: await s.version() }), 'E_STORE_GBRAIN_SLUG');
  assert.equal(w.head(), head);
  assert.equal(sh(a.tip, 'status', '--porcelain'), '');
  // A remote that refuses writes (no permission): git's answer comes back, nothing is there.
  const hook = join(w.remote, 'hooks', 'pre-receive');
  writeFileSync(hook, '#!/bin/sh\necho "sem permissao de escrita" >&2\nexit 1\n');
  chmodSync(hook, 0o755);
  const pa = await finalPlan(a.store(), addVendas());
  const e = await refused(() => apply(a.store(), pa), 'E_STORE_GIT');
  assert.match(e.message, /sem permissao de escrita/);
  assert.equal(w.head(), head);
  assert.equal(sh(a.tip, 'status', '--porcelain'), '');
  assert.ok(!(await ids(a.store())).includes('vendas.cache'));
  // Once the remote accepts writes again, the same plan applies, alone in its commit.
  rmSync(hook);
  await apply(a.store(), pa);
  assert.equal(sh(w.remote, 'rev-list', '--count', `${head}..main`), '1');
  assert.ok((await ids(a.store())).includes('vendas.cache'));
});

test("the user's clone keeps its branch, working tree and index", async () => {
  const w = world();
  await seed(w.user('a').store());
  // The base folder lives inside the clone, on another branch, with work in progress.
  const u = w.user('u', { dir: clone => {
    sh(clone, 'checkout', '-q', '-b', 'feature');
    writeFileSync(join(clone, 'work.txt'), 'v1\n');
    sh(clone, 'add', 'work.txt');
    sh(clone, 'commit', '-q', '-m', 'wip');
    writeFileSync(join(clone, 'work.txt'), 'v2 (não commitado)\n');
    writeFileSync(join(clone, 'staged.txt'), 'no índice\n');
    sh(clone, 'add', 'staged.txt');
    writeFileSync(join(clone, 'solto.txt'), 'não rastreado\n');
    return join(clone, 'architecture');
  } });
  const state = () => ({
    branch: sh(u.clone, 'symbolic-ref', 'HEAD'),
    head: sh(u.clone, 'rev-parse', 'HEAD'),
    status: sh(u.clone, 'status', '--porcelain', '--untracked-files=all'),
    index: sh(u.clone, 'diff', '--cached'),
    worktree: sh(u.clone, 'diff'),
    refs: sh(u.clone, 'for-each-ref', '--format=%(refname) %(objectname)'),
    work: readFileSync(join(u.clone, 'work.txt'), 'utf8'),
    fetchHead: existsSync(join(u.clone, '.git', 'FETCH_HEAD')) ? readFileSync(join(u.clone, '.git', 'FETCH_HEAD'), 'utf8') : null,
  });
  const before = state();
  await apply(u.store(), await finalPlan(u.store(), addVendas()));
  assert.ok((await ids(u.store())).includes('vendas.cache'));
  assert.deepEqual(state(), before);
  const worktrees = sh(u.clone, 'worktree', 'list', '--porcelain').split('\n').filter(l => l.startsWith('worktree '));
  assert.deepEqual(worktrees.map(l => l.slice(9)), [u.clone, u.tip]);
});

test('pages outside the prefix are never touched', async () => {
  const w = world();
  const s = w.user('seed');
  mkdirSync(join(s.clone, 'people'));
  mkdirSync(join(s.clone, 'archlens'));
  writeFileSync(join(s.clone, 'README.md'), '# Cérebro da empresa\n');
  writeFileSync(join(s.clone, 'people', 'alice.md'), '---\ntype: person\n---\n# Alice\n');
  writeFileSync(join(s.clone, 'archlens', 'rascunho.md'), 'página de alguém dentro do prefixo\n');
  sh(s.clone, 'add', '.');
  sh(s.clone, 'commit', '-q', '-m', 'pages');
  sh(s.clone, 'push', '-q', 'origin', 'HEAD:main');
  const start = w.head();
  const a = w.user('a');
  assert.equal(await a.store().read(), null); // no base under the prefix yet
  await seed(a.store());
  await apply(a.store(), await finalPlan(a.store(), delta({}, { ops: [{ op: 'remove', id: 'rh.folha' }] })));
  const changed = sh(w.remote, 'diff', '--name-only', start, 'main').split('\n');
  assert.ok(changed.every(f => f.startsWith('archlens/') && f !== 'archlens/rascunho.md'), changed.join(', '));
  assert.equal(w.show('README.md'), '# Cérebro da empresa');
  assert.equal(w.show('people/alice.md'), '---\ntype: person\n---\n# Alice');
  assert.equal(w.show('archlens/rascunho.md'), 'página de alguém dentro do prefixo');
  assert.ok(!(await ids(a.store())).includes('rh.folha'));
});

test("git errors become E_STORE_GIT with git's output", async () => {
  const w = world();
  const a = w.user('a');
  const gone = join(w.root, 'sumiu.git');
  sh(a.clone, 'remote', 'set-url', 'origin', gone);
  const e = await refused(() => a.store().read(), 'E_STORE_GIT');
  assert.ok(e.message.includes(gone), e.message);
  assert.match(e.message, /fatal: /);
  // Without an identity in git, nothing is committed with an invented one.
  const n = w.user('n', { identity: false });
  const e2 = await refused(() => seed(n.store()), 'E_STORE_GIT');
  assert.match(e2.message, /user\.name/);
  assert.match(e2.message, /user\.email/);
  assert.match(e2.message, /Please tell me who you are|empty ident|no email/i);
  assert.equal(w.head(), null);
});

test('openStore roda o git no ambiente recebido, sem mudar o do processo', async () => {
  const w = world();
  const a = w.user('a');
  const mark = join(w.root, 'ssh-usado');
  const ssh = join(w.root, 'ssh.sh');
  writeFileSync(ssh, `#!/bin/sh\necho usado > "${mark}"\nexit 1\n`, { mode: 0o755 });
  sh(a.clone, 'remote', 'set-url', 'origin', 'ssh://git@exemplo.invalid/repo.git');
  const before = { ...process.env };
  const store = openStore(resolveBase(a.dir), { env: { ...process.env, GIT_SSH_COMMAND: ssh } });
  await assert.rejects(() => store.read(), e => e.code === 'E_STORE_GIT');
  assert.ok(existsSync(mark));
  assert.deepEqual({ ...process.env }, before);
});

test("ssh runs in batch mode unless the user chose how git runs ssh", () => {
  const w = world();
  const a = w.user('a');
  const saved = { GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND, GIT_SSH: process.env.GIT_SSH };
  delete process.env.GIT_SSH_COMMAND;
  delete process.env.GIT_SSH;
  try {
    assert.equal(gitEnvFor(a.clone).GIT_SSH_COMMAND, 'ssh -o BatchMode=yes');
    assert.equal(gitEnvFor(a.clone).GIT_TERMINAL_PROMPT, '0');
    process.env.GIT_SSH = '/usr/bin/ssh';
    assert.equal(gitEnvFor(a.clone).GIT_SSH_COMMAND, undefined);
    delete process.env.GIT_SSH;
    process.env.GIT_SSH_COMMAND = 'ssh -i chave';
    assert.equal(gitEnvFor(a.clone).GIT_SSH_COMMAND, 'ssh -i chave');
    delete process.env.GIT_SSH_COMMAND;
    sh(a.clone, 'config', 'core.sshCommand', 'ssh -i ~/.ssh/work_key');
    assert.equal(gitEnvFor(a.clone).GIT_SSH_COMMAND, undefined); // core.sshCommand of the clone applies
  } finally {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

// store convert: a local base goes to the gbrain and comes back unchanged.
// The vault reads elements by id and gives each relationship an id; the json base keeps file order and bare ones.
const norm = ({ raw }) => {
  const key = r => `${r.from}|${r.type}|${r.to}|${r.description ?? ''}`;
  return canonicalJson({
    ...raw,
    model: {
      elements: [...raw.model.elements].sort((x, y) => (x.id < y.id ? -1 : 1)),
      relationships: raw.model.relationships.map(({ id, ...r }) => r).sort((x, y) => (key(x) < key(y) ? -1 : 1)),
    },
  });
};
const EXAMPLES = new URL('../examples/', import.meta.url).pathname;
/** A copy of examples/<ex>/architecture with an extra file of its own, next to a world with a clone to convert into. */
function localBase(w, ex, who = 'conv') {
  const dir = join(mkdtempSync(join(tmpdir(), 'archlens-convert-')), 'architecture');
  cpSync(join(EXAMPLES, ex, 'architecture'), dir, { recursive: true });
  writeFileSync(join(dir, 'minha-nota.txt'), 'meu\n');
  const { clone } = w.user(who);
  return { dir, loc: resolveBase(dir), gbrain: { kind: 'gbrain', mode: 'git', repo: relative(dir, clone) } };
}

for (const [ex, back] of [['loja-online', 'json'], ['telemedicina', 'json'], ['repos', 'markdown'], ['loja-online-vault', 'markdown']]) {
  test(`${ex} goes to the gbrain and back unchanged`, async () => {
    const w = world();
    const { dir, loc, gbrain } = localBase(w, ex);
    setOutputs(dir, ['document']);
    const before = await openStore(loc).read();
    const res = await convertToGbrain(loc, gbrain);
    assert.ok(res.pages > 0);
    assert.ok(w.head());
    const manifest = JSON.parse(readFileSync(join(dir, 'archlens.json'), 'utf8'));
    assert.deepEqual(manifest, { archlens: '2.0', name: before.raw.name, outputs: ['document'], store: { ...gbrain, remote: 'origin', branch: 'main', prefix: 'archlens' } });
    assert.doesNotMatch(readFileSync(join(dir, '.archlens', 'tip', 'archlens', 'manifest.md'), 'utf8'), /outputs/); // of this folder, not of the shared base
    for (const f of ['model.json', 'views.json', 'changelog.json', 'gbrain-pack.yaml', 'business-actor']) assert.equal(existsSync(join(dir, f)), false, f);
    assert.ok(existsSync(join(dir, 'diagrams')) || ex === 'repos');
    assert.equal(readFileSync(join(dir, 'minha-nota.txt'), 'utf8'), 'meu\n');
    const there = await openStore(resolveBase(dir)).read();
    assert.equal(norm(there), norm(before));
    assert.equal(contentVersion(there), contentVersion(before));
    assert.deepEqual(there.notes, before.notes);

    const out = await convertFromGbrain(resolveBase(dir), back);
    assert.equal(out.to, back);
    assert.equal(existsSync(join(dir, '.archlens', 'tip')), false);
    const after = await openStore(resolveBase(dir)).read();
    assert.equal(openStore(resolveBase(dir)).kind, back);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'archlens.json'), 'utf8')).outputs, ['document']);
    assert.equal(norm(after), norm(before));
    assert.equal(contentVersion(after), contentVersion(before));
    assert.deepEqual(after.notes, before.notes);
    assert.equal(readFileSync(join(dir, 'minha-nota.txt'), 'utf8'), 'meu\n');
  });
}

test('converting onto a prefix that already holds a base is refused', async () => {
  const w = world();
  const a = localBase(w, 'loja-online');
  await convertToGbrain(a.loc, a.gbrain);
  const head = w.head();
  const b = localBase(w, 'telemedicina', 'outra');
  const before = readFileSync(join(b.dir, 'archlens.json'), 'utf8');
  const e = await refused(() => convertToGbrain(b.loc, b.gbrain), 'E_STORE_EXISTS');
  assert.match(e.message, /archlens/);
  assert.equal(w.head(), head);
  assert.equal(readFileSync(join(b.dir, 'archlens.json'), 'utf8'), before);
  assert.ok(existsSync(join(b.dir, 'model.json')));
});

test('ids that are not gbrain slugs are refused before writing', async () => {
  const w = world();
  const { dir, loc, gbrain } = localBase(w, 'loja-online');
  const model = JSON.parse(readFileSync(join(dir, 'model.json'), 'utf8'));
  model.elements[0].id = 'Loja Online';
  writeFileSync(join(dir, 'model.json'), JSON.stringify(model, null, 2));
  const before = readFileSync(join(dir, 'archlens.json'), 'utf8');
  await refused(() => convertToGbrain(loc, gbrain), 'E_STORE_GBRAIN_SLUG');
  assert.equal(w.head(), null);
  assert.equal(readFileSync(join(dir, 'archlens.json'), 'utf8'), before);
  assert.ok(existsSync(join(dir, 'model.json')));
});

test('the CLI converts to the gbrain and back', () => {
  const w = world();
  const { dir, gbrain } = localBase(w, 'loja-online');
  const cli = (...a) => {
    const r = spawnSync(process.execPath, [new URL('../scripts/archlens.mjs', import.meta.url).pathname, ...a], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  const clone = join(dir, gbrain.repo);
  assert.match(cli('store', 'convert', dir, '--to', 'gbrain', '--mode', 'git', '--repo', clone), /agora usa o conector gbrain/);
  assert.equal(JSON.parse(readFileSync(join(dir, 'archlens.json'), 'utf8')).store.kind, 'gbrain');
  assert.match(cli('store', 'convert', dir, '--to', 'json'), /agora usa o conector json \(era gbrain\)/);
  assert.ok(existsSync(join(dir, 'model.json')));
  cli('validate', dir);
});

test('text people wrote in vault pages and notes/removidos survive markdown -> gbrain -> markdown byte for byte', async () => {
  const w = world();
  const { dir, loc, gbrain } = localBase(w, 'loja-online-vault');
  const page = 'business-actor/cliente.md';
  const human = '\n## Minhas observações\n\nO cliente ligou ontem.\n';
  writeFileSync(join(dir, page), readFileSync(join(dir, page), 'utf8').replace(/\n*$/, '\n') + human);
  const kept = '# Antigo ("antigo")\n\n## Antigo ("antigo"): elemento removido da base; texto escrito em x.md\n\nTexto de quem removeu.\n';
  mkdirSync(join(dir, 'notes', 'removidos', 'business-actor'), { recursive: true });
  writeFileSync(join(dir, 'notes', 'removidos', 'business-actor', 'antigo.md'), kept);
  const pageBefore = readFileSync(join(dir, page), 'utf8');

  const res = await convertToGbrain(loc, gbrain);
  assert.deepEqual(res.dropped, []);
  assert.match(w.show('archlens/business-actor/cliente.md'), /O cliente ligou ontem\./);
  assert.match(w.show('archlens/notes/removidos/business-actor/antigo.md'), /Texto de quem removeu\./);

  await convertFromGbrain(resolveBase(dir), 'markdown');
  assert.equal(readFileSync(join(dir, page), 'utf8'), pageBefore);
  assert.equal(readFileSync(join(dir, 'notes', 'removidos', 'business-actor', 'antigo.md'), 'utf8'), kept);

  // The json connector has nowhere to keep that text: refused without --force.
  await convertToGbrain(resolveBase(dir), { ...gbrain, prefix: 'outro' });
  await refused(() => convertFromGbrain(resolveBase(dir), 'json'), 'E_STORE_CONVERT');
  assert.equal(JSON.parse(readFileSync(join(dir, 'archlens.json'), 'utf8')).store.kind, 'gbrain');
});

test('converting onto a prefix with archlens pages but no manifest is refused, and nothing is written', async () => {
  for (const page of ['application-component/velho.md', 'views/panorama.md', 'notes/overview.md', 'changelog.md']) {
    const w = world();
    const { clone } = w.user('outro');
    mkdirSync(join(clone, 'archlens', page, '..'), { recursive: true });
    writeFileSync(join(clone, 'archlens', page), '---\ntitle: Antiga\ntags:\n  - archlens\n---\n# Antiga\n');
    writeFileSync(join(clone, 'LEIAME.md'), 'fora do prefixo\n');
    sh(clone, 'add', '-A');
    sh(clone, 'commit', '-qm', 'páginas antigas');
    sh(clone, 'push', '-q', 'origin', 'HEAD:refs/heads/main');
    const head = w.head();
    const b = localBase(w, 'loja-online');
    const before = readFileSync(join(b.dir, 'archlens.json'), 'utf8');
    const e = await refused(() => convertToGbrain(b.loc, b.gbrain), 'E_STORE_EXISTS');
    assert.ok(e.message.includes(`archlens/${page}`), e.message);
    assert.equal(w.head(), head, page);
    assert.match(w.show(`archlens/${page}`), /Antiga/);
    assert.equal(readFileSync(join(b.dir, 'archlens.json'), 'utf8'), before);
    assert.ok(existsSync(join(b.dir, 'model.json')));
  }
});

test("converting back to local takes out the tip's worktree only, never the clone's other registrations", async () => {
  const w = world();
  const { dir, loc, gbrain } = localBase(w, 'loja-online');
  const clone = join(dir, gbrain.repo);
  // A worktree of the user's own whose folder is gone: "git worktree prune" would drop its registration.
  const theirs = join(w.root, 'minha-worktree');
  sh(clone, 'commit', '-q', '--allow-empty', '-m', 'local');
  sh(clone, 'worktree', 'add', '-q', '--detach', theirs);
  rmSync(theirs, { recursive: true, force: true });
  await convertToGbrain(loc, gbrain);
  await convertFromGbrain(resolveBase(dir), 'json');
  const listed = sh(clone, 'worktree', 'list', '--porcelain').split('\n').filter(l => l.startsWith('worktree ')).map(l => l.slice(9));
  assert.deepEqual(listed, [clone, theirs]);
});

test('putDoc writes the page in one commit and read().docs gives it back; a field change keeps it', async () => {
  const w = world();
  const a = w.user('a');
  await seed(a.store());
  const s = a.store();
  assert.equal(s.supportsDocs, true);
  assert.deepEqual((await s.read()).docs, {});
  const version = await s.version();
  const res = await s.apply([{ op: 'putDoc', id: 'vendas', text: '## Como funciona\n\nTexto.\n' }], { baseVersion: version });
  assert.equal(res.version, version);
  assert.equal(sh(w.remote, 'rev-list', '--count', 'main'), '2');
  assert.match(w.show('archlens/application-component/vendas.md'), /<!-- archlens:end -->\n\n## Como funciona\n\nTexto\.\n/);
  assert.equal((await a.store().read()).docs.vendas, '## Como funciona\n\nTexto.');
  assert.equal(await a.store().readDoc('vendas'), '## Como funciona\n\nTexto.');
  assert.equal(await a.store().readDoc('rh'), null);
  assert.ok(!JSON.stringify((await a.store().read()).raw).includes('Como funciona'));

  const cur = await a.store().read();
  const next = structuredClone(cur);
  next.raw.model.elements.find(e => e.id === 'vendas').name = 'Comercial';
  await a.store().apply(diffRaw(cur, next), { baseVersion: await a.store().version() });
  assert.equal(await a.store().readDoc('vendas'), '## Como funciona\n\nTexto.');

  await a.store().apply([{ op: 'putDoc', id: 'vendas', text: '' }], { baseVersion: await a.store().version() });
  assert.equal(await a.store().readDoc('vendas'), null);
  assert.ok(!w.show('archlens/application-component/vendas.md').includes('Como funciona'));
});

test('a plan that writes a documentation someone else changed is refused and nothing is pushed', async () => {
  const w = world();
  const a = w.user('a'), b = w.user('b');
  await seed(a.store());
  await a.store().apply([{ op: 'putDoc', id: 'vendas', text: 'Visto' }], { baseVersion: await a.store().version() });
  const expect = Object.fromEntries(a.store().objectVersions(['doc:vendas'], await a.store().read()));
  await b.store().apply([{ op: 'putDoc', id: 'vendas', text: 'De outra pessoa' }], { baseVersion: await b.store().version() });
  const head = w.head();
  await refused(() => a.store().apply([{ op: 'putDoc', id: 'vendas', text: 'Meu' }], { expect }), 'E_STORE_CONFLICT');
  assert.equal(w.head(), head);
  assert.equal(await a.store().readDoc('vendas'), 'De outra pessoa');
});

test('store convert to and from gbrain carries the text as it was, and to json drops it only with force', async () => {
  const w = world();
  const { dir, loc, gbrain } = localBase(w, 'loja-online');
  await convertFolder(loc, 'markdown');
  const page = 'business-actor/cliente.md';
  const human = '\n  Texto com recuo e espaços no fim.  \n\n';
  writeFileSync(join(dir, page), readFileSync(join(dir, page), 'utf8').replace(/\n*$/, '\n') + human);
  const before = readFileSync(join(dir, page), 'utf8');
  await convertToGbrain(resolveBase(dir), gbrain);
  assert.equal(await openStore(resolveBase(dir)).readDoc('cliente'), human.trim());
  assert.deepEqual(Object.keys((await openStore(resolveBase(dir)).read()).docs), ['cliente']);
  await convertFromGbrain(resolveBase(dir), 'markdown');
  assert.equal(readFileSync(join(dir, page), 'utf8'), before);
  await convertToGbrain(resolveBase(dir), { ...gbrain, prefix: 'outro' });
  assert.equal((await convertFromGbrain(resolveBase(dir), 'json', { force: true })).dropped.length, 1);
  assert.equal(openStore(resolveBase(dir)).supportsDocs, false);
});

test('the CLI converts a vault with text to the gbrain: ARCHITECTURE.md keeps the node documentation and check passes', () => {
  const w = world();
  const { dir, gbrain } = localBase(w, 'loja-online-vault');
  setOutputs(dir, ['document']);
  const page = join(dir, 'business-actor', 'cliente.md');
  writeFileSync(page, readFileSync(page, 'utf8').replace(/\n*$/, '\n') + '\nO cliente ligou ontem.\n');
  const cli = (...a) => {
    const r = spawnSync(process.execPath, [new URL('../scripts/archlens.mjs', import.meta.url).pathname, ...a], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    return r.stdout;
  };
  cli('store', 'convert', dir, '--to', 'gbrain', '--mode', 'git', '--repo', join(dir, gbrain.repo));
  const doc = readFileSync(join(dir, '..', 'ARCHITECTURE.md'), 'utf8');
  assert.match(doc, /## Documentação dos nós[\s\S]*O cliente ligou ontem\./);
  assert.match(cli('check', dir), /em dia/);
});

test('apply devolve o commit gravado', async () => {
  const w = world();
  const a = w.user('a');
  await seed(a.store());
  const res = await apply(a.store(), await finalPlan(a.store(), addVendas()));
  assert.match(res.commit, /^[0-9a-f]{40}$/);
  assert.equal(res.commit, sh(w.remote, 'rev-parse', 'main'));
});

test('reler não interpreta nada, e um apply interpreta cada página uma vez', async () => {
  const w = world();
  const a = w.user('a');
  await seed(a.store());
  const pages = pageCache(parseGbrainPage);
  const store = a.store({ pages });
  const p = await finalPlan(a.store(), addVendas());
  await apply(store, p);
  assert.equal(pages.parsed, 4);
  const { raw } = await store.read();
  assert.equal(pages.parsed, 6, 'só a página nova e a do pai dela');
  raw.model.elements[0].name = 'Estragado';
  assert.notEqual((await store.read()).raw.model.elements[0].name, 'Estragado');
  assert.equal(pages.parsed, 6);
});

test('o commit só traz as páginas tocadas', async () => {
  const w = world();
  const a = w.user('a');
  await seed(a.store());
  const view = key => ({ op: 'putView', view: { key, title: key.toUpperCase(), notation: 'c4', level: 'landscape' } });
  await a.store().apply([view('v1'), view('v2'), view('v3')], { expect: {} });
  // the page of rh and the view v2, in another format, sent by a person
  const byHand = { 'archlens/application-component/rh.md': t => t.replace('title: Recursos Humanos', 'title:   "Recursos Humanos"'), 'archlens/views/v2.md': t => t.replace('Visão c4', 'Uma visão') };
  sh(a.clone, 'pull', '-q');
  for (const [path, edit] of Object.entries(byHand)) {
    const text = readFileSync(join(a.clone, path), 'utf8');
    assert.notEqual(edit(text), text, path);
    writeFileSync(join(a.clone, path), edit(text));
  }
  sh(a.clone, 'commit', '-qam', 'à mão');
  sh(a.clone, 'push', '-q');
  const changed = () => sh(w.remote, 'show', '--name-only', '--format=', 'main').split('\n').sort();
  await apply(a.store(), await finalPlan(a.store(), delta({ elements: [{ id: 'vendas.api', type: 'application-component', description: 'Nova.' }] })));
  assert.deepEqual(changed(), ['archlens/application-component/vendas.api.md', 'archlens/changelog.md']);
  for (const [path, edit] of Object.entries(byHand)) assert.equal(w.show(path), edit(w.show(path)), path);
  await a.store().apply([{ op: 'removeView', key: 'v1' }], { expect: {} });
  assert.deepEqual(changed(), ['archlens/views/v1.md', 'archlens/views/v2.md', 'archlens/views/v3.md'], 'a posição das seguintes muda');
  assert.deepEqual((await a.store().read()).raw.views.map(v => v.key), ['v2', 'v3']);
});

test('gbrain-pack.yaml estragado volta no commit seguinte; o certo não entra no commit', async () => {
  const w = world(), ana = w.user('ana'), s = ana.store();
  await seed(s);
  const pack = 'archlens/gbrain-pack.yaml', good = w.show(pack);
  const describe = description => s.apply([{ op: 'upsertElement', element: { ...base().raw.model.elements[2], description } }], { expect: {} });
  const committed = () => sh(w.remote, 'show', '--name-only', '--format=', 'main').split('\n');
  await describe('Um.');
  assert.ok(!committed().includes(pack));
  sh(ana.clone, 'pull', '-q');
  writeFileSync(join(ana.clone, pack), 'estragado');
  sh(ana.clone, 'commit', '-qam', 'estraga');
  sh(ana.clone, 'push', '-q');
  await describe('Dois.');
  assert.ok(committed().includes(pack));
  assert.equal(w.show(pack), good);
});

test('autor: vira o autor do commit, e quem grava continua sendo o git do servidor', async () => {
  const w = world();
  const u = w.user('servidor');
  await seed(u.store());
  const identity = () => sh(w.remote, 'log', '-1', '--format=%an|%ae|%cn|%ce', 'main');
  const own = 'servidor|servidor@example.com|servidor|servidor@example.com';
  const write = async (name, author) => {
    const store = u.store();
    const { plan: open } = await plan(store, delta({ elements: [container(`vendas.${name}`, `Serviço ${name}`, 'vendas')] }), { answers: {} });
    const { plan: final } = await plan(store, open.delta, { answers: new Map(open.items.filter(i => 'resolution' in i).map(i => [i.key, 'new'])) });
    await apply(store, final, { author });
    assert.equal((await u.store().history()).at(-1).author, author.name);
    return identity();
  };
  assert.equal(await write('um', { name: 'Ana Souza', email: 'ana@exemplo.com' }), 'Ana Souza|ana@exemplo.com|servidor|servidor@example.com');
  assert.equal(await write('dois', { name: 'Ana Souza' }), own);
  for (const [i, email] of ['a\0b@x', '<>', 'ana @x', ''].entries()) assert.equal(await write(`e${i}`, { name: 'Ana Souza', email }), own, JSON.stringify(email));
  assert.equal(await write('ponto', { name: '...', email: 'ana@exemplo.com' }), own, 'um nome que o git recusa');
});

test('autor das notas: muda o commit, e nenhuma rodada nasce', async () => {
  const w = world();
  const u = w.user('servidor');
  await seed(u.store());
  const before = (await u.store().history()).length;
  await writeNotes(u.store(), { overview: 'Propósito.' }, { author: { name: 'Ana Souza', email: 'ana@exemplo.com' } });
  assert.equal(sh(w.remote, 'log', '-1', '--format=%an|%ae|%cn', 'main'), 'Ana Souza|ana@exemplo.com|servidor');
  assert.equal((await u.store().history()).length, before);
});
