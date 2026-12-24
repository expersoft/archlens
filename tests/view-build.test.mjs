import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeModel } from '../scripts/lib/model.mjs';
import { resolveView } from '../scripts/lib/query.mjs';
import { layoutView, legibility } from '../scripts/lib/layout.mjs';
import { buildView, viewAlerts, viewAlertInfo } from '../scripts/lib/view-build.mjs';
import { renderViews } from '../scripts/lib/build.mjs';
import { LIMITS } from '../scripts/lib/view-size.mjs';
import { asBase } from './helpers.mjs';

const model = () => normalizeModel(asBase(JSON.parse(readFileSync(new URL('./fixtures/shop.json', import.meta.url)))));
const spec = { key: 'k', notation: 'c4', level: 'container', scope: 'loja' };

test('buildView returns embedded html, data, nodes and timings', async () => {
  const r = await buildView(model(), spec);
  assert.ok(r.nodes.includes('loja.api'));
  assert.ok(!r.html.includes('class="bar"'));
  assert.ok(r.data.nodes['loja.api']);
  assert.ok(Number.isInteger(r.ms.resolve) && r.ms.resolve >= 0);
  assert.ok(Array.isArray(r.alerts));
  assert.ok(r.layoutStyle === null || typeof r.layoutStyle === 'string');
});

test('buildView rejects an empty view with E_VIEW_EMPTY', async () => {
  await assert.rejects(buildView(model(), { key: 'v', notation: 'c4', level: 'landscape', status: ['retired'] }), e => e.code === 'E_VIEW_EMPTY');
});

test('viewAlerts warns above 40 nodes', async () => {
  const view = resolveView(model(), spec);
  const laid = await layoutView(view);
  const big = { ...view, nodes: Array.from({ length: 41 }, (_, i) => ({ id: `n${i}` })) };
  const a = viewAlerts(big, laid);
  assert.ok(a.some(s => s.includes('41 nós') && s.includes('focus/depth')));
});

test('viewAlertInfo marca size e legibility com os mesmos textos de viewAlerts', async () => {
  const view = resolveView(model(), spec);
  const laid = await layoutView(view);
  const big = { ...view, nodes: Array.from({ length: 41 }, (_, i) => ({ id: `n${i}` })) };
  const wide = { ...laid, width: 40000, height: 20000, layoutNote: 'nota' };
  const info = viewAlertInfo(big, wide);
  assert.deepEqual(info.map(a => a.kind), ['size', 'layout', 'legibility']);
  assert.equal(info[0].nodes, 41);
  assert.equal(typeof info[2].minFontPx, 'number');
  assert.equal(info[2].nodes, 41);
  assert.deepEqual(info.map(a => a.text), viewAlerts(big, wide));
});

test('viewAlerts devolve só o texto de legibilidade numa visão larga', async () => {
  const view = resolveView(model(), spec);
  const laid = await layoutView(view);
  const wide = { ...laid, width: 40000, height: 20000 };
  const [key] = [view.key ?? laid.key];
  assert.deepEqual(viewAlerts(view, wide), [`"${key}": ${legibilityText(wide)}`]);
});

test('buildView devolve alertInfo coerente com alerts', async () => {
  const r = await buildView(model(), spec);
  assert.deepEqual(r.alertInfo.map(a => a.text), r.alerts);
});

function legibilityText(laid) { return legibility(laid, 1920, 1080 - 56).suggestion; }

// ---------- cada visão por si, com mapa resumido quando não cabe

