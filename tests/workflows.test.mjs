// The release workflows only run for real after the merge: their shape is checked here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readYaml } from '../scripts/lib/scan/yaml.ts';

const load = name => readYaml(readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), 'utf8'))[0].data;
const steps = wf => Object.values(wf.jobs).flatMap(j => j.steps);
const runs = wf => steps(wf).map(s => `${s.run ?? ''} ${s.uses ?? ''}`);
const has = (wf, text) => runs(wf).some(r => r.includes(text));
const indexOf = (wf, text) => runs(wf).findIndex(r => r.includes(text));

test('release.yml: "Preparar versão" por workflow_dispatch, com tipo, branch e preid', () => {
  const wf = load('release.yml');
  const inputs = wf.on.workflow_dispatch.inputs;
  assert.equal(inputs.tipo.type, 'choice');
  assert.deepEqual(inputs.tipo.options, ['patch', 'minor', 'major', 'premajor', 'preminor', 'prerelease']);
  assert.equal(inputs.branch.default, 'develop-v2');
  assert.equal(inputs.preid.default, 'alpha');
  assert.deepEqual(wf.permissions, { contents: 'write', 'pull-requests': 'write', actions: 'write' });
});

test('release.yml: recusa pré-versão em develop-v2 antes de preparar, e branch de release que já existe', () => {
  const wf = load('release.yml');
  const guard = runs(wf).findIndex(r => /pre\*/.test(r) && r.includes('develop-v2') && r.includes('exit 1'));
  assert.ok(guard >= 0, 'falta o passo que recusa pré-versão em develop-v2');
  assert.ok(guard < indexOf(wf, 'node scripts/release.mjs'), 'a recusa vem antes de preparar');
  assert.ok(runs(wf).some(r => r.includes('git ls-remote') && r.includes('chore/release-') && r.includes('exit 1')));
});

test('release.yml: busca as tags, prepara, roda o CI local, abre o PR e dispara o CI nele', () => {
  const wf = load('release.yml');
  const checkout = steps(wf).find(s => String(s.uses).startsWith('actions/checkout'));
  assert.equal(checkout.with['fetch-depth'], 0);
  for (const text of ['node scripts/release.mjs', 'npm run ci', 'gh pr create', 'gh workflow run ci.yml']) assert.ok(has(wf, text), text);
  assert.ok(indexOf(wf, 'npm run ci') < indexOf(wf, 'gh pr create'));
  assert.ok(indexOf(wf, 'gh pr create') < indexOf(wf, 'gh workflow run ci.yml'));
});

test('tag.yml: só no push para a main e a next; cria a tag anotada e o release com as notas do changelog', () => {
  const wf = load('tag.yml');
  assert.deepEqual(Object.keys(wf.on), ['push']);
  assert.deepEqual(wf.on.push.branches, ['main', 'next']);
  assert.deepEqual(wf.permissions, { contents: 'write' });
  for (const text of ['release.mjs notes', 'git tag -a', 'gh release create', '--prerelease']) assert.ok(has(wf, text), text);
  assert.ok(indexOf(wf, 'release.mjs notes') <= indexOf(wf, 'git tag -a'));
});

