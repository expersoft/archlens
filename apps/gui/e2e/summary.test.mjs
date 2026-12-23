// O mapa resumido no Chromium real: uma visão que não cabe abre como mapa, duas unidades se abrem juntas, e a volta.
// Rode com `npm run test:e2e` (faz o build antes). Sem navegador instalado, o teste é pulado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer, DIST_DIR } from '../server/index.mjs';
import { gravarBase } from '../../../bench/base.mjs';

const UNITS = ['Vendas', 'Frete', 'Estoque', 'Cobrança'];
const N = 160; // acima do limite da C4; duas unidades (80 sistemas) cabem
let tmp, srv, browser, page, skip;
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
  tmp = mkdtempSync(join(tmpdir(), 'archlens-e2e-resumo-'));
  const path = await gravarBase(join(tmp, 'base'), {
    elementos: [
      ...UNITS.map((name, i) => ({ id: `u${i}`, type: 'grouping', name })),
      ...Array.from({ length: N }, (_, i) => ({ id: `s${i}`, type: 'application-component', name: `Sistema ${i}`, c4: { kind: 'softwareSystem' }, group: `u${i % UNITS.length}` })),
    ],
    relacoes: Array.from({ length: N - 1 }, (_, i) => ({ id: `r${i}`, from: `s${i + 1}`, to: `s${i}`, type: 'serving' })),
    visoes: [{ key: 'panorama', title: 'Panorama', notation: 'c4', level: 'landscape' }],
  }, { conector: 'json', nome: 'resumo' });
  srv = await startServer({ config: { port: 0, host: '127.0.0.1', bases: [{ id: 'resumo', path }] }, staticDir: DIST_DIR });
  page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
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

test('mapa resumido: escolher duas unidades, abrir e voltar; clicar numa caixa abre a unidade', async (t) => {
  if (skip) return t.skip(skip);
  await page.goto(srv.url);
  await frame().locator('[data-node="u0"]').waitFor();
  assert.match(await page.getByRole('status').textContent(), /^Mapa resumido: a visão completa tem 160 caixas e 159 ligações/);

  await page.getByRole('checkbox', { name: /Vendas/ }).check();
  await page.getByRole('checkbox', { name: /Frete/ }).check();
  await page.getByRole('button', { name: 'Abrir seleção' }).click();
  await trail('Panorama › Panorama — Vendas e Frete');
  await frame().locator('[data-node="s0"]').waitFor();
  assert.equal(await frame().locator('[data-node="s2"]').count(), 0);

  await page.locator('nav[aria-label="Trilha"]').getByRole('button', { name: 'Panorama' }).click();
  await frame().locator('[data-node="u0"]').waitFor();
  await frame().locator('[data-node="u0"]').click();
  await trail('Panorama › Panorama — Vendas');
  await frame().locator('[data-node="s0"]').waitFor();
  assert.equal(await page.getByTestId('side-right').count(), 0);
  assert.deepEqual(problems, []);
});
