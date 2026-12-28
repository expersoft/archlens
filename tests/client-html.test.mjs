// Every place where the script of the diagram writes HTML, with an attack in every text of the base.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { cardHtml, pinnedCardHtml } from '../scripts/lib/render/client/card.ts';
import { frameHtml, nodeHtml, questionsHtml, withDocTabs } from '../scripts/lib/render/client/drawer.ts';
import { matrixHtml } from '../scripts/lib/render/client/matrix.ts';
import { normalizeModel } from '../scripts/lib/model.ts';
import { resolveView } from '../scripts/lib/query.ts';
import { layoutView } from '../scripts/lib/layout.ts';
import { renderHtml } from '../scripts/lib/render.ts';
import { openPage } from './page.mjs';

const EVIL = `"><img src=x onerror=alert(1)></script>'&`;
let count = 0;
/** The attack with a number: each field is told apart. */
const evil = () => `${EVIL}${++count}.`;

const question = () => ({ id: evil(), n: evil(), question: evil(), assumed: evil(), options: [evil(), evil()] });
const NODE = {
  name: evil(), typeLabel: evil(), c4Label: evil(), technology: evil(), description: evil(), tags: [evil(), evil()], properties: { [evil()]: evil() }, statusReason: evil(),
  layer: evil(), role: evil(), status: evil(), distance: 2, inferred: true, change: 'changed', changeFields: [{ field: evil(), before: evil(), after: { x: evil() } }], pending: [question()],
};
const ID = `n${evil()}`, OTHER = `o${evil()}`, FRAME = `f${evil()}`, TYPE = `t${evil()}`;
const EDGE = {
  id: `e${evil()}`, from: ID, to: OTHER, type: TYPE, technology: evil(), derived: true, change: 'added', pending: [question()],
  help: { title: evil(), sentence: evil(), meaning: evil(), derived: evil(), c4: evil(), reading: evil(), impact: evil() },
};
const VIEW = {
  key: 'v', notation: 'archimate', anchor: ID, nodes: { [ID]: NODE, [OTHER]: { name: evil() } }, edges: [EDGE],
  frames: { [FRAME]: { name: evil(), description: evil(), status: evil(), change: 'added', members: [ID, OTHER] } },
  matrix: [{ id: ID, name: evil(), typeLabel: evil(), layerLabel: evil(), role: 'both', distance: 1, shown: false, path: [{ via: evil(), name: evil() }] }],
};
const ATTRIBUTES = /^(class|style|type|role|hidden|aria-selected|data-(act|type|go|id|tab|pane))$/;

/** The HTML as a page reads it: nothing but the tags and attributes the code writes, and every text of `texts` as text. */
function safe(html, tags, texts) {
  const root = new JSDOM(`<body>${html}</body>`).window.document.body;
  for (const el of root.querySelectorAll('*')) {
    assert.ok(tags.includes(el.localName), el.outerHTML);
    for (const a of el.attributes) assert.match(a.name, ATTRIBUTES, el.outerHTML);
  }
  for (const t of texts) assert.ok(root.textContent.includes(t), `falta ou veio alterado: ${t}`);
  return root;
}
const questionTexts = q => [q.n, q.question, q.assumed, ...q.options];
const attr = (root, name) => [...root.querySelectorAll(`[${name}]`)].map(el => el.getAttribute(name));

test('cartão do nó', () => {
  safe(cardHtml(VIEW, 'node', ID), ['div', 'p', 'ul', 'li'], [NODE.c4Label, NODE.technology, NODE.name, NODE.description, EDGE.help.sentence]);
  const { c4Label, ...plain } = NODE;
  safe(cardHtml({ ...VIEW, nodes: { [ID]: plain } }, 'node', ID), ['div', 'p', 'ul', 'li'], [NODE.typeLabel]);
});

test('cartão da linha, e preso com o botão do glossário', () => {
  safe(cardHtml(VIEW, 'edge', EDGE.id), ['div', 'p'], Object.values(EDGE.help));
  const pinned = safe(pinnedCardHtml(VIEW, EDGE.id), ['div', 'p', 'button'], Object.values(EDGE.help));
  assert.deepEqual(attr(pinned, 'data-type'), [TYPE]);
  assert.equal(pinnedCardHtml({ ...VIEW, summary: {} }, EDGE.id), cardHtml(VIEW, 'edge', EDGE.id), 'no mapa resumido não há glossário');
});

