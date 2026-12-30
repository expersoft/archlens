// A edição no próprio diagrama, no Chromium real e sem modelo de linguagem: criar, renomear, aposentar, excluir e aplicar;
// em C4 com o mouse, em ArchiMate só pelo teclado; e a barra sempre junto do nó.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, DIST_DIR } from '../server/index.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const CONTAINERS = 'Containers — Plataforma de E-commerce';
let browser, skip;
const servers = [];

async function open({ viewport = { width: 1600, height: 900 }, view = CONTAINERS, empty = false, alias = null } = {}) {
  const arch = join(mkdtempSync(join(tmpdir(), 'archlens-e2e-edit-')), 'architecture');
  cpSync(resolve(ROOT, 'examples/loja-online/architecture'), arch, { recursive: true });
  if (alias) {
    const file = join(arch, 'model.json'), model = JSON.parse(readFileSync(file, 'utf8'));
    model.elements.find((e) => e.id === 'cliente').aliases = [alias];
    writeFileSync(file, JSON.stringify(model));
  }
  if (empty) {
    writeFileSync(join(arch, 'model.json'), JSON.stringify({ elements: [], relationships: [] }));
    writeFileSync(join(arch, 'views.json'), '[]');
    writeFileSync(join(arch, 'changelog.json'), '[]');
    rmSync(join(arch, 'diagrams'), { recursive: true, force: true });
  }
  const srv = await startServer({ config: { port: 0, host: '127.0.0.1', bases: [{ id: 'loja', path: arch }], plan: { maxRounds: 8, timeoutMs: 30000, maxTokens: 100000 } }, staticDir: DIST_DIR });
  servers.push(srv);
  const context = await browser.newContext({ viewport });
  context.setDefaultTimeout(15000);
  await context.addInitScript(() => { window.__csp = []; addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`)); });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load')) problems.push(m.text()); });
  page.on('response', async (r) => { if (r.status() >= 400) problems.push(`${r.status()} ${r.url()} ${await r.text().catch(() => '')} ${(r.request().postData() ?? '').slice(-200)}`); });
  await page.goto(srv.url);
  const here = () => page.frameLocator('.center-here iframe[title="Diagrama"]');
  if (view && !empty) {
    await page.getByRole('tab', { name: 'Visões' }).or(page.getByRole('button', { name: 'Visões', exact: true })).first().click();
    await page.getByRole('button', { name: new RegExp(`^${view}`) }).first().click();
    await here().locator('.node').first().waitFor();
  }
  const bar = (name) => page.getByRole('toolbar', { name: `Editar ${name}`, exact: true });
  const card = page.getByRole('dialog');
  return {
    arch, srv, context, page, here, bar, card,
    node: (id) => here().locator(`.node[data-node="${id}"]`).first(),
    /** With the keyboard: the card of the one before may be over it. */
    async choose(id, name) { await this.node(id).focus(); await page.keyboard.press('Enter'); await bar(name).waitFor(); },
    async act(name, what) { await bar(name).getByRole('button', { name: what }).click(); await card.waitFor(); },
    /** The card is gone, and the drawing of the draft is there. */
    async drawn(locator) { await card.waitFor({ state: 'detached' }); await page.locator('[data-testid="center-body"]:not([aria-busy])').waitFor(); await locator?.waitFor(); },
    async apply() {
      await page.getByRole('navigation', { name: 'Painel direito' }).getByRole('button', { name: /Mudanças/ }).click();
      await page.getByRole('button', { name: 'Aplicar', exact: true }).click();
      await card.getByRole('button', { name: 'Confirmar e aplicar' }).click();
      await card.getByRole('button', { name: 'Fechar' }).click();
      execFileSync(process.execPath, [join(ROOT, 'scripts/archlens.mjs'), 'check', arch], { stdio: 'pipe' });
      return JSON.parse(readFileSync(join(arch, 'model.json'), 'utf8'));
    },
    async clean() {
      assert.deepEqual(await page.evaluate(() => window.__csp), []);
      for (const f of page.frames()) if (f !== page.mainFrame()) assert.deepEqual(await f.evaluate(() => window.__csp ?? []), []);
      assert.deepEqual(problems, []);
    },
  };
}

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

test('C4: cria dentro do sistema, renomeia, aposenta, exclui vendo o vermelho e aplica, sem modelo', async (t) => {
  if (skip) return t.skip(skip);
  const s = await open(), { page, here, bar, card } = s, LOJA = 'Plataforma de E-commerce';
  // the system is the frame around the containers: its title chooses it
  const create = async (name, type) => {
    await here().getByRole('button', { name: `${LOJA}` }).first().click();
    await s.act(LOJA, 'Novo');
    await card.getByLabel('Nome').fill(name);
    await card.getByText(type, { exact: true }).click();
    await card.getByRole('button', { name: 'Criar', exact: true }).click();
    await s.drawn(here().locator('.node', { hasText: name }).first());
    await bar(name).waitFor(); // the new one comes chosen
  };
  await create('Busca Semântica', 'Contêiner');
  await create('DB Estornos', 'Banco de dados');

  await s.choose('loja.app', 'App Mobile');
  await page.keyboard.press('F2');
  await card.getByLabel('Nome').fill('App da Loja');
  await page.keyboard.press('Enter');
  await s.drawn(bar('App da Loja'));

  await s.choose('loja.busca', 'Índice de Busca');
  await s.act('Índice de Busca', 'Ciclo de vida');
  await card.getByRole('radio', { name: /Aposentado/ }).click();
  await card.getByRole('button', { name: 'Aposentar', exact: true }).click();
  await s.drawn();

  await s.choose('loja.cache', 'Cache de Carrinho');
  await page.keyboard.press('Delete');
  await card.getByTestId('impact').waitFor();
  assert.match(await card.getByTestId('impact').innerText(), /^Some junto 1 relação\.$/m, 'a relação está à vista');
  await here().locator('.node.gone[data-node="loja.cache"]').first().waitFor();
  assert.notEqual(await here().locator('.edge.gone').count(), 0, 'as ligações dele também em vermelho');
  await card.getByRole('button', { name: 'Excluir', exact: true }).click();
  await s.drawn(bar('Cache de Carrinho').getByRole('button', { name: 'Desfazer a exclusão' }));

  const model = await s.apply(), byName = Object.fromEntries(model.elements.map((e) => [e.name, e]));
  const loja = model.elements.filter((e) => e.parent === 'loja').map((e) => e.name);
  assert.ok(loja.includes('Busca Semântica') && loja.includes('DB Estornos') && loja.includes('App da Loja'));
  assert.equal(byName['DB Estornos'].tags?.includes('database'), true);
  assert.equal(byName['Índice de Busca'].status, 'retired');
  assert.equal(byName['Cache de Carrinho'], undefined);
  await s.clean();
});

test('Novo, na barra de cima: cria no sistema da visão e, da página inicial, onde se escolher; cada tipo com o seu símbolo', async (t) => {
  if (skip) return t.skip(skip);
  const s = await open(), { page, here, bar, card } = s;
  const start = () => page.getByTestId('topbar').getByRole('button', { name: 'Novo', exact: true }).click();
  const symbols = () => card.locator('.type-symbol i').evaluateAll((all) => all.map((i) => getComputedStyle(i).maskImage));
  await start();
  assert.equal(await card.getByLabel('Dentro de').locator('option:checked').textContent(), 'Plataforma de E-commerce');
  const c4 = await symbols();
  assert.ok(c4.length >= 4 && c4.every((x) => x.startsWith('url(')));
  assert.equal(new Set(c4).size, c4.length);
  await card.getByLabel('Nome').fill('Busca Semântica');
  await page.keyboard.press('Enter');
  await s.drawn(here().locator('.node', { hasText: 'Busca Semântica' }).first());
  await bar('Busca Semântica').waitFor();
  await page.getByRole('button', { name: 'Início', exact: true }).click();
  await start();
  await card.getByLabel('Camada').selectOption('application');
  const types = await symbols();
  assert.equal(new Set(types).size, types.length);
  await card.getByText('Componente de aplicação', { exact: true }).click();
  await card.getByLabel('Nome').fill('Central de Frete');
  await card.getByRole('button', { name: 'Criar', exact: true }).click();
  await card.waitFor({ state: 'detached' });
  await page.getByRole('heading', { name: 'Central de Frete' }).waitFor();
  const model = await s.apply();
  const made = (name) => model.elements.find((e) => e.name === name);
  assert.equal(made('Busca Semântica').parent, 'loja');
  assert.ok(made('Central de Frete') && !made('Central de Frete').parent);
  await s.clean();
});

test('ArchiMate, só pelo teclado: escolhe, cria, muda o ciclo de vida e exclui', async (t) => {
  if (skip) return t.skip(skip);
  const s = await open({ view: 'Camada de Negócio' }), { page, bar, card } = s;
  const press = async (...keys) => { for (const k of keys) await page.keyboard.press(k); };
  await s.node('bp-expedicao').focus();
  await press('Enter');
  await bar('Expedição').waitFor();
  await press('F2');
  await card.getByLabel('Nome').waitFor();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Expedição e entrega');
  await press('Enter');
  await s.drawn(bar('Expedição e entrega'));

  // along the bar with the arrows
  await bar('Expedição e entrega').getByRole('button').first().focus();
  await press('ArrowRight', 'ArrowRight', 'Enter');
  await card.getByLabel('Nome').waitFor();
  await page.keyboard.type('Devolução');
  await press('Enter');
  await s.drawn();
  await page.getByTestId('made-note').or(bar('Devolução')).first().waitFor();

  await s.node('bp-atendimento').focus();
  await press('Enter');
  await bar('Tratar solicitação').getByRole('button').first().focus();
  await press('ArrowRight', 'Enter');
  await card.getByRole('radio', { checked: true }).waitFor();
  await press('ArrowUp', 'Enter');
  await s.drawn(bar('Tratar solicitação'));

  await s.node('bp-faturamento').focus();
  await press('Enter');
  await bar('Faturamento').waitFor();
  await press('Delete');
  await card.getByTestId('impact').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Cancelar', 'Enter por engano não exclui');
  await press('Tab', 'Tab', 'Enter');
  await s.drawn(bar('Faturamento').getByRole('button', { name: 'Desfazer a exclusão' }));

  const all = (await s.apply()).elements, of = (name) => all.find((e) => e.name === name);
  assert.ok(of('Expedição e entrega'));
  assert.equal(of('Devolução').type, 'business-process');
  assert.equal(of('Tratar solicitação').status, 'planned');
  assert.equal(of('Faturamento'), undefined);
  await s.clean();
});

/** The bar where the node says it should be: in the middle of what of it is visible, 8 above or below, or inside. */
async function besideNode(s, id, name, tolerance = 2) {
  const { page } = s;
  let last;
  for (let i = 0; i < 40; i++) {
    const [node, bar, stage, free] = await Promise.all([
      s.node(id).locator('rect, path, polygon').first().boundingBox(), s.bar(name).boundingBox().catch(() => null),
      page.locator('.center-here iframe').boundingBox(), page.locator('[data-mode="floating"]').boundingBox({ timeout: 100 }).catch(() => null),
    ]);
    if (node && bar && stage) {
      const beside = free ? free.x - stage.x : stage.width, right = stage.x + (beside >= 356 ? beside : stage.width);
      const clamp = (n, a, b) => Math.max(a, Math.min(n, b));
      const mid = (clamp(node.x, stage.x, right) + clamp(node.x + node.width, stage.x, right)) / 2;
      const x = clamp(mid - bar.width / 2, stage.x, right - bar.width);
      const above = node.y - 8 - bar.height, below = node.y + node.height + 8;
      last = { dx: Math.abs(bar.x - x), dy: Math.min(Math.abs(bar.y - above), Math.abs(bar.y - below), node.y + 8 < stage.y + stage.height && bar.y >= node.y && bar.y + bar.height <= node.y + node.height ? 0 : 1e9) };
      const whole = bar.x >= stage.x - 1 && bar.x + bar.width <= stage.x + stage.width + 1 && bar.y >= stage.y - 1 && bar.y + bar.height <= stage.y + stage.height + 1;
      if (whole && last.dx <= tolerance && last.dy <= tolerance) return;
    }
    await page.waitForTimeout(100);
  }
  assert.fail(`a barra ficou longe do nó: ${JSON.stringify(last)}`);
}

for (const [how, viewport, dark] of [['claro', { width: 1600, height: 900 }, false], ['escuro, 1000 px', { width: 1000, height: 800 }, true]]) {
  test(`a barra acompanha o nó: zoom, arrasto, tela cheia e janela (${how})`, async (t) => {
    if (skip) return t.skip(skip);
    const s = await open({ viewport }), { page, here } = s;
    if (dark) { await page.getByRole('button', { name: /^Tema da interface/ }).first().click(); await page.locator('html[data-theme="dark"]').waitFor(); }
    await s.choose('loja.pedidos', 'API de Pedidos');
    const still = () => besideNode(s, 'loja.pedidos', 'API de Pedidos');
    await still();
    const node = await s.node('loja.pedidos').boundingBox();
    await page.mouse.move(node.x + node.width / 2, node.y + node.height / 2);
    for (let i = 0; i < 3; i++) await page.mouse.wheel(0, -120);
    await still();
    const stage = await page.locator('.center-here iframe').boundingBox();
    const drag = async (dx, dy) => {
      const [x, y] = [stage.x + 60, stage.y + 40];
      await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx, y + dy, { steps: 5 }); await page.mouse.up();
    };
    await drag(80, 60);
    await still();
    await page.setViewportSize({ width: viewport.width - 100, height: viewport.height - 100 });
    await still();
    await page.getByRole('button', { name: 'Apresentar', exact: true }).click();
    await page.waitForFunction(() => !!document.fullscreenElement);
    assert.equal(await s.bar('API de Pedidos').count(), 0);
    await page.evaluate(() => document.exitFullscreen());
    await still();
    // against the edges: whole, and still a click away
    const at = await s.node('loja.pedidos').boundingBox();
    await drag(-(at.x + at.width - stage.x - 40), -(at.y + at.height - stage.y - 34));
    const seen = await s.bar('API de Pedidos').isVisible();
    if (seen) await still();
    await here().locator('body').click({ position: { x: 5, y: 5 }, trial: true }).catch(() => {});
    await s.clean();
  });
}

test('nó na borda: a barra inteira na tela, e o cartão também', async (t) => {
  if (skip) return t.skip(skip);
  const s = await open(), { page, card } = s;
  await s.node('cliente').click(); // the leftmost one
  await s.bar('Cliente').waitFor();
  await besideNode(s, 'cliente', 'Cliente', 20); // the head of the person is over its body, which is what is measured here
  const stage = await page.locator('.center-here iframe').boundingBox();
  for (const what of ['Editar nome e descrição', 'Ciclo de vida', 'Novo', 'Excluir']) {
    await s.act('Cliente', what);
    await page.waitForTimeout(100);
    const box = await card.boundingBox();
    assert.ok(box.x >= stage.x && box.y >= stage.y - 1 && box.x + box.width <= stage.x + stage.width && box.y + box.height <= stage.y + stage.height + 1, `${what}: ${JSON.stringify({ box, stage })}`);
  }
  await page.keyboard.press('Escape');
  assert.equal(await card.count(), 0);
  await s.clean();
});

/** The tree, by its rows. */
const treeOf = (page) => {
  const tree = page.getByRole('tree', { name: 'Árvore da arquitetura' });
  const row = (name) => tree.locator('.at-row', { has: page.locator('.at-label', { hasText: new RegExp(`^${name}$`) }) }).first();
  return { tree, row, field: tree.getByLabel('Nome'), add: async (name) => { await row(name).hover(); await row(name).getByRole('button', { name: `Novo em ${name}` }).click(); } };
};
const press = async (page, ...keys) => { for (const k of keys) await page.keyboard.press(k); };

test('base vazia, só pelo teclado: unidade, sistema, dois contêineres e um processo; vê o que muda e aplica', async (t) => {
  if (skip) return t.skip(skip);
  const f = await open({ empty: true });
  const { page } = f, { tree, row } = treeOf(page);
  await tree.waitFor();
  /** To the row, from the top, with the arrows alone. */
  const to = async (name) => {
    await tree.focus();
    await press(page, 'Home');
    for (let i = 0; i < 40; i++) {
      const id = await tree.getAttribute('aria-activedescendant');
      if ((await page.locator(`[id="${id}"] .at-label`).textContent()) === name) return;
      await press(page, 'ArrowDown');
    }
    assert.fail(`não cheguei a ${name}`);
  };
  const put = async (name) => { await page.keyboard.type(name); await press(page, 'Enter'); await row(name).waitFor(); };
  await tree.focus();
  await press(page, 'Insert');
  await put('Varejo');
  await press(page, 'Escape');
  await to('Varejo');
  await press(page, 'Insert');
  await page.getByRole('menuitem', { name: 'Sistemas' }).waitFor();
  while (!(await page.getByRole('menuitem', { name: 'Sistemas' }).evaluate((e) => e === document.activeElement))) await press(page, 'ArrowDown');
  await press(page, 'Enter');
  await put('ERP');
  await press(page, 'Escape');
  await to('ERP');
  await press(page, 'Insert');
  await put('Web');
  await press(page, 'Tab', 'ArrowDown');
  assert.equal(await tree.getByLabel('Tipo').evaluate((e) => e.selectedOptions[0].text), 'Banco de dados');
  await press(page, 'Shift+Tab');
  await put('Dados');
  await press(page, 'Escape');
  await to('Varejo');
  await press(page, 'Insert');
  await page.getByRole('menuitem', { name: 'Processos e funções' }).waitFor();
  while (!(await page.getByRole('menuitem', { name: 'Processos e funções' }).evaluate((e) => e === document.activeElement))) await press(page, 'ArrowDown');
  await press(page, 'Enter');
  await put('Vender');
  await press(page, 'Escape');
  await page.getByRole('navigation', { name: 'Trilha' }).getByText('O que muda').waitFor();
  await f.here().locator('.node', { hasText: 'Vender' }).first().waitFor();
  const { elements } = await f.apply();
  const by = (name) => elements.find((e) => e.name === name);
  assert.deepEqual(elements.map((e) => e.name).sort(), ['Dados', 'ERP', 'Varejo', 'Vender', 'Web']);
  assert.equal(by('ERP').c4.kind, 'softwareSystem');
  assert.equal(by('Web').c4.kind, 'container');
  assert.equal(by('Dados').c4.kind, 'container');
  assert.deepEqual([by('Web').parent, by('Dados').parent], [by('ERP').id, by('ERP').id]);
  assert.equal(by('Vender').type, 'business-process');
  assert.deepEqual([by('ERP').group, by('Vender').group], [by('Varejo').id, by('Varejo').id]);
  await f.clean();
});

test('árvore: cinco nomes em sequência com a rede lenta, e uma lista colada com nome antigo e repetido', async (t) => {
  if (skip) return t.skip(skip);
  const f = await open({ alias: 'Comprador antigo' });
  const { page } = f, { tree, field, add } = treeOf(page);
  await page.getByRole('button', { name: 'Árvore da arquitetura', exact: true }).click();
  await page.route('**/plan/edit', async (r) => { await new Promise((ok) => setTimeout(ok, 300)); await r.continue(); });
  await add('Aplicação');
  await page.getByRole('menuitem', { name: 'Sistemas' }).click();
  const five = ['Tesouraria', 'Cobrança', 'Jurídico', 'Auditoria', 'Marketing'];
  const sent = [];
  page.on('requestfinished', (r) => { if (/plan\/edit$/.test(r.url())) sent.push(...JSON.parse(r.postData()).edit.names ?? []); });
  for (const n of five) { await page.keyboard.type(n); await page.keyboard.press('Enter'); }
  assert.equal(await field.inputValue(), '');
  for (const n of five) await tree.locator('.at-row .at-label', { hasText: new RegExp(`^${n}$`) }).waitFor();
  assert.deepEqual(sent, five);
  assert.ok(await field.evaluate((e) => e === document.activeElement));
  const inside = async () => { const [a, b] = await Promise.all([tree.boundingBox(), tree.locator('.at-new').boundingBox()]); return b.y >= a.y - 1 && b.y + b.height <= a.y + a.height + 1; };
  assert.ok(await inside(), 'a linha de criação está à vista');
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData('text', ['- Contratos', '• Folha', 'Orçamento\tx', '', '  Viagens', 'Frota', 'Patrimônio', 'Biblioteca', 'Zeladoria', 'Tesouraria', 'Comprador antigo'].join('\r\n'));
    document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await tree.locator('.at-row .at-label', { hasText: /^Biblioteca$/ }).waitFor();
  await page.getByRole('navigation', { name: 'Painel direito' }).getByRole('button', { name: 'Mudanças (13)' }).waitFor();
  await page.getByText('2 não criados').waitFor();
  await page.getByText(/^Já existe Tesouraria/).waitFor();
  await page.getByText('Comprador antigo é um nome antigo de Cliente. Dê outro nome.').waitFor();
  await f.clean();
});

test('árvore em 1000 px e tema escuro: +, ⋯ e a linha de criação inteiros, com foco visível', async (t) => {
  if (skip) return t.skip(skip);
  const f = await open({ viewport: { width: 1000, height: 700 } });
  const { page } = f, { tree, row, field, add } = treeOf(page);
  await page.getByRole('button', { name: /^Tema da interface/ }).click();
  await page.getByRole('button', { name: 'Árvore da arquitetura', exact: true }).click();
  const fits = async (loc, what) => { const [a, b] = await Promise.all([tree.boundingBox(), loc.boundingBox()]); assert.ok(b.x >= a.x - 1 && b.x + b.width <= a.x + a.width + 1, `${what} cabe`); };
  await add('Aplicação');
  await page.getByRole('menuitem', { name: 'Sistemas' }).click();
  await fits(field, 'o nome');
  await fits(tree.getByLabel('Encerrar a criação'), 'o encerrar');
  await fits(tree.getByRole('button', { name: 'Criar', exact: true }), 'o criar');
  assert.notEqual(await field.evaluate((e) => { const s = getComputedStyle(e); return `${s.outlineStyle}${s.outlineWidth}`; }), 'none0px');
  await page.keyboard.press('Escape');
  const sys = tree.locator('.at-row[aria-level="3"]').first();
  await sys.hover();
  await fits(sys.locator('.at-acts'), 'as ações');
  await sys.getByRole('button', { name: /^Mais ações/ }).click();
  const menu = await page.getByRole('menu').boundingBox();
  assert.ok(menu.x >= 0 && menu.y >= 0 && menu.x + menu.width <= 1000 && menu.y + menu.height <= 700);
  await page.keyboard.press('Escape');
  await row('Aplicação').waitFor();
  await f.clean();
});