const shopRaw = () => asBase(JSON.parse(readFileSync(new URL('./fixtures/shop.json', import.meta.url))));
/** Dois sistemas ligados, cada um na sua unidade (ou sem unidade nenhuma, com `units` false). */
const pairRaw = ({ units = true } = {}) => {
  const group = id => (units ? { group: id } : {});
  return asBase({ name: 'Par', model: {
    elements: [
      ...(units ? [{ id: 'vendas', type: 'grouping', name: 'Vendas' }, { id: 'frete', type: 'grouping', name: 'Frete' }] : []),
      { id: 's1', type: 'application-component', name: 'Loja', c4: { kind: 'softwareSystem' }, ...group('vendas') },
      { id: 's2', type: 'application-component', name: 'Entrega', c4: { kind: 'softwareSystem' }, ...group('frete') },
    ],
    relationships: [{ id: 'r', from: 's2', to: 's1', type: 'serving' }],
  } });
};
const LAND = { key: 'land', title: 'Panorama', notation: 'c4', level: 'landscape' };
const CTX = { key: 'ctx', title: 'Contexto', notation: 'c4', level: 'context', scope: 's1' };
const NONE_FITS = { ...LIMITS, c4: { nodes: 1, edges: 1 } };
const stackOverflow = () => new RangeError('Maximum call stack size exceeded');
const failing = (key, error) => async view => { if (view.key === key) throw error; return layoutView(view); };
const keysIn = html => JSON.parse(/<script id="archlens-data"[^>]*>(.*?)<\/script>/s.exec(html)[1]).views.map(v => v.key);

test('renderViews: uma visão que falha não impede as outras', async () => {
  const boom = new TypeError('quebrou em /home/ana/<b>x</b>');
  const seen = [];
  const r = await renderViews(pairRaw(), [{ ...LAND, title: 'Pano <i>' }, CTX], { draw: failing('land', boom), onError: e => seen.push(e) });
  assert.deepEqual(r.failed, [{ key: 'land', title: 'Pano <i>', reason: 'erro inesperado ao desenhar a visão' }]);
  assert.deepEqual(r.summarized, []);
  assert.deepEqual(r.laid.map(v => v.key), ['ctx']);
  assert.deepEqual(keysIn(r.html), ['ctx']);
  const notice = /<details class="failed-views".*?<\/details>/s.exec(r.html)[0];
  assert.match(notice, /Pano &lt;i&gt;/);
  assert.match(notice, /erro inesperado ao desenhar a visão/);
  assert.ok(!r.html.includes('/home/ana'), 'a página não leva o caminho da máquina');
  assert.deepEqual(seen, [{ key: 'land', error: boom }]);
  assert.ok(r.warnings.some(w => w.startsWith('  aviso: visão "land"') && w.includes('quebrou em')));
});

test('renderViews: visão salva com id inexistente entra em failed e as boas são geradas', async () => {
  const r = await renderViews(pairRaw(), [{ ...CTX, key: 'velha', title: undefined, scope: 'sumiu' }, CTX]);
  assert.deepEqual(r.failed.map(f => [f.key, f.title]), [['velha', 'velha']]);
  assert.match(r.failed[0].reason, /sumiu/);
  assert.deepEqual(keysIn(r.html), ['ctx']);
});

test('renderViews: visão que não cabe entra como mapa; com full, como diagrama', async () => {
  const drawn = [];
  const draw = view => { drawn.push(view.key); return layoutView(view); };
  const map = await renderViews(pairRaw(), [LAND], { limits: NONE_FITS, draw });
  assert.deepEqual(map.summarized, [{ key: 'land', title: 'Panorama', nodes: 2, edges: 1 }]);
  assert.deepEqual(map.failed, []);
  assert.deepEqual(map.laid[0].nodes.map(n => n.id).sort(), ['frete', 'vendas']);
  assert.match(map.html, /Mapa resumido: a visão completa tem 2 caixas e 1 ligação/);
  assert.ok(map.warnings.some(w => w.startsWith('  aviso: "land": Mapa resumido: a visão completa tem 2 caixas e 1 ligação') && w.includes('--full')));
  assert.deepEqual(drawn, [], 'draw é só para a visão completa');
  const full = await renderViews(pairRaw(), [LAND], { limits: NONE_FITS, draw, full: true });
  assert.deepEqual(full.summarized, []);
  assert.deepEqual(full.laid[0].nodes.map(n => n.id).sort(), ['s1', 's2']);
  assert.deepEqual(drawn, ['land']);
  assert.ok(!full.html.includes('failed-views'), 'sem falha, a página não muda');
});