test('os inputs chegam aos scripts por variável de ambiente, nunca interpolados no shell', () => {
  for (const name of ['release.yml', 'tag.yml']) {
    for (const s of steps(load(name))) assert.doesNotMatch(s.run ?? '', /\$\{\{\s*(inputs|github\.event)\./, `${name}: ${s.name}`);
  }
});

test('tag.yml se recupera de falha parcial: decide pelo release, não pela tag, e avisa quando falta a seção', () => {
  const run = runs(load('tag.yml')).join('\n');
  assert.match(run, /gh release view "v\$versao"/, 'um release já existente é o que encerra o job');
  assert.match(run, /if \[ -z "\$\(git tag -l "v\$versao"\)" \]/, 'a tag só é criada se faltar');
  assert.match(run, /::warning::[^\n]*CHANGELOG/, 'sem a seção no changelog, o job avisa no resumo');
});

test('release.yml: falha ao disparar o CI não derruba o job depois do PR aberto; avisa com o comando manual', () => {
  const step = steps(load('release.yml')).find(s => (s.run ?? '').includes('gh workflow run ci.yml'));
  assert.match(step.run, /if ! gh workflow run ci\.yml/, 'o disparo do CI fica dentro de um if');
  assert.match(step.run, /::warning::[^\n]*gh workflow run ci\.yml --ref/, 'o aviso traz o comando para rodar à mão');
});

test('ci.yml: os tipos do núcleo são verificados no job obrigatório de lint', () => {
  const job = Object.values(load('ci.yml').jobs).find(j => j.name === 'Lint e derivados');
  assert.ok(job.steps.some(s => s.run === 'npm run typecheck'));
});

test('ci.yml: a next roda no push, tem a trava e a regressão de desempenho', () => {
  const wf = load('ci.yml');
  assert.deepEqual(wf.on.push.branches, ['main', 'develop-v2', 'next']);
  const lock = wf.jobs['forward-merge'];
  assert.equal(lock.name, 'Correções da 0.x incorporadas');
  assert.match(lock.if, /base_ref == 'next'/);
  assert.match(lock.if, /ref == 'refs\/heads\/next'/);
  assert.equal(lock.steps[0].with['fetch-depth'], 0);
  assert.ok(lock.steps.some(s => s.run?.includes('forward-merge.mjs --check')));
  assert.match(wf.jobs.desempenho.if, /'develop-v2'.*'next'|'next'.*'develop-v2'/);
});

test('ci.yml: o login é provado com o Keycloak do exemplo da documentação', () => {
  const job = load('ci.yml').jobs.login;
  assert.equal(job.name, 'Login com Keycloak');
  const all = job.steps.map(s => s.run ?? '').join('\n');
  assert.match(all, /docker compose -f docs\/login\/keycloak\/compose\.yaml up -d/);
  const run = job.steps.find(s => (s.run ?? '').includes('e2e/keycloak.test.mjs'));
  assert.equal(run.env.KEYCLOAK_URL, 'http://localhost:8080', 'sem a variável, os testes se pulam e o job passa sem provar nada');
});

test('ci.yml: a imagem do servidor é construída e testada em todo PR', () => {
  const job = load('ci.yml').jobs.imagem;
  assert.equal(job.name, 'Imagem do servidor');
  assert.equal(job.if, undefined);
  const build = job.steps.find(s => String(s.uses).startsWith('docker/build-push-action'));
  assert.equal(build.with.load, true, 'os testes usam a imagem do próprio job');
  const run = job.steps.find(s => (s.run ?? '').includes('deploy/tests/image.test.mjs'));
  assert.equal(run.env.ARCHLENS_IMAGE, build.with.tags, 'sem a variável, os testes se pulam e o job passa sem provar nada');
});

test('ci.yml: o Docker Compose que o administrador baixa é testado em todo PR, com a imagem do próprio job', () => {
  const { compose, imagem } = load('ci.yml').jobs;
  assert.equal(compose.name, 'Exemplo com Docker Compose');
  assert.equal(compose.if, undefined);
  const build = compose.steps.find(s => String(s.uses).startsWith('docker/build-push-action'));
  const run = compose.steps.find(s => (s.run ?? '').includes('deploy/tests/compose.test.mjs'));
  assert.equal(build.with.load, true);
  assert.equal(run.env.ARCHLENS_IMAGE, build.with.tags, 'sem a variável, os testes se pulam e o job passa sem provar nada');
  assert.match(run.run, /--test-concurrency=1 .*deploy\/tests\/compose-config\.test\.mjs/);
  assert.ok(imagem.steps.some(s => (s.run ?? '').includes('deploy/tests/silencio.test.mjs')));
});

test('ci.yml: o chart é conferido e instalado num Kubernetes em todo PR, com a imagem do próprio job', () => {
  const job = load('ci.yml').jobs.kubernetes;
  assert.equal(job.name, 'Chart no Kubernetes (kind)');
  assert.equal(job.if, undefined);
  const build = job.steps.find(s => String(s.uses).startsWith('docker/build-push-action'));
  const all = job.steps.map(s => s.run ?? '').join('\n');
  const run = name => job.steps.find(s => (s.run ?? '').includes(`deploy/tests/${name}`));
  assert.equal(run('chart.test.mjs').env.HELM_REQUIRED, 1, 'sem a variável, a falta do helm pularia os testes');
  const kind = run('kind.test.mjs');
  assert.equal(kind.env.ARCHLENS_IMAGE, build.with.tags);
  assert.ok(all.includes(`kind create cluster --name ${kind.env.KIND_CLUSTER} --image kindest/node:v`), 'sem as variáveis, os testes se pulam e o job passa sem provar nada');
  assert.ok(all.includes(`kind load docker-image ${build.with.tags} --name ${kind.env.KIND_CLUSTER}`));
  assert.match(all, /kindest\/node:v[\d.]+@sha256:[0-9a-f]{64}/);
  assert.equal(all.match(/[0-9a-f]{64} {2}\S+/g).length, 2, 'helm e kind conferidos pela soma');
  assert.match(all, /sha256sum -c/);
});

test('tag.yml: o pacote do Docker Compose vai ao release depois da imagem que ele cita, e repetir o job o troca', { skip: process.platform === 'win32' }, () => {
  const { pacote } = load('tag.yml').jobs;
  assert.deepEqual(pacote.needs, ['tag', 'imagem'], 'antes da imagem, quem baixasse não conseguiria subir');
  const r = runStep('tag.yml', 'gh release upload', { env: { VERSAO: '1.0.0', RUNNER_TEMP: '.' }, fakes: { node: 'mkdir -p "$2"', gh: 'exit 0' } });
  assert.equal(r.status, 0, r.stderr);
  const calls = readFileSync(join(r.dir, 'calls.txt'), 'utf8');
  assert.match(calls, /^node scripts\/compose-bundle\.mjs \.\/archlens-compose$/m);
  assert.match(calls, /^gh release upload v1\.0\.0 \.\/archlens-compose\.tar\.gz --clobber$/m);
});

/** Runs the shell of the step that has `text`, with fake commands ahead in the PATH. Each fake logs its call. */
function runStep(name, text, { env, fakes }) {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-step-'));
  const calls = join(dir, 'calls.txt');
  writeFileSync(calls, '');
  for (const [cmd, body] of Object.entries(fakes)) {
    writeFileSync(join(dir, cmd), `#!/bin/bash\necho "${cmd} $*" >> "${calls}"\n${body}\n`);
    chmodSync(join(dir, cmd), 0o755);
  }
  const step = steps(load(name)).find(s => (s.run ?? '').includes(text));
  const res = spawnSync('bash', ['-e', '-c', step.run], { cwd: dir, encoding: 'utf8', env: { PATH: `${dir}:${process.env.PATH}`, RUNNER_TEMP: dir, ...env } });
  return { ...res, dir, calls: readFileSync(calls, 'utf8') };
}

test('tag.yml: a next só publica pré-versão, e a main só versão estável', { skip: process.platform === 'win32' }, () => {
  const run = (branch, version) => runStep('tag.yml', 'gh release create', {
    env: { GITHUB_REF_NAME: branch, GITHUB_SHA: 'abc', GITHUB_OUTPUT: 'saida.txt' },
    fakes: { node: `[ "$1" = -p ] && echo ${version}; exit 0`, git: 'exit 0', gh: '[ "$2" = view ] && exit 1; exit 0' },
  });
  for (const [branch, version, pre] of [['next', '1.0.0-alpha.0', true], ['main', '1.0.0', false]]) {
    const r = run(branch, version);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.calls, new RegExp(`git tag -a v${version}`));
    assert.match(r.calls, new RegExp(`gh release create v${version}`));
    assert.equal(r.calls.includes('--prerelease'), pre, `${branch} ${version}`);
  }
  for (const [branch, version] of [['next', '0.7.0'], ['next', '1.0.0'], ['main', '1.0.0-alpha.0']]) {
    const r = run(branch, version);
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.calls, /tag -a|git push|release create/, `${branch} ${version}`);
    assert.equal(r.stdout.includes('::warning::'), branch === 'main', `${branch} ${version}`);
  }
});

