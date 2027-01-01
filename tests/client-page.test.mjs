// The script of the diagram at work: a real page of renderHtml, open in jsdom. What depends on the size of things on the screen, or on
// the pointer dragging, is in the browser tests (apps/gui/e2e).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { normalizeModel } from '../scripts/lib/model.ts';
import { resolveView } from '../scripts/lib/query.ts';
import { layoutView } from '../scripts/lib/layout.ts';
import { renderHtml } from '../scripts/lib/render.ts';
import { summarizeView } from '../scripts/lib/view-summary.ts';
import { asBase } from './helpers.mjs';
import { openPage } from './page.mjs';

const system = (id, extra) => ({ id, type: 'application-component', name: `Sistema ${id}`, c4: { kind: 'softwareSystem' }, ...extra });
const rel = (type, from, to) => ({ id: `${from}-${to}`, from, to, type });
/** `from` uses `to`: in the base, the one that is used serves the other. */
const uses = (from, to) => ({ id: `${from}-${to}`, from: to, to: from, type: 'serving' });
const model = (elements, relationships) => normalizeModel({ archlens: '2.0', name: 'Mini', model: { elements, relationships }, views: [] });
const LANDSCAPE = { key: 'p', title: 'Panorama', notation: 'c4', level: 'landscape' };
const LAYERED = { key: 'c', title: 'Camadas', notation: 'archimate', viewpoint: 'layered' };

/** The page of the views of `m`, open, and closed when the test ends. */
async function page(t, m, specs, { html, embed = false, docs, ...opts } = {}) {
  const views = [];
  for (const s of specs) views.push(await layoutView(resolveView(m, s)));
  const text = renderHtml({ title: 'Mini', views, embed, docs });
  const p = openPage(html ? html(text) : text, opts);
  t.after(p.close);
  assert.deepEqual(p.errors, []);
  const svg = () => p.document.querySelectorAll('.view')[p.archlens.current].querySelector('svg');
  const withClass = cls => [...svg().querySelectorAll(`.${cls}`)].map(e => e.dataset.node ?? `${e.dataset.from}>${e.dataset.to}`).sort();
  const key = (k, init = {}) => p.document.body.dispatchEvent(new p.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }));
  const click = el => el.dispatchEvent(new p.window.MouseEvent('click', { bubbles: true }));
  const node = id => [...svg().querySelectorAll('.node')].find(n => n.dataset.node === id);
  return { ...p, svg, withClass, key, click, node, $: s => p.document.querySelector(s) };
}
const shop = () => normalizeModel(asBase(JSON.parse(readFileSync(new URL('./fixtures/shop.json', import.meta.url), 'utf8'))));
const chain = () => model(['a', 'b', 'c', 'd'].map(id => system(id)), [uses('a', 'b'), uses('b', 'c')]);

test('rastreio em C4: o que o nó usa fica down, quem o usa fica up, e o que é alheio não acende', async t => {
  const p = await page(t, chain(), [LANDSCAPE]);
  p.archlens.trace('b');
  assert.deepEqual([p.withClass('lit'), p.withClass('sel'), p.withClass('down'), p.withClass('up')], [['a', 'b', 'c'], ['b'], ['b>c'], ['a>b']]);
  assert.ok(p.svg().classList.contains('dimming'));
  assert.match(p.svg().querySelector('.edge.down .line').getAttribute('marker-end') ?? '', /-down\)$/, 'a ponta segue a cor');
  p.key('Escape');
  assert.deepEqual([p.withClass('lit'), p.withClass('down'), p.svg().classList.contains('dimming')], [[], [], false]);
});

test('rastreio em ArchiMate: down leva a quem sustenta, na direção de cada tipo de relação', async t => {
  const comp = (id, type = 'application-component') => ({ id, type, name: id });
  const m = model([comp('meio'), comp('serve'), comp('parte'), comp('grupo'), comp('dado', 'data-object'), comp('todo'), comp('processo', 'business-process')], [
    rel('serving', 'serve', 'meio'), rel('serving', 'meio', 'processo'),
    rel('composition', 'meio', 'parte'), rel('composition', 'todo', 'meio'), rel('aggregation', 'meio', 'grupo'), rel('access', 'meio', 'dado'),
  ]);
  const p = await page(t, m, [{ ...LAYERED, nesting: 'edges' }]);
  p.archlens.trace('meio');
  assert.deepEqual(p.withClass('down'), ['meio>dado', 'meio>grupo', 'meio>parte', 'serve>meio']);
  assert.deepEqual(p.withClass('up'), ['meio>processo', 'todo>meio']);
});

test('rastreio com ciclo termina', async t => {
  const p = await page(t, model([system('a'), system('b')], [uses('a', 'b'), uses('b', 'a')]), [LANDSCAPE]);
  p.archlens.trace('a');
  assert.deepEqual(p.withClass('lit'), ['a', 'b']);
});

