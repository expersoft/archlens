import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { wrap, layoutView, frameChipWidth, MAX_ROUTING } from '../scripts/lib/layout.mjs';
import { normalizeModel } from '../scripts/lib/model.mjs';
import { resolveView } from '../scripts/lib/query.mjs';
import { asBase } from './helpers.mjs';

test('wrap honours "\\n" as a forced line break', () => {
  assert.deepEqual(wrap('Autorizador\n(Odin)', 20, 248, 3), ['Autorizador', '(Odin)']);
});

test('wrap still word-wraps each forced line and caps at maxLines', () => {
  const lines = wrap('Cache de Cartões e Portadores\n(Sleipnir)', 20, 248, 3);
  assert.deepEqual(lines, ['Cache de Cartões e', 'Portadores', '(Sleipnir)']);
  const capped = wrap('a\nb\nc\nd', 20, 248, 3);
  assert.equal(capped.length, 3);
  assert.ok(capped[2].endsWith('…'));
});

test('wrap without "\\n" is unchanged', () => {
  assert.deepEqual(wrap('Autorizador (Odin)', 20, 248, 3), ['Autorizador (Odin)']);
});

// Frame layout tests
const plat = () => normalizeModel(asBase(JSON.parse(readFileSync(new URL('./fixtures/platforms.json', import.meta.url)))));
const inside = (a, b) => a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && a.x + a.w <= b.x + b.w + 0.5 && a.y + a.h <= b.y + b.h + 0.5;
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test('C4 landscape: each member sits inside its frame, loose elements outside every frame', async () => {
  const laid = await layoutView(resolveView(plat(), { key: 'l', notation: 'c4', level: 'landscape', groups: { frames: true } }));
  assert.deepEqual(laid.frames.map(f => f.id).sort(), ['plat-aut', 'plat-cred']);
  for (const n of laid.nodes) {
    if (n.group) assert.ok(inside(n, laid.frames.find(f => f.id === n.group)), n.id);
    else for (const f of laid.frames) assert.ok(!overlaps(n, f), `${n.id} outside ${f.id}`);
  }
});

test('C4 container: the opened boundary sits inside the frame of its group', async () => {
  const laid = await layoutView(resolveView(plat(), { key: 'c', notation: 'c4', level: 'container', scope: 'autorizador', groups: { frames: true } }));
  const frame = laid.frames.find(f => f.id === 'plat-aut');
  assert.ok(inside(laid.boundaries[0], frame));
  assert.ok(inside(laid.nodes.find(n => n.id === 'motor'), laid.frames.find(f => f.id === 'plat-cred')));
});

test('C4: a container with its own group stays inside the opened boundary', async () => {
  const r = JSON.parse(readFileSync(new URL('./fixtures/platforms.json', import.meta.url)));
  r.model.elements.find(e => e.id === 'autorizador').children[1].group = 'plat-cred';
  const laid = await layoutView(resolveView(normalizeModel(asBase(r)), { key: 'c', notation: 'c4', level: 'container', scope: 'autorizador', groups: { frames: true } }));
  assert.ok(inside(laid.nodes.find(n => n.id === 'autorizador.regras'), laid.boundaries[0]));
});

test('C4 without frames lays out exactly as before', async () => {
  const laid = await layoutView(resolveView(plat(), { key: 'l', notation: 'c4', level: 'landscape' }));
  assert.deepEqual(laid.frames, []);
});

const amSpec = extra => ({ key: 'g', notation: 'archimate', viewpoint: 'layered', granularity: 'system', groups: { only: ['plat-aut', 'plat-cred'] }, ...extra });

for (const style of ['flow', 'bands-flow']) {
  test(`ArchiMate ${style}: one frame per group × layer, inside its band, around its members`, async () => {
    const laid = await layoutView(resolveView(plat(), amSpec({ layout: { style } })));
    assert.equal(laid.layoutStyle, style);
    assert.deepEqual(laid.frames.map(f => `${f.id}@${f.layer}`).sort(),
      ['plat-aut@application', 'plat-aut@business', 'plat-aut@technology', 'plat-cred@application', 'plat-cred@business']);
    for (const f of laid.frames) {
      const band = laid.bands.find(b => b.layer === f.layer);
      if (!band.vertical) assert.ok(f.y >= band.y - 0.5 && f.y + f.h <= band.y + band.height + 0.5, `${f.key} inside its band`);
      for (const n of laid.nodes.filter(n => n.group === f.id && n.layer === f.layer)) assert.ok(inside(n, f), `${n.id} in ${f.key}`);
    }
  });
}

