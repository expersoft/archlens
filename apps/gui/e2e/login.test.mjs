// O login no Chromium real, com o emissor falso dos testes: entrar, o que cada pessoa vê, sair, sessão vencida e outra
// pessoa no mesmo navegador.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DIST_DIR } from '../server/index.ts';
import { scripted } from '../server/ask/scripted.ts';
import { startWithLogin } from '../server/test-login.ts';
import { abrirPanorama } from './panorama.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const ANA = { sub: 'ana', name: 'Ana Lima', email: 'ana@exemplo.test', groups: ['ea'] };
const BIA = { sub: 'bia', name: 'Bia Reis', email: 'bia@exemplo.test', groups: ['ea'] };
const RUI = { sub: 'rui', name: 'Rui Dias', groups: ['leitura'] };
let s, browser, context, page, skip;
const problems = [];

const copy = (example) => {
  const dir = join(mkdtempSync(join(tmpdir(), 'archlens-e2e-login-')), 'architecture');
  cpSync(join(ROOT, `examples/${example}/architecture`), dir, { recursive: true });
  return dir;
};

before(async () => {
  try {
    const { chromium } = await import('playwright-core');
    browser = await chromium.launch();
  } catch (e) {
    skip = `Chromium indisponível (${String(e.message).split('\n')[0]}); rode "npx playwright install chromium"`;
    console.warn(`e2e pulado: ${skip}`);
    return;
  }
  s = await startWithLogin({
    staticDir: DIST_DIR,
    provider: scripted([{ text: '', calls: [{ id: 't', name: 'reply', input: { text: 'Resposta da conversa da Ana.' } }], ms: 1, usage: { input: 1, output: 1, cacheRead: 0 } }]),
    access: { loja: { ea: 'editor', leitura: 'leitor' }, tele: { ea: 'leitor' } },
    config: {
      port: 0, env: {}, llm: { provider: 'anthropic' }, plan: { maxRounds: 8, timeoutMs: 20000, maxTokens: 100000 },
      bases: [{ id: 'loja', path: copy('loja-online') }, { id: 'tele', path: copy('telemedicina') }],
    },
  });
  context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  context.setDefaultTimeout(15000);
  await context.addInitScript(() => {
    window.__csp = [];
    addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  page = await context.newPage();
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 401/.test(m.text())) problems.push(m.text()); });
});
after(async () => {
  await browser?.close();
  await s?.close();
});

const enterLink = (p = page) => p.getByRole('link', { name: 'Entrar com o login da empresa' });
const button = (name) => page.getByRole('button', { name, exact: true });
const tab = (name) => page.getByRole('navigation', { name: 'Painel direito' }).getByRole('button', { name, exact: true });
const enter = async (claims) => { s.idp.claims = claims; await enterLink().click(); await button('Sair').waitFor(); };
const leave = async () => { await button('Sair').click(); await enterLink().waitFor(); };
const bases = () => page.getByRole('combobox', { name: 'Base' }).locator('option').allTextContents();
const noCsp = async () => assert.deepEqual(await page.evaluate(() => window.__csp), []);

