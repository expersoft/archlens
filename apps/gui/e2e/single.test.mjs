// A tela única no Chromium real: consultar, mudar, comparar e aplicar sem sair do diagrama; pelo teclado; com login.
// Rode com `npm run test:e2e` (faz o build antes). Sem navegador instalado, o teste é pulado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, DIST_DIR } from '../server/index.ts';
import { startWithLogin } from '../server/test-login.ts';
import { scripted } from '../server/ask/scripted.ts';
import { abrirPanorama } from './panorama.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const turn = (...calls) => ({ text: '', calls: calls.map(([name, input], i) => ({ id: `t${i}`, name, input })), ms: 1, usage: { input: 1, output: 1, cacheRead: 0 } });
const SUSTENTA = { notation: 'archimate', viewpoint: 'layered', anchor: 'bp-checkout', traverse: { mode: 'supporters' }, granularity: 'container' };
const NOVO = {
  'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'e2e' },
  model: {
    elements: [{ id: 'bp-devolucao', name: 'Devolução de Compra', type: 'business-process' }],
    relationships: [{ from: 'bp-checkout', to: 'bp-devolucao', type: 'triggering' }],
  },
};
const STORY = () => [
  turn(['show_view', { spec: SUSTENTA }]),
  turn(['set_delta', { delta: NOVO }]), turn(['plan_draft', {}]), turn(['reply', { text: 'Incluí a Devolução de Compra.' }]),
  turn(['reply', { text: 'Sem notas por agora.' }]),
];
const PLAN = { maxRounds: 8, timeoutMs: 30000, maxTokens: 100000 };

