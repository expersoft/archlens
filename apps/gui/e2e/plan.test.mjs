// Planejar pela conversa no Chromium real: servidor da GUI (dist) com o provedor roteirizado sobre uma cópia da loja-online.
// Rode com `npm run test:e2e` (faz o build antes). Sem navegador instalado, o teste é pulado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, DIST_DIR } from '../server/index.ts';
import { scripted } from '../server/ask/scripted.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const USAGE = { input: 1, output: 1, cacheRead: 0 };
const turn = (...calls) => ({ text: '', calls: calls.map(([name, input], i) => ({ id: `t${i}`, name, input })), ms: 1, usage: USAGE });
const KEY = 'el:loja.pedidos:description';
const DELTA = {
  'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'e2e' },
  model: {
    elements: [
      { id: 'loja.pedidos', name: 'API de Pedidos', type: 'application-component', description: 'Descrição nova vinda do planejamento' },
      { id: 'sistema-novo', name: 'Sistema Novo Zeta', type: 'application-component' },
    ],
    relationships: [],
  },
};

let srv, browser, page, skip, arch;

before(async () => {
  try {
    const { chromium } = await import('playwright-core');
    browser = await chromium.launch();
  } catch (e) {
    skip = `Chromium indisponível (${String(e.message).split('\n')[0]}); rode "npx playwright install chromium"`;
    console.warn(`e2e pulado: ${skip}`);
    return;
  }
  const top = mkdtempSync(join(tmpdir(), 'archlens-e2e-plan-'));
  arch = join(top, 'architecture');
  cpSync(resolve(ROOT, 'examples/loja-online/architecture'), arch, { recursive: true });
  cpSync(resolve(ROOT, 'examples/loja-online/ARCHITECTURE.md'), join(top, 'ARCHITECTURE.md'));
  // the example keeps its document up to date; this base keeps none, the default
  const manifest = JSON.parse(readFileSync(join(arch, 'archlens.json'), 'utf8'));
  delete manifest.outputs;
  writeFileSync(join(arch, 'archlens.json'), JSON.stringify(manifest, null, 2));
  srv = await startServer({
    config: { port: 0, host: '127.0.0.1', bases: [{ id: 'loja', path: arch }], llm: { provider: 'anthropic' }, plan: { maxRounds: 8, timeoutMs: 30000, maxTokens: 100000 } },
    staticDir: DIST_DIR,
    provider: scripted([
      turn(['set_delta', { delta: DELTA }]),
      turn(['plan_draft', {}]),
      turn(['ask_decision', { key: KEY, recommendation: 'take', reason: 'a descrição nova é a mais completa' }]),
      turn(['reply', { text: 'Plano pronto para revisar.' }]),
      turn(['reply', { text: 'Sem notas por agora.' }]),
    ]),
  });
  page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
});
after(async () => {
  await browser?.close();
  await srv?.close?.();
});

const model = () => readFileSync(join(arch, 'model.json'), 'utf8');

