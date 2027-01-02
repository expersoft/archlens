// What an administrator downloads to run archlens with Docker Compose, with the image just built. Needs Docker, the free
// ports 80, 443, 8080 and 8443, `npm --prefix apps/gui ci` and ARCHLENS_IMAGE.
//   ARCHLENS_IMAGE=archlens:teste node --test deploy/tests/compose.test.mjs
import { after, afterEach, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { browser, bundle, enter, project } from './compose.mjs';
import { docker, must } from './docker.mjs';

const opts = { skip: !process.env.ARCHLENS_IMAGE && 'sem ARCHLENS_IMAGE', timeout: 300_000 };
const skip = Boolean(opts.skip);
const EDITOR = 'ver perguntar planejar aplicar';

const names = async (p, base = 'loja') => JSON.parse(await p.must('exec', '-T', 'archlens', 'archlens', 'extract', `/data/${base}/architecture`)).model.elements.map(e => e.name);

// One thing after the other, and one file at a time (--test-concurrency=1): when a network comes or goes, as each `up` and
// `down` makes, Chromium drops its requests with ERR_NETWORK_CHANGED.
describe('exemplo com Docker Compose', { concurrency: 1 }, () => {
  const SITE = 'https://archlens.localhost';
  let p, dir, chromium;
  before(async () => {
    if (skip) return;
    chromium = await browser();
    dir = `${bundle()}/exemplo`;
    p = project(dir);
  });
  afterEach(async t => { if (t.passed === false) console.log((await p.run('logs', '--tail', '60')).all.slice(-20_000)); });
  after(async () => { await chromium?.close(); await p?.end(); }, { timeout: 120_000 });
  const sh = script => p.must('run', '--rm', '-T', '--no-deps', '--entrypoint', 'sh', 'semente', '-c', script);
  const seed = () => p.must('run', '--rm', '-T', '--no-deps', 'semente');
  /** One line per file of the volume, with its content. */
  const files = () => sh('cd /data && find . -type f -exec sha256sum {} + | sort -k2');

  test('a semente não toca num volume que já tem uma base, e recomeça se parou no meio', opts, async () => {
    await sh('mkdir -p /data/outra && echo minha > /data/outra/model.json');
    const was = await files();
    await seed();
    assert.equal(await files(), was);
    await sh('rm -r /data/outra && mkdir -p /data/.semente/loja && echo meia > /data/.semente/loja/model.json');
    await seed();
    assert.match(await files(), /\.\/loja\/architecture\/model\.json/);
    assert.doesNotMatch(await files(), /\.semente/);
    await p.must('down', '-v');
  });

  test('sobe com um comando', opts, () => p.up());

  for (const [user, can] of [['edi', { loja: EDITOR, financeiro: EDITOR }], ['ana', { loja: 'ver perguntar' }], ['leo', { loja: 'ver' }]]) {
    test(`${user} entra pelo https e recebe o seu papel`, opts, async () => {
      const s = await enter(chromium, SITE, user);
      try { assert.deepEqual(await s.can(), can); } finally { await s.context.close(); }
    });
  }

  test('o exemplo sobe com uma segunda base no PostgreSQL; edi grava nela, e ela continua depois de parar e subir', opts, async () => {
    const shown = async s => { const spec = { notation: 'archimate', viewpoint: 'application' }; return (await s.page.evaluate(body => fetch('/api/bases/financeiro/view', { method: 'POST', headers: { 'content-type': 'application/json' }, body }).then(r => r.json()), JSON.stringify({ spec }))).html ?? ''; };
    const s = await enter(chromium, SITE, 'edi');
    try {
      await s.open('Financeiro (PostgreSQL)');
      const change = await s.create('Contas a Pagar');
      await change.apply();
      await change.done();
      assert.match(await shown(s), /Contas a Pagar/);
    } finally { await s.context.close(); }
    await p.must('down');
    await p.up();
    const again = await enter(chromium, SITE, 'edi');
    try { assert.match(await shown(again), /Contas a Pagar/); } finally { await again.context.close(); }
  });

  test('o banco do exemplo não abre porta na máquina', opts, async () => {
    const services = (await p.must('ps', '--format', 'json')).split('\n').map(l => JSON.parse(l));
    assert.deepEqual((services.find(s => s.Service === 'banco').Publishers ?? []).filter(x => x.PublishedPort), []);
    assert.doesNotMatch(await p.logs('archlens'), /app-exemplo|dono-exemplo/);
  });

  test('login-check aprova o exemplo, pelo mesmo endereço do navegador', opts, async () => {
    const out = await p.must('exec', '-T', 'archlens', 'archlens', 'login-check', '--config', '/config/archlens-gui.json');
    assert.match(out, /✓ o emissor respondeu: https:\/\/login\.localhost\/realms\//);
    assert.match(out, /https:\/\/archlens\.localhost\/auth\/callback/);
  });

  test('edi cria pela tela, e sair encerra também no Keycloak', opts, async () => {
    const { page, context, create } = await enter(chromium, SITE, 'edi');
    try {
      const change = await create('Central de Frete');
      await change.apply();
      await change.done();
      assert.ok((await names(p)).includes('Central de Frete'));
      await page.getByRole('button', { name: 'Sair' }).click();
      await page.locator('#kc-logout').click();
      await page.getByRole('link', { name: 'Entrar com o login da empresa' }).click();
      await page.locator('#password').waitFor();
    } finally { await context.close(); }
  });

  test('só as portas 80 e 443 estão na máquina, e a interna não responde por elas', opts, async () => {
    const ports = (await p.must('ps', '--format', 'json')).split('\n').flatMap(l => JSON.parse(l).Publishers ?? []).filter(x => x.PublishedPort).map(x => `${x.URL}:${x.PublishedPort}`);
    assert.deepEqual([...new Set(ports)].sort(), ['127.0.0.1:443', '127.0.0.1:80'], 'e só para este computador: os segredos são públicos');
    const context = await chromium.newContext({ ignoreHTTPSErrors: true });
    try {
      const page = await context.newPage();
      for (const path of ['/metrics', '/readyz', '/healthz']) {
        assert.match(await (await page.goto(SITE + path)).text(), /<div id="root">/, `${path} é da tela, não da porta interna`);
      }
      await page.goto('http://archlens.localhost/');
      assert.equal(page.url(), `${SITE}/`);
    } finally { await context.close(); }
  });

  test('a saída do archlens não traz email, token nem segredo', opts, async () => {
    const out = await p.logs('archlens');
    assert.match(out, /"msg":"login: https:\/\/login\.localhost/);
    assert.doesNotMatch(out, /exemplo\.test|segredo-de-exemplo|chave-de-exemplo|eyJ|[?&]code=/);
  });

  test('parar e subir mantém o que foi gravado, mesmo com uma gravação em curso', opts, async () => {
    const s = await enter(chromium, SITE, 'edi');
    let change;
    try {
      change = await s.create('Torre de Controle');
      await Promise.all([change.apply(), p.must('stop', 'archlens')]);
    } finally { await s.context.close(); }
    await p.must('down');
    await p.up();
    assert.ok((await names(p)).includes('Central de Frete'));
    const again = await enter(chromium, SITE, 'edi');
    try { assert.equal((await again.get('/api/bases'))[0].id, 'loja'); } finally { await again.context.close(); }
  });

  test('apagado tudo, sobe de novo com a base de exemplo, e em outras portas', opts, async () => {
    await p.must('down', '-v');
    p = project(dir, { COMPOSE_PROJECT_NAME: p.name, ARCHLENS_HTTPS_PORT: '8443', ARCHLENS_HTTP_PORT: '8080' });
    await p.up();
    const s = await enter(chromium, `${SITE}:8443`, 'edi');
    try {
      assert.deepEqual(await s.can(), { loja: EDITOR, financeiro: EDITOR });
      assert.ok(!(await names(p)).includes('Central de Frete'));
    } finally { await s.context.close(); }
  });

  // The Keycloak the last test left stands for the one of the company, by its network and its authority.
  test('a base de produção sobe, grava, copia, e a base continua lá quando a imagem muda e volta', opts, async () => {
    const prodDir = `${bundle()}/producao`, config = `${prodDir}/archlens-gui.json`;
    const gui = JSON.parse(readFileSync(config, 'utf8'));
    Object.assign(gui.auth, { issuer: 'https://login.localhost:8443/realms/archlens', publicUrl: SITE });
    writeFileSync(config, JSON.stringify(gui));
    writeFileSync(`${prodDir}/.env`, `ARCHLENS_DOMAIN=archlens.localhost\nARCHLENS_CLIENT_SECRET=segredo-de-exemplo\nARCHLENS_SESSION_KEY=${randomBytes(32).toString('base64')}\n`);
    writeFileSync(`${prodDir}/teste.yaml`, `
services:
  archlens:
    networks: [default, login]
    environment: { NODE_EXTRA_CA_CERTS: /ca/root.crt }
    volumes: ["ca:/ca:ro"]
networks:
  login: { external: true, name: ${p.name}_default }
volumes:
  ca: { external: true, name: ${p.name}_ca }
`);
    const image = process.env.ARCHLENS_IMAGE, other = `archlens:outra-${process.pid}`;
    must('tag', image, other);
    const files = ['compose.yaml', 'teste.yaml'];
    const prod = project(prodDir, { files });
    const next = project(prodDir, { files, COMPOSE_PROJECT_NAME: prod.name, ARCHLENS_IMAGE: other });
    try {
      await prod.up();
      const s = await enter(chromium, SITE, 'edi');
      try {
        const change = await s.create('Primeiro Sistema');
        await change.apply();
        await change.done();
      } finally { await s.context.close(); }
      assert.deepEqual(await names(prod, 'corporativo'), ['Primeiro Sistema']);
      assert.match(await prod.must('exec', '-T', 'archlens', 'ls', '/backups'), /^corporativo-/m);
      for (const [version, tag] of [[next, other], [prod, image]]) {
        await version.up();
        assert.equal(JSON.parse(await version.must('ps', '--format', 'json', 'archlens')).Image, tag);
        assert.deepEqual(await names(version, 'corporativo'), ['Primeiro Sistema']);
      }
    } catch (e) {
      console.log((await prod.run('logs', '--tail', '60')).all.slice(-20_000));
      throw e;
    } finally {
      await prod.end();
      docker('rmi', other);
    }
  });
});
