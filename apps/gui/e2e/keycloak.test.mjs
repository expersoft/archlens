// O login com um provedor de verdade: o Keycloak de docs/login/keycloak, com a configuração do próprio exemplo. Só roda
// com KEYCLOAK_URL (no CI, o job "login"); à mão:
//   docker compose -f docs/login/keycloak/compose.yaml up -d
//   npm --prefix apps/gui run build && KEYCLOAK_URL=http://localhost:8080 node --test apps/gui/e2e/keycloak.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DIST_DIR, startServer } from '../server/index.ts';
import { loadConfig } from '../server/config.ts';

const EXAMPLE = resolve(dirname(fileURLToPath(import.meta.url)), '../../../docs/login/keycloak/archlens-gui.json');
const skip = process.env.KEYCLOAK_URL ? false : 'sem KEYCLOAK_URL';
let srv, browser;

before(async () => {
  if (skip) return;
  Object.assign(process.env, { ARCHLENS_CLIENT_SECRET: 'segredo-de-exemplo', ARCHLENS_SESSION_KEY: 'chave-de-exemplo-com-mais-de-32-bytes' });
  const config = loadConfig({ file: EXAMPLE });
  assert.equal(new URL(config.auth.issuer).origin, new URL(process.env.KEYCLOAK_URL).origin, 'o exemplo aponta para o Keycloak que está no ar');
  srv = await startServer({ config, staticDir: DIST_DIR });
  const { chromium } = await import('playwright-core');
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await srv?.close();
});

/** Entra pela página do Keycloak, num navegador limpo. */
async function enter(user) {
  const context = await browser.newContext();
  context.setDefaultTimeout(20000);
  const page = await context.newPage();
  await page.goto(srv.publicUrl);
  await page.getByRole('link', { name: 'Entrar com o login da empresa' }).click();
  await page.locator('#username').fill(user);
  await page.locator('#password').fill(`${user}-exemplo`);
  await page.locator('#kc-login').click();
  await page.waitForURL(`${srv.publicUrl}/`);
  await page.getByRole('button', { name: 'Sair' }).waitFor();
  const get = (path) => page.evaluate((p) => fetch(p).then((r) => r.json()), path);
  return { context, page, get, can: async () => Object.fromEntries((await get('/api/bases')).map((b) => [b.id, b.can.join(' ')])) };
}

const EDITOR = 'ver perguntar planejar aplicar';
for (const [user, name, groups, can] of [
  ['edi', 'Edi Prado', ['arquitetura'], { loja: EDITOR, telemedicina: EDITOR }],
  ['ana', 'Ana Lima', ['analistas'], { loja: 'ver perguntar' }],
  ['leo', 'Leo Reis', ['leitura'], { loja: 'ver' }],
]) {
  test(`${user} entra pelo Keycloak e recebe o papel do grupo ${groups}`, { skip }, async () => {
    const p = await enter(user);
    try {
      const { user: me } = await p.get('/auth/me');
      assert.deepEqual([me.name, me.email, me.groups], [name, `${user}@exemplo.test`, groups]);
      assert.deepEqual(await p.can(), can);
    } finally { await p.context.close(); }
  });
}

test('quem não tem grupo entra e fica sem base', { skip }, async () => {
  const p = await enter('sem');
  try {
    await p.page.getByText('Sua conta não tem acesso a nenhuma base.').waitFor();
    assert.deepEqual(await p.can(), {});
  } finally { await p.context.close(); }
});

test('sair encerra também a sessão do Keycloak', { skip }, async () => {
  const { context, page } = await enter('leo');
  try {
    await page.getByRole('button', { name: 'Sair' }).click();
    await page.locator('#kc-logout').click(); // sem o token de identidade, o Keycloak pede confirmação
    await page.getByRole('link', { name: 'Entrar com o login da empresa' }).click();
    await page.locator('#password').waitFor(); // pede a senha de novo
  } finally { await context.close(); }
});