test('ArchiMate: "bands" cannot draw frames, so it switches to bands-flow and says so; auto never picks bands', async () => {
  const asked = await layoutView(resolveView(plat(), amSpec({ layout: { style: 'bands' } })));
  assert.equal(asked.layoutStyle, 'bands-flow');
  assert.match(asked.layoutNote, /bands/);
  const auto = await layoutView(resolveView(plat(), amSpec()));
  assert.notEqual(auto.layoutStyle, 'bands');
  assert.ok(!('bands' in (auto.layoutScores ?? {})));
});

test('ArchiMate: frames only in the layers the view shows', async () => {
  const laid = await layoutView(resolveView(plat(), amSpec({ viewpoint: 'custom', layers: ['business', 'application'], layout: { style: 'bands-flow' } })));
  assert.ok(laid.frames.every(f => ['business', 'application'].includes(f.layer)));
});

test('ArchiMate without frames lays out as before', async () => {
  const laid = await layoutView(resolveView(plat(), { key: 'l', notation: 'archimate', viewpoint: 'layered', granularity: 'system', layout: { style: 'flow' } }));
  assert.deepEqual(laid.frames, []);
});

test('frames are at least as wide as their chip and stay inside the canvas margin', async () => {
  const platRaw = () => JSON.parse(readFileSync(new URL('./fixtures/platforms.json', import.meta.url)));
  const specs = [
    { key: 'l', notation: 'c4', level: 'landscape', groups: { frames: true } },
    { key: 'g', notation: 'archimate', viewpoint: 'layered', granularity: 'system', groups: { only: ['plat-aut', 'plat-cred'] }, layout: { style: 'flow' } },
    { key: 'g', notation: 'archimate', viewpoint: 'layered', granularity: 'system', groups: { only: ['plat-aut', 'plat-cred'] }, layout: { style: 'bands-flow' } },
  ];
  for (const spec of specs) {
    const laid = await layoutView(resolveView(normalizeModel(asBase(platRaw())), spec));
    assert.ok(laid.frames.length > 0, spec.layout?.style ?? spec.notation);
    for (const f of laid.frames) {
      const tag = `${spec.notation}/${spec.layout?.style} ${f.id}`;
      assert.ok(f.w >= frameChipWidth(f.name, spec.notation === 'archimate') + 28, `${tag} width ${f.w}`);
      assert.ok(f.x >= 16 && f.x + f.w <= laid.width - 16, `${tag} horizontal ${f.x}..${f.x + f.w} of ${laid.width}`);
      assert.ok(f.y >= 0 && f.y + f.h <= laid.height, `${tag} vertical`);
    }
  }
});

test('a frame in a preview is wide enough for its chip with the change mark', async () => {
  const raw = JSON.parse(readFileSync(new URL('./fixtures/platforms.json', import.meta.url)));
  // one member and a long-ish name: the chip (not the members) decides the frame width
  raw.model.elements.find(e => e.id === 'plat-cred').name = 'Plataforma de Crédito Digital';
  delete raw.model.elements.find(e => e.id === 'limites').group;
  const v = resolveView(normalizeModel(asBase(raw)), { key: 'l', notation: 'c4', level: 'landscape', groups: { frames: true } });
  v.groups.find(g => g.id === 'plat-cred').change = 'added';
  const laid = await layoutView(v);
  const fr = laid.frames.find(f => f.id === 'plat-cred');
  assert.ok(fr.w >= frameChipWidth(fr.name, false, true) + 28, `width ${fr.w}`);
});

