// Ponta a ponta no Chromium real: servidor da GUI (dist) + base telemedicina.
// Rode com `npm run test:e2e` (faz o build antes). Sem navegador instalado, o teste é pulado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, DIST_DIR } from '../server/index.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
let INICIAL; // título da visão inicial (landscape), lido da própria tela
let srv, browser, page, skip;
const requests = []; // toda requisição da página (e do iframe), para provar que não há outra origem
const problems = []; // erros de página e de console (fora o 400 que o teste 6 provoca)

before(async () => {
  try {
    const { chromium } = await import('playwright-core');
    browser = await chromium.launch();
  } catch (e) {
    skip = `Chromium indisponível (${String(e.message).split('\n')[0]}); rode "npx playwright install chromium"`;
    console.warn(`e2e pulado: ${skip}`);
    return;
  }
  srv = await startServer({
    config: { port: 0, host: '127.0.0.1', bases: [{ id: 'telemedicina', path: resolve(ROOT, 'examples/telemedicina/architecture') }] },
    staticDir: DIST_DIR,
  });
  page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  // a CSP do host vale para a página e, por herança, para o documento do diagrama: nada pode ser barrado no uso normal
  await page.addInitScript(() => {
    window.__csp = [];
    addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  page.on('request', (r) => requests.push(r.url()));
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 400/.test(m.text())) problems.push(m.text()); });
});
after(async () => {
  await browser?.close();
  await srv?.close?.();
});

const trail = () => page.locator('nav[aria-label="Trilha"]').innerText();
const frame = () => page.frameLocator('iframe[title="Diagrama"]');

