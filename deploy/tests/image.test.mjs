// The image of the server, as it runs for others: without privileges, the root read only. Needs Docker and ARCHLENS_IMAGE.
//   docker build -t archlens:teste . && ARCHLENS_IMAGE=archlens:teste node --test deploy/tests/image.test.mjs
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { background, docker, IMAGE, LOCKED, must, once, scene, until, wait } from './docker.mjs';
import { planned, post } from './plan.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const opts = { skip: !IMAGE && 'sem ARCHLENS_IMAGE', timeout: 180_000 };
const NEW = { bases: [{ id: 'loja', name: 'Loja', path: '/data/loja/architecture', create: 'json' }], auth: false, plan: true };
const ready = srv => until(async () => await srv.status('/readyz') === 200, '/readyz 200');
const count = data => JSON.parse(once(data, 'extract', '/data/loja/architecture').out).model.elements.length;

describe('imagem do servidor', { concurrency: 3 }, () => {
  test('sem privilégio, e só com o que o servidor usa', opts, () => {
    const sh = script => docker('run', '--rm', ...LOCKED, '--entrypoint', 'sh', IMAGE, '-c', script);
    assert.match(sh('id').out, /^uid=10001\S* gid=10001/);
    assert.notEqual(sh('touch /app/x').code, 0);
    assert.notEqual(docker('run', '--rm', '--entrypoint', 'sh', IMAGE, '-c', 'touch /app/x').code, 0, 'nem com a raiz aberta');
    assert.equal(sh('touch /data/x /backups/x /tmp/x').code, 1, 'sem volume, a raiz só de leitura vale para todos');
    assert.equal(docker('run', '--rm', '--tmpfs', '/tmp', '--entrypoint', 'sh', IMAGE, '-c', 'touch /data/x /backups/x /tmp/x').code, 0);
    assert.equal(sh('command -v npm npx chromium google-chrome').out, '');
    assert.equal(sh('ls -d /app/.git /app/tests /app/examples /app/apps/gui/web /app/apps/gui/node_modules/vite /app/apps/gui/node_modules/typescript /app/apps/gui/node_modules/playwright-core 2>/dev/null').out, '');
    assert.equal(sh('find /app -name "*.test.*" -not -path "*/node_modules/*"; find /app -name ".env*"').out, '');
    const licenses = sh('cat /app/LICENSES.txt').out;
    for (const name of ['openid-client', 'react', 'prom-client', 'ELK']) assert.match(licenses, new RegExp(`^(scripts/vendor/)?${name}\\b`, 'm'));
  });

  test('cria a base num volume vazio, fica saudável, desenha e grava', opts, async t => {
    const s = scene(t);
    const data = s.volume('data');
    const srv = await s.server({ config: NEW, data });
    await ready(srv);
    await until(() => srv.health() === 'healthy', 'healthy');
    const edited = await (await post(srv, 'plan/edit', { edit: { op: 'create', names: ['Portal'], type: 'application-component' } })).json();
    const applied = await post(srv, 'plan/apply', { draft: edited.draft, confirm: edited.opsHash });
    assert.equal(applied.status, 200, await applied.text());
    const view = await (await post(srv, 'view', { spec: { notation: 'archimate', viewpoint: 'application' } })).json();
    assert.match(view.html, /Portal/);
    assert.match(await (await fetch(srv.url)).text(), /<div id="root">/);
    assert.match(await (await fetch(`${srv.internal}/metrics`)).text(), /archlens_writes_total\{base="loja",result="ok"\} 1/);
    assert.equal(count(data), 1);
  });

  test('a saída é toda JSON, e nenhum segredo aparece nela', opts, async t => {
    const s = scene(t);
    const secrets = { CHAVE_MODELO: 'sk-chave-do-modelo', T_SECRET: 'segredo-do-cliente', T_KEY: 'chave-da-sessao-'.repeat(3) };
    const config = { bases: NEW.bases, access: { loja: { eq: 'editor' } }, llm: { provider: 'anthropic', apiKeyEnv: 'CHAVE_MODELO' }, plan: true,
      auth: { issuer: 'https://login.invalid', clientId: 'a', clientSecretEnv: 'T_SECRET', sessionKeyEnv: 'T_KEY', publicUrl: 'http://localhost:5180' } };
    const srv = await s.server({ config, data: s.volume('data'), args: Object.entries(secrets).flatMap(([k, v]) => ['-e', `${k}=${v}`]) });
    await ready(srv);
    // with login, only the public address is answered: node:http, as fetch does not let the Host be chosen
    const { request } = await import('node:http');
    const get = path => new Promise((ok, no) => request(srv.url + path, { headers: { host: 'localhost:5180', cookie: 'archlens=biscoito-secreto' } }, r => { r.resume(); ok(r.statusCode); }).on('error', no).end());
    assert.equal(await get('/api/bases'), 401);
    await get('/auth/login'); // this issuer does not exist
    const said = () => docker('logs', srv.id).all.trim().split('\n').map(l => JSON.parse(l));
    await until(() => said().some(l => l.level === 'error'), 'o erro do emissor na saída');
    const { all } = docker('logs', srv.id);
    const lines = said();
    assert.ok(lines.some(l => l.event === 'request' && l.status === 401));
    for (const v of [...Object.values(secrets), 'biscoito-secreto']) assert.ok(!all.includes(v));
  });

  test('docker stop no meio de uma gravação grande: a base abre, de antes ou de depois, e a saída é limpa', opts, async t => {
    const s = scene(t);
    for (const [n, when] of ['check', 'write', 'fim'].entries()) {
      const data = s.volume(`data${n}`);
      const srv = await s.server({ config: NEW, data, what: `parada${n}` });
      await ready(srv);
      const plan = await planned(srv, 300);
      const res = await post(srv, 'plan/apply', { ...plan, stream: true });
      const reader = res.body.getReader();
      let seen = '';
      if (when !== 'check') while (!seen.includes(`"step":"${when}"`) && !seen.includes('"type":"result"')) { const { value, done } = await reader.read(); if (done) break; seen += Buffer.from(value).toString(); }
      const t0 = Date.now();
      await background('stop', '-t', '30', srv.id);
      assert.ok(Date.now() - t0 < 20_000, `levou ${Date.now() - t0} ms`);
      assert.equal(must('inspect', '-f', '{{.State.ExitCode}}', srv.id), '0');
      const check = once(data, 'validate', '/data/loja/architecture');
      assert.equal(check.code, 0, check.all);
      assert.ok([0, 300].includes(count(data)), `${when}: ${count(data)} elementos`);
    }
  });

  test('backup, restore e validate pelo mesmo ponto de entrada', opts, async t => {
    const s = scene(t);
    const data = s.volume('data');
    const srv = await s.server({ config: NEW, data });
    await ready(srv);
    assert.equal((await post(srv, 'plan/apply', await planned(srv, 3))).status, 200);
    const copy = JSON.parse(must('exec', srv.id, 'archlens', 'backup', '/data/loja/architecture', '--out', '/data/copias', '--json'));
    const back = once(data, 'restore', copy.path, '/data/outra/architecture');
    assert.equal(back.code, 0, back.all);
    assert.equal(once(data, 'validate', '/data/outra/architecture').code, 0);
    assert.equal(once(data, 'nada').code, 1);
  });

  test('archlens db check e store copy rodam na imagem, com a raiz só de leitura', opts, async t => {
    const s = scene(t);
    const network = s.network(), data = s.volume('data');
    s.container('banco', ['--network', network, '--network-alias', 'banco', '-e', 'POSTGRES_PASSWORD=x', '-v', `${join(ROOT, 'deploy/compose/exemplo/banco.sql')}:/docker-entrypoint-initdb.d/banco.sql:ro`], [], 'postgres:18');
    const config = s.folder({ 'archlens-gui.json': { bases: [], auth: false, databases: { principal: { urlEnv: 'DB', adminUrlEnv: 'DB_ADMIN', tls: 'off' } } } });
    const run = (...command) => docker('run', '--rm', ...LOCKED, '--network', network, '-v', `${data}:/data`, '-v', `${config}:/config:ro`,
      '-e', 'DB=postgres://archlens_app:app-exemplo@banco/archlens', '-e', 'DB_ADMIN=postgres://archlens_dono:dono-exemplo@banco/archlens', IMAGE, ...command, '--config', '/config/archlens-gui.json');
    const migrated = await until(() => { const r = run('db', 'migrate'); if (r.code) throw new Error(r.all); return r; }, 'db migrate');
    assert.match(migrated.out, /✓ principal: esquema/);
    const check = run('db', 'check');
    assert.equal(check.code, 0, check.all);
    assert.equal(once(data, 'init', '/data/loja/architecture', '--store', 'json', '--name', 'Loja').code, 0);
    const copied = run('store', 'copy', '/data/loja/architecture', '--to', 'principal/loja');
    assert.match(copied.out, /✓ conferido: o banco devolve a mesma base/, copied.all);
    const back = run('store', 'copy', '--from', 'principal/loja', '/data/volta', '--as', 'markdown');
    assert.equal(back.code, 0, back.all);
    assert.equal(once(data, 'validate', '/data/volta').code, 0);
  });

  test('a base na raiz do volume: o restore recusa e diz para usar uma subpasta', opts, t => {
    const s = scene(t);
    const data = s.volume('data');
    must('run', '--rm', '-v', `${data}:/data`, IMAGE, 'init', '/data', '--store', 'json', '--name', 'Loja');
    const backups = s.volume('copias');
    const both = (...command) => docker('run', '--rm', ...LOCKED, '-v', `${data}:/data`, '-v', `${backups}:/backups`, IMAGE, ...command);
    const copy = JSON.parse(both('backup', '/data', '--out', '/backups', '--json').out);
    const refused = both('restore', copy.path, '/data', '--replace');
    assert.equal(refused.code, 1);
    assert.match(refused.all, /E_RESTORE_MOUNT.*subpasta/);
    assert.equal(both('validate', '/data').code, 0);
  });

  test('só com a base corrompida: fica de pé e fora de serviço, e volta com o restore', opts, async t => {
    const s = scene(t);
    const data = s.volume('data'), backups = s.volume('backups');
    const config = { ...NEW, backup: { dir: '/backups' } };
    const args = ['-v', `${backups}:/backups`];
    const first = await s.server({ config, data, args, what: 'antes' });
    const made = await until(() => must('exec', first.id, 'ls', '/backups').split('\n').find(f => f.startsWith('loja-')), 'a primeira cópia');
    await background('stop', first.id);
    must('run', '--rm', '-v', `${data}:/data`, '--entrypoint', 'sh', IMAGE, '-c', 'echo "{ nada" > /data/loja/architecture/archlens.json');
    const srv = await s.server({ config, data, args, what: 'depois' });
    await until(() => srv.health() === 'healthy', 'healthy');
    for (let i = 0; i < 20; i++) {
      assert.equal(await srv.status('/readyz'), 503);
      assert.equal(srv.health(), 'healthy');
      await wait(200);
    }
    must('exec', srv.id, 'archlens', 'restore', '--replace', `/backups/${made}`, '/data/loja/architecture');
    await ready(srv);
  });

  test('o certificado da empresa, dado uma vez, vale para o Node e para o git do servidor', opts, async t => {
    const s = scene(t);
    const dir = mkdtempSync(join(tmpdir(), 'archlens-imagem-'));
    chmodSync(dir, 0o755);
    const sh = (cmd, ...args) => { const r = spawnSync(cmd, args, { cwd: dir, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };
    writeFileSync(join(dir, 'ext'), 'subjectAltName=DNS:git.interno\n');
    sh('openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=Autoridade da empresa', '-keyout', 'ca.key', '-out', 'ca.crt');
    sh('openssl', 'req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=git.interno', '-keyout', 'git.key', '-out', 'git.csr');
    sh('openssl', 'x509', '-req', '-in', 'git.csr', '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '2', '-extfile', 'ext', '-out', 'git.crt');
    mkdirSync(join(dir, 'fonte'));
    writeFileSync(join(dir, 'fonte/package.json'), '{ "name": "loja-do-teste", "dependencies": { "express": "4" } }');
    const git = (...args) => sh('git', '-C', 'fonte', '-c', 'user.name=x', '-c', 'user.email=x@example.com', ...args);
    git('init', '-q', '-b', 'main'); git('add', '.'); git('commit', '-q', '-m', 'um');
    sh('git', 'clone', '-q', '--bare', 'fonte', 'loja.git');
    cpSync(join(ROOT, 'deploy/tests/outside.mjs'), join(dir, 'outside.mjs'));
    sh('chmod', '-R', 'a+rX', '.');

    const network = s.network();
    const outside = s.container('fora', ['--user', '0', '--network', network, '--network-alias', 'git.interno', '-v', `${dir}:/fora:ro`, '--entrypoint', 'node'], ['/fora/outside.mjs', '/fora']);
    await until(() => /pronto/.test(docker('logs', outside).out), 'o servidor de fora');
    const config = { ...NEW, plan: { gitHosts: ['git.interno'] }, llm: { provider: 'openai', model: 'm', endpoint: 'http://git.interno:8000', auth: 'none' } };
    const data = s.volume('data');
    const attached = async (what, args) => {
      const srv = await s.server({ config, data, what, args: ['--network', network, ...args] });
      await ready(srv);
      const events = (await (await post(srv, 'plan', { message: 'leia', attach: { url: 'https://git.interno/loja.git' } })).text()).split('\n').filter(Boolean).map(l => JSON.parse(l));
      const node = docker('exec', srv.id, 'node', '-e', "fetch('https://git.interno/loja.git/info/refs').then(r => console.log(r.status), e => console.log(e.cause.code))").out;
      return { srv, node, said: events.findLast(e => e.type === 'result' || e.type === 'error') };
    };
    const without = await attached('sem', []);
    assert.match(JSON.stringify(without.said), /certificate|certificado/i, 'sem o certificado, o git recusa');
    assert.match(without.node, /^[A-Z_]+$/);
    await background('stop', without.srv.id);
    const { srv, node, said } = await attached('com', ['-e', 'NODE_EXTRA_CA_CERTS=/empresa/ca.crt', '-v', `${dir}:/empresa:ro`]);
    assert.match(said.reply?.text ?? JSON.stringify(said), /Repositório loja @ \w+/);
    assert.match(node, /^\d+$/);
    const certificates = must('exec', srv.id, 'grep', '-c', 'BEGIN CERTIFICATE', '/tmp/archlens-ca.crt');
    assert.ok(Number(certificates) > 50, `${certificates} autoridades`);
  });
});
