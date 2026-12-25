// Ponta a ponta no Chromium real: servidor da GUI (dist) + base telemedicina.
// Rode com `npm run test:e2e` (faz o build antes). Sem navegador instalado, o teste é pulado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, DIST_DIR } from '../server/index.mjs';
import { abrirPanorama } from './panorama.mjs';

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
  await page.goto(srv.url);
  const first = page.waitForResponse((r) => r.url().endsWith('/view') && r.request().method() === 'POST');
  await abrirPanorama(page);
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
    await page.getByRole('button', { name: /^Tema da interface/ }).click();
    const app1 = other(app0);
    assert.equal(await appTheme(), app1);
    await frameIs(app1);
    // (2) botão do canto: só o diagrama muda
    await page.getByRole('button', { name: /Tema do diagrama/ }).click();
    const diag2 = other(app1);
    await frameIs(diag2);
    assert.equal(await appTheme(), app1);
    // (3) agora independente: a interface muda, o diagrama fica
    await page.getByRole('button', { name: /^Tema da interface/ }).click();
    assert.equal(await appTheme(), app0);
    assert.equal(await frameTheme(), diag2);
    // (4) T dentro do iframe: o diagrama alterna, a interface fica
    await frame().locator('[data-node="tele.api"]').focus();
    await page.keyboard.press('t');
    await frameIs(other(diag2));
    assert.equal(await appTheme(), app0);
    // o diagrama muda antes de avisar a interface (postMessage): espera o rótulo novo em vez de ler na hora
    await page.getByRole('button', { name: `Tema do diagrama: ${other(diag2) === 'dark' ? 'escuro' : 'claro'}`, exact: true }).waitFor();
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

  await t.test('12. foco visível: Tab pelas barras mostra o anel inteiro, também nos grupos segmentados', async () => {
    await page.evaluate(() => document.activeElement?.blur());
    const seen = { toolbar: false, topSeg: false, toolbarSeg: false };
    const clipped = [];
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press('Tab');
      const r = await page.evaluate(() => {
        const a = document.activeElement;
        if (a?.tagName !== 'BUTTON' || !(a.closest('[role="toolbar"]') || a.closest('.top'))) return null;
        const c = getComputedStyle(a);
        const ring = c.outlineStyle === 'solid' && c.outlineWidth === '2px';
        // a caixa do anel (borda + offset + largura) tem de caber em todo ancestral que recorta (overflow ≠ visible)
        const grow = Number.parseFloat(c.outlineOffset) + Number.parseFloat(c.outlineWidth);
        const b = a.getBoundingClientRect();
        const box = { l: b.left - grow, t: b.top - grow, r: b.right + grow, b: b.bottom + grow };
        let cut = null;
        for (let p = a.parentElement; p && p !== document.body; p = p.parentElement) {
          const s = getComputedStyle(p);
          if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
          const q = p.getBoundingClientRect();
          if (box.l < q.left - 0.5 || box.t < q.top - 0.5 || box.r > q.right + 0.5 || box.b > q.bottom + 0.5) { cut = p.className || p.tagName; break; }
        }
        return { name: a.textContent.trim() || a.getAttribute('aria-label'), ring, cut, seg: !!a.closest('.seg'), top: !!a.closest('.top'), toolbar: !!a.closest('[role="toolbar"]') };
      });
      if (!r) continue;
      assert.ok(r.ring, `sem anel em ${r.name}`);
      if (r.cut) clipped.push(`${r.name} (recortado por ${r.cut})`);
      if (r.toolbar) seen.toolbar = true;
      if (r.seg && r.top) seen.topSeg = true;
      if (r.seg && r.toolbar) seen.toolbarSeg = true;
    }
    assert.deepEqual(seen, { toolbar: true, topSeg: true, toolbarSeg: true });
    assert.deepEqual(clipped, []);
  });

  await t.test('13. a 1280 × 800 e a 1480 × 800, cartão fixado e lateral aberta: a barra cabe e a visão aberta aparece', async () => {
    const card = page.locator('[data-testid="side-right"]');
    await frame().locator('.node').first().click();
    await card.waitFor();
    if (!(await page.locator('[data-testid="side-left"]').count())) await page.getByRole('button', { name: 'Conversa e histórico' }).click();
    await page.getByRole('button', { name: 'Fixar o cartão ao lado' }).click();
    try {
      for (const [w, mode] of [[1280, 'floating'], [1480, 'pinned']]) {
        await page.setViewportSize({ width: w, height: 800 });
        await page.locator('[data-testid="side-left"]').waitFor();
        await page.waitForFunction((m) => document.querySelector('[data-testid="side-right"]')?.dataset.mode === m, mode);
        const r = await page.evaluate(() => {
          const bar = document.querySelector('[role="toolbar"][aria-label="Ferramentas do diagrama"]');
          const tb = bar.getBoundingClientRect();
          const bad = [];
          for (const el of bar.querySelectorAll(':scope > button, :scope > span > button, .seg button')) {
            const b = el.getBoundingClientRect();
            const name = el.getAttribute('aria-label') ?? el.textContent.trim();
            if (b.width < 1 || b.left < tb.left || b.right > tb.right || b.top < tb.top || b.bottom > tb.bottom) bad.push(`${name} fora da barra`);
            if (b.height > 34) bad.push(`${name} quebrou a linha (${b.height}px)`);
          }
          const nav = bar.querySelector('nav[aria-label="Trilha"]').getBoundingClientRect();
          const cur = bar.querySelector('nav[aria-label="Trilha"] b').getBoundingClientRect();
          const shown = Math.min(cur.right, nav.right) - Math.max(cur.left, nav.left);
          return { bad, shown, curWidth: cur.width, endInside: cur.right <= nav.right + 1 };
        });
        assert.deepEqual(r.bad, [], `largura ${w}`);
        assert.ok(r.endInside && r.shown >= Math.min(r.curWidth, 80), `visão aberta à vista a ${w} (${r.shown}px de ${r.curWidth})`);
        // o painel de avisos abre para dentro do diagrama (o selo fica perto da borda direita)
        await page.getByRole('button', { name: /Avisos da visão/ }).click();
        const inside = await page.evaluate(() => {
          const p = document.querySelector('.alert-panel').getBoundingClientRect();
          const d = document.querySelector('.diagram').getBoundingClientRect();
          return p.left >= d.left && p.right <= d.right;
        });
        assert.ok(inside, `painel de avisos dentro do diagrama a ${w}`);
        await page.keyboard.press('Escape');
      }
    } finally {
      await page.setViewportSize({ width: 1600, height: 900 });
      await page.getByRole('button', { name: 'Soltar o cartão' }).click();
    }
  });

  await t.test('14. árvore: um clique destaca e mostra o cartão sem pedir visão; dois cliques abrem o gráfico principal', async () => {
    const linha = (nome) => page.locator('.at-row', { has: page.locator('.at-label').getByText(nome, { exact: true }) }).first();
    const visoes = () => requests.filter((u) => u.endsWith('/view')).length;
    await page.locator('nav[aria-label="Trilha"] button').first().click(); // de volta à paisagem
    await frame().locator('[data-node="tele"]').waitFor();
    if (!(await linha('Aplicação').isVisible())) await page.getByRole('button', { name: 'Árvore da arquitetura' }).click();
    await linha('Sistemas').click();
    const antes = visoes();
    // dois nós seguidos: a resposta do diagrama ao primeiro não desfaz o segundo
    const nomes = await page.locator('.at-row[aria-level="3"] .at-label').allInnerTexts();
    const outro = nomes.find((n) => n !== 'Plataforma de Teleconsulta');
    await linha(outro).click();
    await linha('Plataforma de Teleconsulta').click();
    await frame().locator('[data-node="tele"].sel').waitFor();
    await page.locator('[data-testid="side-right"] h2', { hasText: 'Plataforma de Teleconsulta' }).waitFor();
    await page.locator('.np-charts').getByRole('button', { name: 'Contexto (C4)' }).waitFor();
    assert.equal(visoes(), antes);
    await linha('Plataforma de Teleconsulta').dblclick();
    await page.waitForFunction(() => /Contexto \(C4\): Plataforma de Teleconsulta$/.test(document.querySelector('nav[aria-label="Trilha"]')?.textContent ?? ''));
    assert.equal(visoes(), antes + 1);
  });

  await t.test('15. nenhuma requisição a outra origem (conferida por último, com todas as anteriores)', async () => {
    const base = new URL(srv.url).origin;
    const fora = requests.filter((u) => {
      const x = new URL(u);
      return !['data:', 'blob:', 'about:'].includes(x.protocol) && x.origin !== base;
    });
    assert.deepEqual(fora, []);
  });
});