test('rastreio no mapa resumido: só as linhas diretas, sem direção', async t => {
  const unit = id => ({ id, type: 'grouping', name: id });
  const m = model([unit('u1'), unit('u2'), unit('u3'), system('a', { group: 'u1' }), system('b', { group: 'u2' }), system('c', { group: 'u3' })], [uses('a', 'b'), uses('b', 'c')]);
  const { view } = summarizeView(m, resolveView(m, LANDSCAPE), LANDSCAPE);
  const p = openPage(renderHtml({ title: 'Mapa', views: [await layoutView(view)] }));
  t.after(p.close);
  const { nodes, edges } = p.archlens.data.views[0];
  const [first] = Object.keys(nodes).filter(id => nodes[id].name === 'u1');
  p.archlens.trace(first);
  const lit = [...p.document.querySelectorAll('.node.lit')].map(n => nodes[n.dataset.node].name).sort();
  assert.deepEqual(lit, ['u1', 'u2'], 'u3 só se liga a u2');
  assert.equal(edges.length, 2);
  assert.deepEqual([p.document.querySelectorAll('.edge.down').length, p.document.querySelectorAll('.edge.up').length], [1, 0]);
  assert.equal(p.document.querySelector('#glossary').hidden, true);
  assert.equal(p.document.querySelectorAll('.far').length, 0, 'o mapa só tem ligações diretas: não há meia força');
});

test('lente: vizinhos cheios, resto da cadeia em meia força', async t => {
  const p = await page(t, model(['a', 'b', 'c', 'd', 'e'].map(id => system(id)), [uses('a', 'b'), uses('b', 'c'), uses('c', 'd')]), [LANDSCAPE]);
  p.archlens.trace('a');
  assert.deepEqual([p.withClass('lit'), p.withClass('far')], [['a', 'b', 'c', 'd'], ['b>c', 'c', 'c>d', 'd']]);
  p.archlens.trace('c');
  assert.deepEqual(p.withClass('far'), ['a', 'a>b'], 'a seleção anterior não deixa resto');
});

test('lente: a linha entre dois vizinhos é da cadeia', async t => {
  const p = await page(t, model(['a', 'b', 'c'].map(id => system(id)), [uses('a', 'b'), uses('a', 'c'), uses('b', 'c')]), [LANDSCAPE]);
  p.archlens.trace('a');
  assert.deepEqual(p.withClass('far'), ['b>c']);
});

test('lente: limpar devolve o desenho ao estado inicial', async t => {
  const p = await page(t, chain(), [LANDSCAPE]);
  const before = p.svg().outerHTML;
  p.archlens.trace('a');
  assert.notEqual(p.svg().outerHTML, before);
  p.key('Escape');
  assert.equal(p.svg().outerHTML, before);
});

test('lente: Animar logo depois de selecionar não deixa meia força', async t => {
  const p = await page(t, chain(), [LANDSCAPE]);
  p.archlens.trace('a');
  p.archlens.play();
  assert.deepEqual([p.withClass('far'), p.withClass('sel')], [[], []]);
  p.archlens.stop();
});

test('lente: numa caixa aninhada, os filhos diretos e a caixa em volta são vizinhos, e a cadeia não segue por eles', async t => {
  const comp = id => ({ id, type: 'application-component', name: id });
  const m = model(['pai', 'filho', 'neto', 'usa', 'outro'].map(comp), [rel('composition', 'pai', 'filho'), rel('composition', 'filho', 'neto'), rel('serving', 'neto', 'usa')]);
  const p = await page(t, m, [{ ...LAYERED, nesting: 'nested' }]);
  p.archlens.trace('pai');
  assert.deepEqual([p.withClass('lit'), p.withClass('far')], [['filho', 'pai'], []]);
  p.archlens.trace('filho');
  assert.deepEqual([p.withClass('lit'), p.withClass('far')], [['filho', 'neto', 'pai'], []]);
  p.archlens.trace('neto');
  assert.deepEqual([p.withClass('lit'), p.withClass('far')], [['filho', 'neto', 'usa'], []]);
});

test('aviso de texto pequeno: fala com quem lê, sem opção da spec', async t => {
  const p = await page(t, chain(), [LANDSCAPE]);
  p.archlens.fit(); // nothing has a size in jsdom, so the text is too small
  assert.equal(p.$('.legibility').textContent, 'O texto está com cerca de 0,0 px nesta tela; o confortável é 14 px. Use a roda do mouse para aproximar, ou selecione um elemento e tecle F.');
});

const rings = (p, kind) => [...p.svg().querySelectorAll(`.ring.${kind}`)].map(r => r.dataset.of);

test('anel: o âmbar acompanha a seleção, um por vez, e some ao limpar e ao trocar de visão', async t => {
  const p = await page(t, chain(), [LANDSCAPE, LAYERED]);
  assert.deepEqual(rings(p, 'lens'), []);
  p.archlens.trace('a');
  p.archlens.trace('b');
  assert.deepEqual(rings(p, 'lens'), ['b']);
  p.archlens.show(1);
  assert.equal(p.document.querySelectorAll('.ring').length, 0);
});

test('anel: segue cada parte da forma, por trás dela, e aponta para a própria máscara', async t => {
  const person = { id: 'x"y', type: 'business-actor', name: 'Pessoa', c4: { kind: 'person' } };
  const p = await page(t, model([person, system('a')], [uses('x"y', 'a')]), [LANDSCAPE]);
  p.archlens.trace('x"y');
  const ring = p.svg().querySelector('.ring.lens'), mask = ring.querySelector('mask');
  assert.equal(ring.nextElementSibling, p.svg().querySelector('g.edges'), 'por baixo das linhas: não cobre as pontas das setas que chegam');
  assert.deepEqual([ring.querySelectorAll('.ring-line').length, ring.querySelectorAll('.ring-halo').length], [2, 2], 'cabeça e corpo');
  assert.equal(ring.querySelector('[mask]').getAttribute('mask'), `url(#${mask.id})`);
  assert.match(mask.id, /^[\w-]+$/);
  assert.equal(ring.querySelectorAll('.shape').length, 0, 'as cópias não herdam a cor da camada');
});