test('login ponta a ponta', async (t) => {
  if (skip) return t.skip(skip);

  await t.test('1. sem sessão, só a página de entrada; o leitor entra e só vê Detalhes, e não a outra base', async () => {
    await page.goto(s.url);
    await enterLink().waitFor();
    assert.equal(await page.getByTestId('topbar').count(), 0);
    await noCsp();
    await enter(RUI);
    assert.equal(new URL(page.url()).pathname + new URL(page.url()).search, '/');
    await page.getByRole('heading', { level: 1, name: /Por onde você quer entender/ }).waitFor();
    assert.equal((await bases()).length, 1);
    assert.equal(await tab('Mudanças').count(), 0);
    assert.equal(await button('Perguntar').count(), 0);
    assert.equal(await tab('Conversa').count(), 0);
  });

  await t.test('2. sair volta à página de entrada, e recarregar não entra', async () => {
    await leave();
    await page.reload();
    await enterLink().waitFor();
    assert.deepEqual((await context.cookies()).filter((c) => /archlens/.test(c.name)), []);
  });

  await t.test('3. a editora vê as duas bases e planeja só na que pode', async () => {
    await enter(ANA);
    await tab('Mudanças').waitFor();
    assert.equal((await bases()).length, 2);
    await page.getByRole('combobox', { name: 'Base' }).selectOption('tele');
    await tab('Mudanças').waitFor({ state: 'detached' });
    await page.getByRole('combobox', { name: 'Base' }).selectOption('loja');
    await tab('Conversa').click();
    await page.getByRole('textbox', { name: 'Mensagem' }).fill('Mensagem da Ana');
    await page.keyboard.press('Control+Enter');
    await page.getByText('Resposta da conversa da Ana.').waitFor();
  });

  await t.test('4. a sessão vence: aviso, login em outra aba, e o que estava escrito continua', async () => {
    const box = page.getByRole('textbox', { name: 'Mensagem' });
    await context.clearCookies();
    await box.fill('sem sessão');
    await page.keyboard.press('Control+Enter');
    await page.getByText('Sua sessão venceu.').waitFor();
    await box.fill('texto ainda não enviado');
    const [tab] = await Promise.all([context.waitForEvent('page'), page.getByRole('link', { name: 'Entrar de novo' }).click()]);
    await tab.getByRole('button', { name: 'Sair' }).waitFor();
    await tab.close();
    await page.getByText('Sua sessão venceu.').waitFor({ state: 'detached' });
    assert.equal(await box.inputValue(), 'texto ainda não enviado');
    assert.ok(await page.getByText('Resposta da conversa da Ana.').isVisible());
  });

  await t.test('4b. a sessão vence antes de abrir o rascunho: ele não some, e abre depois de entrar', async () => {
    await page.evaluate(() => {
      const chave = 'archlens-gui-draft:ana:loja';
      if (!localStorage.getItem(chave)) throw new Error('sem rascunho para o teste');
    });
    await page.reload();
    await button('Sair').waitFor();
    await tab('Mudanças').waitFor();
    // the page opens with the session and loses it when the draft is read
    await page.route('**/plan/open', async (r) => { await context.clearCookies(); await r.fulfill({ status: 401, json: { error: 'entre de novo', code: 'E_GUI_LOGIN' } }); }, { times: 1 });
    await page.reload();
    await page.getByText(/o rascunho continua guardado/).waitFor();
    assert.equal(await page.getByText(/descarte-o/).count(), 0);
    const [other] = await Promise.all([context.waitForEvent('page'), page.getByRole('link', { name: 'Entrar de novo' }).click()]);
    await other.getByRole('button', { name: 'Sair' }).waitFor();
    await page.getByText(/o rascunho continua guardado/).waitFor({ state: 'detached' });
    await page.getByText('Sua sessão venceu.').waitFor({ state: 'detached' });

    // sair numa aba tira a outra do que ela mostrava
    await other.getByRole('button', { name: 'Sair' }).click();
    await enterLink(other).waitFor();
    await enterLink().waitFor();
    await other.close();
    await enter(ANA);
  });

  await t.test('5. outra pessoa no mesmo navegador não vê a conversa; a dona a reencontra', async () => {
    await leave();
    await enter(BIA);
    await page.getByRole('textbox', { name: 'Mensagem' }).waitFor();
    assert.equal(await page.getByText('Resposta da conversa da Ana.').count(), 0);
    await leave();
    await enter(ANA);
    await page.getByText('Resposta da conversa da Ana.').waitFor();
  });

  await t.test('5b. a gravação aparece no elemento com o nome de quem entrou', async () => {
    const status = await page.evaluate(async () => {
      const post = (path, body) => fetch(`/api/bases/loja/plan/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const { draft, opsHash } = await (await post('edit', { edit: { op: 'properties', id: 'loja', properties: { dono: 'Vendas' } } })).json();
      return (await post('apply', { draft, confirm: opsHash })).status;
    });
    assert.equal(status, 200);
    await page.goto(s.url); // com a base como ficou
    await abrirPanorama(page);
    await page.frameLocator('iframe[title="Diagrama"]').locator('[data-node="loja"]').click();
    await page.getByRole('button', { name: 'Ver detalhes' }).click();
    await page.getByRole('button', { name: /Fontes e rodadas/ }).click();
    await page.getByText('por Ana Lima', { exact: true }).waitFor();
  });

  await t.test('6. nada barrado pela CSP nem erro na página', async () => {
    await noCsp();
    assert.deepEqual(problems, []);
  });
});

test('limite do dia: quem o atinge vê o aviso e a recusa; outra pessoa pergunta normalmente', async (t) => {
  if (skip) return t.skip(skip);
  const reply = () => ({ text: '', calls: [{ id: 't', name: 'clarify', input: { question: 'Qual API?', options: ['loja.pedidos', 'loja.catalogo'] } }], ms: 1, usage: { input: 900, output: 200, cacheRead: 0, cacheWrite: 0 } });
  const srv = await startWithLogin({
    staticDir: DIST_DIR, provider: scripted([reply(), reply()]), access: { loja: { ea: 'editor' } },
    config: { port: 0, env: {}, llm: { provider: 'anthropic', dailyTokens: 1000 }, bases: [{ id: 'loja', path: copy('loja-online') }] },
  });
  const open = async (claims) => {
    srv.idp.claims = claims;
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
    ctx.setDefaultTimeout(15000);
    const p = await ctx.newPage();
    await p.goto(srv.url);
    await enterLink(p).click();
    await p.getByRole('button', { name: 'Sair', exact: true }).waitFor();
    await abrirPanorama(p);
    await p.getByRole('button', { name: 'Conversa' }).click();
    const box = p.getByRole('textbox', { name: 'Mensagem' });
    return { p, ask: async (q) => { await box.fill(q); await box.press('Enter'); }, reached: p.getByRole('status').filter({ hasText: 'Você atingiu o limite de hoje.' }) };
  };
  try {
    const ana = await open(ANA);
    assert.equal(await ana.reached.count(), 0);
    await ana.ask('mostre a API');
    await ana.p.getByRole('button', { name: /^API de Pedidos/ }).waitFor();
    await ana.reached.waitFor();
    await ana.ask('e quem usa?');
    await ana.p.getByRole('list', { name: 'Mensagens' }).getByText(/você atingiu o limite de uso de hoje \(1000 tokens\)/).waitFor();
    const bia = await open(BIA);
    assert.equal(await bia.reached.count(), 0);
    await bia.ask('mostre a API');
    await bia.p.getByRole('button', { name: /^API de Pedidos/ }).waitFor();
  } finally { await srv.close(); }
});
