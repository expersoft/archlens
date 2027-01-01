// Ligar e excluir ligações no Chromium real, sem modelo de linguagem: em C4 com o mouse, arrastando, em ArchiMate só pelo teclado, com o destino
// fora da visão, pela linha que soma várias relações, pela que uma visão salva usa como passo, e para quem só consulta.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, DIST_DIR } from '../server/index.ts';
import { abrirPanorama } from './panorama.mjs';
import { gravarBase } from '../../../bench/base.mjs';
import { gerarModelo } from '../../../bench/gerar.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
let browser, skip;
const servers = [];

async function open({ view = 'Containers — Plataforma de E-commerce', plan = true, step = null, media = false, device = {} } = {}) {
  let arch = join(mkdtempSync(join(tmpdir(), 'archlens-e2e-link-')), 'architecture');
  if (media) arch = await gravarBase(arch, gerarModelo('media'), { conector: 'json', nome: 'media' });
  else cpSync(resolve(ROOT, 'examples/loja-online/architecture'), arch, { recursive: true });
  if (step) { // the first step by the id of the relationship, not by its two ends
    const file = join(arch, 'views.json'), views = JSON.parse(readFileSync(file, 'utf8')), [first] = views.find((v) => v.steps).steps;
    first.rel = step;
    writeFileSync(file, JSON.stringify(views));
  }
  const srv = await startServer({ config: { port: 0, host: '127.0.0.1', bases: [{ id: 'loja', path: arch }], ...(plan ? { plan: { maxRounds: 8, timeoutMs: 30000, maxTokens: 100000 } } : {}) }, staticDir: DIST_DIR });
  servers.push(srv);
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, ...device });
  context.setDefaultTimeout(15000);
  await context.addInitScript(() => { window.__csp = []; addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`)); });
  const page = await context.newPage(), problems = [];
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load')) problems.push(m.text()); });
  page.on('response', (r) => { if (r.status() >= 400) problems.push(`${r.status()} ${r.url()}`); });
  await page.goto(srv.url);
  const here = () => page.frameLocator('.center-here iframe[title="Diagrama"]'), card = page.getByRole('dialog');
  if (!media) await openView();
  async function openView() {
    await page.getByRole('tab', { name: 'Visões' }).or(page.getByRole('button', { name: 'Visões', exact: true })).first().click();
    await page.getByRole('button', { name: new RegExp(`^${view}`) }).first().click();
    await here().locator('.node').first().waitFor();
  }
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
    /** Where to press: the middle of what is on the screen, or the point of a side of the chosen node. */
    async at(locator) { const b = await locator.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; },
    /** Settled: the points follow the node, which moves while the view opens. */
    async point(id, side = 1) {
      const p = page.locator('.link-point').nth(side);
      await p.waitFor();
      await page.waitForFunction((n) => { const b = document.querySelectorAll('.link-point')[n]?.getBoundingClientRect(), k = `${b?.x},${b?.y}`, same = window.__at === k; window.__at = k; return same; }, side, { polling: 120 });
      return p;
    },
    async pull(from, to, end = true) {
      const [x, y] = await this.at(from), [x2, y2] = Array.isArray(to) ? to : await this.at(to);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move((x + x2) / 2, (y + y2) / 2, { steps: 4 });
      await page.mouse.move(x2, y2, { steps: 4 });
      if (end) await page.mouse.up();
    },
    linking: (from, to) => page.getByRole('dialog', { name: `Ligar ${from} a ${to}`, exact: true }),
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

/** Nothing got into the draft: there is no change to show. */
const untouched = async (page) => assert.equal(await page.getByTestId('shown-bar').count(), 0, 'o rascunho não mudou');
const MISS = 'Solte sobre um elemento para ligar.';

test('arrastando em C4, com zoom: do ponto, do botão, e o corpo do nó continua movendo o desenho', async (t) => {
  if (skip) return t.skip(skip);
  const s = await open(), { page, card, bar } = s;
  await s.node('loja.app').click();
  await bar('App Mobile').waitFor();
  await page.mouse.move(...await s.at(s.node('loja.app')));
  await page.mouse.wheel(0, -200);
  const from = await s.point('loja.app');
  await s.pull(from, s.node('loja.busca'), false);
  await s.here().locator('.node.pick-over[data-node="loja.busca"]').waitFor();
  assert.equal(await page.locator('.link-thread line').count(), 1);
  await page.mouse.up();
  await s.linking('App Mobile', 'Índice de Busca').getByRole('radio').first().waitFor();
  assert.equal(await page.locator('.link-thread').count(), 0);
  await untouched(page);
  await card.getByRole('button', { name: 'Cancelar' }).click();
  await s.closed();

  await s.pull(bar('App Mobile').getByRole('button', { name: 'Ligar' }), s.node('loja.busca'));
  await s.linking('App Mobile', 'Índice de Busca').getByRole('radio').first().waitFor();
  await card.getByRole('button', { name: 'Ligar', exact: true }).click();
  await s.closed();
  await s.edge('loja.app', 'loja.busca').waitFor();

  // the background moves the drawing, and the body of a node links nothing
  const before = await s.node('loja.app').boundingBox(), stage = await page.locator('.center-here iframe[title="Diagrama"]').boundingBox();
  const free = await s.here().locator('body').evaluate(() => { const out = [], other = '.node,.edge,.f-chip,.b-title,.legend'; for (let y = innerHeight - 20; y > 0; y -= 25) for (let x = 20; x < innerWidth; x += 25) { const el = document.elementFromPoint(x, y); if (el?.closest('svg') && !el.closest(other)) out.push([x, y]); } return out; });
  // what floats over the page covers some of them
  const empty = await page.evaluate(([list, x, y]) => list.map(([a, b]) => ({ x: a, y: b })).find((p) => document.elementFromPoint(p.x + x, p.y + y)?.tagName === 'IFRAME'), [free, stage.x, stage.y]);
  await page.mouse.move(stage.x + empty.x, stage.y + empty.y); await page.mouse.down(); await page.mouse.move(stage.x + empty.x + 60, stage.y + empty.y - 30, { steps: 5 }); await page.mouse.up();
  const after = await s.node('loja.app').boundingBox();
  assert.ok(Math.abs(after.x - before.x - 60) < 3, `${before.x} → ${after.x}`);
  await s.pull(s.node('loja.app'), s.node('loja.busca'));
  assert.equal(await card.count(), 0);
  assert.ok(has(await s.apply(), 'loja.busca', 'serving', 'loja.app'));
  await s.clean();
});

test('arrastando da árvore: ao diagrama, a outra linha, e do nó à árvore', async (t) => {
  if (skip) return t.skip(skip);
  const s = await open(), { page, card } = s;
  await page.getByRole('button', { name: 'Árvore da arquitetura', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Filtrar a árvore' }).fill('a');
  const row = (id) => page.locator(`.at-row[data-link-id="${id}"]`);
  await row('loja.app').waitFor();
  const check = async (from, to) => { await s.linking(from, to).getByRole('radio').first().waitFor(); await card.getByRole('button', { name: 'Cancelar' }).click(); await s.closed(); };
  await s.pull(row('loja.app'), s.node('loja.busca')); await check('App Mobile', 'Índice de Busca');
  await row('loja.busca').scrollIntoViewIfNeeded();
  const other = page.locator('.at-row[data-link-id]:not([data-link-id="loja.app"]):not([data-change])').nth(1), name = await other.locator('.at-label').innerText();
  await row('loja.app').scrollIntoViewIfNeeded();
  await s.pull(row('loja.app'), other); await check('App Mobile', name);
  assert.equal(await page.locator('.at-row.sel').count(), 0, 'nenhuma linha foi selecionada');
  await s.node('loja.bff').click();
  await s.pull(await s.point('loja.bff', 3), row('loja.app')); await check('BFF', 'App Mobile');
  // a trembling click is a click
  const [x, y] = await s.at(row('loja.app'));
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 3, y + 2); await page.mouse.up();
  await page.locator('.at-row.sel[data-link-id="loja.app"]').waitFor();
  await untouched(page);
  await s.clean();
});

test('soltar no vazio, na origem ou fora da janela, e Esc no meio: nada muda', async (t) => {
  if (skip) return t.skip(skip);
  const s = await open(), { page, card, bar } = s;
  await s.node('loja.app').click();
  const from = await s.point('loja.app');
  const top = await page.locator('.diagram>.toolbar').first().boundingBox();
  for (const to of [[top.x + top.width / 2, top.y + 5], await s.at(s.node('loja.app'))]) {
    await s.pull(from, to);
    // the notice of the time before may still be there: the end is the line gone, once the diagram answers
    await page.locator('.link-thread').waitFor({ state: 'detached', timeout: 1000 });
    await page.getByText(MISS).waitFor();
    assert.equal(await card.count(), 0);
  }
  await s.pull(from, [1700, -50]);
  await page.waitForTimeout(350);
  await s.pull(from, s.node('loja.busca'), false);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.link-thread').count(), 0);
  await page.mouse.up();
  await page.waitForTimeout(350);
  assert.equal(await card.count(), 0);
  assert.equal(await s.here().locator('.picking,.pick-over').count(), 0);
  await bar('App Mobile').waitFor();
  await untouched(page);
  await s.clean();
});

test('arrastando em ArchiMate, no tema escuro, a 1000 px e ao toque', async (t) => {
  if (skip) return t.skip(skip);
  const s = await open({ view: 'Camada de Negócio', device: { viewport: { width: 1000, height: 800 }, colorScheme: 'dark', hasTouch: true } }), { page } = s;
  const from = 'bp-checkout';
  await s.node(from).waitFor();
  await page.mouse.move(...await s.at(s.node(from)));
  await page.mouse.wheel(0, -350); // at this width the nodes are too small for the points
  await s.node(from).tap();
  const point = await s.point(from, 0);
  const target = s.here().locator('.node[data-node]:not([data-node="bp-checkout"])');
  const seen = [];
  for (const el of await target.all()) { const b = await el.boundingBox(); if (b && b.x > 330 && b.x + b.width < 940 && b.y > 120 && b.y + b.height < 780) seen.push(el); }
  assert.ok(seen.length, 'há outro nó à vista');
  const id = await seen[0].getAttribute('data-node'), [x, y] = await s.at(point), [x2, y2] = await s.at(seen[0]);
  const cdp = await page.context().newCDPSession(page), touch = (type, ...at) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at.length ? [{ x: at[0], y: at[1] }] : [] });
  await touch('touchStart', x, y);
  for (let i = 1; i <= 6; i++) await touch('touchMove', x + (x2 - x) * i / 6, y + (y2 - y) * i / 6);
  await s.here().locator(`.node.pick-over[data-node="${id}"]`).waitFor();
  await touch('touchEnd');
  await page.getByRole('dialog', { name: /^Ligar .*Checkout a / }).getByRole('radio').first().waitFor();
  await untouched(page);
  await s.clean();
});

test('na base média, o destino acende em até 100 ms', async (t) => {
  if (skip) return t.skip(skip);
  const s = await open({ media: true }), { page } = s;
  await abrirPanorama(page, page.url());
  await s.node('bu-1').click();
  await s.node('sis-0').waitFor();
  await s.settled();
  const boxes = [];
  for (const el of await s.here().locator('.node').all()) { const b = await el.boundingBox(); if (b && b.x > 320 && b.x + b.width < 1200 && b.y > 130 && b.y + b.height < 860) boxes.push([await el.getAttribute('data-node'), b.x + b.width / 2, b.y + b.height / 2]); }
  assert.ok(boxes.length > 6, `${boxes.length} nós à vista`);
  const [first, ...rest] = boxes;
  const search = page.getByRole('searchbox', { name: 'Filtrar a árvore' });
  if (!(await search.isVisible())) await page.getByRole('button', { name: 'Árvore da arquitetura', exact: true }).click();
  await search.fill('Faturamento');
  const row = page.locator('.at-row[data-link-id]').first();
  await row.waitFor();
  const own = await row.getAttribute('data-link-id');
  await s.pull(row, first.slice(1), false);
  const times = [];
  for (const [id, x, y] of rest.filter(([n]) => n !== own).slice(0, 6)) {
    const lit = s.here().locator(`.node.pick-over[data-node="${id}"]`).waitFor({ state: 'attached' }), t0 = performance.now();
    await page.mouse.move(x, y);
    await lit;
    times.push(performance.now() - t0);
  }
  await page.keyboard.press('Escape');
  await page.mouse.up();
  times.sort((a, b) => a - b);
  t.diagnostic(`acende em ${times.map((n) => Math.round(n)).join(', ')} ms`);
  assert.ok(times[times.length >> 1] <= 100, `mediana de ${times[times.length >> 1]} ms`);
  await s.clean();
});

test('tocar em Ligar ou num ponto, por cima de outro nó: só abre a escolha, e não clica no que está embaixo', async (t) => {
  if (skip) return t.skip(skip);
  const s = await open({ device: { hasTouch: true } }), { page, card, bar } = s;
  const strip = page.locator('.link-strip');
  const chosen = async () => { await s.here().locator('.node').first().waitFor(); await s.node('loja.app').tap(); await bar('App Mobile').waitFor(); return s.point('loja.app', 0); };
  const chose = async () => {
    await strip.waitFor();
    await page.waitForTimeout(400); // the click of a finger comes after the finger is gone
    assert.ok(await strip.isVisible());
    assert.equal(await card.count(), 0, 'nenhum destino foi escolhido');
    await strip.getByRole('button', { name: 'Cancelar' }).tap();
    await strip.waitFor({ state: 'hidden' });
    await page.getByRole('heading', { name: 'App Mobile' }).waitFor(); // still the one chosen
  };
  await chosen();
  const button = bar('App Mobile').getByRole('button', { name: 'Ligar' });
  const [x, y] = await s.at(button), web = await s.node('loja.web').boundingBox();
  assert.ok(x > web.x && x < web.x + web.width && y > web.y && y < web.y + web.height, 'o botão está por cima de outro nó');
  await button.tap();
  await chose();
  await (await chosen()).tap();
  await chose();
  await untouched(page);
  await s.clean();
});