test('anel: o da caixa aninhada já fica sob as linhas, atrás da forma; o de um elemento obsoleto é mais fraco', async t => {
  const comp = (id, more) => ({ id, type: 'application-component', name: id, ...more });
  const m = model([comp('pai'), comp('filho', { status: 'deprecated' })], [rel('composition', 'pai', 'filho')]);
  const p = await page(t, m, [{ ...LAYERED, nesting: 'nested' }]);
  p.archlens.trace('pai');
  const ring = () => p.svg().querySelector('.ring.lens');
  assert.equal(ring(), p.svg().querySelector('.node[data-node="pai"]').firstElementChild);
  p.archlens.trace('filho');
  assert.ok(ring().classList.contains('weak'));
});

test('anel: a âncora tem o neutro desde o início, que dá lugar ao âmbar quando ela é a selecionada', async t => {
  const impact = { key: 'i', title: 'Impacto', notation: 'archimate', viewpoint: 'impact', anchor: 'b' };
  const p = await page(t, chain(), [impact, { ...impact, key: 'j' }]);
  assert.deepEqual([rings(p, 'anchor'), rings(p, 'lens')], [['b'], []]);
  assert.equal(p.svg().querySelectorAll('.ring-halo').length, 0);
  const ids = [...p.document.querySelectorAll('.ring mask')].map(m => m.id);
  assert.deepEqual([ids.length, new Set(ids).size], [2, 2], 'uma máscara por visão');
  const before = p.svg().outerHTML;
  p.archlens.trace('b');
  assert.deepEqual([rings(p, 'anchor'), rings(p, 'lens')], [['b'], ['b']]);
  assert.match(p.document.querySelector('style').textContent, /\.previewing \.node:not\(\.pv\) \.ring\{opacity:\.4\}/, 'na prévia, o anel esmaece com a forma');
  assert.match(p.document.querySelector('style').textContent, /\.node\.sel \.ring\.anchor\{display:none\}/);
  p.key('Escape');
  assert.equal(p.svg().outerHTML, before);
});

test('trocar de visão: a seção, o endereço e o destaque', async t => {
  const p = await page(t, chain(), [LANDSCAPE, LAYERED]);
  p.archlens.trace('b');
  p.archlens.show(1);
  assert.deepEqual([...p.document.querySelectorAll('.view')].map(s => s.hidden), [true, false]);
  assert.deepEqual([p.window.location.hash, p.archlens.current, p.$('#viewSelect').value], ['#c', 1, 'c']);
  assert.equal(p.document.querySelectorAll('.lit').length, 0);
  p.key('ArrowLeft');
  assert.equal(p.archlens.current, 0);
  p.key('ArrowRight');
  assert.equal(p.archlens.current, 1);
  p.key('ArrowRight');
  assert.equal(p.archlens.current, 1, 'a última não passa adiante');
  p.archlens.show(-1); p.archlens.show(99);
  assert.equal(p.archlens.current, 1);
  p.$('#viewSelect').value = 'p';
  p.$('#viewSelect').dispatchEvent(new p.window.Event('change'));
  assert.equal(p.archlens.current, 0);
});

test('o endereço escolhe a visão: na abertura, quando muda, e desconhecido abre a primeira', async t => {
  assert.equal((await page(t, chain(), [LANDSCAPE, LAYERED], { hash: '#c' })).archlens.current, 1);
  const p = await page(t, chain(), [LANDSCAPE, { ...LAYERED, key: 'ação 1' }], { hash: '#nada' });
  assert.equal(p.archlens.current, 0);
  p.window.location.hash = `#${encodeURIComponent('ação 1')}`;
  p.window.dispatchEvent(new p.window.HashChangeEvent('hashchange'));
  assert.equal(p.archlens.current, 1);
});

const legend = p => !p.document.querySelector('.view:not([hidden]) .legend').hidden;
const act = (a, type = 'act') => ({ source: 'archlens-host', type, act: a });

test('ponte: só a janela que embute a página manda nela', async t => {
  const p = await page(t, chain(), [LANDSCAPE], { embed: true });
  assert.deepEqual(p.posts, [{ source: 'archlens', type: 'ready' }]);
  p.host(act('legend'), null);
  assert.equal(legend(p), false);
  const other = p.document.body.appendChild(p.document.createElement('iframe'));
  p.host(act('legend'), other.contentWindow);
  assert.equal(legend(p), false);
  p.host(act('legend'));
  assert.equal(legend(p), true);
  assert.deepEqual(p.posts.at(-1), { source: 'archlens', type: 'state', flowing: false, labels: false, legend: true, matrix: false });
});

test('ponte: mensagem desconhecida não faz nada', async t => {
  const p = await page(t, chain(), [LANDSCAPE], { embed: true });
  const before = p.document.documentElement.outerHTML;
  for (const m of [act('export'), act('help'), act('constructor'), act('__proto__'), act(undefined), act('legend', 'x'), { ...act('legend'), source: 'outro' }, null, 'legend', 7]) p.host(m);
  assert.equal(p.document.documentElement.outerHTML, before);
  assert.equal(p.posts.length, 1);
  assert.deepEqual(p.errors, []);
});