test('planejar ponta a ponta', async (t) => {
  if (skip) return t.skip(skip);
  await page.goto(srv.url);
  await page.getByRole('button', { name: 'Conversa' }).click();
  const box = page.getByRole('textbox', { name: 'Mensagem' });
  const chat = page.getByRole('list', { name: 'Mensagens' });

  await t.test('1. um texto vira delta e o agente pergunta a decisão por botões', async () => {
    await box.fill('troque a descrição da API de Pedidos e inclua o Sistema Novo Zeta');
    await box.press('Control+Enter');
    await chat.getByText('a descrição nova é a mais completa').waitFor();
    await chat.getByRole('button', { name: 'keep' }).waitFor();
  });

  await t.test('2. a resposta pelo botão fecha o plano', async () => {
    await chat.getByRole('button', { name: 'take' }).click();
    await chat.getByText('Plano pronto para revisar.').waitFor();
    await page.waitForFunction(() => !([...document.querySelectorAll('button')].find((b) => b.textContent === 'Aplicar')?.disabled ?? true));
  });

  const shown = () => page.getByRole('group', { name: 'O que mostrar' });
  const frame = () => page.frameLocator('iframe[title="Diagrama"]');

  await t.test('3. "O que muda" abre sozinha com o elemento novo; Mudanças lista o que muda e abre o plano', async () => {
    await frame().locator('[data-node="sistema-novo"]').waitFor();
    assert.equal(await shown().getByRole('button', { name: 'Com mudanças' }).getAttribute('aria-pressed'), 'true');
    await page.getByRole('tab', { name: /^Mudanças/ }).click();
    const panel = page.locator('.delta-panel');
    await panel.getByRole('button', { name: 'Sistema Novo Zeta' }).waitFor();
    await panel.getByText('API de Pedidos').waitFor();
    await page.getByRole('button', { name: 'Ver o plano' }).click();
    const plan = page.getByRole('dialog');
    await plan.getByText('Sistema Novo Zeta').first().waitFor();
    await page.keyboard.press('Escape');
    await plan.waitFor({ state: 'detached' });
  });

  await t.test('3b. ArchiMate | C4 redesenha o que muda; o menu de contexto navega pelo que o rascunho cria', async () => {
    const notation = page.getByRole('group', { name: 'Notação' });
    const before = await notation.getByRole('button', { name: 'C4' }).getAttribute('class');
    const other = before === 'on' ? 'ArchiMate' : 'C4';
    await notation.getByRole('button', { name: other }).click();
    await page.waitForFunction((o) => [...document.querySelectorAll('[aria-label="Notação"] button')].find((b) => b.textContent === o)?.className === 'on', other);
    await frame().locator('[data-node="sistema-novo"]').waitFor();
    await frame().locator('[data-node="sistema-novo"]').click({ button: 'right', position: { x: 12, y: 12 }, force: true });
    const menu = page.getByRole('menu');
    await menu.getByRole('menuitem').first().waitFor();
    await menu.getByRole('menuitem', { name: /Focar/ }).click();
    await page.waitForFunction(() => document.querySelectorAll('nav[aria-label="Trilha"] button').length === 1);
    await frame().locator('[data-node="sistema-novo"]').waitFor();
  });

  await t.test('4. recarregar a página traz o rascunho de volta, sem gravar nada', async () => {
    await page.reload();
    await page.getByRole('tab', { name: 'Conversa' }).click();
    await page.getByRole('list', { name: 'Mensagens' }).getByText('Plano pronto para revisar.').waitFor();
    await page.waitForFunction(() => !([...document.querySelectorAll('button')].find((b) => b.textContent === 'Aplicar')?.disabled ?? true));
    assert.ok(!model().includes('sistema-novo'));
    await page.getByRole('tab', { name: /^Mudanças/ }).click();
  });

  await t.test('5. aplicar pede confirmação, grava a base e atualiza o catálogo', async () => {
    await page.getByRole('button', { name: 'Aplicar', exact: true }).click();
    await page.getByRole('dialog', { name: 'Confirmar a aplicação' }).getByRole('button', { name: 'Confirmar e aplicar' }).click();
    await page.getByText(/Plano aplicado: base gravada/).first().waitFor({ state: 'attached' });
    assert.match(model(), /Sistema Novo Zeta/);
    assert.match(model(), /Descrição nova vinda do planejamento/);
    const catalog = await (await fetch(`${srv.url}/api/bases/loja/catalog`)).json();
    assert.ok(JSON.stringify(catalog).includes('sistema-novo'));
    // The draft is gone once applied.
    assert.equal(await page.evaluate(() => localStorage.getItem('archlens-gui-draft:loja')), null);
  });

  await t.test('6. a base não mantém os arquivos salvos: o aviso aparece, e o botão os atualiza', async () => {
    const files = ['ARCHITECTURE.md', 'architecture/diagrams/architecture.html'].map((f) => join(arch, '..', f));
    const contents = () => files.map((f) => readFileSync(f, 'utf8'));
    for (const text of contents()) assert.ok(!text.includes('Sistema Novo Zeta'), 'aplicar não toca os arquivos salvos');
    const dlg = page.getByRole('dialog');
    const notice = /Ficaram para trás: ARCHITECTURE\.md \(revisão \d+\), architecture\/diagrams\/architecture\.html/;
    await dlg.getByText(notice).waitFor();
    // the GUI itself already shows the node: it draws from the base, not from the saved page
    const card = await (await fetch(`${srv.url}/api/bases/loja/find?q=Sistema%20Novo%20Zeta`)).json();
    assert.ok(JSON.stringify(card).includes('sistema-novo'));
    await dlg.getByRole('button', { name: 'Atualizar arquivos salvos' }).click();
    await page.getByRole('dialog', { name: 'Atualizando os arquivos salvos' }).getByRole('button', { name: 'Fechar' }).waitFor({ timeout: 120000 });
    assert.equal(await page.getByText(notice).count(), 0);
    const revision = JSON.parse(readFileSync(join(arch, 'changelog.json'), 'utf8')).length;
    const [doc, html] = contents();
    for (const text of [doc, html]) assert.match(text, /Sistema Novo Zeta/);
    assert.match(doc, new RegExp(`^revision: ${revision}$`, 'm'));
    assert.match(html, new RegExp(`<meta name="archlens-source" content="revision=${revision} `));
    await page.getByRole('dialog').getByRole('button', { name: 'Fechar' }).click();
    await page.getByRole('tab', { name: 'Conversa' }).click();
    await page.getByText('Sem notas por agora.').waitFor();
  });
});

