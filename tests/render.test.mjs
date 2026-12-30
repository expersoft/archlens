import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeModel } from '../scripts/lib/model.ts';
import { resolveView } from '../scripts/lib/query.ts';
import { layoutView, legibility, layoutQuality, AM_STYLES } from '../scripts/lib/layout.ts';
import { hostData, renderHtml, viewData } from '../scripts/lib/render.ts';
import { previewModel, annotateView } from '../scripts/lib/preview.ts';
import { asBase } from './helpers.mjs';
import { openPage } from './page.mjs';
import { renderViews } from '../scripts/lib/build.ts';
import { pageVersion } from '../scripts/lib/outputs.ts';

const raw = () => JSON.parse(readFileSync(new URL('./fixtures/shop.json', import.meta.url)));
test('layout assigns absolute coordinates to every node and edge', async () => {
  const m = normalizeModel(asBase(raw()));
  for (const spec of [
    { key: 'k', notation: 'c4', level: 'container', scope: 'loja' },
    { key: 's', notation: 'archimate', viewpoint: 'layered', anchor: 'venda', traverse: { mode: 'supporters' } },
  ]) {
    const laid = await layoutView(resolveView(m, spec));
    for (const n of laid.nodes) assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y) && n.w > 0 && n.h > 0, n.id);
    for (const e of laid.edges) assert.ok(e.points.length >= 2, e.id);
    assert.ok(laid.width > 0 && laid.height > 0);
    if (spec.notation === 'c4') assert.equal(laid.direction, 'RIGHT', 'C4 defaults to landscape');
    if (spec.notation === 'archimate') {
      assert.ok(laid.width / laid.height >= 1.5, `archimate canvas should be landscape, got ${laid.width}x${laid.height}`);
      for (const b of laid.bands) assert.ok(b.x === 0 && b.width === laid.width, 'bands span the full width');
      const bands = laid.bands.map(b => b.layer);
      assert.deepEqual(bands, ['business', 'application', 'technology']);
      const y = id => laid.nodes.find(n => n.id === id).y;
      assert.ok(y('venda') < y('loja.api.checkout') && y('loja.api.checkout') < y('k8s'), 'layers stack top-down');
    }
  }
});

test('renderHtml produces a self-contained page with every view', async () => {
  const m = normalizeModel(asBase(raw()));
  const views = [];
  for (const spec of m.views) views.push(await layoutView(resolveView(m, spec)));
  const html = renderHtml({ title: 'Loja Mini', views });
  assert.match(html, /<title>Loja Mini/);
  assert.ok(!/<script[^>]+src=/.test(html), 'no external scripts');
  for (const v of views) assert.ok(html.includes(`data-view="${v.key}"`));
  assert.ok(html.includes('data-node="loja"'));
  assert.ok(html.includes('data-node="k8s"'));
});

test('view spec layout overrides direction', async () => {
  const m = normalizeModel(asBase(raw()));
  const laid = await layoutView(resolveView(m, { key: 'k', notation: 'c4', level: 'container', scope: 'loja', layout: { direction: 'DOWN' } }));
  assert.equal(laid.direction, 'DOWN');
});

test('legibility reports on-screen font size and suggests splitting', async () => {
  const m = normalizeModel(asBase(raw()));
  const laid = await layoutView(resolveView(m, { key: 'k', notation: 'c4', level: 'container', scope: 'loja' }));
  const big = legibility(laid, 1920, 1080);
  assert.ok(big.scale > 0 && big.minFontPx > 0);
  const tiny = legibility(laid, 320, 200);
  assert.equal(tiny.ok, false);
  assert.match(tiny.suggestion, /divid|focus/i);
});

