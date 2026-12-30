// Ligar e excluir ligações no Chromium real, sem modelo de linguagem: em C4 com o mouse, em ArchiMate só pelo teclado, com o destino
// fora da visão, pela linha que soma várias relações, pela que uma visão salva usa como passo, e para quem só consulta.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, DIST_DIR } from '../server/index.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
let browser, skip;
const servers = [];

async function open({ view = 'Containers — Plataforma de E-commerce', plan = true, step = null } = {}) {
  const arch = join(mkdtempSync(join(tmpdir(), 'archlens-e2e-link-')), 'architecture');
  cpSync(resolve(ROOT, 'examples/loja-online/architecture'), arch, { recursive: true });
  if (step) { // the first step by the id of the relationship, not by its two ends
    const file = join(arch, 'views.json'), views = JSON.parse(readFileSync(file, 'utf8')), [first] = views.find((v) => v.steps).steps;
    first.rel = step;
    writeFileSync(file, JSON.stringify(views));
  }
  const srv = await startServer({ config: { port: 0, host: '127.0.0.1', bases: [{ id: 'loja', path: arch }], ...(plan ? { plan: { maxRounds: 8, timeoutMs: 30000, maxTokens: 100000 } } : {}) }, staticDir: DIST_DIR });
  servers.push(srv);
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  context.setDefaultTimeout(15000);
  await context.addInitScript(() => { window.__csp = []; addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`)); });
  const page = await context.newPage(), problems = [];
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load')) problems.push(m.text()); });
  page.on('response', (r) => { if (r.status() >= 400) problems.push(`${r.status()} ${r.url()}`); });
  await page.goto(srv.url);
  const here = () => page.frameLocator('.center-here iframe[title="Diagrama"]'), card = page.getByRole('dialog');
  await page.getByRole('tab', { name: 'Visões' }).or(page.getByRole('button', { name: 'Visões', exact: true })).first().click();
  await page.getByRole('button', { name: new RegExp(`^${view}`) }).first().click();
  await here().locator('.node').first().waitFor();
  const settled = () => page.locator('[data-testid="center-body"]:not([aria-busy])').waitFor();
  return {
    page, here, card, settled,
    node: (id) => here().locator(`.node[data-node="${id}"]`).first(),
    edge: (from, to) => here().locator(`.edge[data-from="${from}"][data-to="${to}"]`).first(),
    bar: (name) => page.getByRole('toolbar', { name: `Editar ${name}`, exact: true }),
    strip: page.getByRole('region', { name: 'Ligar' }),
    /** With the mouse, at some point of the line that nothing covers. */
    async clickEdge(edge) {
      const at = await edge.evaluate((g) => {
        for (const path of g.querySelectorAll('path')) {
          const m = path.getScreenCTM(), n = path.getTotalLength?.() ?? 0;
          for (let i = 1; i < 40 && m; i++) {
            const p = path.getPointAtLength((n * i) / 40).matrixTransform(m);
            if (document.elementFromPoint(p.x, p.y)?.closest('.edge') === g) return { x: p.x, y: p.y };
          }
        }
        return null;
      });
      assert.ok(at, 'a linha tem um ponto à vista');
      const page0 = await page.locator('.center-here iframe[title="Diagrama"]').boundingBox();
      await page.mouse.click(page0.x + at.x, page0.y + at.y);
      await page.getByRole('dialog', { name: 'Ligação' }).waitFor();
    },
    async closed() { await card.waitFor({ state: 'detached' }); await settled(); },
    async apply() {
      await page.getByRole('navigation', { name: 'Painel direito' }).getByRole('button', { name: /Mudanças/ }).click();
      await page.getByRole('button', { name: 'Aplicar', exact: true }).click();
      await card.getByRole('button', { name: 'Confirmar e aplicar' }).click();
      await card.getByRole('button', { name: 'Fechar' }).click();
      execFileSync(process.execPath, [join(ROOT, 'scripts/archlens.mjs'), 'check', arch], { stdio: 'pipe' });
      return JSON.parse(readFileSync(join(arch, 'model.json'), 'utf8')).relationships;
    },
    async clean() {
      for (const f of page.frames()) assert.deepEqual(await f.evaluate(() => window.__csp ?? []), []);
      assert.deepEqual(problems, []);
    },
  };
}
const has = (rels, from, type, to) => rels.some((r) => r.from === from && r.type === type && r.to === to);

before(async () => {
  try {
    const { chromium } = await import('playwright-core');
    browser = await chromium.launch();
  } catch (e) {
    skip = `Chromium indisponível (${String(e.message).split('\n')[0]}); rode "npx playwright install chromium"`;
    console.warn(`e2e pulado: ${skip}`);
  }
});
after(async () => {
  await browser?.close();
  for (const s of servers) await s.close();
});

test('C4, com o mouse: liga pela barra, exclui uma das relações de uma linha e aplica', async (t) => {
  if (skip) return t.skip(skip);
  const s = await open(), { page, card, bar, strip } = s;
  await s.node('loja.app').click();
  await bar('App Mobile').getByRole('button', { name: 'Ligar' }).click();
  await strip.waitFor();
  await s.node('loja.app').click(); // itself: it goes on choosing
  assert.equal(await card.count(), 0);
  await s.node('loja.busca').click();
  const linking = page.getByRole('dialog', { name: 'Ligar App Mobile a Índice de Busca' });
  await linking.getByRole('radio').first().waitFor();
  assert.match(await linking.getByTestId('will-write').innerText(), /Índice de Busca serve App Mobile/);
  await linking.getByRole('button', { name: 'Ligar', exact: true }).click();
  await s.closed();
  await s.edge('loja.app', 'loja.busca').waitFor();

  // two relationships of its components, in one line
  await s.clickEdge(s.edge('loja.bff', 'loja.pedidos'));
  await card.getByRole('checkbox').first().waitFor();
  assert.equal(await card.getByRole('checkbox').count(), 2);
  assert.equal(await card.getByRole('button', { name: 'Excluir' }).isDisabled(), true);
  await card.locator('.card-rel', { hasText: 'Gerencia carrinho' }).getByRole('checkbox').check();
  await card.getByRole('button', { name: 'Excluir' }).click();
  await s.closed();
  await s.edge('loja.bff', 'loja.pedidos').waitFor(); // the other one is still there

  const rels = await s.apply();
  assert.ok(has(rels, 'loja.busca', 'serving', 'loja.app'));
  assert.ok(!has(rels, 'loja.pedidos.carrinho', 'serving', 'loja.bff'));
  assert.ok(has(rels, 'loja.pedidos.checkout', 'serving', 'loja.bff'));
  await s.clean();
});

test('ArchiMate, só pelo teclado: C, a busca, a frase; e a linha, por Detalhes', async (t) => {
  if (skip) return t.skip(skip);
  const s = await open({ view: 'Camada de Negócio' }), { page, card, strip } = s;
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute('role') ?? document.activeElement?.tagName);
  await s.node('bp-expedicao').focus();
  await page.keyboard.press('Enter');
  await s.bar('Expedição').waitFor();
  await page.keyboard.press('c');
  await strip.waitFor();
  assert.equal(await focused(), 'combobox');
  await page.keyboard.type('nota');
  await strip.getByRole('option').first().waitFor();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await card.getByRole('radio', { checked: true }).waitFor();
  const phrase = await card.getByTestId('will-write').innerText();
  await page.keyboard.press('Enter');
  await s.closed();
  const line = s.here().locator('.edge[data-from="bp-expedicao"][data-to="bo-nota"], .edge[data-from="bo-nota"][data-to="bp-expedicao"]').first();
  await line.waitFor();

  // the same line, from Details
  const see = page.getByRole('button', { name: /^Ver a ligação: .*Nota/ }).first();
  await see.focus();
  await page.keyboard.press('Enter');
  await card.getByRole('button', { name: 'Excluir' }).waitFor();
  assert.ok(phrase.includes(await card.getByRole('heading').innerText()), phrase);
  await page.keyboard.press('Escape');
  await card.waitFor({ state: 'detached' });
  await s.clean();
});

test('destino fora da visão: liga, e o aviso diz que ali não aparece', async (t) => {
  if (skip) return t.skip(skip);
  const s = await open(), { page, card, strip } = s;
  await s.node('loja.app').click();
  await s.bar('App Mobile').waitFor();
  await page.keyboard.press('c');
  await strip.getByRole('combobox').fill('faturamento');
  const option = strip.getByRole('option', { name: /fora desta visão/ }).first();
  await option.waitFor();
  await option.click();
  await card.getByRole('radio').first().waitFor();
  await card.getByRole('button', { name: 'Ligar', exact: true }).click();
  await s.closed();
  const note = page.getByTestId('made-note');
  await note.waitFor();
  assert.match(await note.innerText(), /não aparece nesta visão/);
  await page.getByRole('navigation', { name: 'Painel direito' }).getByRole('button', { name: /Mudanças/ }).click();
  await page.getByRole('button', { name: /^Desfazer a ligação/ }).click();
  await note.waitFor({ state: 'detached' });
  await s.clean();
});

test('a ligação que uma visão salva usa como passo não se exclui, e o cartão diz por quê', async (t) => {
  if (skip) return t.skip(skip);
  const s = await open({ step: 'loja.web-serving-cliente' }), { card } = s;
  await s.clickEdge(s.edge('cliente', 'loja.web'));
  await card.getByText(/a visão ".+" usa essa ligação como passo/).waitFor();
  assert.equal(await card.getByRole('button', { name: 'Excluir' }).count(), 0);
  await s.clean();
});

test('quem só consulta: a explicação no ponto clicado, sem Excluir nem Ligar', async (t) => {
  if (skip) return t.skip(skip);
  const s = await open({ plan: false }), { page, card } = s;
  await s.clickEdge(s.edge('loja.bff', 'loja.pedidos'));
  await page.waitForTimeout(200);
  assert.equal(await s.here().locator('.hovercard').isVisible(), false, 'nem o balão de apontar por baixo');
  const names = await card.getByRole('button').allInnerTexts();
  assert.deepEqual(names, ['Como ler este tipo de relação?', 'Fechar']);
  await card.getByRole('button', { name: 'Como ler este tipo de relação?' }).click();
  await s.here().locator('#gl-uses').waitFor();
  await page.keyboard.press('Escape');
  await s.node('loja.app').click();
  assert.equal(await page.getByRole('button', { name: 'Ligar' }).count(), 0);
  await s.clean();
});