test('ponte: select destaca, com focus centra, e id que a visão não tem limpa', async t => {
  const p = await page(t, chain(), [LANDSCAPE], { embed: true });
  const box = p.svg().getAttribute('viewBox');
  p.host({ source: 'archlens-host', type: 'select', id: 'b' });
  assert.deepEqual([p.withClass('sel'), p.svg().getAttribute('viewBox')], [['b'], box]);
  assert.deepEqual(p.posts.at(-1), { source: 'archlens', type: 'select', id: 'b' });
  p.svg().getBoundingClientRect = () => ({ width: 800, height: 600 });
  p.host({ source: 'archlens-host', type: 'select', id: 'd', focus: true });
  assert.notEqual(p.svg().getAttribute('viewBox'), box);
  p.host({ source: 'archlens-host', type: 'select', id: 'nada' });
  assert.deepEqual(p.withClass('sel'), []);
  assert.deepEqual(p.posts.at(-1), { source: 'archlens', type: 'select', id: null });
});

test('ponte: tema claro ou escuro, e mais nenhum', async t => {
  const p = await page(t, chain(), [LANDSCAPE], { embed: true });
  const { dataset } = p.document.documentElement;
  for (const [sent, got] of [['dark', 'dark'], ['azul', 'dark'], ['light', 'light']]) {
    p.host({ source: 'archlens-host', type: 'theme', theme: sent });
    assert.equal(dataset.theme, got);
  }
});

test('embutida: duplo clique e botão direito avisam a GUI; só os atalhos dela saem', async t => {
  const p = await page(t, chain(), [LANDSCAPE, { key: 'x', title: 'X', notation: 'c4', level: 'context', scope: 'b' }], { embed: true });
  p.node('b').dispatchEvent(new p.window.MouseEvent('dblclick', { bubbles: true }));
  assert.deepEqual(p.posts.at(-1), { source: 'archlens', type: 'expand', id: 'b' });
  p.node('b').dispatchEvent(new p.window.MouseEvent('contextmenu', { bubbles: true, clientX: 3, clientY: 4 }));
  assert.deepEqual(p.posts.at(-1), { source: 'archlens', type: 'context', id: 'b', x: 3, y: 4 });
  const keys = () => p.posts.filter(m => m.type === 'key').map(m => m.code || m.key);
  p.key('k', { code: 'KeyK', ctrlKey: true }); p.key('b', { code: 'KeyB', metaKey: true }); p.key('j', { code: 'KeyJ', ctrlKey: true }); p.key('k', { code: 'KeyK' }); p.key('Escape');
  assert.deepEqual(keys(), ['KeyK', 'KeyB', 'Escape']);
});

test('fora da GUI a página não envia mensagem nenhuma nem escuta', async t => {
  const p = await page(t, chain(), [LANDSCAPE, LAYERED]);
  p.archlens.trace('b'); p.key('t'); p.key('l'); p.key('Escape'); p.key('k', { code: 'KeyK', ctrlKey: true });
  p.node('b').dispatchEvent(new p.window.MouseEvent('dblclick', { bubbles: true }));
  const shown = legend(p);
  p.host(act('legend'));
  assert.equal(legend(p), shown);
  assert.deepEqual(p.posts, []);
});

test('teclas: matriz, tema, setas, rótulos e animação', async t => {
  const m = shop();
  const p = await page(t, m, [{ key: 'i', title: 'Impacto', notation: 'archimate', viewpoint: 'impact', anchor: 'loja.api' }]);
  p.key('m');
  assert.equal(p.$('.sheet').hidden, false);
  assert.ok(p.document.querySelectorAll('.sheet tbody tr').length > 1);
  const theme = p.document.documentElement.dataset.theme;
  p.key('t');
  assert.notEqual(p.document.documentElement.dataset.theme, theme);
  assert.equal(p.window.localStorage.getItem('archlens-theme'), p.document.documentElement.dataset.theme);
  p.key('a'); p.key('r');
  assert.deepEqual(['flowing', 'labels'].map(c => p.document.body.classList.contains(c)), [true, true]);
  p.key(' ');
  assert.match(p.$('.caption').textContent, /^Âncora: /);
  p.key(' ');
  assert.equal(p.$('.caption').hidden, true);
  p.key('m', { ctrlKey: true });
  assert.equal(p.$('.sheet').hidden, false, 'com Ctrl é do navegador');
  p.key('Escape');
  assert.equal(p.$('.sheet').hidden, true);
});

test('zoom: a roda aproxima, f centra o nó escolhido, 0 volta a caber', async t => {
  const p = await page(t, chain(), [LANDSCAPE]);
  const svg = p.svg(), width = () => Number(svg.getAttribute('viewBox').split(' ')[2]);
  svg.getBoundingClientRect = () => ({ width: 800, height: 600 });
  svg.createSVGPoint = () => ({ matrixTransform() { return this; } });
  svg.getScreenCTM = () => ({ a: 1, inverse: () => null });
  p.key('0');
  const fit = width();
  svg.dispatchEvent(new p.window.WheelEvent('wheel', { deltaY: -300, bubbles: true, cancelable: true }));
  assert.ok(width() < fit);
  p.key('0');
  assert.equal(width(), fit);
  p.key('f');
  assert.equal(width(), fit, 'nada escolhido');
  p.archlens.trace('d'); p.key('f');
  assert.notEqual(svg.getAttribute('viewBox').split(' ').slice(0, 2).join(), '0,0');
});