test('painel do nó', () => {
  const [[key, value]] = Object.entries(NODE.properties), [c] = NODE.changeFields;
  const root = safe(nodeHtml(VIEW, ID), ['h2', 'h3', 'div', 'p', 'ul', 'li', 'b', 'span', 'dl', 'dt', 'dd', 'button', 'kbd'], [
    NODE.name, NODE.c4Label, NODE.typeLabel, NODE.technology, NODE.description, ...NODE.tags, key, value, NODE.statusReason, NODE.layer, NODE.role, NODE.status,
    c.field, c.before, JSON.stringify(c.after), ...questionTexts(NODE.pending[0]), EDGE.help.sentence, EDGE.technology, ...questionTexts(EDGE.pending[0]),
  ]);
  assert.deepEqual(attr(root, 'data-go'), [OTHER]);
});

test('decisões pendentes', () => { const q = question(); safe(questionsHtml([q]), ['ul', 'li', 'span'], questionTexts(q)); });

test('painel do agrupamento', () => {
  const f = VIEW.frames[FRAME];
  const root = safe(frameHtml(VIEW, FRAME), ['h2', 'h3', 'div', 'p', 'ul', 'li'], [f.name, f.description, f.status, NODE.name, VIEW.nodes[OTHER].name]);
  assert.deepEqual(attr(root, 'data-go'), [ID, OTHER]);
});

test('abas do painel', () => {
  const root = safe(withDocTabs('<p>x</p>', ID), ['div', 'button', 'p'], ['x']);
  assert.deepEqual(attr(root, 'data-id'), [ID]);
  assert.equal(root.querySelector('[data-pane="doc"]').childNodes.length, 0, 'o texto entra no primeiro clique');
});

test('matriz, também quando a âncora não está no desenho', () => {
  const [r] = VIEW.matrix, tags = ['p', 'b', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'span'], texts = [r.name, r.typeLabel, r.layerLabel, r.path[0].via, r.path[0].name];
  assert.deepEqual(attr(safe(matrixHtml(VIEW), tags, [NODE.name, ...texts]), 'data-id'), [ID]);
  const anchor = evil();
  safe(matrixHtml({ ...VIEW, nodes: {}, summary: { anchor } }), tags, [anchor, ...texts]);
});

test('só a documentação, já limpa pelo núcleo, entra na página como HTML', async t => {
  const system = (id, extra) => ({ id, type: 'application-component', name: `Sistema ${id}`, c4: { kind: 'softwareSystem' }, ...extra });
  const bold = '<p><b>negrito</b></p>';
  const m = normalizeModel({ archlens: '2.0', name: 'Mini', model: { elements: [system('a', { description: bold }), system('b')], relationships: [] }, views: [] });
  const p = openPage(renderHtml({ title: 'Mini', views: [await layoutView(resolveView(m, { key: 'p', title: 'P', notation: 'c4', level: 'landscape' }))], docs: { a: bold } }));
  t.after(p.close);
  p.archlens.trace('a');
  const body = p.document.querySelector('.drawer-body');
  assert.equal(body.querySelector('b'), null);
  assert.ok(body.textContent.includes(bold));
  body.querySelector('[data-tab="doc"]').click();
  assert.equal(body.querySelector('[data-pane="doc"]').innerHTML, bold);
  assert.equal(body.querySelectorAll('b').length, 1);
});

test('são seis os pontos que escrevem HTML', () => {
  const dir = new URL('../scripts/lib/render/client/', import.meta.url);
  const found = Object.fromEntries(readdirSync(dir).map(f => [f, readFileSync(new URL(f, dir), 'utf8').match(/innerHTML\s*\+?=(?!=)|outerHTML\s*\+?=(?!=)|insertAdjacentHTML|createContextualFragment|document\.write|setHTMLUnsafe/g)?.length]).filter(([, n]) => n));
  assert.deepEqual(found, { 'card.ts': 2, 'drawer.ts': 3, 'matrix.ts': 1 }, 'cubra o ponto novo neste arquivo, com EVIL em cada texto, antes de mudar esta conta');
});
