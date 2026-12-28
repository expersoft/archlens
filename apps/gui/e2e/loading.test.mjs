// A primeira carga em segundo plano, no Chromium real: a página abre logo, avisa e entra na base sozinha.
// Rode com `npm run test:e2e` (faz o build antes). Sem navegador instalado, o teste é pulado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, DIST_DIR } from '../server/index.ts';
import { control, TEST_WORKER } from '../server/test-control.mjs';

const EXEMPLO = fileURLToPath(new URL('../../../examples/loja-online/architecture', import.meta.url));
let tmp, browser, skip;

before(async () => {
  try {
    const { chromium } = await import('playwright-core');
    browser = await chromium.launch();
  } catch (e) {
    skip = `Chromium indisponível (${String(e.message).split('\n')[0]}); rode "npx playwright install chromium"`;
    console.warn(`e2e pulado: ${skip}`);
    return;
  }
  tmp = mkdtempSync(join(tmpdir(), 'archlens-e2e-carga-'));
});
after(async () => {
  await browser?.close();
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

test('a base que demora: a mensagem aparece, e a página inicial abre sozinha', async t => {
  if (skip) return t.skip(skip);
  const path = join(tmp, 'architecture');
  cpSync(EXEMPLO, path, { recursive: true });
  control(tmp, { delayMs: 1500 });
  const srv = await startServer({ config: { port: 0, host: '127.0.0.1', bases: [{ id: 'lenta', path }] }, staticDir: DIST_DIR, baseWorker: TEST_WORKER });
  try {
    const page = await browser.newPage();
    await page.goto(srv.url);
    await page.getByRole('main').getByText('Carregando a base…').waitFor();
    assert.equal(await page.getByLabel('Base', { exact: true }).locator('option').first().getAttribute('title'), 'Carregando…');
    await page.getByRole('heading', { level: 1, name: /^Por onde você quer entender/ }).waitFor();
  } finally { await srv.close(); }
});