test('apresentação: p pede tela cheia e, sem ela, usa o modo da própria página', async t => {
  const p = await page(t, chain(), [LANDSCAPE]);
  let asked = 0;
  p.document.documentElement.requestFullscreen = () => { asked++; return Promise.reject(new Error('negado')); };
  p.key('p');
  await wait(0);
  assert.deepEqual([asked, p.document.body.classList.contains('presenting')], [1, true]);
});

test('cartão: aparece ao passar o mouse, com a frase da relação, e fica quando a linha é clicada', async t => {
  const p = await page(t, chain(), [LANDSCAPE]);
  const over = (el, type) => el.dispatchEvent(new p.window.MouseEvent(type, { bubbles: true, clientX: 5, clientY: 5 }));
  const card = p.$('.hovercard'), edge = p.svg().querySelector('.edge');
  over(p.node('b'), 'pointerover');
  assert.equal(card.hidden, true, 'espera um instante');
  await wait(140);
  assert.equal(card.hidden, false);
  assert.match(card.textContent, /Sistema b/);
  assert.deepEqual([p.withClass('pv-main'), p.withClass('pv').filter(x => !x.includes('>'))], [['b'], ['a', 'b', 'c']]);
  over(p.node('b'), 'pointerout');
  await wait(130);
  assert.deepEqual([card.hidden, p.withClass('pv')], [true, []]);
  p.node('a').dispatchEvent(new p.window.FocusEvent('focusin', { bubbles: true }));
  assert.match(card.textContent, /Sistema a/);
  p.click(edge);
  p.node('a').dispatchEvent(new p.window.FocusEvent('focusout', { bubbles: true }));
  assert.equal(card.hidden, false, 'preso');
  p.click(card.querySelector('[data-act="glossary"]'));
  assert.equal(p.$('.help').hidden, false);
  p.key('Escape');
  assert.equal(card.hidden, true);
});

test('na GUI, a linha clicada é dita, sem o cartão da página; clicar noutra coisa também', async t => {
  const p = await placed(t, chain(), LANDSCAPE), card = p.$('.hovercard'), edge = p.svg().querySelector('.edge');
  const lines = () => { const out = p.posts.filter(m => m.type === 'line').map(({ source: _, type: __, ...l }) => l); p.posts.length = 0; return out; };
  const click = el => el.dispatchEvent(new p.window.MouseEvent('click', { bubbles: true, clientX: 7, clientY: 9 }));
  const NONE = { id: null, x: 0, y: 0 };
  click(edge);
  assert.deepEqual([lines(), card.hidden], [[{ id: edge.dataset.edge, x: 7, y: 9 }], true]);
  // the balloon on its way does not come under the card of the GUI
  const over = el => el.dispatchEvent(new p.window.MouseEvent('pointerover', { bubbles: true, clientX: 7, clientY: 9 }));
  over(edge); click(edge); over(edge);
  await wait(140);
  assert.equal(card.hidden, true);
  p.posts.length = 0;
  p.click(p.node('a')); assert.deepEqual(lines(), [NONE]);
  p.click(p.node('b')); assert.deepEqual(lines(), [], 'uma vez só');
  click(edge); lines(); p.key('Escape'); assert.deepEqual(lines(), [NONE]);
  p.document.body.classList.add('presenting');
  click(edge); assert.deepEqual([lines(), card.hidden], [[], false], 'na apresentação, o da página');
});

test('glossário: abre no tipo pedido, e um desconhecido abre no começo', async t => {
  const p = await placed(t, chain(), LANDSCAPE), at = () => [...p.document.querySelectorAll('.flash')].map(e => e.id);
  p.document.querySelectorAll('[id^="gl-"], #glossary').forEach(e => { e.scrollIntoView = () => {}; });
  p.host({ source: 'archlens-host', type: 'act', act: 'glossary', kind: 'serving' });
  assert.deepEqual([p.$('.help').hidden, at()], [false, ['gl-serving']]);
  p.host({ source: 'archlens-host', type: 'act', act: 'glossary', kind: '"] nada' });
  assert.ok(at().includes('glossary'));
  assert.deepEqual(p.errors, []);
});

test('na GUI, o nó escolhido não abre o cartão por cima da barra de edição; os outros, sim', async t => {
  const p = await placed(t, chain(), LANDSCAPE), card = p.$('.hovercard');
  const over = id => p.node(id).dispatchEvent(new p.window.MouseEvent('pointerover', { bubbles: true, clientX: 5, clientY: 5 }));
  over('b');
  p.click(p.node('b')); // before the card had the time to open
  await wait(140);
  assert.equal(card.hidden, true);
  p.node('b').dispatchEvent(new p.window.FocusEvent('focusin', { bubbles: true }));
  assert.equal(card.hidden, true);
  over('c');
  await wait(140);
  assert.match(card.textContent, /Sistema c/);
  over('b');
  await wait(140);
  assert.equal(card.hidden, true, 'nem fica o do vizinho');
});

test('sem localStorage, como no iframe da GUI: abre, e fica com o tema que o host marcou', async t => {
  const html = text => text.replace(/<html\b/, '<html data-theme="light"'); // the system asks for the dark one
  const p = await page(t, chain(), [LANDSCAPE], { embed: true, storage: false, html });
  assert.equal(p.document.documentElement.dataset.theme, 'light');
  p.key('t');
  assert.equal(p.document.documentElement.dataset.theme, 'dark');
  assert.deepEqual(p.errors, []);
});

