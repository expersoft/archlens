// What an administrator downloads to run archlens with Docker Compose, with the image just built. Needs Docker, the free
// ports 80, 443, 8080 and 8443, `npm --prefix apps/gui ci` and ARCHLENS_IMAGE.
//   ARCHLENS_IMAGE=archlens:teste node --test deploy/tests/compose.test.mjs
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { browser, bundle, enter, project } from './compose.mjs';

const opts = { skip: !process.env.ARCHLENS_IMAGE && 'sem ARCHLENS_IMAGE', timeout: 300_000 };
const skip = Boolean(opts.skip);
const EDITOR = 'ver perguntar planejar aplicar';
let chromium;
before(async () => { if (!skip) chromium = await browser(); });
after(() => chromium?.close());

const names = async (p, service = 'archlens') => JSON.parse(await p.must('exec', '-T', service, 'node', '/app/scripts/archlens.mjs', 'extract', '/data/loja/architecture')).model.elements.map(e => e.name);

// One thing after the other, and one file at a time (--test-concurrency=1): when a network comes or goes, as each `up` and
// `down` makes, Chromium drops its requests with ERR_NETWORK_CHANGED.
describe('exemplo com Docker Compose', { concurrency: 1 }, () => {
  const SITE = 'https://archlens.localhost';
  let p, dir;
  before(async () => {
    if (skip) return;
    dir = `${bundle()}/exemplo`;
    p = project(dir);
  });
  after(async () => { await p?.end(); }, { timeout: 120_000 });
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

  for (const [user, can] of [['edi', { loja: EDITOR }], ['ana', { loja: 'ver perguntar' }], ['leo', { loja: 'ver' }]]) {
    test(`${user} entra pelo https e recebe o seu papel`, opts, async () => {
      const s = await enter(chromium, SITE, user);
      try { assert.deepEqual(await s.can(), can); } finally { await s.context.close(); }
    });
  }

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
    const ports = (await p.must('ps', '--format', 'json')).split('\n').flatMap(l => JSON.parse(l).Publishers ?? []).map(x => x.PublishedPort).filter(Boolean);
    assert.deepEqual([...new Set(ports)].sort((a, b) => a - b), [80, 443]);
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
      assert.deepEqual(await s.can(), { loja: EDITOR });
      assert.ok(!(await names(p)).includes('Central de Frete'));
    } finally { await s.context.close(); }
  });
});