test('renderViews: visão que não cabe e só tem lista entra em failed com o motivo', async () => {
  const r = await renderViews(pairRaw({ units: false }), [LAND, { key: 'imp', notation: 'archimate', viewpoint: 'application' }], { limits: NONE_FITS });
  assert.deepEqual(r.failed, [{ key: 'land', title: 'Panorama', reason: 'grande demais e sem unidades para resumir' }]);
  assert.deepEqual(keysIn(r.html), ['imp']);
});

test('renderViews: pilha, tempo ou memória no desenho viram mapa, com o motivo', async () => {
  for (const [error, reason] of [
    [stackOverflow(), /desenho grande demais/],
    [Object.assign(new Error('x'), { code: 'E_VIEW_TIMEOUT' }), /tempo/],
    [Object.assign(new Error('x'), { code: 'E_VIEW_MEMORY' }), /memória/],
  ]) {
    const r = await renderViews(pairRaw(), [LAND], { full: true, draw: failing('land', error) });
    assert.deepEqual(r.failed, []);
    const [{ reason: why, ...rest }] = r.summarized;
    assert.deepEqual(rest, { key: 'land', title: 'Panorama', nodes: 2, edges: 1 });
    assert.match(why, reason);
    const list = await renderViews(pairRaw({ units: false }), [LAND, CTX], { draw: failing('land', error) });
    assert.deepEqual(list.summarized, []);
    assert.equal(list.failed[0].key, 'land');
    assert.match(list.failed[0].reason, reason);
    assert.match(list.failed[0].reason, /sem unidades para resumir/);
  }
});

test('renderViews: erro depois do draw (alertas, resumo, mapa ou HTML) tira só aquela visão', async () => {
  const cases = {
    // sem `lines` na caixa, os alertas passam e o HTML da visão quebra
    html: { draw: async v => { const l = await layoutView(v); return v.key === 'land' ? { ...l, nodes: l.nodes.map(n => ({ ...n, lines: undefined })) } : l; } },
    alertas: { draw: async v => (v.key === 'land' ? { get layoutNote() { throw new Error('alerta'); } } : layoutView(v)) },
    'draw sem resultado': { draw: async v => (v.key === 'land' ? undefined : layoutView(v)) },
  };
  for (const [name, opts] of Object.entries(cases)) {
    const seen = [];
    const r = await renderViews(pairRaw(), [LAND, CTX], { ...opts, onError: e => seen.push(e.key) });
    assert.deepEqual(r.failed, [{ key: 'land', title: 'Panorama', reason: 'erro inesperado ao desenhar a visão' }], name);
    assert.deepEqual(r.summarized, [], name);
    assert.deepEqual(r.laid.map(v => v.key), ['ctx'], name);
    assert.deepEqual(keysIn(r.html), ['ctx'], name);
    assert.match(r.html, /1 visão\(ões\) · archlens/, name);
    assert.deepEqual(seen, ['land'], name);
  }
  // o resumo quebra: o erro do draw e o do resumo vão para o log, e a visão fica só em failed
  const seen = [];
  const draw = async v => { if (v.key !== 'land') return layoutView(v); Object.defineProperty(v, 'title', { get() { throw new Error('resumo'); } }); throw stackOverflow(); };
  const r = await renderViews(pairRaw(), [LAND, CTX], { draw, onError: e => seen.push(e.error.message) });
  assert.deepEqual(r.failed.map(f => [f.key, f.title]), [['land', 'Panorama']]);
  assert.deepEqual(r.summarized, []);
  assert.deepEqual(keysIn(r.html), ['ctx']);
  assert.deepEqual(seen, ['Maximum call stack size exceeded', 'resumo']);
});