test('sem localStorage nem tema marcado: abre com o do sistema', async t => {
  const p = await page(t, chain(), [LANDSCAPE], { embed: true, storage: false });
  assert.equal(p.document.documentElement.dataset.theme, 'dark');
});

test('id com ponto, aspas e colchete: destaca, mostra o cartão e centra', async t => {
  const m = model([system('a'), system('b')], [uses('a', 'b')]);
  const laid = await layoutView(resolveView(m, LANDSCAPE));
  const id = 'x."y]\\z';
  const renamed = JSON.parse(JSON.stringify(laid), (k, v) => (v === 'b' && ['id', 'from', 'to'].includes(k) ? id : v));
  const p = openPage(renderHtml({ title: 'Mini', views: [renamed] }));
  t.after(p.close);
  p.archlens.trace(id);
  assert.equal(p.document.querySelector('.node.sel').dataset.node, id);
  assert.equal(p.document.querySelectorAll('.node.lit').length, 2);
  p.archlens.preview('edge', p.archlens.data.views[0].edges[0].id);
  p.archlens.pinCard(p.archlens.data.views[0].edges[0].id, 0, 0);
  p.archlens.focusNode(id);
  p.archlens.play(); p.archlens.stop();
  p.document.querySelector('.drawer [data-go]').click();
  assert.equal(p.document.querySelector('.node.sel').dataset.node, 'a');
  assert.deepEqual(p.errors, []);
});

test('painel: a documentação só entra na página quando a aba é aberta', async t => {
  const p = await page(t, chain(), [LANDSCAPE], { docs: { b: '<p>Texto <b>longo</b></p>' } });
  p.click(p.node('a'));
  assert.equal(p.$('.drawer [data-tab]'), null, 'sem documentação não há abas');
  p.click(p.node('b'));
  assert.ok(p.$('.drawer').classList.contains('open'));
  const doc = p.$('.drawer [data-pane="doc"]');
  assert.deepEqual([doc.hidden, doc.innerHTML], [true, '']);
  p.click(p.$('.drawer [data-tab="doc"]'));
  assert.deepEqual([doc.hidden, doc.innerHTML, p.$('.drawer [data-pane="details"]').hidden], [false, '<p>Texto <b>longo</b></p>', true]);
  p.click(p.$('.drawer [data-tab="details"]'));
  assert.equal(doc.hidden, true);
});

const unitShop = () => model([{ id: 'u', type: 'grouping', name: 'Vendas' }, system('a', { group: 'u', }), { id: 'a.x', type: 'application-component', name: 'X', parent: 'a', c4: { kind: 'container' } }, system('b'), system('c')],
  [uses('b', 'a.x'), uses('a.x', 'c')]);
const CONTAINERS = { key: 'k', title: 'Containers', notation: 'c4', level: 'container', scope: 'a', groups: { frames: true } };
/** The embedded page with a stage of 1000 × 500, and the places it told since the last look. */
async function placed(t, m, spec) {
  const p = await page(t, m, [spec], { embed: true });
  p.svg().getBoundingClientRect = () => ({ left: 0, top: 0, x: 0, y: 0, width: 1000, height: 500 });
  p.archlens.fit();
  await wait(40);
  const news = async () => { await wait(40); const out = p.posts.filter(m => m.type === 'box').map(({ source: _, type: __, ...b }) => b); p.posts.length = 0; return out; };
  await news();
  const pointer = (type, x, y, el = p.svg()) => el.dispatchEvent(Object.assign(new p.window.MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y }), { pointerId: 1 }));
  Object.assign(p.svg(), { setPointerCapture() {}, getScreenCTM: () => ({ a: 1, inverse: () => ({}) }), createSVGPoint: () => ({ x: 0, y: 0, matrixTransform: () => ({ x: 0, y: 0 }) }) });
  return { ...p, news, pointer };
}
const HIDDEN = { id: null, x: 0, y: 0, w: 0, h: 0, visible: false };

test('lugar do nó: ao selecionar, no zoom, no arrasto, no tamanho novo e ao limpar', async t => {
  const p = await placed(t, chain(), LANDSCAPE);
  p.host({ source: 'archlens-host', type: 'select', id: 'b' });
  const [first, ...more] = await p.news();
  assert.deepEqual(more, []);
  const n = p.archlens.data.views[0].nodes.b, [vx, vy, vw, vh] = p.svg().getAttribute('viewBox').split(' ').map(Number), k = Math.min(1000 / vw, 500 / vh);
  assert.equal(first.id, 'b'); assert.equal(first.visible, true);
  for (const [got, want] of [[first.x, (n.x - vx) * k], [first.y, (n.y - vy) * k], [first.w, n.w * k], [first.h, n.h * k]]) assert.ok(Math.abs(got - want) < 1, `${got} ${want}`);

  for (let i = 0; i < 5; i++) p.svg().dispatchEvent(new p.window.WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));
  const zoomed = await p.news();
  assert.equal(zoomed.length, 1, 'um por quadro'); assert.ok(zoomed[0].w > first.w);

  p.pointer('pointerdown', 10, 10); p.pointer('pointermove', 40, 10);
  assert.equal((await p.news()).at(-1).visible, false);
  p.pointer('pointerup', 40, 10);
  const dropped = (await p.news()).at(-1);
  assert.equal(dropped.x > zoomed[0].x, true);

  p.svg().getBoundingClientRect = () => ({ left: 0, top: 0, x: 0, y: 0, width: 600, height: 500 });
  p.key('0');
  assert.equal((await p.news()).length, 1);
  p.key('0');
  assert.deepEqual(await p.news(), [], 'nada mudou');
  p.host({ source: 'archlens-host', type: 'select', id: null });
  assert.deepEqual(await p.news(), [HIDDEN]);
});