test('tag.yml: a imagem só sai quando uma versão foi lançada, e só o job dela escreve no registro', () => {
  const { tag, imagem } = load('tag.yml').jobs;
  assert.equal(tag.outputs.versao, '${{ steps.tag.outputs.versao }}');
  assert.equal(tag.steps.find(s => (s.run ?? '').includes('gh release create')).id, 'tag');
  assert.equal(tag.permissions, undefined);
  assert.equal(load('tag.yml').concurrency.group, 'tag-${{ github.ref }}', 'um push na next não toma a vez de um lançamento da main');
  assert.equal(imagem.needs, 'tag');
  assert.equal(imagem.if, "needs.tag.outputs.versao != ''");
  assert.deepEqual(imagem.permissions, { contents: 'read', packages: 'write' });
  const at = text => imagem.steps.findIndex(s => `${s.uses ?? ''} ${s.run ?? ''}`.includes(text));
  const builds = imagem.steps.filter(s => String(s.uses).startsWith('docker/build-push-action'));
  assert.deepEqual(builds.map(s => [s.with.platforms, !!s.with.load, !!s.with.push]), [['linux/arm64', true, false], ['linux/amd64,linux/arm64', false, true]]);
  assert.equal(builds[1].with.tags, '${{ steps.marcas.outputs.marcas }}');
  assert.ok(at('/healthz') > imagem.steps.indexOf(builds[0]) && at('/healthz') < imagem.steps.indexOf(builds[1]), 'a arm64 abre antes de qualquer envio');
});

