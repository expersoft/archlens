// A GUI na base média do benchmark (200 sistemas, 5 unidades), no Chromium real: o panorama não cabe e abre como mapa; dele
// se chega a uma ou duas unidades; "Desenhar tudo" roda sem prender a tela nem o servidor, e se cancela.
// Rode com `npm run test:e2e` (faz o build antes). Sem navegador instalado, os testes são pulados.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer, DIST_DIR } from '../server/index.mjs';
import { abrirPanorama } from './panorama.mjs';
import { gravarBase } from '../../../bench/base.mjs';
import { gerarModelo } from '../../../bench/gerar.mjs';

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
  tmp = mkdtempSync(join(tmpdir(), 'archlens-e2e-media-'));
  const path = await gravarBase(join(tmp, 'base'), gerarModelo('media'), { conector: 'json', nome: 'media' });
  srv = await startServer({ config: { port: 0, host: '127.0.0.1', bases: [{ id: 'media', path }] }, staticDir: DIST_DIR });
  page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
});
after(async () => {
  await browser?.close();
  await srv?.close?.();
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

const NOTE = 'Mapa resumido: a visão completa tem 406 caixas e 865 ligações';
const node = (id) => page.frameLocator('iframe[title="Diagrama"]').locator(`[data-node="${id}"]`);
const button = (name) => page.getByRole('button', { name, exact: true });
/** Abre a GUI e vai ao panorama. */
async function openMap() {
  await abrirPanorama(page, srv.url);
  await node('bu-1').waitFor();
}

test('abre no mapa', async (t) => {
  if (skip) return t.skip(skip);
  await openMap();
  assert.equal(await page.locator('.summary-note').textContent(), NOTE);
  for (const id of ['bu-1', 'bu-2', 'bu-3', 'bu-4', 'bu-5', 'plataforma']) assert.equal(await node(id).count(), 1, id);
  assert.equal(await node('sis-0').count(), 0);
});

test('abre uma unidade', async (t) => {
  if (skip) return t.skip(skip);
  await openMap();
  await node('bu-1').click();
  await node('sis-0').waitFor();
  assert.equal(await node('sis-1').count(), 0, 'sis-1 é de outra unidade');
  assert.equal(await page.locator('.summary-bar').count(), 0, 'é o diagrama completo da unidade');
});

test('abre duas', async (t) => {
  if (skip) return t.skip(skip);
  await openMap();
  await page.getByRole('checkbox', { name: /Unidade de negócio 1/ }).check();
  await page.getByRole('checkbox', { name: /Unidade de negócio 2/ }).check();
  await button('Abrir seleção').click();
  await node('sis-0').waitFor();
  assert.equal(await node('sis-1').count(), 1);
  assert.equal(await node('sis-2').count(), 0);
});

test('desenha tudo e cancela: o mapa continua na tela', async (t) => {
  if (skip) return t.skip(skip);
  await openMap();
  await button('Desenhar tudo mesmo assim').click();
  await page.getByText('Desenhando tudo: pode levar alguns minutos.').waitFor();
  assert.equal(await node('bu-1').count(), 1);
  await button('Cancelar').click();
  await button('Desenhar tudo mesmo assim').waitFor();
  assert.equal(await page.locator('.summary-note').textContent(), NOTE, 'cancelar não é um erro');
  assert.equal(await node('bu-1').count(), 1);
});

test('o servidor responde durante o desenho', async (t) => {
  if (skip) return t.skip(skip);
  await openMap();
  await button('Desenhar tudo mesmo assim').click();
  await page.getByText('Desenhando tudo: pode levar alguns minutos.').waitFor();
  const api = `${srv.url}/api/bases/media`;
  const slowest = { find: 0, view: 0 };
  const timed = async (what, url, init) => {
    const t0 = performance.now();
    const res = await fetch(url, init);
    const body = await res.json();
    slowest[what] = Math.max(slowest[what], performance.now() - t0);
    assert.equal(res.status, 200);
    return body;
  };
  for (let i = 0; i < 5; i++) {
    assert.ok((await timed('find', `${api}/find?q=Faturamento`)).length > 1);
    const spec = { notation: 'c4', level: 'context', scope: 'sis-0', title: `durante ${i}` }; // título novo: fora do cache
    const view = await timed('view', `${api}/view`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ spec }) });
    assert.ok(view.html && !view.summary);
  }
  assert.ok(await button('Cancelar').isVisible(), 'o desenho ainda está em andamento');
  // a meta é 500 ms (bench/concorrencia.mjs); aqui a folga é da máquina do CI: preso, o servidor levaria o desenho inteiro
  assert.ok(slowest.find < 2000 && slowest.view < 5000, JSON.stringify(slowest));
  // e a tela: a unidade abre pelo mapa, o que também abandona o desenho
  await node('bu-1').click();
  await node('sis-0').waitFor();
  assert.deepEqual(problems, []);
});