test('rendered svg is fluid: viewBox, meet, no fixed size', async () => {
  const m = normalizeModel(asBase(raw()));
  const views = [];
  for (const spec of m.views) views.push(await layoutView(resolveView(m, spec)));
  const html = renderHtml({ title: 'Loja Mini', views });
  const svgTags = html.match(/<svg class="diagram[^"]*"[^>]*>/g);
  assert.equal(svgTags.length, views.length);
  for (const t of svgTags) {
    assert.match(t, /viewBox="0 0 [\d.]+ [\d.]+"/);
    assert.match(t, /preserveAspectRatio="xMidYMid meet"/);
    assert.ok(!/\swidth="/.test(t) && !/\sheight="/.test(t), 'no fixed width/height attributes');
  }
  assert.ok(!/[{;]max-width\s*:\s*\d/.test(html), 'no fixed max-width on layout containers (media queries are fine)');
  assert.match(html, /svg\.diagram\{[^}]*width:100%;height:100%/, 'svg fills the stage so zoom/pan use the whole screen');
  assert.ok(!html.includes('--ratio'), 'svg height is not tied to the diagram aspect ratio');
});

test('edges carry plain-language help; page has hover card, marker legend and glossary', async () => {
  const m = normalizeModel(asBase(raw()));
  const views = [];
  for (const spec of m.views) views.push(await layoutView(resolveView(m, spec)));
  const html = renderHtml({ title: 'Loja Mini', views });
  const data = JSON.parse(html.match(/<script id="archlens-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  const serving = data.views.flatMap(v => v.edges).find(e => e.type === 'serving');
  assert.match(serving.help.sentence, / serve /);
  assert.ok(serving.help.impact && serving.help.reading);
  assert.ok(data.views[0].edges.every(e => e.help && e.help.sentence));
  assert.match(html, /class="hovercard"/);
  assert.match(html, /id="glossary"/);
  for (const t of ['serving', 'realization', 'aggregation', 'uses']) assert.match(html, new RegExp(`id="gl-${t}"`), `glossary entry ${t}`);
  assert.match(html, /class="legend"[\s\S]*?marker-end="url\(#lg-/, 'legend draws real markers');
  assert.ok(!/<g class="node[^>]*><title>/.test(html), 'no native tooltips competing with the hover card');
});

const amSpec = { key: 's', notation: 'archimate', viewpoint: 'layered', anchor: 'venda', traverse: { mode: 'supporters' } };
const isOrthogonal = pts => pts.every((p, i) => !i || Math.abs(p.x - pts[i - 1].x) < 0.5 || Math.abs(p.y - pts[i - 1].y) < 0.5);

test('archimate: every layout.style is honoured, keeps layer order and routes edges orthogonally', async () => {
  const m = normalizeModel(asBase(raw()));
  for (const style of AM_STYLES) {
    const laid = await layoutView(resolveView(m, { ...amSpec, layout: { style } }));
    assert.equal(laid.layoutStyle, style);
    assert.equal(laid.layoutAuto, false);
    assert.deepEqual(laid.bands.map(b => b.layer), ['business', 'application', 'technology'], style);
    for (const e of laid.edges) assert.ok(e.points.length >= 2 && isOrthogonal(e.points), `${style}: ${e.id} not orthogonal`);
    for (const n of laid.nodes) {
      const b = laid.bands.find(x => x.layer === n.layer);
      assert.ok(n.x >= b.x && n.y >= b.y && n.x + n.w <= b.x + b.width + 0.5 && n.y + n.h <= b.y + b.height + 0.5, `${style}: ${n.id} outside its band`);
    }
    if (style !== 'flow') for (const b of laid.bands) assert.ok(!b.vertical && b.x === 0 && b.width === laid.width, `${style}: horizontal full-width bands`);
    assert.equal(layoutQuality(laid).through, 0, `${style}: no edge crosses a box`);
  }
});

test('archimate: layout.style auto keeps the best-scoring style', async () => {
  const m = normalizeModel(asBase(raw()));
  const laid = await layoutView(resolveView(m, amSpec));
  assert.equal(laid.layoutAuto, true);
  assert.deepEqual(Object.keys(laid.layoutScores).sort(), [...AM_STYLES].sort());
  const best = Math.min(...Object.values(laid.layoutScores).map(q => q.score));
  assert.equal(laid.layoutScores[laid.layoutStyle].score, best);
});

test('layoutQuality counts crossings, edges through boxes and bends', () => {
  const nodes = [{ id: 'a', x: 0, y: 0, w: 10, h: 10 }, { id: 'b', x: 200, y: 0, w: 10, h: 10 }, { id: 'c', x: 90, y: 40, w: 20, h: 20 }];
  const edges = [
    { id: 'h', from: 'a', to: 'b', points: [{ x: 10, y: 50 }, { x: 200, y: 50 }] },               // passes through c
    { id: 'v', from: 'a', to: 'b', points: [{ x: 60, y: 0 }, { x: 60, y: 100 }, { x: 80, y: 100 }] }, // crosses h, 1 bend
  ];
  const q = layoutQuality({ width: 1920, height: 1024, nodes, edges, bands: [] });
  assert.equal(q.crossings, 1);
  assert.equal(q.through, 1);
  assert.equal(q.bends, 1);
});

test('render marks deprecated and planned nodes', async () => {
  const r = raw();
  r.model.elements.find(e => e.id === 'pagamentos').status = 'deprecated';
  r.model.elements.find(e => e.id === 'k8s').status = 'planned';
  const m = normalizeModel(asBase(r));
  const views = [
    await layoutView(resolveView(m, { key: 'c', notation: 'c4', level: 'context', scope: 'loja' })),
    await layoutView(resolveView(m, { key: 's', notation: 'archimate', viewpoint: 'layered', anchor: 'venda', traverse: { mode: 'supporters' } })),
  ];
  const html = renderHtml({ title: 't', views });
  assert.match(html, /class="node c4 k-external[^"]* st-deprecated"/);
  assert.match(html, /class="node am l-[^"]* st-planned"/);
  assert.match(html, /\.node\.st-deprecated\{/);
});

const nodeG = (html, id) => html.match(new RegExp(`<g class="node [^"]*"[^>]*data-node="${id.replace(/\./g, '\\.')}"[\\s\\S]*?</g>(?=<g class="node |</g></g></svg>)`))?.[0] ?? '';

test('draft nodes and relationships are hand-drawn with rough.js (hachure + double outline), no SVG filters', async () => {
  const r = raw();
  r.model.elements.find(e => e.id === 'loja').children.find(c => c.id === 'loja.web').status = 'draft';
  r.model.elements.find(e => e.id === 'venda').status = 'draft';
  r.model.relationships.find(x => x.from === 'k8s').status = 'draft';
  const m = normalizeModel(asBase(r));
  const views = [
    await layoutView(resolveView(m, { key: 'c', notation: 'c4', level: 'container', scope: 'loja' })),
    await layoutView(resolveView(m, { key: 's', notation: 'archimate', viewpoint: 'layered', anchor: 'venda', traverse: { mode: 'supporters' } })),
  ];
  const html = renderHtml({ title: 't', views });
  assert.doesNotMatch(html, /feDisplacementMap|class="shape2"/, 'the displacement filters are gone');
  assert.match(html, /class="node c4 [^"]*st-draft sketchy"/);
  const web = nodeG(html, 'loja.web');
  assert.match(web, /<path class="sk-fill" d="M/);
  assert.ok((web.match(/class="sk-line"/g) || []).length >= 1, 'hand-drawn outline');
  assert.match(web, /<rect class="shape"/, 'the original shape stays underneath for hit-testing and focus');
  assert.match(nodeG(html, 'venda'), /<path class="sk-fill" d="M/, 'ArchiMate drafts are hand-drawn too');
  assert.match(html, /<g class="edge t-serving[^"]* sketchy"[\s\S]*?<path class="sk-edge" d="M/);
  assert.match(html, /<b>rascunho<\/b>/);
  assert.match(html, /--sketch-ink:/);
  assert.match(html, /\.node\.sketchy text\{[^}]*paint-order:stroke/, 'text halo');
  assert.equal(renderHtml({ title: 't', views }), html, 'deterministic: same model, same strokes');
});

test('every C4 shape can be hand-drawn: person, database (with rim) and queue', async () => {
  const r = raw();
  r.model.elements.find(e => e.id === 'cliente').status = 'draft';
  const loja = r.model.elements.find(e => e.id === 'loja');
  loja.children.find(c => c.id === 'loja.db').status = 'draft';
  loja.children.push({ id: 'loja.fila', type: 'c4:container', name: 'Fila', tags: ['queue'], status: 'draft' });
  r.model.relationships.push({ from: 'loja.web', to: 'loja.fila' });
  const m = normalizeModel(asBase(r));
  const html = renderHtml({ title: 't', views: [await layoutView(resolveView(m, { key: 'c', notation: 'c4', level: 'container', scope: 'loja' }))] });
  for (const id of ['cliente', 'loja.db', 'loja.fila']) assert.match(nodeG(html, id), /<path class="sk-fill" d="M/, id);
  assert.ok((nodeG(html, 'loja.db').match(/class="sk-line"/g) || []).length >= 2, 'body and rim outlines');
  assert.ok((nodeG(html, 'cliente').match(/class="sk-line"/g) || []).length >= 2, 'head and body outlines');
  assert.doesNotMatch(html, /\.(focus|anchor|sel) \.shape\{stroke:var\(--focus\)/, "a cor da borda fica: quem marca é o anel (client/ring.ts)");
});

test('a render without drafts or preview has no hand-drawn strokes', async () => {
  const html = renderHtml({ title: 't', views: [await layoutView(resolveView(normalizeModel(asBase(raw())), { key: 'c', notation: 'c4', level: 'container', scope: 'loja' }))] });
  assert.doesNotMatch(html, /class="sk-(fill|line|edge)"/);
});

test('preview marks, banner and drawer data are rendered; a normal render has none of them', async () => {
  const d = { 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'r' },
    model: { elements: [{ id: 'loja.worker', type: 'c4:container', name: 'Worker', parent: 'loja' }, { id: 'loja.web', type: 'c4:container', technology: 'Remix' }] },
    ops: [{ op: 'remove', id: 'loja.db' }] };
  const p = previewModel(asBase(raw()), { delta: d });
  const v = annotateView(resolveView(normalizeModel(p.raw), { key: 'c', notation: 'c4', level: 'container', scope: 'loja' }, { keep: p.keep }), p);
  const html = renderHtml({ title: 't', views: [await layoutView(v)], preview: { label: 'delta de teste' } });
  assert.match(html, /<div class="preview-banner" role="status">PRÉVIA · não é a base oficial — delta de teste<\/div>/);
  assert.match(html, /<body class="preview">/);
  assert.match(html, /class="node c4 [^"]*sketchy ch-added"/);
  assert.match(html, /class="node c4 [^"]*ch-changed pending"/);
  assert.match(html, /class="node c4 [^"]*ch-removed pending"/);
  assert.match(html, /<g class="mark m-pending">/);
  assert.match(html, /<g class="strike">/);
  assert.match(html, /class="edge [^"]*ch-removed"/);
  assert.match(html, /mudanças da prévia/);
  const data = JSON.parse(html.match(/<script id="archlens-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  assert.deepEqual(data.views[0].nodes['loja.web'].changeFields, [{ field: 'technology', before: 'Next.js', after: 'Remix' }]);
  assert.equal(data.views[0].nodes['loja.db'].pending[0].assumed, 'yes');
  assert.deepEqual(data.views[0].nodes['loja.db'].pending[0].options, ['yes', 'no']);
  const page = openPage(html);
  const drawer = id => { page.archlens.trace(id); return page.document.querySelector('.drawer-body').textContent; };
  assert.match(drawer('loja.db'), /a prévia assume: yes · opções: yes \| no/);
  assert.match(drawer('loja.web'), /technology: Next\.js → Remix/);
  const gone = data.views[0].edges.find(e => e.change === 'removed');
  assert.ok(drawer(gone.from).includes(`${gone.help.sentence}`) && [...page.document.querySelectorAll('.drawer-body li .chip')].some(c => c.textContent === 'sai'));
  page.close();
  assert.match(html, /\.node\.c4 \.mark text/);
  const plain = renderHtml({ title: 't', views: [await layoutView(resolveView(normalizeModel(asBase(raw())), { key: 'c', notation: 'c4', level: 'container', scope: 'loja' }))] });
  assert.doesNotMatch(plain, /<div class="preview-banner"|<body class="preview"|<g class="mark /);
});

test('a relationship-only change and its open question are visible on the edge, in the legend and in the drawer', async () => {
  const d = { 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'r' },
    model: { relationships: [{ from: 'cliente', to: 'loja.web', type: 'uses', description: 'Compra online' }] } };
  const p = previewModel(asBase(raw()), { delta: d });
  const v = annotateView(resolveView(normalizeModel(p.raw), { key: 'c', notation: 'c4', level: 'container', scope: 'loja' }, { keep: p.keep }), p);
  assert.ok(v.nodes.every(n => !n.change && !n.pending), 'no node changes');
  const html = renderHtml({ title: 't', views: [await layoutView(v)], preview: { label: 'x' } });
  const g = html.match(/<g class="edge [^"]*ch-changed"[\s\S]*?<path class="flow"[^>]*\/>(?:<g class="elabel[\s\S]*?<\/g>)?(?:<g class="mark[\s\S]*?<\/g>)?/)?.[0];
  assert.ok(g, 'edge marked ch-changed');
  assert.match(g, /<path class="sk-edge" d="M/);
  assert.match(g, /<g class="mark m-pending"><circle [^>]*r="10"\/>/);
  assert.match(html, /\.edge\.ch-changed \.sk-edge\{stroke-width:3\}/);
  assert.match(html.slice(html.indexOf('<section class="view"')), /mudanças da prévia/);
  const page = openPage(html);
  page.archlens.trace('cliente');
  assert.match(page.document.querySelector('.drawer-body').textContent, /\[1\] /, 'the drawer lists the edge questions');
  page.close();
});

import { seedOf } from '../scripts/lib/sketch.ts';

const platRaw = () => JSON.parse(readFileSync(new URL('./fixtures/platforms.json', import.meta.url)));
const renderPlat = async (spec, raw = platRaw()) => {
  const laid = await layoutView(resolveView(normalizeModel(asBase(raw)), spec));
  return renderHtml({ title: 't', views: [laid] });
};

test('frames are drawn with a stable color per grouping, a chip and a legend entry', async () => {
  const html = await renderPlat({ key: 'l', notation: 'c4', level: 'landscape', groups: { frames: true } });
  const c = seedOf('plat-aut') % 8;
  assert.match(html, new RegExp(`<g class="gframe gc-${c}" data-frame="plat-aut">`));
  assert.match(html, /class="f-chip"[^>]*>[\s\S]*?Plataforma de Autorização[\s\S]*?AGRUPAMENTO/);
  assert.match(html, /<b>agrupamento<\/b>/);
  const again = await renderPlat({ key: 'l', notation: 'c4', level: 'landscape', groups: { frames: true } });
  assert.equal(html, again, 'deterministic');
});

test('ArchiMate frames: one per group and layer, single-line chip', async () => {
  const html = await renderPlat({ key: 'g', notation: 'archimate', viewpoint: 'layered', granularity: 'system', groups: { only: ['plat-aut', 'plat-cred'] }, layout: { style: 'bands-flow' } });
  assert.equal((html.match(/data-frame="plat-aut"/g) || []).length, 3);
  assert.doesNotMatch(html.slice(html.indexOf('data-frame="plat-aut"'), html.indexOf('data-frame="plat-aut"') + 800), /AGRUPAMENTO/);
});

test('no frames when the view turns them off', async () => {
  const html = await renderPlat({ key: 'l', notation: 'c4', level: 'landscape', groups: { only: ['plat-aut', 'plat-cred'], frames: false } });
  assert.doesNotMatch(html, /class="gframe/);
  assert.doesNotMatch(html, /<b>agrupamento<\/b>/);
});

test('a draft grouping gets a hand-drawn frame', async () => {
  const raw = platRaw();
  raw.model.elements.find(e => e.id === 'plat-cred').status = 'draft';
  const html = await renderPlat({ key: 'l', notation: 'c4', level: 'landscape', groups: { frames: true } }, raw);
  assert.match(html, /<g class="gframe gc-\d sketchy" data-frame="plat-cred">[\s\S]*?class="ch-outline"/);
});

test('preview: a new grouping is sketched with "+" on its chip', async () => {
  const p = previewModel(asBase(platRaw()), { delta: { 'archlens-delta': '1.0', model: { elements: [
    { id: 'plat-fraude', type: 'grouping', name: 'Plataforma de Fraude' },
    { id: 'antifraude', type: 'c4:softwareSystem', name: 'Antifraude', group: 'plat-fraude' },
  ] } } });
  const v = annotateView(resolveView(normalizeModel(p.raw), { key: 'l', notation: 'c4', level: 'landscape', groups: { frames: true } }, { keep: p.keep }), p);
  const html = renderHtml({ title: 't', views: [await layoutView(v)] });
  assert.match(html, /<g class="gframe gc-\d sketchy ch-added" data-frame="plat-fraude">[\s\S]*?m-added/);
});

test('a nesting parent is drawn before its children, with its name at the top and the tooltip of the child', async () => {
  const m = normalizeModel({ archlens: '2.0', name: 'N', model: {
    elements: [
      { id: 'bus', type: 'application-component', name: 'Barramento' },
      { id: 'bus.a', type: 'application-component', name: 'Adapter' },
    ],
    relationships: [{ from: 'bus', to: 'bus.a', type: 'aggregation', description: 'reúne adaptadores' }],
  } });
  const laid = await layoutView(resolveView(m, { key: 'n', notation: 'archimate', viewpoint: 'application', nesting: 'nested' }));
  const html = renderHtml({ title: 'N', views: [laid] });
  const parentAt = html.indexOf('data-node="bus"'), childAt = html.indexOf('data-node="bus.a"');
  assert.ok(parentAt > 0 && parentAt < childAt, 'parent first');
  assert.match(html, /class="node am parent[^"]*" data-node="bus"/);
  assert.match(html, /aria-label="Adapter[^"]*reúne adaptadores/);
});

const busNested = () => normalizeModel({ archlens: '2.0', name: 'N', model: {
  elements: [
    { id: 'bus', type: 'application-component', name: 'Barramento' },
    { id: 'bus.a', type: 'application-component', name: 'Adapter' },
    { id: 'bus.b', type: 'application-component', name: 'Bridge' },
  ],
  relationships: [
    { from: 'bus', to: 'bus.a', type: 'aggregation' }, { from: 'bus', to: 'bus.b', type: 'aggregation' },
    { from: 'bus.a', to: 'bus.b', type: 'flow' },
  ],
} });

test('nesting boxes are drawn below the edges, leaves above them (edges inside a box are not under its fill)', async () => {
  const laid = await layoutView(resolveView(busNested(), { key: 'n', notation: 'archimate', viewpoint: 'application', nesting: 'nested' }));
  const html = renderHtml({ title: 'N', views: [laid] });
  const edgesAt = html.indexOf('<g class="edges">');
  assert.ok(edgesAt > 0);
  assert.ok(html.indexOf('data-node="bus"') < edgesAt, 'parent before the edges');
  assert.ok(html.indexOf('data-node="bus.a"') > edgesAt && html.indexOf('data-node="bus.b"') > edgesAt, 'leaves after the edges');
  const order = [...html.matchAll(/class="node am[^"]*" data-node="([^"]+)"[^>]*style="--i:(\d+)"/g)].map(m => [m[1], +m[2]]);
  assert.deepEqual(order.map(o => o[1]).sort((a, b) => a - b), [0, 1, 2], 'one --i sequence across both node groups');
});

test('layer steps reveal a nested child with its outermost box\'s layer', async () => {
  const m = normalizeModel({ archlens: '2.0', name: 'X', model: { elements: [
    { id: 'srv', type: 'node', name: 'Servidor' },
    { id: 'app', type: 'application-component', name: 'App', parent: 'srv' },
    { id: 'proc', type: 'business-process', name: 'Vender' },
  ], relationships: [{ from: 'app', to: 'proc', type: 'serving' }] } });
  const laid = await layoutView(resolveView(m, { key: 'x', notation: 'archimate', viewpoint: 'layered', nesting: 'nested' }));
  assert.equal(laid.nodes.find(n => n.id === 'app').nestedIn, 'srv');
  const html = renderHtml({ title: 'X', views: [laid] });
  const data = JSON.parse(html.match(/<script id="archlens-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(data.views[0].nodes.app.band, 'technology');
  assert.equal(data.views[0].nodes.proc.band, 'business');
  const page = openPage(html); // the animation shows the bands one by one: App comes with the one it is drawn in
  const hidden = id => page.document.querySelector(`.node[data-node="${id}"]`).classList.contains('hidden-step');
  page.archlens.play();
  assert.deepEqual([page.document.querySelector('.caption').textContent, hidden('proc'), hidden('srv'), hidden('app')], ['NEGÓCIO', false, true, true]);
  page.close();
});

const containerView = async () => {
  const m = normalizeModel(asBase(raw()));
  return layoutView(resolveView(m, { key: 'k', notation: 'c4', level: 'container', scope: 'loja' }));
};

test('embed omits the page chrome and keeps the diagram', async () => {
  const html = renderHtml({ title: 'Loja Mini', views: [await containerView()], embed: true });
  for (const c of ['class="bar"', 'class="drawer"', 'class="legibility"']) assert.ok(!html.includes(c), c);
  assert.ok(html.includes('data-node="loja.api"'));
  assert.ok(html.includes('class="hovercard"'));
  assert.ok(html.includes('"embed":true'));
  assert.ok(html.includes(':root {--bar-h:0px}'), 'no blank band where the bar was');
  assert.ok(!renderHtml({ title: 'Loja Mini', views: [await containerView()] }).includes('--bar-h:0px'));
});

test('embed off is byte-identical to before', async () => {
  const views = [await containerView()];
  const html = renderHtml({ title: 'Loja Mini', views });
  assert.equal(html, renderHtml({ title: 'Loja Mini', views, embed: false }));
  // snapshot taken before embed existed; the interaction script itself had to grow, so compare the page without it
  // (and without the script's hash in the CSP, which changes with it, and the font, which tests/render-font.test.mjs checks)
  const noJs = h => h.replace(/<script>[\s\S]*<\/script>\n/, '<script></script>\n').replace(/'sha256-[^']*'/, "'sha256-'").replace(' font-src data:;', '').replace(/<style>@font-face[\s\S]*?<\/style>\n/, '');
  const before = readFileSync(new URL('./fixtures/render-page.html', import.meta.url), 'utf8');
  assert.equal(noJs(html), noJs(before));
  assert.ok(!html.includes('"embed"'), 'no embed key in the data when off');
});

test('hostData diz também os sistemas em volta; os dados da página, não', async () => {
  const v = await containerView();
  const { boundaries, stands, ...page } = hostData(v);
  assert.deepEqual(page, viewData(v));
  assert.deepEqual(boundaries, v.boundaries.map(b => b.id));
  // in C4 a line runs from who uses to who serves, between containers: only the ids tell which relationships it stands for
  for (const e of v.edges.filter(e => e.relIds?.length)) assert.deepEqual(stands[e.id].rels, e.relIds);
  assert.ok(Object.keys(stands).length > 0);
  assert.equal('stands' in viewData(v), false);
  assert.ok(v.boundaries.length > 0);
  assert.equal('boundaries' in viewData(v), false);
});

test('viewData is exported', async () => {
  const d = viewData(await containerView());
  assert.equal(d.nodes['loja.api'].name, 'API');
  assert.equal(typeof d.edges[0].help.sentence, 'string');
});

// ---- documentation tab
const docSpecs = [
  { key: 'a', notation: 'c4', level: 'container', scope: 'loja' },
  { key: 'b', notation: 'c4', level: 'container', scope: 'loja', title: 'Outra' },
];
const dataOf = h => JSON.parse(h.match(/<script id="archlens-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
/** The documentation block of a page, parsed; undefined when the page has none. */
const docsOf = h => { const m = h.match(/<script id="archlens-docs" type="application\/json">([\s\S]*?)<\/script>/); return m ? JSON.parse(m[1]) : undefined; };
const withDocs = async docs => (await renderViews(asBase(raw()), docSpecs, { docs })).html;

test('a documentação vai uma vez por nó, mesmo em várias visões', async () => {
  const html = await withDocs({ 'loja.api': 'Texto **marcador-unico**' });
  assert.equal(html.split('marcador-unico').length - 1, 1);
  assert.match(docsOf(html)['loja.api'], /<strong>marcador-unico<\/strong>/);
  assert.equal(dataOf(html).views.length, 2);
  assert.equal(dataOf(html).docs, undefined, 'the text stays out of the data parsed at load');
  assert.ok(html.indexOf('<script id="archlens-docs"') > html.indexOf('<script>'), 'the browser reaches the text after the page script');
});

test('a documentação nunca entra em viewData nem em raw', async () => {
  const html = await withDocs({ 'loja.api': 'segredo-de-doc' });
  for (const v of dataOf(html).views) assert.ok(!JSON.stringify(v).includes('segredo-de-doc'));
});

test('embed e prévia não levam a documentação', async () => {
  const views = [await containerView()];
  const embed = renderHtml({ title: 't', views, embed: true, docs: { 'loja.api': '<p>x</p>' } });
  assert.equal(docsOf(embed), undefined);
  const p = previewModel(asBase(raw()), { delta: { 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'r' }, model: { relationships: [{ from: 'cliente', to: 'loja.web', type: 'uses', description: 'Compra online' }] } } });
  const prev = (await renderViews(p.raw, docSpecs, { docs: { 'loja.api': 'x' }, preview: { ...p, label: 'p' } })).html;
  assert.doesNotMatch(prev, /archlens-source/);
  assert.match(prev, /preview-banner/);
  assert.equal(docsOf(prev), undefined);
});

test('</script> no texto não fecha o bloco de dados', async () => {
  const html = await withDocs({ 'loja.api': 'antes </script><script>alert(1)</script> depois' });
  assert.equal(html.split('<script id="archlens-docs"')[1].split('</script>')[0].includes('<script>'), false);
  const doc = docsOf(html)['loja.api'];
  assert.doesNotMatch(doc, /<script/i);
  assert.match(doc, /&lt;\/script&gt;/);
});

test('</script> cru no HTML da documentação não fecha o bloco dela', async () => {
  const html = renderHtml({ title: 't', views: [await containerView()], docs: { 'loja.api': '</script><script>alert(1)</script>' } });
  assert.equal(docsOf(html)['loja.api'], '</script><script>alert(1)</script>');
  assert.ok(!html.includes('alert(1)</script>'));
});

test('nó fora das visões não entra', async () => {
  const html = await withDocs({ 'loja.api': 'a', 'nao.existe': 'b', cliente: 'c' });
  const ids = new Set(dataOf(html).views.flatMap(v => Object.keys(v.nodes)));
  for (const id of Object.keys(docsOf(html))) assert.ok(ids.has(id), id);
  assert.equal(docsOf(html)['nao.existe'], undefined);
});

test('nó sem texto não ganha aba, e sem textos a página não tem o bloco da documentação', async () => {
  assert.equal(docsOf(await withDocs({ 'loja.api': '   ' })), undefined);
  assert.equal(docsOf(await withDocs({})), undefined);
  assert.equal(docsOf(await withDocs(undefined)), undefined);
  assert.ok(!(await withDocs({})).includes('<script id="archlens-docs"'));
  const html = await withDocs({ 'loja.api': 'x' });
  const page = openPage(html);
  const tabs = id => { page.archlens.trace(id); return page.document.querySelectorAll('.drawer-body [data-tab]').length; };
  assert.deepEqual([tabs('loja.api'), tabs('loja.web')], [2, 0]);
  page.close();
});

// ---------- lifecycle dashes and the "inferred" mark ----------

const marksBase = () => {
  const el = (id, name, extra = {}) => ({ id, name, type: 'application-component', c4: { kind: 'softwareSystem' }, ...extra });
  return { archlens: '2.0', name: 'marcas', views: [], model: { relationships: [], elements: [
    el('a', 'Confirmado'), el('b', 'Deduzido', { inferred: true }), el('c', 'Futuro', { status: 'planned' }), el('d', 'Futuro deduzido', { status: 'planned', inferred: true })] } };
};
const marksDelta = { 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'r', date: '2026-10-01' }, summary: 't',
  model: { relationships: [], elements: [{ id: 'e', type: 'c4:softwareSystem', name: 'Novíssimo', status: 'planned', inferred: true }] } };
/** The markup of one node of the page. */
const nodeOf = (html, id) => html.slice(html.indexOf(`data-node="${id}"`)).split(/<g class="node |<\/svg>/)[0];
const legendOf = html => html.match(/<div class="legend" hidden>(.*?)<\/div>/s)[1];

for (const spec of [{ key: 'v', notation: 'archimate', viewpoint: 'application' }, { key: 'v', notation: 'c4', level: 'landscape' }]) {
  test(`${spec.notation}: inferred is a mark, also with planned and in the sketch; the legend explains both`, async () => {
    const p = previewModel(marksBase(), { delta: marksDelta });
    const view = annotateView(resolveView(normalizeModel(p.raw), spec, { keep: p.keep }), p);
    const html = renderHtml({ title: 't', views: [await layoutView(view)] });
    const marked = ['a', 'b', 'c', 'd', 'e'].filter(id => nodeOf(html, id).includes('class="mark m-inferred"'));
    assert.deepEqual(marked, ['b', 'd', 'e']);
    assert.match(legendOf(html), /<b>planejado<\/b> — ainda não existe/);
    assert.match(legendOf(html), /<b>inferido<\/b> — deduzido, falta confirmar/);
    const css = html.match(/<style>(.*?)<\/style>/s)[1];
    assert.doesNotMatch(css, /\.node\.inferred \.shape\{[^}]*dasharray/);
    assert.match(css, /\.node\.st-planned \.shape\{stroke-dasharray:14 5/);
    assert.match(css, /\.node\.sketchy\.st-planned \.sk-line\{[^}]*stroke-dasharray:/);
  });
}

test('the legend leaves out planned and inferred when no node has them', async () => {
  const base = marksBase();
  base.model.elements.length = 1;
  const html = renderHtml({ title: 't', views: [await layoutView(resolveView(normalizeModel(base), { key: 'v', notation: 'archimate', viewpoint: 'application' }))] });
  assert.doesNotMatch(legendOf(html), /planejado|inferido/);
});

test('a nesting box keeps its inferred mark on the top row, before the title', async () => {
  const base = marksBase();
  base.model.elements.push({ id: 'b.x', name: 'Parte', type: 'application-component', parent: 'b', c4: { kind: 'container' } });
  const view = resolveView(normalizeModel(base), { key: 'v', notation: 'archimate', viewpoint: 'application', nesting: 'nested' });
  Object.assign(view.nodes.find(n => n.id === 'b'), { change: 'changed', pending: [{ n: 1, key: 'k', question: 'q' }] });
  const box = nodeOf(renderHtml({ title: 't', views: [await layoutView(view)] }), 'b');
  const marks = [...box.matchAll(/class="mark [^"]+"><circle cx="([\d.]+)" cy="([\d.]+)"/g)].map(m => [Number(m[1]), Number(m[2])]);
  const title = Number(box.match(/class="title" x="([\d.]+)"/)[1]);
  assert.equal(new Set(marks.map(m => m[0])).size, 3, 'three marks side by side');
  assert.equal(new Set(marks.map(m => m[1])).size, 1, 'on the same row');
  assert.ok(marks.every(([cx]) => cx + 11 < title), JSON.stringify({ marks, title }));
});

// ---------- questions about the view itself

const pendingView = async (...questions) => Object.assign(await containerView(), questions.length ? { pending: questions.map((question, i) => ({ n: i + 1, key: `view:k:${i}`, question })) } : {});

for (const embed of [false, true]) {
  test(`the view says which questions are about it (embed: ${embed})`, async () => {
    const page = async (...q) => renderHtml({ title: 't', views: [await pendingView(...q)], embed });
    const body = html => html.match(/<section class="view".*?<\/section>/s)[0];
    assert.ok((await page('Primeira?')).includes('.view-pending{position:absolute'), 'the page has the label\'s style');
    assert.ok(!(await page()).includes('.view-pending{'));
    const one = body(await page('Trocar "a" por <script>alert(1)</script>?'));
    assert.match(one, /class="view-pending"/);
    assert.match(one, /1 decisão pendente nesta visão/);
    assert.match(one, /Trocar &quot;a&quot; por &lt;script&gt;alert\(1\)&lt;\/script&gt;\?/);
    assert.match(one, /decisão pendente no plano/, 'the legend explains the mark');
    const two = body(await page('Primeira?', 'Segunda?'));
    assert.match(two, /2 decisões pendentes nesta visão/);
    assert.ok(two.includes('Primeira?') && two.includes('Segunda?'));
    assert.doesNotMatch(body(await page()), /view-pending|decisão pendente/);
  });
}

test('viewData carries the questions about the view', async () => {
  assert.deepEqual(viewData(await pendingView()).pending, []);
  assert.deepEqual(viewData(await pendingView('Primeira?')).pending.map(q => q.question), ['Primeira?']);
});

test('the page of a saved base says the revision it came from; embed and preview do not', async () => {
  const source = { revision: 12, updated: '2026-12-27', version: 'sha256:abc' };
  const views = (await renderViews(asBase(raw()), docSpecs)).laid;
  const page = opts => renderHtml({ title: 't', subtitle: 's', views, source, ...opts });
  assert.match(page(), /<span>s · revisão 12 · 2026-12-27<\/span>/);
  assert.match(page(), /<meta name="archlens-source" content="revision=12 version=sha256:abc">/);
  assert.match(page({ source: { revision: 0, version: 'sha256:abc' } }), /<span>s · revisão 0<\/span>/);
  for (const opts of [{ embed: true }, { preview: { label: 'p' } }]) assert.doesNotMatch(page(opts), /archlens-source|revisão 12/);
});

test('renderViews marks the page with the revision and the version of the base, not a preview', async () => {
  const base = { ...asBase(raw()), views: docSpecs, changelog: [{ id: 'a', date: '2026-01-02', summary: 'x' }] };
  const { html } = await renderViews(base, docSpecs, { docs: { 'loja.api': 'x' } });
  assert.ok(html.includes(`content="revision=1 version=${pageVersion({ raw: base, docs: { 'loja.api': 'x' } })}"`));
  assert.match(html, /revisão 1 · 2026-01-02/);
});