const odinNested = () => normalizeModel({ archlens: '2.0', name: 'Odin', model: {
  elements: [
    { id: 'plat', type: 'grouping', name: 'Mensageria' },
    { id: 'odin', type: 'application-component', name: 'Odin', c4: { kind: 'softwareSystem' }, group: 'plat' },
    { id: 'odin.api', type: 'application-component', name: 'odin-api', parent: 'odin', c4: { kind: 'container' } },
    { id: 'odin.worker', type: 'application-component', name: 'odin-message-worker', parent: 'odin', c4: { kind: 'container' } },
    { id: 'odin.api.rest', type: 'application-component', name: 'REST', parent: 'odin.api', c4: { kind: 'component' } },
    { id: 'svc', type: 'application-service', name: 'Envio de Notificações' },
    { id: 'crm', type: 'application-component', name: 'CRM', c4: { kind: 'softwareSystem' } },
    { id: 'kafka', type: 'system-software', name: 'Kafka' },
  ],
  relationships: [
    { from: 'odin.api', to: 'svc', type: 'realization' },
    { from: 'svc', to: 'crm', type: 'serving' },
    { from: 'kafka', to: 'odin.worker', type: 'serving' },
    { from: 'odin.api', to: 'odin.worker', type: 'flow' },
  ],
} });
const box = (laid, id) => laid.nodes.find(n => n.id === id);
const onBorder = (p, b) => Math.abs(p.x - b.x) < 2 || Math.abs(p.x - b.x - b.w) < 2 || Math.abs(p.y - b.y) < 2 || Math.abs(p.y - b.y - b.h) < 2;

for (const style of ['flow', 'bands-flow']) {
  test(`nested ArchiMate (${style}): children inside their parent, parents marked, edges start on the right boxes`, async () => {
    const view = resolveView(odinNested(), { key: 'n', notation: 'archimate', viewpoint: 'implementation-deployment', nesting: 'nested', groups: { frames: true }, layout: { style } });
    const laid = await layoutView(view);
    assert.ok(inside(box(laid, 'odin.api'), box(laid, 'odin')));
    assert.ok(inside(box(laid, 'odin.api.rest'), box(laid, 'odin.api')));
    assert.ok(inside(box(laid, 'odin.worker'), box(laid, 'odin')));
    assert.ok(box(laid, 'odin').isParent && box(laid, 'odin.api').isParent && !box(laid, 'odin.worker').isParent);
    assert.ok(!overlaps(box(laid, 'odin.api'), box(laid, 'odin.worker')));
    const frame = laid.frames.find(f => f.id === 'plat');
    assert.ok(inside(box(laid, 'odin'), frame), 'the parent sits in its grouping frame');
    for (const e of laid.edges) {
      assert.ok(e.points.length >= 2, e.id);
      assert.ok(onBorder(e.points[0], box(laid, e.from)) && onBorder(e.points.at(-1), box(laid, e.to)), `${style} ${e.id}`);
    }
  });
}

test('nested ArchiMate: "bands" falls back to bands-flow with a note; auto never picks bands', async () => {
  const spec = { key: 'n', notation: 'archimate', viewpoint: 'implementation-deployment', nesting: 'nested' };
  const laid = await layoutView(resolveView(odinNested(), { ...spec, layout: { style: 'bands' } }));
  assert.equal(laid.layoutStyle, 'bands-flow');
  assert.match(laid.layoutNote, /aninhamento/);
  const auto = await layoutView(resolveView(odinNested(), spec));
  assert.ok(!('bands' in auto.layoutScores));
});

test('a nesting box is at least as wide as its title (plus the icon)', async () => {
  const name = 'Plataforma de Crédito Digital do Banco';
  const m = normalizeModel({ archlens: '2.0', name: 'L', model: { elements: [
    { id: 'p', type: 'application-component', name },
    { id: 'p.a', type: 'application-component', name: 'A', parent: 'p' },
  ], relationships: [] } });
  for (const style of ['flow', 'bands-flow']) {
    const laid = await layoutView(resolveView(m, { key: 'l', notation: 'archimate', viewpoint: 'application', nesting: 'nested', layout: { style } }));
    const p = laid.nodes.find(n => n.id === 'p');
    assert.ok(p.isParent);
    assert.ok(p.w >= 14 + name.length * 17 * 0.56 + 44, `${style}: ${p.w}`);
  }
});

// ---------- posicionamento dos nós ----------

// O mesmo módulo que o layout carrega: espiar o protótipo alcança a instância dele.
const ELK = createRequire(import.meta.url)('../scripts/vendor/elk.bundled.js');

/** Estratégia pedida ao ELK na primeira chamada; o espião interrompe ali, sem pagar o cálculo. */
async function placementStrategy(t, view) {
  const stop = new Error('espiado');
  const spy = t.mock.method(ELK.prototype, 'layout', () => Promise.reject(stop));
  await assert.rejects(layoutView(view), e => e === stop);
  return spy.mock.calls[0].arguments[0].layoutOptions['elk.layered.nodePlacement.strategy'];
}