test('a decisão pendente sobre a visão aparece no diagrama e abre pelo teclado', async (t) => {
  if (skip) return t.skip(skip);
  const top = mkdtempSync(join(tmpdir(), 'archlens-e2e-view-'));
  cpSync(resolve(ROOT, 'examples/loja-online/architecture'), join(top, 'architecture'), { recursive: true });
  const other = await startServer({
    config: { port: 0, host: '127.0.0.1', bases: [{ id: 'loja', path: join(top, 'architecture') }], llm: { provider: 'anthropic' }, plan: { maxRounds: 8, timeoutMs: 30000, maxTokens: 100000 } },
    staticDir: DIST_DIR,
    provider: scripted([
      turn(['set_delta', { delta: { 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'e2e' }, model: { elements: [], relationships: [] },
        views: [{ key: 'contexto', notation: 'c4', level: 'context', scope: 'loja', title: 'Contexto da loja' }] } }]),
      turn(['plan_draft', {}]),
      turn(['reply', { text: 'Falta decidir o título da visão.' }]),
    ]),
  });
  const tab = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  try {
    await tab.goto(other.url);
    await tab.getByRole('button', { name: 'Conversa' }).click();
    const box = tab.getByRole('textbox', { name: 'Mensagem' });
    await box.fill('mude o título da visão de contexto');
    await box.press('Control+Enter');
    await tab.getByText('Falta decidir o título da visão.').waitFor();
    await tab.getByRole('tab', { name: /^Mudanças/ }).click();
    await tab.getByRole('list', { name: 'Visões salvas afetadas' }).getByRole('button', { name: 'Contexto da loja' }).click();
    const pending = tab.frameLocator('iframe[title="Diagrama"]').locator('.view-pending');
    await pending.getByText('1 decisão pendente nesta visão').waitFor();
    const question = pending.locator('li');
    await tab.mouse.move(1590, 890); // the pointer left over the label opens it
    await question.waitFor({ state: 'hidden' });
    await pending.locator('summary').hover();
    await question.waitFor();
    await tab.mouse.move(1590, 890);
    await question.waitFor({ state: 'hidden' });
    await pending.locator('summary').focus();
    for (const key of ['Enter', 'Space']) {
      const open = await question.isVisible();
      await tab.keyboard.press(key);
      assert.equal(await question.isVisible(), !open, key);
    }
  } finally {
    await tab.close();
    await other.close();
  }
});
