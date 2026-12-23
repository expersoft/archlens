// O HTML que `render`/`build` geram, aberto direto do disco (file://), com a CSP do documento ligada:
// todas as funções continuam e nada é barrado pela política. Rode com `npm run test:e2e`.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
let browser, skip, file;

before(async () => {
  try {
    const { chromium } = await import('playwright-core');
    browser = await chromium.launch();
  } catch (e) {
    skip = `Chromium indisponível (${String(e.message).split('\n')[0]}); rode "npx playwright install chromium"`;
    console.warn(`e2e pulado: ${skip}`);
    return;
  }
  file = join(mkdtempSync(join(tmpdir(), 'archlens-e2e-file-')), 'tele.html');
  execFileSync(process.execPath, [resolve(ROOT, 'scripts/archlens.mjs'), 'render', resolve(ROOT, 'examples/telemedicina/architecture'), '--out', file], { encoding: 'utf8', stdio: 'pipe' });
});
after(async () => { await browser?.close(); });

test('HTML autônomo em file://: todas as funções com a CSP ligada', async (t) => {
  if (skip) return t.skip(skip);
  const ctx = await browser.newContext({ acceptDownloads: true, colorScheme: 'light', viewport: { width: 1600, height: 900 } });
  t.after(() => ctx.close());
  await ctx.addInitScript(() => {
    window.__csp = [];
    addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const theme = () => p.evaluate(() => document.documentElement.dataset.theme);
  const open = async () => { await p.goto(pathToFileURL(file).href); await p.locator('.node').first().waitFor(); };

  await t.test('a política está no documento', async () => {
    await open();
    assert.match(await p.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content'), /^default-src 'none'; script-src 'sha256-/);
  });

  await t.test('tema: T troca, fica gravado e volta ao recarregar', async () => {
    assert.equal(await theme(), 'light');
    await p.keyboard.press('t');
    assert.equal(await theme(), 'dark');
    assert.equal(await p.evaluate(() => localStorage.getItem('archlens-theme')), 'dark');
    await open();
    assert.equal(await theme(), 'dark');
  });

  await t.test('clique num nó abre a gaveta; passar o mouse mostra o cartão', async () => {
    await p.locator('.node').first().hover();
    await p.locator('.hovercard').waitFor();
    await p.locator('.node').first().click();
    assert.notEqual((await p.locator('.drawer-body h2').first().textContent()).trim(), '');
    await p.keyboard.press('Escape');
  });

  await t.test('exportar SVG e PNG', async () => {
    const [svg] = await Promise.all([p.waitForEvent('download'), p.evaluate(() => document.querySelector('[data-act=svg]').click())]);
    assert.match(readFileSync(await svg.path(), 'utf8'), /^<svg[\s\S]*<\/svg>$/);
    const [png] = await Promise.all([p.waitForEvent('download'), p.evaluate(() => document.querySelector('[data-act=png]').click())]);
    const bytes = readFileSync(await png.path());
    assert.deepEqual([...bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    assert.ok(bytes.length > 5000, `PNG com ${bytes.length} bytes`);
  });

  await t.test('trocar de visão, legenda, rótulos, fluxo, matriz, ajuda e glossário', async () => {
    const views = await p.locator('#viewSelect option').count();
    assert.ok(views > 1);
    await p.keyboard.press('ArrowRight');
    await p.waitForFunction(() => window.archlens.current === 1);
    for (const k of ['l', 'r', 'a', 'm', '?', 'g', '0']) await p.keyboard.press(k);
    await p.keyboard.press('Escape');
    await p.keyboard.press('ArrowLeft');
    await p.waitForFunction(() => window.archlens.current === 0);
  });

  await t.test('P entra e sai do modo apresentação', async () => {
    await p.keyboard.press('p');
    await p.locator('body.presenting').waitFor({ state: 'attached' });
    await p.keyboard.press('p');
    await p.locator('body:not(.presenting)').waitFor({ state: 'attached' });
  });

  await t.test('nenhum erro e nenhuma violação da política', async () => {
    assert.deepEqual(await p.evaluate(() => window.__csp), []);
    assert.deepEqual(errors, []);
  });

  await t.test('a política barra um script injetado e qualquer saída para a rede', async () => {
    const got = await p.evaluate(async () => {
      const s = document.createElement('script');
      s.textContent = 'window.__injetado = 1';
      document.body.appendChild(s);
      let rede = 'passou';
      try { await fetch('https://example.com/'); } catch { rede = 'barrada'; }
      await new Promise((ok) => setTimeout(ok, 200)); // o evento de violação chega numa tarefa à parte
      return { injetado: window.__injetado ?? null, rede, csp: window.__csp };
    });
    assert.equal(got.injetado, null);
    assert.equal(got.rede, 'barrada');
    assert.ok(got.csp.some((v) => v.startsWith('script-src')), JSON.stringify(got.csp));
    assert.ok(got.csp.some((v) => v.startsWith('connect-src') || v.startsWith('default-src')), JSON.stringify(got.csp));
  });
});

test('mapa resumido: clicar numa caixa destaca só as ligações diretas, e a matriz diz a âncora', async (t) => {
  if (skip) return t.skip(skip);
  const lib = (f) => import(pathToFileURL(resolve(ROOT, 'scripts/lib', f)).href);
  const [{ normalizeModel }, { resolveView }, { layoutView }, { renderHtml }, { summarizeView }] =
    await Promise.all(['model.mjs', 'query.mjs', 'layout.mjs', 'render.mjs', 'view-summary.mjs'].map(lib));
  // quatro unidades em cadeia: a — b — c — d
  const ids = ['a', 'b', 'c', 'd'];
  const model = normalizeModel({
    archlens: '2.0', name: 'Cadeia', model: {
      elements: ids.flatMap((u) => [
        { id: `u-${u}`, type: 'grouping', name: u.toUpperCase() },
        { id: u, type: 'application-component', name: `Sistema ${u}`, group: `u-${u}`, c4: { kind: 'softwareSystem' } },
      ]),
      relationships: ids.slice(1).map((u, i) => ({ id: `r${i}`, from: u, to: ids[i], type: 'serving' })),
    },
  });
  const spec = { key: 'm', notation: 'archimate', viewpoint: 'impact', anchor: 'b' };
  const { view } = summarizeView(model, resolveView(model, spec), spec);
  const out = join(mkdtempSync(join(tmpdir(), 'archlens-e2e-mapa-')), 'mapa.html');
  writeFileSync(out, renderHtml({ title: 'Mapa', views: [await layoutView(view)] }));

  const p = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1600, height: 900 } });
  t.after(() => p.close());
  const errors = [];
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await p.goto(pathToFileURL(out).href);
  assert.match(await p.locator('.summary-note').textContent(), /^Mapa resumido: a visão completa tem 4 caixas/);
  await p.locator('.node[data-node="u-b"]').click();
  assert.deepEqual((await p.locator('.node.lit').evaluateAll((ns) => ns.map((n) => n.dataset.node))).sort(), ['u-a', 'u-b', 'u-c']);
  assert.equal(await p.locator('.edge.down').count(), 2);
  assert.equal(await p.locator('.edge.up').count(), 0);
  const drawer = await p.locator('.drawer-body').textContent();
  assert.match(drawer, /ligações diretas/);
  assert.doesNotMatch(drawer, /\busa\b|downstream|upstream/);
  await p.keyboard.press('m');
  assert.match(await p.locator('.sheet-body').textContent(), /Âncora: Sistema b\./);
  // o glossário explica relações ArchiMate, que o mapa não tem: G não abre nada e a ajuda traz só os atalhos
  await p.keyboard.press('g');
  assert.equal(await p.locator('.help').isVisible(), false);
  await p.keyboard.press('?');
  assert.equal(await p.locator('.help').isVisible(), true);
  assert.equal(await p.locator('#glossary').isVisible(), false);
  assert.deepEqual(errors, []);
});

test('página com visão que falhou: o aviso fixo lista nome e motivo, e as outras visões abrem', async (t) => {
  if (skip) return t.skip(skip);
  const { renderViews } = await import(pathToFileURL(resolve(ROOT, 'scripts/lib/build.mjs')).href);
  const raw = { archlens: '2.0', name: 'Falha', model: {
    elements: ['a', 'b'].map((id) => ({ id, type: 'application-component', name: `Sistema ${id}`, c4: { kind: 'softwareSystem' } })),
    relationships: [{ id: 'r', from: 'b', to: 'a', type: 'serving' }],
  } };
  const { html } = await renderViews(raw, [
    { key: 'ok', title: 'Boa', notation: 'c4', level: 'landscape' },
    { key: 'ruim', title: 'Ruim <img src=x>', notation: 'c4', level: 'context', scope: 'sumiu' },
  ]);
  const out = join(mkdtempSync(join(tmpdir(), 'archlens-e2e-falha-')), 'falha.html');
  writeFileSync(out, html);
  const p = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1600, height: 900 } });
  t.after(() => p.close());
  const errors = [];
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await p.goto(pathToFileURL(out).href);
  const notice = p.locator('.failed-views');
  assert.equal(await notice.isVisible(), true);
  assert.match(await notice.textContent(), /1 visão ficou fora desta página.*Ruim <img src=x>: .*sumiu/s);
  assert.equal(await notice.locator('img').count(), 0);
  assert.equal(await p.locator('.node[data-node="a"]').isVisible(), true);
  await p.keyboard.press('g');
  assert.equal(await p.locator('#glossary').isVisible(), true);
  await p.keyboard.press('Escape');
  await p.keyboard.press('p');
  await p.waitForSelector('body.presenting');
  assert.equal(await notice.isVisible(), false, 'o aviso não aparece na apresentação');
  assert.deepEqual(errors, []);
});
