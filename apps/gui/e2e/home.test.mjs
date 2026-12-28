// A página inicial no Chromium real: abrir sem pedir diagrama, o panorama a um clique, a árvore pelo teclado e o que cruza.
// Rode com `npm run test:e2e` (faz o build antes). Sem navegador instalado, o teste é pulado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer, DIST_DIR } from '../server/index.ts';
import { gravarBase } from '../../../bench/base.mjs';
import { abrirPanorama } from './panorama.mjs';

const sistema = (id, name, group) => ({ id, type: 'application-component', name, c4: { kind: 'softwareSystem' }, group });
let tmp, srv, browser, page, skip;
const visoes = []; // os pedidos a /view
const problems = [];

before(async () => {
  try {
    const { chromium } = await import('playwright-core');
    browser = await chromium.launch();
  } catch (e) {
    skip = `Chromium indisponível (${String(e.message).split('\n')[0]}); rode "npx playwright install chromium"`;
    console.warn(`e2e pulado: ${skip}`);
    return;
  }
  tmp = mkdtempSync(join(tmpdir(), 'archlens-e2e-inicio-'));
  const path = await gravarBase(join(tmp, 'base'), {
    elementos: [
      { id: 'atacado', type: 'grouping', name: 'Atacado' },
      { id: 'varejo', type: 'grouping', name: 'Varejo' },
      { id: 'financeiro', type: 'grouping', name: 'Financeiro' },
      sistema('estoque', 'Estoque', 'atacado'),
      { id: 'estoque.api', type: 'application-component', name: 'API de Estoque', c4: { kind: 'container' }, parent: 'estoque' },
      sistema('loja', 'Loja', 'varejo'),
      { id: 'crediario', type: 'product', name: 'Crediário', group: 'financeiro' },
      // uma unidade só de negócio: não há sistema nem pessoa para a paisagem C4
      { id: 'juridico', type: 'grouping', name: 'Jurídico' },
      { id: 'contratos', type: 'business-function', name: 'Gestão de contratos', group: 'juridico' },
      { id: 'parecer', type: 'business-service', name: 'Parecer', group: 'juridico' },
    ],
    // a oferta do Financeiro depende das outras duas, que não se ligam entre si
    relacoes: [
      { id: 'r1', from: 'estoque', to: 'crediario', type: 'serving' },
      { id: 'r2', from: 'loja', to: 'crediario', type: 'serving' },
      { id: 'r3', from: 'contratos', to: 'parecer', type: 'realization' },
    ],
    visoes: [{ key: 'panorama', title: 'Mapa da empresa', notation: 'c4', level: 'landscape' }],
  }, { conector: 'json', nome: 'início' });
  srv = await startServer({ config: { port: 0, host: '127.0.0.1', bases: [{ id: 'inicio', path }] }, staticDir: DIST_DIR });
  page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  await page.addInitScript(() => {
    window.__csp = [];
    addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  page.on('request', (r) => { if (r.url().endsWith('/view')) visoes.push(r.url()); });
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
});
after(async () => {
  await browser?.close();
  await srv?.close?.();
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

const frame = () => page.frameLocator('iframe[title="Diagrama"]');
const trail = (text) => page.waitForFunction((t) => document.querySelector('nav[aria-label="Trilha"]')?.textContent === t, text);
const inicio = () => page.getByRole('button', { name: 'Início', exact: true });
const titulo = () => page.getByRole('heading', { level: 1, name: /^Por onde você quer entender/ });
const CONTAINERS = 'Containers do sistema, foco aqui (C4): API de Estoque';

test('página inicial ponta a ponta', async (t) => {
  if (skip) return t.skip(skip);

  await t.test('1. abrir mostra as portas e não pede visão', async () => {
    await page.goto(srv.url);
    await titulo().waitFor();
    await page.getByText('4 unidades, 1 oferta e 2 sistemas').waitFor();
    await page.waitForLoadState('networkidle');
    assert.deepEqual(visoes, []);
    assert.equal(await page.locator('iframe').count(), 0);
    assert.equal(await inicio().getAttribute('aria-current'), 'page');
  });

  await t.test('2. o panorama abre com um clique', async () => {
    await abrirPanorama(page);
    await frame().locator('[data-node="estoque"]').waitFor();
    await trail('Mapa da empresa');
    assert.equal(visoes.length, 1);
    const faces = await page.frames().find((f) => f !== page.mainFrame()).evaluate(async () => { await document.fonts.ready; return [...document.fonts].map((f) => [f.weight, f.status]); });
    assert.deepEqual(faces, [['400', 'loaded'], ['700', 'loaded']], 'a política do host também deixa a fonte embutida');
  });

  await t.test('3. pelo teclado: Início, a árvore e o gráfico principal de um container', async () => {
    await inicio().focus();
    await page.keyboard.press('Enter');
    await titulo().waitFor();
    for (let i = 0; i < 20 && !(await page.evaluate(() => document.activeElement?.getAttribute('role') === 'tree')); i++) await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('role')), 'tree', 'o Tab chega à árvore');
    // End: a pasta Sistemas; → abre, ↓ Estoque, → abre, ↓ a API
    for (const k of ['End', 'ArrowRight', 'ArrowDown', 'ArrowRight', 'ArrowDown', ' ']) await page.keyboard.press(k);
    await page.locator('[data-testid="side-right"] h2', { hasText: 'API de Estoque' }).waitFor();
    await titulo().waitFor(); // só o cartão: o Início continua
    assert.equal(visoes.length, 1);
    await page.keyboard.press('Enter');
    await trail(`Mapa da empresa › ${CONTAINERS}`);
    await frame().locator('[data-node="estoque.api"]').waitFor();
    assert.equal(visoes.length, 2);
  });

  await t.test('4. o que cruza traz a oferta da terceira unidade, e Início volta à página', async () => {
    await page.getByTitle('Marcar Atacado').check();
    await page.getByTitle('Marcar Varejo').check();
    await page.getByRole('button', { name: 'Ver o que cruza (2 unidades)' }).click();
    await trail(`Mapa da empresa › ${CONTAINERS} › Atacado e Varejo: o que cruza`);
    for (const id of ['crediario', 'estoque', 'loja']) await frame().locator(`[data-node="${id}"]`).waitFor();
    await inicio().click();
    await titulo().waitFor();
    assert.equal(await page.locator('iframe').count(), 0);
    await page.getByRole('button', { name: 'Voltar para Atacado e Varejo: o que cruza' }).click();
    await frame().locator('[data-node="crediario"]').waitFor();
    assert.equal(visoes.length, 3, 'voltar não pede a visão de novo');
  });

  await t.test('5. uma unidade sem sistemas abre em camadas a partir do Início, com o cartão dela', async () => {
    await inicio().click();
    await page.getByRole('button', { name: 'Jurídico', exact: true }).click();
    await trail(`Mapa da empresa › ${CONTAINERS} › Atacado e Varejo: o que cruza › Abrir grupo em camadas: Jurídico`);
    for (const id of ['contratos', 'parecer']) await frame().locator(`[data-node="${id}"]`).waitFor();
    assert.equal(await frame().locator('[data-node]').count(), 2);
    const cartao = page.getByTestId('side-right');
    await cartao.getByRole('heading', { name: 'Jurídico' }).waitFor();
    assert.equal(await cartao.getByText('Não aparece nesta visão').count(), 0);
    assert.equal(visoes.length, 4);
  });

  await t.test('6. pelo teclado, uma relação do cartão leva ao outro elemento e ao título dele', async () => {
    await inicio().click();
    await page.getByRole('button', { name: 'Voltar para Abrir grupo em camadas: Jurídico' }).click();
    await frame().locator('[data-node="contratos"]').click();
    const cartao = page.getByTestId('side-right');
    await cartao.getByRole('heading', { name: 'Gestão de contratos' }).waitFor();
    const relacao = cartao.getByRole('button', { name: /Parecer/ }).first();
    await relacao.focus();
    await page.keyboard.press('Enter');
    await cartao.getByRole('heading', { name: 'Parecer' }).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Parecer');
  });

  await t.test('7. dois cliques numa pasta da árvore abrem o diagrama do que há nela e do que se liga a isso', async () => {
    const pasta = page.getByRole('treeitem').filter({ has: page.locator('.at-label', { hasText: /^Processos e funções$/ }) }).last();
    await pasta.locator('.at-label').dblclick();
    await page.getByRole('navigation', { name: 'Trilha' }).getByText('Processos e funções e ligações diretas').waitFor();
    for (const id of ['contratos', 'parecer']) await frame().locator(`[data-node="${id}"]`).waitFor();
    assert.equal(await pasta.getAttribute('aria-expanded'), 'true');
  });

  await t.test('8. nada foi barrado pela CSP nem deu erro no console', async () => {
    assert.deepEqual(await page.evaluate(() => window.__csp), []);
    assert.deepEqual(await page.frames().find((f) => f !== page.mainFrame()).evaluate(() => window.__csp), []);
    assert.deepEqual(problems, []);
  });
});
