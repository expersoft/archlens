import test from 'node:test';
import assert from 'node:assert/strict';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBaseRegistry, navHelpers } from './bases.ts';
import { normalizeModel } from '../../../scripts/lib/model.ts';
import { resolveView } from '../../../scripts/lib/query.ts';
import { renderSpec, createViewCache } from './views.ts';
import { actionsFor, flipSpec, folderView, titleFor } from './navigation.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const ex = n => join(root, 'examples', n, 'architecture');
const reg = createBaseRegistry({ port: 1, bases: [
  { id: 'loja', path: ex('loja-online') }, { id: 'tele', path: ex('telemedicina') }] }, { checkMs: 100000 });
await reg.ready;
const loja = reg.get('loja');
const tele = reg.get('tele');
test.after(() => reg.close());

const flat = acts => acts.flatMap(a => [a, ...(a.sub ? flat(a.sub) : [])]);

test('softwareSystem: Abrir containers primeiro, com Contexto (C4)', () => {
  const acts = actionsFor(loja, 'loja');
  assert.equal(acts[0].label, 'Abrir containers');
  assert.equal(acts[0].primary, true);
  assert.equal(acts[0].spec.level, 'container');
  assert.ok(acts.some(a => a.label === 'Contexto (C4)'));
  assert.ok(acts.some(a => a.label === 'Matriz de dependência' && a.matrix));
});