test('lugar do nó: fora da tela não é visível, e um nó minúsculo é', async t => {
  const p = await placed(t, chain(), LANDSCAPE);
  p.svg().getBoundingClientRect = () => ({ left: 0, top: 0, x: 0, y: 0, width: 40, height: 20 });
  p.archlens.fit(); p.archlens.trace('b');
  assert.equal((await p.news()).at(-1).visible, true);
  p.pointer('pointerdown', 0, 0); p.pointer('pointermove', 5000, 0); p.pointer('pointerup', 5000, 0);
  assert.equal((await p.news()).at(-1).visible, false);
});

test('na GUI, a moldura e o título do sistema C4 se selecionam, com clique, Enter, botão direito e pelo host', async t => {
  const p = await placed(t, unitShop(), CONTAINERS);
  const chip = p.svg().querySelector('.f-chip'), title = p.svg().querySelector('.b-title');
  assert.deepEqual([title.getAttribute('role'), title.getAttribute('tabindex'), title.getAttribute('aria-label')], ['button', '0', 'Sistema a, em volta']);
  const chosen = () => [...p.svg().querySelectorAll('.sel')].map(e => e.dataset.frame ?? e.dataset.boundary ?? e.dataset.node);
  for (const [el, id] of [[chip, 'u'], [title, 'a']]) {
    p.click(el);
    assert.deepEqual([chosen(), p.posts.filter(m => m.type === 'select').at(-1).id, p.svg().classList.contains('dimming')], [[id], id, false]);
    assert.equal((await p.news()).at(-1).id, id);
    el.dispatchEvent(new p.window.MouseEvent('contextmenu', { bubbles: true, clientX: 3, clientY: 4 }));
    assert.deepEqual(p.posts.at(-1), { source: 'archlens', type: 'context', id, x: 3, y: 4 });
    p.host({ source: 'archlens-host', type: 'select', id: null });
    el.dispatchEvent(new p.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    assert.deepEqual(chosen(), [id]);
    p.archlens.trace('a.x');
    assert.deepEqual(chosen(), ['a.x']);
    p.host({ source: 'archlens-host', type: 'select', id });
    assert.deepEqual(chosen(), [id]);
  }
});

test('mark: pinta o que sai e as linhas que chegam nele, sem mexer na seleção', async t => {
  const p = await placed(t, unitShop(), CONTAINERS);
  p.archlens.trace('b');
  const mark = ids => p.host({ source: 'archlens-host', type: 'mark', ids });
  const gone = () => [...p.svg().querySelectorAll('.gone')].map(e => e.dataset.node ?? e.dataset.boundary ?? e.dataset.frame ?? `${e.dataset.from}>${e.dataset.to}`).sort();
  mark(['a', 'a.x', 'nada']);
  assert.deepEqual([gone(), p.withClass('sel')], [['a', 'a.x', 'a.x>c', 'b>a.x'], ['b']]);
  for (const bad of [undefined, 'a', [7, null], {}]) mark(bad);
  assert.deepEqual(p.errors, []);
  mark(['b']); assert.deepEqual(gone(), ['b', 'b>a.x']);
  mark([]); assert.deepEqual(gone(), []);
});

test('F2 e Delete só saem com algo selecionado, e sem Ctrl, Meta ou Alt', async t => {
  const p = await placed(t, chain(), LANDSCAPE);
  const keys = () => p.posts.filter(m => m.type === 'key').map(m => m.key);
  p.key('F2'); p.key('Delete');
  assert.deepEqual(keys(), []);
  p.archlens.trace('b');
  p.key('F2'); p.key('Delete'); p.key('F2', { ctrlKey: true }); p.key('Delete', { altKey: true }); p.key('Delete', { metaKey: true });
  assert.deepEqual(keys(), ['F2', 'Delete']);
});

test('ligar: em modo de escolha, o clique e o teclado dizem o destino, sem selecionar', async t => {
  const p = await placed(t, unitShop(), CONTAINERS);
  const host = m => p.host({ source: 'archlens-host', ...m });
  const said = () => { const out = p.posts.filter(m => ['picked', 'select', 'expand', 'context'].includes(m.type)).map(m => `${m.type} ${m.id}`); p.posts.length = 0; return out; };
  host({ type: 'select', id: 'a.x' }); await p.news(); said();
  host({ type: 'pick', from: 'a.x', not: ['u', 7] });
  p.click(p.node('b')); assert.deepEqual(said(), ['picked b']);
  p.click(p.svg().querySelector('.b-title')); assert.deepEqual(said(), ['picked a']);
  p.click(p.node('a.x')); p.click(p.svg().querySelector('.f-chip')); assert.deepEqual(said(), [], 'a origem e quem não pode');
  for (const key of ['Enter', ' ']) p.node('c').dispatchEvent(new p.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  assert.deepEqual(said(), ['picked c', 'picked c']);
  p.click(p.svg().querySelector('.edge')); assert.equal(p.$('.hovercard').hidden, true, 'a linha não responde');
  for (const type of ['dblclick', 'contextmenu']) p.node('b').dispatchEvent(new p.window.MouseEvent(type, { bubbles: true, cancelable: true }));
  p.pointer('pointerdown', 10, 10); p.pointer('pointerup', 10, 10); p.key('Escape');
  assert.deepEqual([said(), p.withClass('sel')], [[], ['a.x']], 'a origem continua escolhida');
  assert.deepEqual(p.withClass('no-pick').filter(x => x === 'a.x'), ['a.x']);
  assert.ok(p.svg().querySelector('.gframe.no-pick'));
  host({ type: 'pick', from: null, not: [] });
  assert.deepEqual([p.svg().classList.contains('picking'), p.withClass('no-pick')], [false, []]);
  p.click(p.node('b')); assert.deepEqual(said(), ['select b']);
});

test('ligar: o lugar dito é o do destino, enquanto ele é dado', async t => {
  const p = await placed(t, chain(), LANDSCAPE);
  const pick = m => p.host({ source: 'archlens-host', type: 'pick', ...m });
  p.host({ source: 'archlens-host', type: 'select', id: 'a' }); await p.news();
  pick({ from: 'a', not: [], at: 'c' }); assert.equal((await p.news()).at(-1).id, 'c');
  pick({ from: 'a', not: [], at: 'nada' }); assert.deepEqual((await p.news()).at(-1), HIDDEN);
  pick({ from: null, not: [] }); assert.equal((await p.news()).at(-1).id, 'a');
});

test('ligar: mensagem malformada não entra no modo', async t => {
  const p = await placed(t, chain(), LANDSCAPE);
  for (const m of [{ from: 7, not: [] }, { from: 'a' }, { from: 'a', not: 'b' }, { not: [] }]) p.host({ source: 'archlens-host', type: 'pick', ...m });
  assert.equal(p.svg().classList.contains('picking'), false);
  assert.deepEqual(p.errors, []);
});

test('ligar arrastando: diz quem está no ponto, e o acende', async t => {
  const p = await placed(t, unitShop(), CONTAINERS);
  const host = m => p.host({ source: 'archlens-host', ...m });
  let at = [];
  p.document.elementsFromPoint = () => at;
  const lit = () => [...p.document.querySelectorAll('.pick-over')].map(e => e.dataset.node ?? 'título');
  const ask = (n, ...els) => { at = els; p.posts.length = 0; host({ type: 'over', n, x: 5, y: 6 }); return [p.posts.map(m => [m.type, m.n, m.id]), lit()]; };
  assert.deepEqual(ask(1, p.node('b')), [[], []], 'fora do modo de ligar, nada responde');
  host({ type: 'pick', from: 'a.x', not: ['u'] });
  assert.deepEqual(ask(2, p.node('b').querySelector('*')), [[['over', 2, 'b']], ['b']]);
  assert.deepEqual(ask(3, p.$('.hovercard'), p.node('c')), [[['over', 3, 'c']], ['c']], 'o balão da página não conta');
  assert.deepEqual(ask(4, p.svg().querySelector('.b-title')), [[['over', 4, 'a']], ['título']]);
  const none = [p.node('a.x'), p.svg().querySelector('.f-chip'), p.svg().querySelector('.edge'), p.svg().querySelector('.gframe rect'), p.svg(), p.$('.legend')];
  none.forEach((e, i) => assert.deepEqual(ask(5 + i, e, p.node('b')), [[['over', 5 + i, null]], []], `caso ${i}`));
  assert.deepEqual(ask(20), [[['over', 20, null]], []], 'fora da página');
  ask(21, p.node('b')); p.posts.length = 0;
  for (const m of [{ n: 22, x: NaN, y: 1 }, { n: 22, x: '5', y: 1 }, { n: '22', x: 5, y: 1 }, { n: 22 }, { x: 5, y: 1 }]) host({ type: 'over', ...m });
  assert.deepEqual([p.posts, lit()], [[], ['b']], 'malformada: nada');
  host({ type: 'over', n: 23, x: null, y: null });
  assert.deepEqual([p.posts, lit()], [[], []]);
  ask(24, p.node('b')); host({ type: 'pick', from: null, not: [] });
  assert.deepEqual(lit(), []);
  assert.deepEqual(p.errors, []);
});

test('C sai só com algo selecionado, sem Ctrl, Meta ou Alt', async t => {
  const p = await placed(t, chain(), LANDSCAPE);
  const keys = () => p.posts.filter(m => m.type === 'key').map(m => m.key);
  p.key('c'); assert.deepEqual(keys(), []);
  p.archlens.trace('b');
  p.key('c'); p.key('C'); p.key('c', { ctrlKey: true }); p.key('c', { metaKey: true }); p.key('c', { altKey: true });
  assert.deepEqual(keys(), ['c', 'C']);
});

test('fora da GUI: o título do sistema não é botão, e nada de lugar é dito', async t => {
  const p = await page(t, unitShop(), [CONTAINERS]);
  const title = p.svg().querySelector('.b-title');
  assert.equal(title.getAttribute('role'), null);
  p.click(title); p.archlens.trace('b'); p.click(p.svg().querySelector('.f-chip')); await wait(40);
  assert.deepEqual(p.posts, []);
  assert.equal(p.svg().querySelector('.gframe.sel'), null);
  assert.ok(p.$('.drawer').classList.contains('open'));
});