test('GUI ponta a ponta', async (t) => {
  if (skip) return t.skip(skip);
  const first = page.waitForResponse((r) => r.url().endsWith('/view') && r.request().method() === 'POST');
  await page.goto(srv.url);
  const v0 = await (await first).json();
  INICIAL = v0.title;

  await t.test('1. a paisagem abre; página sem rolagem e moldura fixa', async () => {
    await frame().locator('[data-node="tele"]').waitFor();
    assert.equal(v0.spec.level, 'landscape');
    assert.equal(await trail(), INICIAL);
    const css = await page.evaluate(() => ({
      html: getComputedStyle(document.documentElement).overflow,
      body: getComputedStyle(document.body).overflow,
      app: getComputedStyle(document.querySelector('.app')).position,
    }));
    assert.deepEqual(css, { html: 'hidden', body: 'hidden', app: 'fixed' });
  });

  await t.test('2. botão direito abre o menu; Abrir containers soma à trilha', async () => {
    await frame().locator('[data-node="tele"]').click({ button: 'right' });
    await page.getByText('Abrir containers').first().click();
    await page.waitForFunction(() => /Containers de Plataforma de Teleconsulta/.test(document.querySelector('nav[aria-label="Trilha"]')?.textContent ?? ''));
    assert.equal(await trail(), `${INICIAL} › Containers de Plataforma de Teleconsulta`);
  });

  await t.test('3. clique em tele.api preenche "Nesta visão"', async () => {
    await frame().locator('[data-node="tele.api"]').click();
    await page.getByText('Nesta visão', { exact: true }).waitFor();
    await page.locator('[data-testid="side-right"] h2', { hasText: 'API de Agendamento' }).waitFor();
    await page.getByText('Na base', { exact: true }).waitFor();
  });

  await t.test('4. sem rolagem horizontal da página após wheel sobre o diagrama (1600, 1150, 800)', async () => {
    for (const w of [1600, 1150, 800]) {
      await page.setViewportSize({ width: w, height: 900 });
      const box = await page.locator('iframe[title="Diagrama"]').boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      for (let i = 0; i < 8; i++) await page.mouse.wheel(300, 0);
      const r = await page.evaluate(() => ({ sw: document.scrollingElement.scrollWidth, iw: innerWidth }));
      assert.equal(r.sw, r.iw, `largura ${w}`);
    }
    await page.setViewportSize({ width: 1600, height: 900 });
  });

  await t.test('5. tema: o diagrama acompanha a interface até ser escolhido', async () => {
    const appTheme = () => page.evaluate(() => document.documentElement.dataset.theme);
    const frameTheme = () => frame().locator('html').getAttribute('data-theme');
    // o iframe não tem a origem do host (contentDocument é null): espera pelo próprio documento do diagrama
    const frameIs = (x) => frame().locator(`html[data-theme="${x}"]`).waitFor({ state: 'attached' });
    const other = (x) => (x === 'dark' ? 'light' : 'dark');
    assert.equal(await page.evaluate(() => localStorage.getItem('archlens-theme')), null, 'sem escolha do diagrama');
    const app0 = await appTheme();
    assert.equal(await frameTheme(), app0);
    // (1) sem escolha própria: a interface arrasta o diagrama
    await page.getByRole('button', { name: 'Alternar tema', exact: true }).click();
    const app1 = other(app0);
    assert.equal(await appTheme(), app1);
    await frameIs(app1);
    // (2) botão do canto: só o diagrama muda
    await page.getByRole('button', { name: /Tema do diagrama/ }).click();
    const diag2 = other(app1);
    await frameIs(diag2);
    assert.equal(await appTheme(), app1);
    // (3) agora independente: a interface muda, o diagrama fica
    await page.getByRole('button', { name: 'Alternar tema', exact: true }).click();
    assert.equal(await appTheme(), app0);
    assert.equal(await frameTheme(), diag2);
    // (4) T dentro do iframe: o diagrama alterna, a interface fica
    await frame().locator('[data-node="tele.api"]').focus();
    await page.keyboard.press('t');
    await frameIs(other(diag2));
    assert.equal(await appTheme(), app0);
    assert.equal(await page.getByRole('button', { name: /Tema do diagrama/ }).getAttribute('aria-label'), `Tema do diagrama: ${other(diag2) === 'dark' ? 'escuro' : 'claro'}`);
  });

  await t.test('6. ação que falha mostra o erro e a trilha não muda', async () => {
    const antes = await trail();
    await page.route('**/view', (r) => r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'teste' }) }));
    await frame().locator('[data-node="tele.api"]').click({ button: 'right' });
    await page.locator('.menu .mi:not(.off)').first().click();
    await page.waitForFunction(() => document.querySelector('.status')?.textContent === 'teste');
    assert.equal(await trail(), antes);
    await page.unroute('**/view');
  });

  await t.test('7. não existe .drawer no iframe', async () => {
    assert.equal(await frame().locator('.drawer').count(), 0);
  });

  await t.test('8. Fluxo ligado volta a desligado ao navegar pelo menu', async () => {
    const fluxo = page.getByRole('toolbar', { name: 'Ferramentas do diagrama' }).getByRole('button', { name: 'Fluxo' });
    await fluxo.click();
    await page.waitForFunction(() => [...document.querySelectorAll('.toolbar button')].find((b) => b.textContent === 'Fluxo')?.getAttribute('aria-pressed') === 'true');
    const antes = await trail();
    await frame().locator('[data-node="tele.api"]').click({ button: 'right' });
    await page.locator('.menu .mi:not(.off)').first().click();
    await page.waitForFunction((x) => document.querySelector('nav[aria-label="Trilha"]')?.textContent !== x, antes);
    await frame().locator('.node').first().waitFor();
    assert.equal(await fluxo.getAttribute('aria-pressed'), 'false');
  });

  await t.test('9. a página e o diagrama rodam sob a CSP do host sem nada barrado', async () => {
    const r = await page.request.get(srv.url);
    assert.match(r.headers()['content-security-policy'], /^default-src 'self'; script-src 'self' 'sha256-/);
    assert.deepEqual(await page.evaluate(() => window.__csp), []);
    assert.deepEqual(await page.frames().find((f) => f !== page.mainFrame()).evaluate(() => window.__csp), []);
    assert.deepEqual(problems, []);
  });

  await t.test('10. a 1440 px, com a lateral esquerda e o cartão flutuante, o diagrama ocupa pelo menos 75%', async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    try {
      const left = page.locator('[data-testid="side-left"]');
      await left.waitFor({ state: 'visible' });
      assert.ok((await left.boundingBox()).width > 0, 'lateral esquerda aberta');
      await frame().locator('[data-node="tele.api"]').click();
      const card = page.locator('[data-testid="side-right"]');
      await card.waitFor();
      assert.equal(await card.getAttribute('data-mode'), 'floating');
      const w = (await page.locator('iframe[title="Diagrama"]').boundingBox()).width;
      assert.ok(w >= 0.75 * 1440, `iframe com ${w}px`);
    } finally {
      await page.setViewportSize({ width: 1600, height: 900 });
    }
  });

  await t.test('11. o cartão flutuante não cobre os menus da barra (Exportar)', async () => {
    const card = page.locator('[data-testid="side-right"]');
    await card.waitFor();
    await page.getByRole('button', { name: 'Exportar', exact: true }).click();
    const item = page.getByRole('menuitem', { name: 'Exportar SVG' });
    await item.waitFor();
    const topo = await item.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit === el || el.contains(hit);
    });
    assert.ok(topo, 'o item do menu fica por cima do cartão');
    await page.keyboard.press('Escape');
  });

  await t.test('12. foco visível: Tab até um botão da barra mostra o anel', async () => {
    await page.evaluate(() => document.activeElement?.blur());
    let ok = false;
    for (let i = 0; i < 40 && !ok; i++) {
      await page.keyboard.press('Tab');
      ok = await page.evaluate(() => {
        const a = document.activeElement;
        return !!a?.closest('[role="toolbar"]') && a.tagName === 'BUTTON' && (() => { const c = getComputedStyle(a); return c.outlineStyle === 'solid' && c.outlineWidth === '2px'; })();
      });
    }
    assert.ok(ok, 'nenhum botão da barra recebeu anel de foco por Tab');
  });

  await t.test('13. nenhuma requisição a outra origem (conferida por último, com todas as anteriores)', async () => {
    const base = new URL(srv.url).origin;
    const fora = requests.filter((u) => {
      const x = new URL(u);
      return !['data:', 'blob:', 'about:'].includes(x.protocol) && x.origin !== base;
    });
    assert.deepEqual(fora, []);
  });
});