test('tag.yml: o chart sai depois da imagem que ele instala, com a mesma versão', { skip: process.platform === 'win32' }, () => {
  const { chart } = load('tag.yml').jobs;
  assert.deepEqual(chart.needs, ['tag', 'imagem']);
  assert.deepEqual(chart.permissions, { contents: 'read', packages: 'write' });
  const r = runStep('tag.yml', 'helm package', { env: { VERSAO: '1.0.0-alpha.1', RUNNER_TEMP: '.', GH_TOKEN: 't', GITHUB_ACTOR: 'a' }, fakes: { helm: 'exit 0' } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.calls, /^helm package deploy\/helm\/archlens --version 1\.0\.0-alpha\.1 --app-version 1\.0\.0-alpha\.1 --destination \.$/m);
  assert.match(r.calls, /^helm push \.\/archlens-1\.0\.0-alpha\.1\.tgz oci:\/\/ghcr\.io\/expersoft\/charts$/m);
  assert.doesNotMatch(r.calls, / -p | --password /, 'a chave vai pela entrada');
  const sum = job => /([0-9a-f]{64}) {2}helm-v\S+/.exec(job.steps.map(s => s.run ?? '').join('\n'))[0];
  assert.equal(sum(chart), sum(load('ci.yml').jobs.kubernetes), 'o helm que empacota é o que o CI testou');
});

test('tag.yml: a versão lançada sai do job da tag; sem lançamento, sai vazia', { skip: process.platform === 'win32' }, () => {
  const run = (branch, version, released) => {
    const r = runStep('tag.yml', 'gh release create', {
      env: { GITHUB_REF_NAME: branch, GITHUB_SHA: 'abc', GITHUB_OUTPUT: 'saida.txt' },
      fakes: { node: `[ "$1" = -p ] && echo ${version}; exit 0`, git: 'exit 0', gh: `[ "$2" = view ] && exit ${released ? 0 : 1}; exit 0` },
    });
    assert.equal(r.status, 0, r.stderr);
    return existsSync(join(r.dir, 'saida.txt')) ? readFileSync(join(r.dir, 'saida.txt'), 'utf8') : '';
  };
  assert.equal(run('next', '1.0.0-alpha.1', false), 'versao=1.0.0-alpha.1\n');
  assert.equal(run('main', '1.0.0', false), 'versao=1.0.0\n');
  assert.equal(run('main', '1.0.0', true), '', 'já lançada');
  assert.equal(run('next', '1.0.0', false), '', 'não sai da next');
});

test('tag.yml: a imagem leva a versão exata, e latest só na estável', { skip: process.platform === 'win32' }, () => {
  const marks = VERSAO => {
    const r = runStep('tag.yml', ':latest', { env: { VERSAO, GITHUB_OUTPUT: 'saida.txt' }, fakes: {} });
    assert.equal(r.status, 0, r.stderr);
    return readFileSync(join(r.dir, 'saida.txt'), 'utf8');
  };
  assert.equal(marks('1.0.0'), 'marcas=ghcr.io/expersoft/archlens:1.0.0,ghcr.io/expersoft/archlens:latest\n');
  assert.equal(marks('1.0.0-alpha.1'), 'marcas=ghcr.io/expersoft/archlens:1.0.0-alpha.1\n');
});

test('release.yml: o PR de uma pré-versão ensina a instalá-la e não manda promover para a main', { skip: process.platform === 'win32' }, () => {
  const body = (VERSAO, BRANCH) => {
    const r = runStep('release.yml', 'gh pr create', { env: { VERSAO, BRANCH }, fakes: { git: 'exit 0', gh: 'exit 0', cat: 'echo notas' } });
    assert.equal(r.status, 0, r.stderr);
    return readFileSync(join(r.dir, 'corpo.md'), 'utf8');
  };
  const alpha = body('1.0.0-alpha.1', 'next');
  assert.doesNotMatch(alpha, /promover para a `main`/);
  assert.match(alpha, /claude plugin marketplace add expersoft\/archlens@next/);
  const stable = body('0.7.1', 'develop-v2');
  assert.match(stable, /promover para a `main`/);
  assert.doesNotMatch(stable, /@next/);
});

test('ci.yml: na next, a 0.x lê e preserva a base da v1', () => {
  const wf = load('ci.yml');
  const job = wf.jobs['compat-v0'];
  assert.equal(job.name, 'Base compatível com a 0.x');
  assert.equal(job.if, wf.jobs['forward-merge'].if);
  assert.equal(job.steps[0].with['fetch-depth'], 0);
  for (const text of ['git worktree add ../v0 origin/develop-v2', 'compat-v0.mjs --v0 ../v0']) assert.ok(job.steps.some(s => s.run?.includes(text)), text);
});

test('o PR de versão da next, com CI por workflow_dispatch, também passa pela trava e pela compatibilidade', () => {
  const wf = load('ci.yml');
  assert.equal(wf.on.workflow_dispatch.inputs.destino.required, false);
  for (const job of ['forward-merge', 'compat-v0']) assert.match(wf.jobs[job].if, /inputs\.destino == 'next'/, job);
  const step = steps(load('release.yml')).find(s => (s.run ?? '').includes('gh workflow run ci.yml'));
  assert.equal(step.env.BRANCH ?? load('release.yml').jobs.preparar.env.BRANCH, '${{ inputs.branch }}');
  assert.match(step.run, /if ! gh workflow run ci\.yml --ref "[^"]+" -f destino="\$BRANCH"/);
  assert.match(step.run, /::warning::[^\n]*-f destino=\$BRANCH/);
});

test('ci.yml: núcleo e GUI rodam no Node 22.18 exato, no 24 e no 26, com o rótulo que a regra da branch exige', () => {
  const wf = load('ci.yml');
  for (const [job, name] of [['nucleo', 'Núcleo e CLI'], ['gui', 'GUI']]) {
    const { strategy, name: label, steps: list } = wf.jobs[job];
    assert.deepEqual(strategy.matrix.include.map(m => [String(m.rotulo), String(m.versao)]), [['22', '22.18.0'], ['24', '24'], ['26', '26']]);
    assert.equal(label, `${name} (Node \${{ matrix.rotulo }})`);
    assert.equal(list.find(s => String(s.uses).startsWith('actions/setup-node')).with['node-version'], '${{ matrix.versao }}');
  }
  for (const s of steps(wf)) assert.doesNotMatch(String(s.with?.['node-version'] ?? ''), /^(18|20)/);
});

test('ci.yml: os testes do banco rodam no PostgreSQL 16 e no 18, e lá não podem ser pulados', () => {
  const { postgresql, gui } = load('ci.yml').jobs;
  assert.equal(postgresql.name, 'PostgreSQL (${{ matrix.versao }})');
  assert.deepEqual(postgresql.strategy.matrix.versao.map(Number), [16, 18]);
  const step = postgresql.steps.find(s => (s.run ?? '').includes('pg-*.test.mjs'));
  assert.equal(String(step.env.ARCHLENS_TEST_PG_REQUIRED), '1');
  assert.ok(postgresql.steps.some(s => (s.run ?? '').includes('pgbouncer')));
  assert.equal(gui.steps.find(s => (s.run ?? '').includes('gui:test')).env.ARCHLENS_TEST_PG, 'off');
});