let browser, skip;
const servers = [];
const copy = (example = 'loja-online') => {
  const dir = join(mkdtempSync(join(tmpdir(), 'archlens-e2e-single-')), 'architecture');
  cpSync(resolve(ROOT, `examples/${example}/architecture`), dir, { recursive: true });
  return dir;
};
async function open({ turns = STORY(), viewport = { width: 1600, height: 900 } } = {}) {
  const arch = copy();
  const srv = await startServer({ config: { port: 0, host: '127.0.0.1', bases: [{ id: 'loja', path: arch }], llm: { provider: 'anthropic' }, plan: PLAN }, staticDir: DIST_DIR, provider: scripted(turns) });
  servers.push(srv);
  return { arch, srv, ...await screenOf(await browser.newContext({ viewport }), srv.url) };
}
async function screenOf(context, url) {
  context.setDefaultTimeout(15000);
  await context.addInitScript(() => { window.__csp = []; addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`)); });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  if (url) await page.goto(url);
  const rail = page.getByRole('navigation', { name: 'Painel direito' });
  return {
    context, page, problems, rail,
    here: () => page.frameLocator('.center-here iframe[title="Diagrama"]'),
    pick: (name) => page.getByRole('group', { name: 'O que mostrar' }).getByRole('button', { name }),
    tab: (name) => page.getByRole('tab', { name }),
    box: page.getByRole('textbox', { name: 'Mensagem' }),
    trail: () => page.getByRole('navigation', { name: 'Trilha' }).innerText(),
    async clean() {
      assert.deepEqual(await page.evaluate(() => window.__csp), []);
      for (const f of page.frames()) if (f !== page.mainFrame()) assert.deepEqual(await f.evaluate(() => window.__csp ?? []), []);
      assert.deepEqual(problems, []);
    },
  };
}
const pressed = async (b) => { await b.and(b.page().locator('[aria-pressed="true"]')).waitFor(); };

before(async () => {
  try {
    const { chromium } = await import('playwright-core');
    browser = await chromium.launch();
  } catch (e) {
    skip = `Chromium indisponível (${String(e.message).split('\n')[0]}); rode "npx playwright install chromium"`;
    console.warn(`e2e pulado: ${skip}`);
  }
});
after(async () => { await browser?.close(); for (const s of servers) await s.close(); });

test('consultar, mudar, comparar e aplicar, sem sair do diagrama', async (t) => {
  if (skip) return t.skip(skip);
  const { arch, page, here, pick, tab, box, rail, trail, clean } = await open();
  const novo = () => here().locator('[data-node="bp-devolucao"]');
  const linha = page.locator('.at-row', { has: page.locator('.at-label').getByText('Devolução de Compra', { exact: true }) });

  await t.test('1. a pergunta abre a visão; sem mudanças, não há seletor', async () => {
    await rail.getByRole('button', { name: 'Conversa' }).click();
    const tall = (await box.boundingBox()).height;
    assert.ok(tall >= 60, `a caixa abre com lugar para três linhas, não com ${tall}px`);
    await box.fill('o que sustenta o checkout?');
    await box.press('Enter');
    await here().locator('[data-node="bp-checkout"]').waitFor();
    assert.equal(await page.getByTestId('shown-bar').count(), 0);
  });

  await t.test('2. o processo pedido aparece com + no diagrama e na árvore, em Com mudanças', async () => {
    await box.fill('inclua o processo Devolução de Compra depois do checkout');
    await box.press('Enter');
    await page.getByText('Incluí a Devolução de Compra.').waitFor();
    await pressed(pick('Com mudanças'));
    await page.getByRole('button', { name: 'Ver o que muda' }).click();
    await novo().waitFor();
    await page.getByLabel('Filtrar a árvore').fill('Devolução');
    await linha.waitFor();
    assert.match(await linha.innerText(), /\+/);
  });

  await t.test('3. em Gravado some dos dois; Lado a lado mostra os dois desenhos', async () => {
    await page.getByRole('navigation', { name: 'Trilha' }).getByRole('button').first().click();
    await here().locator('[data-node="bp-checkout"]').waitFor();
    await pick('Gravado').click();
    await pressed(pick('Gravado'));
    await linha.waitFor({ state: 'detached' });
    assert.equal(await novo().count(), 0);
    await pick('Lado a lado').click();
    await page.getByRole('region', { name: 'Gravado' }).waitFor();
    await page.locator('iframe[title="Diagrama"]').nth(1).waitFor(); // the saved one is asked for only now
    assert.equal(await page.locator('iframe[title="Diagrama"]').count(), 2);
    // só ícones; o nome aparece ao apontar ou focar, inteiro dentro do diagrama
    const bars = page.getByRole('toolbar', { name: 'Ferramentas do diagrama' });
    const names = () => page.locator('.diagram>.toolbar .cap').evaluateAll((all) => all.filter((c) => getComputedStyle(c).opacity === '1').map((c) => c.textContent));
    await page.mouse.move(5, 5);
    assert.deepEqual(await names(), []);
    for (const n of [0, 1]) {
      for (const name of ['Fluxo', 'Exportar', 'Apresentar']) {
        const b = bars.nth(n).getByRole('button', { name, exact: true });
        await b.hover();
        assert.deepEqual(await names(), [name]);
        assert.ok(await b.locator('.cap').evaluate((c) => { const r = c.getBoundingClientRect(), d = c.closest('.diagram').getBoundingClientRect(); return r.width > 20 && r.left >= d.left && r.right <= d.right; }), `${name} inteiro`);
      }
    }
    await page.keyboard.press('Tab');
    await bars.first().getByRole('button', { name: 'Rótulos' }).focus();
    assert.ok((await names()).includes('Rótulos'));
    await linha.waitFor();
    await pick('Com mudanças').click();
  });

  await t.test('4. aplicar tira as marcas; "O que muda" continua no histórico', async () => {
    await tab(/^Mudanças/).click();
    await page.getByRole('button', { name: 'Aplicar', exact: true }).click();
    await page.getByRole('button', { name: 'Confirmar e aplicar' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Fechar' }).click({ timeout: 60000 });
    await page.getByTestId('shown-bar').waitFor({ state: 'detached' });
    assert.match(readFileSync(join(arch, 'model.json'), 'utf8'), /Devolução de Compra/);
    await linha.filter({ hasNotText: '+' }).waitFor(); // the tree is read again after the apply
    await page.getByRole('button', { name: 'Histórico' }).click();
    await page.getByRole('list', { name: 'Histórico' }).getByRole('button', { name: /O que muda/ }).click();
    await novo().waitFor();
    assert.match(await trail(), /O que muda$/);
  });

  await t.test('5. recarregar traz a conversa de volta', async () => {
    await page.reload();
    await tab('Conversa').click();
    await page.getByText('Incluí a Devolução de Compra.').waitFor();
    await clean();
  });
});

test('editar uma propriedade a partir de Gravado, até aplicar, sem sair do diagrama', async (t) => {
  if (skip) return t.skip(skip);
  const { arch, page, here, pick, trail, clean, rail } = await open({ turns: [] });
  await abrirPanorama(page);
  const before = await trail();
  const edit = async (value) => {
    await page.getByRole('button', { name: 'Editar propriedades' }).click();
    await page.getByRole('button', { name: '+ Adicionar propriedade' }).waitFor();
    const has = page.getByLabel('Valor de dono');
    if (!await has.count()) { // the first time
      await page.getByRole('button', { name: '+ Adicionar propriedade' }).click();
      await page.getByLabel('Nova chave').last().fill('dono');
    }
    await page.getByLabel(/^Valor de/).last().fill(value);
    await page.getByRole('button', { name: 'Confirmar', exact: true }).click();
    await page.getByLabel(/^Valor de/).first().waitFor({ state: 'detached' });
  };
  await here().locator('[data-node="loja"]').click();
  await edit('Vendas');
  await pressed(pick('Com mudanças'));
  await pick('Gravado').click();
  await page.getByText('O rascunho altera este elemento.').waitFor();
  await edit('Comercial');
  await pressed(pick('Com mudanças'));
  assert.equal(await trail(), before);
  await rail.getByRole('button', { name: /^Mudanças/ }).click();
  await page.getByRole('button', { name: 'Aplicar', exact: true }).click();
  await page.getByRole('button', { name: 'Confirmar e aplicar' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Fechar' }).click({ timeout: 60000 });
  await page.getByTestId('shown-bar').waitFor({ state: 'detached' });
  assert.equal(await trail(), before);
  assert.match(readFileSync(join(arch, 'model.json'), 'utf8'), /"dono": "Comercial"/);
  await clean();
});

test('só pelo teclado: conversa, abrir a visão, seletor, abas e aplicar', async (t) => {
  if (skip) return t.skip(skip);
  const { arch, page, here, pick, tab, clean } = await open();
  const key = (k) => page.keyboard.press(k);
  /** Tab until what has the focus is `name`. */
  const until = async (name, press = 'Tab') => {
    for (let i = 0; i < 150; i++) {
      await key(press);
      if (await page.evaluate((n) => { const a = document.activeElement; return (a?.getAttribute('aria-label') ?? a?.textContent ?? '').trim().startsWith(n); }, name)) return;
    }
    assert.fail(`o ${press} não chega a "${name}"`);
  };
  await page.getByRole('heading', { level: 1 }).waitFor();
  await until('Conversa');
  await key('Enter');
  await until('Mensagem', 'Shift+Tab');
  await page.keyboard.type('o que sustenta o checkout?');
  await key('Enter');
  await here().locator('[data-node="bp-checkout"]').waitFor();
  await page.keyboard.type('inclua o processo Devolução de Compra');
  await key('Enter');
  await pressed(pick('Com mudanças'));
  await page.getByText('Incluí a Devolução de Compra.').waitFor();
  await until('Gravado', 'Shift+Tab');
  await key('Enter');
  await pressed(pick('Gravado'));
  await until('Com mudanças');
  await key('Enter');
  await pressed(pick('Com mudanças'));
  await until('Conversa'); // the selected tab
  await key('ArrowRight');
  await tab(/^Mudanças/).and(page.locator('[aria-selected="true"]')).waitFor();
  await until('O que muda');
  await key('Enter');
  await here().locator('[data-node="bp-devolucao"]').waitFor();
  await until('Aplicar', 'Shift+Tab');
  await key('Enter');
  await until('Confirmar e aplicar');
  await key('Enter');
  await page.getByRole('dialog').getByRole('button', { name: 'Fechar' }).waitFor({ timeout: 60000 });
  await until('Fechar');
  await key('Enter');
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  assert.match(readFileSync(join(arch, 'model.json'), 'utf8'), /Devolução de Compra/);
  await clean();
});

test('com login: o leitor só vê Detalhes; o analista também a Conversa; nenhum dos dois, o rascunho salvo', async (t) => {
  if (skip) return t.skip(skip);
  const s = await startWithLogin({
    staticDir: DIST_DIR, provider: scripted([]), access: { loja: { leitura: 'leitor', analise: 'analista' } },
    config: { port: 0, env: {}, llm: { provider: 'anthropic' }, plan: PLAN, bases: [{ id: 'loja', path: copy() }] },
  });
  servers.push(s);
  for (const [group, tabs] of [['leitura', ['Detalhes']], ['analise', ['Detalhes', 'Conversa']]]) {
    s.idp.claims = { sub: group, name: group, email: `${group}@x.test`, email_verified: true, groups: [group] };
    const { page, rail, context } = await screenOf(await browser.newContext({ viewport: { width: 1600, height: 900 } }), s.url);
    const plans = [];
    page.on('request', (r) => { if (/\/plan(\/|$)/.test(new URL(r.url()).pathname)) plans.push(r.url()); });
    await page.evaluate((who) => localStorage.setItem(`archlens-gui-draft:${who}:loja`, JSON.stringify({ 'archlens-draft': 1, base: { id: 'loja', version: 'v' }, delta: null, plan: null, edits: { loja: { properties: { dono: 'segredo' } } } })), group);
    await page.getByRole('link', { name: 'Entrar com o login da empresa' }).click();
    await abrirPanorama(page);
    await page.frameLocator('iframe[title="Diagrama"]').locator('[data-node="loja"]').click();
    await page.getByRole('heading', { name: /E-commerce/ }).first().waitFor();
    assert.deepEqual(await rail.getByRole('button').evaluateAll((b) => b.map((x) => x.getAttribute('aria-label'))), tabs);
    assert.equal(await page.getByRole('button', { name: /^(Editar|Escrever|Aplicar)/ }).count(), 0);
    assert.equal(await page.getByTestId('shown-bar').count(), 0);
    assert.equal(await page.getByText('segredo').count(), 0);
    assert.deepEqual(plans, []);
    const status = await page.evaluate(async () => (await fetch('/api/bases/loja/plan/catalog', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"draft":{}}' })).status);
    assert.equal(status, 403, group);
    await context.close();
  }
});

test('janelas menores: a 1280 × 800 a barra do diagrama cabe ao lado da coluna; a 1000 × 800 a coluna cobre e fecha com Esc', async (t) => {
  if (skip) return t.skip(skip);
  const { page, rail, box, pick, here } = await open({ viewport: { width: 1280, height: 800 } });
  await rail.getByRole('button', { name: 'Conversa' }).click();
  for (const q of ['o que sustenta o checkout?', 'inclua a Devolução de Compra']) { await box.fill(q); await box.press('Enter'); await here().locator('[data-node="bp-checkout"]').waitFor(); }
  await pressed(pick('Com mudanças'));
  const outside = () => page.evaluate(() => {
    const bad = [];
    for (const bar of document.querySelectorAll('[aria-label="Ferramentas do diagrama"], .shown-bar')) {
      const b = bar.getBoundingClientRect();
      for (const el of bar.querySelectorAll('button')) {
        if (el.closest('.trail')) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.left < b.left || r.right > b.right || r.top < b.top || r.bottom > b.bottom) bad.push(el.textContent.trim() || el.getAttribute('aria-label'));
      }
    }
    return bad;
  });
  assert.equal(await page.getByTestId('side-right').getAttribute('data-mode'), 'column');
  assert.deepEqual(await outside(), []);
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.locator('[data-testid="side-right"][data-mode="overlay"]').waitFor();
  assert.deepEqual(await outside(), []);
  await rail.getByRole('button', { name: /^Mudanças/ }).click(); // the focus stays on the rail
  await page.keyboard.press('Escape');
  await page.getByTestId('side-right').waitFor({ state: 'detached' });
});
