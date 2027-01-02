// O remoto de uma base em gbrain git cai e volta, no Chromium real: a faixa, o rascunho, Aplicar que espera e a volta sozinha.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initBase, openStore, resolveBase } from '../../../scripts/lib/index.ts';
import { diffRaw } from '../../../scripts/lib/store/ops.ts';
import { createBaseRegistry } from '../server/bases.ts';
import { startServer, DIST_DIR } from '../server/index.ts';

Object.assign(process.env, { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', LC_ALL: 'C' });
const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
let browser, skip, srv, registry;

before(async () => {
  try {
    const { chromium } = await import('playwright-core');
    browser = await chromium.launch();
  } catch (e) {
    skip = `Chromium indisponível (${String(e.message).split('\n')[0]}); rode "npx playwright install chromium"`;
    console.warn(`e2e pulado: ${skip}`);
  }
});
after(async () => { await browser?.close(); await srv?.close(registry.close()); });

/** A base com três sistemas num gbrain, sobre um remoto que o teste tira do lugar. */
async function gbrain() {
  const top = mkdtempSync(join(tmpdir(), 'archlens-e2e-lost-'));
  const remote = join(top, 'remoto.git'), dir = join(top, 'base'), clone = join(top, 'clone');
  git(top, 'init', '-q', '--bare', '-b', 'main', remote);
  git(top, 'clone', '-q', remote, clone);
  git(clone, 'config', 'user.name', 'ana');
  git(clone, 'config', 'user.email', 'ana@example.com');
  initBase(dir, { name: 'Empresa', store: { kind: 'gbrain', mode: 'git', repo: '../clone', branch: 'main' } });
  const s = openStore(resolveBase(dir));
  const system = (id, name) => ({ id, type: 'application-component', name, c4: { kind: 'softwareSystem' } });
  const raw = {
    archlens: '2.0', name: 'Empresa',
    model: { elements: [system('vendas', 'Vendas'), system('estoque', 'Estoque'), system('frete', 'Frete')], relationships: [{ from: 'vendas', to: 'estoque', type: 'flow', label: 'pedidos' }, { from: 'estoque', to: 'frete', type: 'flow', label: 'entregas' }] },
    views: [{ key: 'mapa', title: 'Mapa', notation: 'c4', level: 'landscape' }],
  };
  await s.apply([...diffRaw(await s.read(), { raw, notes: {} }), { op: 'putDoc', id: 'estoque', text: 'O que o estoque guarda.' }], { baseVersion: await s.version() });
  return { dir, remote, away: () => renameSync(remote, `${remote}.fora`), back: () => renameSync(`${remote}.fora`, remote) };
}

test('o remoto cai e volta: faixa, rascunho, Aplicar que espera e volta sozinha', async (t) => {
  if (skip) return t.skip(skip);
  const base = await gbrain();
  const config = { port: 0, host: '127.0.0.1', bases: [{ id: 'empresa', path: base.dir }], plan: { maxRounds: 8, timeoutMs: 30000, maxTokens: 100000 } };
  registry = createBaseRegistry(config, { remoteCheckMs: 0, retryMs: 300, retryMaxMs: 300 });
  srv = await startServer({ config, registry, staticDir: DIST_DIR });
  await srv.ready;
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  page.setDefaultTimeout(20000);
  const broken = [];
  page.on('pageerror', (e) => broken.push(String(e)));
  await page.goto(srv.url);
  await page.getByRole('tab', { name: 'Visões' }).or(page.getByRole('button', { name: 'Visões', exact: true })).first().click();
  await page.getByRole('button', { name: /^Mapa/ }).first().click();
  const diagram = () => page.frameLocator('.center-here iframe[title="Diagrama"]');
  const node = (id) => diagram().locator(`.node[data-node="${id}"]`).first();
  const settled = () => page.locator('[data-testid="center-body"]:not([aria-busy])').waitFor();
  const card = page.getByRole('dialog');
  const rename = async (id, from, to) => {
    await node(id).focus();
    await page.keyboard.press('Enter');
    await page.getByRole('toolbar', { name: `Editar ${from}`, exact: true }).waitFor();
    await page.keyboard.press('F2');
    await card.getByLabel('Nome').fill(to);
    await page.keyboard.press('Enter');
    await card.waitFor({ state: 'detached' });
    await settled();
    await page.getByRole('toolbar', { name: `Editar ${to}`, exact: true }).waitFor();
  };
  await node('vendas').waitFor();
  await rename('vendas', 'Vendas', 'Vendas Online');
  const head = git(base.remote, 'rev-parse', 'main');
  const banner = page.getByTestId('lost-notice');
  assert.equal(await banner.count(), 0);

  base.away();
  // o primeiro clique dispara a conferência, e o seguinte fica sabendo
  const pick = async (id) => { await node(id).focus(); await Promise.all([page.waitForResponse((r) => r.url().includes('/plan/element')), page.keyboard.press('Enter')]); };
  await pick('estoque');
  await pick('frete');
  await pick('estoque');
  await banner.waitFor();
  const hour = /desde (\d{2}:\d{2})\. Você vê a última leitura; aplicar volta quando o contato voltar\. Seu rascunho está guardado\.$/.exec(await banner.textContent())?.[1];
  assert.ok(hour, await banner.textContent());
  for (const [width, height] of [[1280, 800], [390, 780]]) {
    await page.setViewportSize({ width, height });
    const [b, d] = await Promise.all([banner.boundingBox(), page.locator('.center-here .diagram').boundingBox()]);
    assert.ok(b.y + b.height <= d.y + 0.5, `${width}: a faixa cobre o diagrama (${JSON.stringify([b, d])})`);
    assert.ok(b.x >= 0 && b.x + b.width <= width, `${width}: a faixa passa da tela`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${width}: rolagem lateral`);
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/lost-${width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  const floating = await page.locator('.side.right.floating').boundingBox();
  const b = await banner.boundingBox();
  if (floating) assert.ok(floating.y >= b.y + b.height, 'o cartão solto cobre a faixa');

  // a documentação e uma edição nova continuam
  await page.getByText('O que o estoque guarda.').first().waitFor();
  await rename('frete', 'Frete', 'Entregas');
  await page.getByRole('navigation', { name: 'Painel direito' }).getByRole('button', { name: /Mudanças/ }).click();
  const apply = page.getByRole('button', { name: 'Aplicar', exact: true });
  await apply.waitFor();
  assert.equal(await apply.isDisabled(), true);
  assert.equal(await apply.getAttribute('title'), `Sem contato com a base desde ${hour}; aplicar volta quando o contato voltar`);

  base.back();
  await banner.waitFor({ state: 'detached' });
  await apply.click();
  await card.getByRole('button', { name: 'Confirmar e aplicar' }).click();
  await card.getByRole('button', { name: 'Fechar' }).click();
  assert.notEqual(git(base.remote, 'rev-parse', 'main'), head);
  const names = (await openStore(resolveBase(base.dir)).read()).raw.model.elements.map((e) => e.name).sort();
  assert.deepEqual(names, ['Entregas', 'Estoque', 'Vendas Online']);
  assert.deepEqual(broken, []);
});