test('renderViews: o motivo não traz o código nem caminho da máquina; código não previsto vira texto genérico', async () => {
  const crash = Object.assign(new Error('E_VIEW_CRASH: /home/ana/worker.mjs parou'), { code: 'E_VIEW_CRASH' });
  const r = await renderViews(pairRaw(), [LAND, { ...CTX, key: 'velha', scope: 'sumiu' }, CTX], { draw: failing('land', crash) });
  assert.equal(r.failed[0].reason, 'erro inesperado ao desenhar a visão');
  assert.match(r.failed[1].reason, /^scope "sumiu" não existe/);
  assert.doesNotMatch(r.html, /\/home\/ana|E_VIEW_CRASH|E_UNKNOWN_REF/);
  assert.ok(r.warnings.some(w => w.includes('E_VIEW_CRASH')), 'o aviso da CLI traz o erro original');
});

test('renderViews: outro RangeError não é tamanho: entra em failed', async () => {
  const r = await renderViews(pairRaw(), [LAND, CTX], { draw: failing('land', new RangeError('Invalid array length')) });
  assert.deepEqual(r.summarized, []);
  assert.deepEqual(r.failed.map(f => f.key), ['land']);
});

test('renderViews: todas falharam → E_BUILD_VIEW; modelo inválido e nenhuma com conteúdo recusam como hoje', async () => {
  const gone = { ...CTX, scope: 'sumiu' };
  await assert.rejects(renderViews(pairRaw(), [gone, { ...gone, key: 'outra' }]),
    e => e.code === 'E_BUILD_VIEW' && e.failed.length === 2 && e.warnings.length === 2);
  const empty = { key: 'vazia', notation: 'c4', level: 'landscape', status: ['retired'] };
  await assert.rejects(renderViews(pairRaw(), [empty]), e => e.code === 'E_BUILD_EMPTY');
  const bad = shopRaw();
  bad.model.relationships.push({ from: 'loja', to: 'nao-existe', type: 'serving' });
  await assert.rejects(renderViews(bad, [LAND]), e => e.code === 'E_BUILD_INVALID');
});

test('buildView: visão que não cabe devolve o mapa e o resumo; com full, o diagrama', async () => {
  const m = normalizeModel(pairRaw());
  const map = await buildView(m, LAND, { limits: NONE_FITS });
  assert.equal(map.summary.kind, 'map');
  assert.ok(!('view' in map.summary));
  assert.deepEqual(map.summary.full, { nodes: 2, edges: 1 });
  assert.deepEqual(map.nodes.sort(), ['frete', 'vendas']);
  assert.deepEqual(Object.keys(map.data.nodes).sort(), ['frete', 'vendas']);
  assert.match(map.html, /data-node="vendas"/);
  const full = await buildView(m, LAND, { limits: NONE_FITS, full: true });
  assert.ok(!('summary' in full));
  assert.deepEqual(full.nodes.sort(), ['s1', 's2']);
});

test('buildView: sem unidades, a visão que não cabe devolve só a lista', async () => {
  const r = await buildView(normalizeModel(pairRaw({ units: false })), LAND, { limits: NONE_FITS });
  assert.equal(r.summary.kind, 'list');
  assert.equal(r.html, null);
  assert.equal(r.data, null);
  assert.deepEqual(r.nodes, []);
  assert.equal(r.summary.systems.length, 2);
});

test('renderViews: desenho cancelado interrompe tudo, em vez de tirar só a visão', async () => {
  const cancelled = Object.assign(new Error('o desenho foi cancelado'), { code: 'E_VIEW_CANCELLED' });
  const seen = [];
  await assert.rejects(renderViews(pairRaw(), [CTX, LAND, { ...CTX, key: 'depois' }], { draw: failing('land', cancelled), onError: e => seen.push(e.key) }), cancelled);
  assert.deepEqual(seen, []);
});