test('Quem depende: Todos (n) e sem tipos de motivação', () => {
  const acts = actionsFor(tele, 'tele.api');
  const dep = acts.find(a => a.label.startsWith('Quem depende'));
  assert.ok(dep, 'esperava Quem depende');
  assert.match(dep.sub[0].label, /^Todos \(/);
  for (const s of dep.sub.slice(1)) {
    assert.ok(!['goal', 'requirement', 'principle'].includes(s.spec.types?.[0]));
  }
  assert.equal(actionsFor(tele, 'nao-existe').length, 0);
});

test('flipSpec e titleFor', () => {
  assert.deepEqual(flipSpec(loja, { notation: 'archimate', anchor: 'loja.pedidos', viewpoint: 'layered' }),
    { notation: 'c4', level: 'container', scope: 'loja', focus: ['loja.pedidos'], depth: 1 });
  assert.deepEqual(flipSpec(loja, { notation: 'archimate', viewpoint: 'application' }), { notation: 'c4', level: 'landscape' });
  assert.deepEqual(flipSpec(loja, { notation: 'c4', level: 'landscape' }),
    { notation: 'archimate', viewpoint: 'application', granularity: 'container' });
  assert.equal(flipSpec(loja, { notation: 'c4', level: 'container', scope: 'loja' }).anchor, 'loja');
  assert.equal(titleFor(loja, { notation: 'c4', level: 'container', scope: 'loja' }), 'Containers de Plataforma de E-commerce');
});

const FULL = process.env.GUI_SWEEP === 'full';
const MODE = FULL ? 'varredura' : 'amostra';

test(`${MODE}: ações e trocas de notação renderizam`, { timeout: 300000 }, async t => {
  const cache = createViewCache(100000);
  const times = [];
  let failures = 0;
  const run = async (ctx, where, spec) => {
    const t0 = performance.now();
    try { await renderSpec(ctx, spec, cache); } catch (e) {
      failures++; t.diagnostic(`FALHA ${ctx.id}/${where}: ${e.message} ${JSON.stringify(spec)}`);
    }
    times.push(performance.now() - t0);
  };
  for (const ctx of [loja, tele]) {
    const ids = [...ctx.model.elements.keys()].sort();
    for (const [i, id] of ids.entries()) {
      if (!FULL && i % 5 !== 0) continue;
      for (const a of flat(actionsFor(ctx, id))) {
        if (!a.spec) continue;
        await run(ctx, `${id}/${a.label}`, a.spec);
        await run(ctx, `${id}/${a.label}/flip`, flipSpec(ctx, a.spec));
      }
    }
  }
  times.sort((a, b) => a - b);
  const p95 = times[Math.floor(times.length * 0.95)];
  t.diagnostic(`${MODE}: ${times.length} visões, ${failures} falhas, p95 ${p95.toFixed(0)} ms, max ${times.at(-1).toFixed(0)} ms`);
  assert.equal(failures, 0);
  assert.ok(p95 < 1000, `p95 ${p95}`);
});

const AM = { spec: { notation: 'archimate', viewpoint: 'layered', anchor: 'loja' } };
const C4 = { spec: { notation: 'c4', level: 'container', scope: 'loja' }, nodes: ['cliente', 'loja.pedidos', 'loja.bff'] };
const focar = acts => acts.find(a => a.label === 'Focar (só vizinhos)');

test('ArchiMate: clique duplo no sistema abre camadas aninhadas', () => {
  const p = actionsFor(loja, 'loja', AM).find(a => a.primary);
  assert.equal(p.label, 'Abrir em camadas (aninhado)');
  assert.deepEqual(p.spec, { notation: 'archimate', viewpoint: 'layered', anchor: 'loja', traverse: { mode: 'both', maxDepth: 2 },
    granularity: 'container', nesting: { mode: 'nested', depth: 1 } });
});

test('ArchiMate: clique duplo no container usa granularidade component', () => {
  const p = actionsFor(loja, 'loja.pedidos', AM).find(a => a.primary);
  assert.equal(p.spec.granularity, 'component');
  assert.equal(p.spec.notation, 'archimate');
});

test('ArchiMate: ações C4 levam (C4) e não são primárias', () => {
  const acts = actionsFor(loja, 'loja', AM);
  assert.ok(!acts.find(a => a.label === 'Abrir containers (C4)').primary);
  assert.ok(acts.some(a => a.label === 'Contexto (C4)'));
  for (const a of flat(acts)) if (a.spec?.notation === 'c4') assert.match(a.label, /\(C4\)/);
});

test('ArchiMate: Focar fica em ArchiMate mesmo num container', () => {
  assert.deepEqual(focar(actionsFor(loja, 'loja.pedidos', AM)).spec, { notation: 'archimate', viewpoint: 'layered',
    anchor: 'loja.pedidos', traverse: { mode: 'both', maxDepth: 1 }, granularity: 'component' });
});

test('C4: Focar num container segue em C4', () => {
  assert.deepEqual(focar(actionsFor(loja, 'loja.pedidos', C4)).spec,
    { notation: 'c4', level: 'container', scope: 'loja', focus: ['loja.pedidos'], depth: 1 });
});

test('C4: Focar num sistema abre o contexto dele', () => {
  assert.deepEqual(focar(actionsFor(loja, 'erp', C4)).spec, { notation: 'c4', level: 'context', scope: 'erp' });
});

test('C4: Focar num ator presente na visão foca nela', () => {
  assert.deepEqual(focar(actionsFor(loja, 'cliente', C4)).spec, { ...C4.spec, focus: ['cliente'], depth: 1 });
});

test('C4: Focar num ator de uma visão salva não leva a chave nem o título dela', () => {
  const salva = { ...C4, spec: { key: 'contexto-loja', title: 'Contexto da loja', ...C4.spec } };
  assert.deepEqual(focar(actionsFor(loja, 'cliente', salva)).spec, { ...C4.spec, focus: ['cliente'], depth: 1 });
});

test('C4: Focar num nó fora da visão e sem C4 cai em ArchiMate', () => {
  assert.equal(focar(actionsFor(loja, 'bp-checkout', C4)).spec.notation, 'archimate');
});

test('C4: rótulos de hoje, com Abrir containers primário', () => {
  const p = actionsFor(loja, 'loja', C4).find(a => a.primary);
  assert.equal(p.label, 'Abrir containers');
});

test('ArchiMate: clique duplo num grupo mostra os membros aninhados', () => {
  const p = actionsFor(loja, 'plat-vendas', AM).find(a => a.primary);
  assert.equal(p.spec.notation, 'archimate');
  assert.equal(p.spec.nesting.mode, 'nested');
  assert.deepEqual(p.spec.groups.only, ['plat-vendas']);
  assert.ok(actionsFor(loja, 'plat-vendas', AM).some(a => a.label === 'Abrir grupo (C4)' && !a.primary));
});

const el = (id, type, extra = {}) => ({ id, type, name: id, ...extra });
const app = (id, kind, extra) => el(id, 'application-component', { c4: { kind }, ...extra });
const rel = (from, type, to) => ({ id: `${from}-${type}-${to}`, from, type, to });

function tabela() {
  const model = normalizeModel({ archlens: '2.0', name: 't', model: { elements: [
    el('u', 'grouping'),
    app('s', 'softwareSystem', { group: 'u' }),
    app('s.c', 'container', { parent: 's' }),
    app('s.c.k', 'component', { parent: 's.c' }),
    el('no', 'node'),
    el('predio', 'facility'),
    el('proc', 'business-process'),
    el('folha', 'node'),
    el('ilha', 'business-process'),
  ], relationships: [
    rel('s.c.k', 'serving', 'proc'), rel('no', 'serving', 's.c'), rel('predio', 'assignment', 'no'), rel('proc', 'serving', 'folha'),
  ] } });
  assert.deepEqual(model.issues.filter(i => i.level === 'error'), []);
  return { id: 't', name: 't', model, ...navHelpers(model) };
}

/** O rótulo do gráfico principal (com o do submenu) e o da ação primária; exige exatamente uma marca, numa ação com spec. */
function marks(acts) {
  const main = [];
  for (const a of acts) {
    if (a.main) { assert.ok(a.spec); main.push(a.label); }
    for (const s of a.sub ?? []) if (s.main) { assert.ok(s.spec); main.push(`${a.label.replace(/ \(.*/, '')} > ${s.label.replace(/ \(.*/, '')}`); }
  }
  assert.equal(main.length, 1, `marcas: ${main.join(', ')}`);
  return [main[0], acts.find(a => a.primary)?.label];
}

test('gráfico principal por tipo, sem mudar a ação primária', () => {
  const ctx = tabela();
  const got = current => Object.fromEntries([...ctx.model.elements.keys()].map(id => [id, marks(actionsFor(ctx, id, current))]));
  assert.deepEqual(got(), {
    u: ['Abrir grupo', 'Abrir grupo'],
    s: ['Contexto (C4)', 'Abrir containers'],
    's.c': ['Containers do sistema, foco aqui (C4)', 'Abrir componentes'],
    's.c.k': ['Componentes do container (C4)', undefined],
    no: ['Quem depende > Todos', undefined],
    predio: ['Quem depende > Todos', undefined],
    proc: ['Do que depende > Todos', undefined],
    folha: ['Ver em ArchiMate (camadas)', undefined], // tecnologia de que ninguém depende
    ilha: ['Ver em ArchiMate (camadas)', undefined],
  });
  const am = got({ spec: { notation: 'archimate' } });
  assert.deepEqual(am.u, ['Abrir grupo em camadas (aninhado)', 'Abrir grupo em camadas (aninhado)']);
  // a notação em uso prevalece: sistema, container e componente não saem de ArchiMate, e o C4 continua na lista
  assert.deepEqual(am.s, ['Ver em ArchiMate (camadas)', 'Abrir em camadas (aninhado)']);
  assert.deepEqual(am['s.c'], ['Ver em ArchiMate (camadas)', 'Abrir em camadas (aninhado)']);
  assert.deepEqual(am['s.c.k'], ['Ver em ArchiMate (camadas)', undefined]);
  assert.ok(actionsFor(ctx, 's', { spec: { notation: 'archimate' } }).some(a => a.label === 'Contexto (C4)' && !a.main));
  for (const id of ['no', 'predio', 'proc', 'folha', 'ilha']) assert.deepEqual(am[id], got()[id]);
  assert.deepEqual(got({ spec: { notation: 'c4' } }), got());
});

function pastas() {
  const model = normalizeModel({ archlens: '2.0', name: 'p', model: { elements: [
    el('u1', 'grouping'), el('u2', 'grouping'),
    app('s', 'softwareSystem', { group: 'u1' }), app('s.c', 'container', { parent: 's' }), app('s.c.k', 'component', { parent: 's.c' }),
    app('t', 'softwareSystem', { group: 'u2' }), app('t.c', 'container', { parent: 't' }),
    el('d1', 'data-object'), el('d2', 'data-object'), el('d3', 'data-object', { status: 'retired' }),
    el('ana', 'business-actor', { c4: { kind: 'person' } }),
  ], relationships: [
    { ...rel('s.c', 'access', 'd1'), accessType: 'readWrite' }, { ...rel('t.c', 'access', 'd1'), accessType: 'read' }, rel('s.c', 'serving', 't.c'), rel('s', 'serving', 'ana'),
  ] } });
  assert.deepEqual(model.issues.filter(i => i.level === 'error'), []);
  return { id: 'p', name: 'p', model, ...navHelpers(model) };
}
const desenha = (ctx, spec) => resolveView(ctx.model, { key: 'x', ...spec }).nodes.map(n => n.id).sort();

test('pasta com o que se liga a ela: elementos, vizinhos diretos, sem aposentados; C4 só se a pasta tem o que mostrar', () => {
  const ctx = pastas();
  const r = folderView(ctx, { ids: ['d1', 'd2', 'd3'], around: true, title: 'Dados', notation: 'c4' });
  assert.deepEqual(desenha(ctx, r.archimate), ['d1', 'd2', 's.c', 't.c']);
  assert.equal(r.archimate.title, 'Dados');
  assert.equal(r.c4, null); // os sistemas são só vizinhos: um C4 sem os dados não seria a pasta
  assert.equal(r.open, 'archimate');
  assert.deepEqual(desenha(ctx, folderView(ctx, { ids: ['d1'], around: true, near: 'u2', title: 'x' }).archimate), ['d1', 't.c']);
});

test('pasta de sistemas: os containers entram aninhados, com as ligações entre eles, e a notação em uso prevalece', () => {
  const ctx = pastas();
  const r = folderView(ctx, { ids: ['s', 't'], title: 'Sistemas', notation: 'c4' });
  assert.deepEqual(desenha(ctx, r.archimate), ['s', 's.c', 't', 't.c']);
  assert.equal(r.archimate.nesting.mode, 'nested');
  const c4 = resolveView(ctx.model, { key: 'x', ...r.c4 });
  assert.deepEqual(c4.nodes.map(n => n.id).sort(), ['s', 't']);
  assert.equal(c4.edges.length, 1);
  assert.equal(r.open, 'c4');
  assert.equal(folderView(ctx, { ids: ['s', 't'], title: 'Sistemas', notation: 'archimate' }).open, 'archimate');
  assert.equal(folderView(ctx, { ids: ['s', 't'], title: 'Sistemas' }).open, 'c4'); // base recém-aberta: C4
  assert.equal(folderView(ctx, { ids: ['s', 'd1'], title: 'Aplicação', notation: 'c4' }).open, 'archimate'); // o C4 esconderia o dado
});

test('pasta só com aposentados não tem visão; pedido inválido é recusado', () => {
  const ctx = pastas();
  assert.deepEqual(folderView(ctx, { ids: ['d3'], around: true, title: 'x' }), { archimate: null, c4: null, open: 'archimate' });
  for (const body of [{}, { ids: 'd1' }, { ids: [] }, { ids: ['d1', 'nada'] }]) assert.throws(() => folderView(ctx, body), { code: 'E_GUI_FOLDER' });
});

test('pasta: near, title e notation de outro tipo são recusados; ausentes ou null valem o padrão', () => {
  const ctx = pastas();
  for (const extra of [{ near: ['u2'] }, { near: 5 }, { title: { a: 1 } }, { title: 5 }, { notation: 'uml' }, { notation: ['c4'] }]) {
    assert.throws(() => folderView(ctx, { ids: ['s'], ...extra }), { code: 'E_GUI_FOLDER' }, JSON.stringify(extra));
  }
  const r = folderView(ctx, { ids: ['s'], near: null, title: null, notation: null });
  assert.deepEqual(r, folderView(ctx, { ids: ['s'] }));
  assert.equal(r.c4.title, 'Pasta');
});

test('container sem sistema e componente fora de container: a troca para C4 e as ações abrem visões que existem', () => {
  const model = normalizeModel({ archlens: '2.0', name: 'o', model: { elements: [
    app('solto', 'container'), app('perdido', 'component'), app('s', 'softwareSystem'), app('s.k', 'component', { parent: 's' }),
    app('perto', 'container'), app('solto.k', 'component', { parent: 'solto' }),
  ], relationships: [rel('perto', 'serving', 's')] } });
  const ctx = { id: 'o', name: 'o', model, ...navHelpers(model) };
  const flip = id => flipSpec(ctx, { notation: 'archimate', viewpoint: 'layered', anchor: id });
  assert.deepEqual(flip('solto'), { notation: 'c4', level: 'landscape' });
  assert.deepEqual(flip('perdido'), { notation: 'c4', level: 'landscape' });
  assert.deepEqual(flip('perto'), { notation: 'c4', level: 'context', scope: 's' }); // o sistema mais próximo, como nos demais elementos
  assert.deepEqual(flip('s.k'), { notation: 'c4', level: 'context', scope: 's' });
  assert.deepEqual(flip('solto.k'), { notation: 'c4', level: 'component', scope: 'solto', focus: ['solto.k'], depth: 1 });
  for (const id of model.elements.keys()) {
    for (const spec of [flip(id), ...flat(actionsFor(ctx, id)).map(a => a.spec).filter(Boolean)]) {
      assert.doesNotThrow(() => resolveView(model, { key: 'x', ...spec }), `${id}: ${JSON.stringify(spec)}`);
      assert.doesNotMatch(titleFor(ctx, spec), /null|undefined/);
    }
  }
});