const viewOf = (notation, nodes, edges, extra = {}) => ({
  notation,
  nodes: Array.from({ length: nodes }, (_, i) => ({ id: `n${i}`, name: `N${i}`, type: 'application-component', layer: 'application', c4Label: 'Sistema', tags: [] })),
  edges: Array.from({ length: edges }, (_, i) => ({ id: `e${i}`, from: `n${i % nodes}`, to: `n${(i + 1) % nodes}`, type: 'serving', label: '' })),
  boundaries: [], ...extra,
});

test('C4 com 60 caixas e 120 linhas mantém NETWORK_SIMPLEX', async t => {
  assert.equal(await placementStrategy(t, viewOf('c4', 60, 120)), 'NETWORK_SIMPLEX');
});

test('C4 com 61 caixas usa BRANDES_KOEPF', async t => {
  assert.equal(await placementStrategy(t, viewOf('c4', 61, 1)), 'BRANDES_KOEPF');
});

test('C4 com 121 linhas usa BRANDES_KOEPF', async t => {
  assert.equal(await placementStrategy(t, viewOf('c4', 2, 121)), 'BRANDES_KOEPF');
});

test('ArchiMate com 61 caixas mantém NETWORK_SIMPLEX', async t => {
  const view = viewOf('archimate', 61, 121, { layers: ['application'], layout: { style: 'flow' } });
  assert.equal(await placementStrategy(t, view), 'NETWORK_SIMPLEX');
});

// ---------- custo do roteamento em bands-flow ----------

/**
 * Duas camadas de `n` caixas, com uma linha de cada caixa à da outra camada. Com `chained`, cada camada vira uma corrente
 * com rótulos: a tela fica muito larga (custo alto na conta), mas as rotas são quase retas (desenho rápido no teste).
 */
const twoLayers = (n, { chained = false, ...extra } = {}) => {
  const layers = ['business', 'application'];
  const each = f => Array.from({ length: n }, (_, i) => f(i));
  const chain = layer => each(i => ({ id: `${layer}-e${i}`, from: `${layer}${i}`, to: `${layer}${i + 1}`, type: 'serving', label: 'envia o pedido para a próxima etapa' })).slice(0, -1);
  return {
    notation: 'archimate', layers, boundaries: [],
    nodes: layers.flatMap(layer => each(i => ({ id: `${layer}${i}`, name: `N${i}`, type: layer === 'business' ? 'business-process' : 'application-component', layer, tags: [], group: 'g' }))),
    edges: [...(chained ? layers.flatMap(chain) : []), ...each(i => ({ id: `x${i}`, from: `application${i}`, to: `business${i}`, type: 'serving', label: '' }))],
    ...extra,
  };
};
/** Custo do roteamento de um desenho pronto: linhas entre camadas × células da grade de 10 px. */
const routingCost = (laid, cross) => cross * (Math.ceil(laid.width / 10) + 1) * (Math.ceil(laid.height / 10) + 1);

test('auto: bands-flow caro sai da disputa', async () => {
  const laid = await layoutView(twoLayers(90));
  assert.ok(laid.layoutAuto);
  assert.deepEqual(Object.keys(laid.layoutScores).sort(), ['bands', 'flow']);
  assert.ok(['bands', 'flow'].includes(laid.layoutStyle));
});

test('auto: bands-flow barato continua na disputa', async () => {
  const laid = await layoutView(twoLayers(8));
  assert.ok('bands-flow' in laid.layoutScores);
});

test('bands-flow pedido na visão é desenhado mesmo caro', async () => {
  const laid = await layoutView(twoLayers(48, { chained: true, layout: { style: 'bands-flow' } }));
  assert.equal(laid.layoutStyle, 'bands-flow');
  assert.equal(laid.edges.length, 47 * 2 + 48);
  assert.ok(routingCost(laid, 48) > MAX_ROUTING, 'a visão de teste precisa passar do limite');
});

test('bands com molduras continua caindo em bands-flow, sem limite', async () => {
  const laid = await layoutView(twoLayers(48, { chained: true, layout: { style: 'bands' }, groups: [{ id: 'g', name: 'Grupo' }] }));
  assert.equal(laid.layoutStyle, 'bands-flow');
  assert.match(laid.layoutNote, /molduras/);
  assert.equal(laid.frames.length, 2);
  assert.ok(routingCost(laid, 48) > MAX_ROUTING, 'a visão de teste precisa passar do limite');
});
