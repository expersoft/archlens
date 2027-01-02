import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBaseRegistry } from './bases.ts';
import { startServer } from './app.ts';
import { catalog } from './catalog.ts';
import { newDraft } from './plan/draft.ts';
import { createOpenedDrafts } from './plan/opened.ts';
import { browse, draftActions, draftCatalog, draftFind } from './plan/browse.ts';
import { crossing, folderView } from './navigation.ts';
import { scripted } from './ask/scripted.ts';
import { chainBase, PANORAMA, PERTO, poolWith } from './test-bases.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const ID = 'cadeia';
// s0…s7 in a row (s1 serves s0, …), the even ones in Vendas (u0), the odd ones in Frete (u1)
const small = await chainBase({ n: 8 });
const large = await chainBase();
const sys = (id, name, more = {}) => ({ id, name, type: 'application-component', c4: { kind: 'softwareSystem' }, ...more });
const delta = ({ elements = [], relationships = [], ...more }) => ({ 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'teste' }, model: { elements, relationships }, ...more });
const CHANGE = delta({
  elements: [sys('novo', 'Sistema Inédito', { group: 'u0' }), sys('s1', 'Faturamento'), sys('s2', 'Sistema 2', { aliases: ['Apelidado'] }), sys('s6', 'Sistema 6', { status: 'retired', statusReason: 'fim' })],
  relationships: [{ from: 's5', to: 'novo', type: 'serving' }],
  ops: [{ op: 'remove', id: 's3' }, { op: 'remove', id: 'u1' }],
  views: [{ key: 'do-rascunho', title: 'Do rascunho', notation: 'c4', level: 'landscape', focus: ['novo'], depth: 1 }],
});

const ONLY_ADD = delta({ elements: [sys('novo', 'Sistema Inédito', { group: 'u0' })], relationships: [{ from: 's5', to: 'novo', type: 'serving' }] });

/** `d` planned over the base with "yes" to every question. */
async function planned(opened, ctx, d) {
  const { draft } = await opened.open(ID, { draft: { ...newDraft(ctx), delta: d } });
  return { ...draft, plan: { ...draft.plan, items: draft.plan.items.map(i => (i.resolution === null ? { ...i, resolution: i.class === 'possible-duplicate' ? 'different' : 'yes' } : i)) } };
}
async function withDraft(d, fn, path = small) {
  const reg = createBaseRegistry({ port: 1, bases: [{ id: ID, path }] }, { checkMs: 100000 });
  await reg.ready;
  try {
    const opened = createOpenedDrafts(reg), ctx = reg.get(ID);
    const draft = d ? await planned(opened, ctx, d) : newDraft(ctx);
    await fn(await browse(await opened.open(ID, { draft })), ctx, draft);
  } finally { await reg.close(); }
}

test('busca: acha o novo, o apelido novo e o removido, com a marca', () => withDraft(CHANGE, b => {
  const hit = (q, id) => draftFind(b, q).find(h => h.id === id);
  assert.equal(hit('inédito', 'novo').change, '+');
  assert.equal(hit('apelidado', 's2').change, '~');
  assert.equal(hit('faturamento', 's1').change, '~');
  assert.equal(hit('sistema 3', 's3').change, '−');
  assert.ok(!('change' in hit('sistema 4', 's4')));
}));

test('marca: só a relação mudou não marca; aposentado é −; só a documentação é ~', async () => {
  await withDraft(ONLY_ADD, b => assert.equal(b.mark('s5'), undefined));
  await withDraft(CHANGE, b => assert.equal(b.mark('s6'), '−'));
  await withDraft(null, async (_b, ctx) => {
    const id = [...ctx.model.elements.keys()][0];
    const { draft } = await ctx.run('edit', { edit: { op: 'doc', id, text: 'Texto novo.' } });
    const b = await browse({ ctx, draft, changed: true, preview: () => ctx.run('preview', { draft }) });
    assert.equal(b.mark(id), '~');
  }, join(root, 'examples/loja-online-vault/architecture'));
});

test('pasta e o que cruza enxergam o que o rascunho criou', () => withDraft(ONLY_ADD, b => {
  assert.ok(JSON.stringify(folderView(b.nav, { ids: ['novo'], title: 'Sistemas' })).includes('novo'));
  assert.ok(crossing(b.nav, ['u0', 'u1']).archimate.include.includes('novo'));
}));

test('ações: sem visão, vale a notação', () => withDraft(CHANGE, b => {
  const main = n => draftActions(b, 'novo', n && { spec: { notation: n } }).find(a => a.main);
  assert.equal(main('archimate').spec.viewpoint, 'layered');
  assert.equal(main('c4').spec.level, 'context');
}));

test('catálogo sem mudanças é o da base', () => withDraft(null, (b, ctx) => {
  assert.deepEqual(draftCatalog(b), catalog(ctx));
  assert.deepEqual(draftFind(b, 'sistema 3').map(h => h.id).includes('s3'), true);
}));

test('catálogo: marcas, removidos junto do agrupamento, visões do rascunho', () => withDraft(CHANGE, b => {
  const c = draftCatalog(b);
  const of = id => c.elements.find(e => e.id === id);
  assert.deepEqual(['novo', 's1', 's3', 'u1', 's6'].map(id => of(id).change), ['+', '~', '−', '−', '−']);
  assert.equal(of('s4').change, undefined);
  assert.ok(!('change' in of('s4')));
  assert.equal(new Set(c.elements.map(e => e.id)).size, c.elements.length);
  // s5 stayed, and its unit went away
  assert.deepEqual([of('s5').unit, of('s5').group ?? null], [null, null]);
  assert.equal(of('novo').unit, 'u0');
  assert.ok(c.views.some(v => v.key === 'do-rascunho' && v.saved));
  assert.equal(c.name, 'Cadeia');
}));

test('catálogo: a pergunta pronta não cita quem o rascunho remove', () => withDraft(null, async (_b, ctx) => {
  const asked = catalog(ctx).starters.map(s => s.title).find(t => /Sistema/.test(t));
  const id = [...ctx.model.elements.values()].find(e => asked.includes(e.name)).id;
  await withDraft(delta({ ops: [{ op: 'remove', id }] }), b => {
    assert.ok(!draftCatalog(b).starters.some(s => s.title === asked));
    assert.ok(draftCatalog(b).elements.some(e => e.id === id));
  });
}));

// The routes

async function withServer(fn, { path = small, ...more } = {}) {
  const srv = await startServer({ config: { port: 0, bases: [{ id: ID, path }], llm: { provider: 'anthropic' }, plan: { maxRounds: 2, timeoutMs: 20000, maxTokens: 1000 } }, provider: scripted([]), ...more });
  const post = async (p, body, opts = {}) => {
    const r = await fetch(`${srv.url}/api/bases/${ID}/${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), ...opts });
    return { status: r.status, body: await r.json() };
  };
  try { await fn(post, srv); } finally { await srv.close(); }
}
const draftOf = d => ({ ...newDraft({ id: ID, version: '' }), delta: d });

test('rotas: busca, pasta, cruzamento, ações e catálogo do rascunho', () => withServer(async post => {
  const draft = draftOf(ONLY_ADD);
  const find = await post('plan/find', { draft, q: 'inédito' });
  assert.equal((await post('plan/find', { draft, q: 'inédito', ends: true })).length, find.length);
  assert.deepEqual([find.status, find.body[0]?.id, find.body[0]?.change], [200, 'novo', '+']);
  assert.ok(JSON.stringify((await post('plan/folder', { draft, ids: ['novo'], title: 'x' })).body).includes('novo'));
  assert.ok((await post('plan/crossing', { draft, units: ['u0', 'u1'] })).body.archimate.include.includes('novo'));
  assert.equal((await post('plan/catalog', { draft })).body.elements.find(e => e.id === 'novo').change, '+');
  const acts = await post('plan/actions', { draft, id: 'novo', notation: 'archimate' });
  assert.equal(acts.body.actions.find(a => a.main).spec.viewpoint, 'layered');
}));

test('a lista diz se a base aceita plano', async () => {
  const list = async srv => { await srv.ready; return (await (await fetch(`${srv.url}/api/bases`)).json()).find(b => b.id === ID); };
  await withServer(async (_post, srv) => assert.deepEqual((await list(srv)).plan, { ok: true }));
  const real = createBaseRegistry({ port: 1, bases: [{ id: ID, path: small }] }, { checkMs: 100000 });
  await real.ready;
  const mcp = ctx => ({ ...ctx, store: { ...ctx.store, mcp: true } });
  await withServer(async (_post, srv) => {
    const { plan } = await list(srv);
    assert.equal(plan.ok, false);
    assert.match(plan.reason, /modo MCP; use a skill archlens-plan/);
  }, { registry: { ...real, storeOf: id => mcp(real.get(id)).store, get: id => mcp(real.get(id)), context: async id => mcp(await real.context(id)) } });
  await withServer(async (_post, srv) => assert.deepEqual((await list(srv)).plan, { ok: true }, 'editar pela tela não pede modelo'), { provider: scripted([], { tools: false }) });
});

test('rotas: o pedido errado é 400', () => withServer(async post => {
  const draft = draftOf(ONLY_ADD);
  for (const [p, body] of [['find', { q: 3 }], ['find', { q: 'x'.repeat(201) }], ['actions', { id: 'novo', notation: 'x' }], ['folder', { ids: [] }], ['crossing', { units: ['u0'] }], ['view', {}], ['view', { spec: { notation: 'c4', level: 'context', scope: 'nao-ha' } }]]) {
    const r = await post(`plan/${p}`, { draft, ...body });
    assert.equal(r.status, 400, `${p} ${JSON.stringify(body).slice(0, 60)}: ${JSON.stringify(r.body).slice(0, 200)}`);
  }
}));

test('visão do rascunho: a forma da visão da base, com as marcas', () => withServer(async post => {
  const draft = draftOf(ONLY_ADD);
  const spec = { notation: 'archimate', viewpoint: 'layered', anchor: 's5', traverse: { mode: 'both', maxDepth: 1 } };
  const drawn = (await post('plan/view', { draft, spec })).body;
  assert.equal(drawn.data.nodes.novo.change, 'added');
  assert.match(drawn.html, /Sistema Inédito/);
  assert.deepEqual(drawn.spec, spec);
  assert.match(drawn.title, /Sistema 5/);
  assert.ok(Array.isArray(drawn.nodes) && Array.isArray(drawn.alerts) && Array.isArray(drawn.alertInfo));
  assert.equal(typeof (drawn.ms.resolve + drawn.ms.layout + drawn.ms.render), 'number');
  const far = { ...spec, anchor: 's1' };
  assert.deepEqual((await post('plan/view', { draft, spec: far })).body.nest, (await post('view', { spec: far })).body.nest);
}));

test('visão "O que muda": pedida pelo nome, nas duas notações', () => withServer(async post => {
  const draft = draftOf(ONLY_ADD);
  for (const [ask, notation] of [[{}, 'c4'], [{ notation: 'archimate' }, 'archimate'], [{ notation: 'c4' }, 'c4']]) {
    const v = (await post('plan/view', { draft, spec: { key: 'delta', ...ask } })).body;
    assert.deepEqual([v.spec.key, v.title, v.spec.notation], ['delta', 'O que muda', notation]);
    assert.ok(v.data.nodes.novo && v.data.nodes.s5);
  }
}));

test('visão "O que muda": com uma unidade entre as mudanças, mostra os elementos; só a unidade, os que são dela', () => withServer(async post => {
  const unit = (id, name) => ({ id, name, type: 'grouping' });
  const view = async (elements, ask = {}) => { const r = await post('plan/view', { draft: draftOf(delta({ elements })), spec: { key: 'delta', ...ask } }); return r.status === 200 ? Object.keys(r.body.data.nodes).sort() : r.body.error; };
  const made = [unit('nova', 'Nova'), sys('novo', 'Sistema Inédito', { group: 'nova' }), { id: 'vender', name: 'Vender', type: 'business-process', group: 'nova' }];
  assert.deepEqual(await view(made), ['novo', 'vender']);
  assert.deepEqual(await view(made, { notation: 'archimate' }), ['novo', 'vender']);
  assert.deepEqual(await view(made.slice(0, 2)), ['novo']);
  assert.deepEqual(await view([unit('u0', 'Vendas e trocas')]), ['s0', 's2', 's4', 's6']);
  assert.deepEqual(await view([unit('u0', 'Vendas e trocas')], { notation: 'c4' }), ['s0', 's2', 's4', 's6']);
}));

test('visão "O que muda": agrupada quando pedida', () => withServer(async post => {
  const draft = draftOf(ONLY_ADD);
  const spec = { key: 'delta', notation: 'archimate', nesting: 'nested' };
  const v = (await post('plan/view', { draft, spec })).body;
  assert.deepEqual([v.spec.key, v.spec.nesting], ['delta', 'nested']);
  assert.equal('nesting' in (await post('plan/view', { draft, spec: { key: 'delta', notation: 'archimate' } })).body.spec, false);
}));

test('visão com a tabela, na base e no rascunho, só quando pedida', () => withServer(async post => {
  const draft = draftOf(ONLY_ADD);
  const spec = { notation: 'c4', level: 'landscape', focus: ['s5'], depth: 1 };
  const base = (await post('view', { spec, answer: true })).body;
  const after = (await post('plan/view', { draft, spec, answer: true })).body;
  assert.ok(base.answer.sections.length && base.markdown.startsWith('# '));
  assert.ok(!base.markdown.includes('Inédito') && after.markdown.includes('Inédito'));
  assert.ok(after.pending >= 1);
  assert.ok(!('answer' in (await post('view', { spec })).body) && !('answer' in (await post('plan/view', { draft, spec })).body));
}));

test('a conta do que não foi aplicado inclui o que a visão perdeu', () => withServer(async post => {
  const pending = async (d, spec) => (await post('plan/view', { draft: draftOf(d), spec, answer: true })).body.pending;
  const landscape = { notation: 'c4', level: 'landscape' };
  assert.equal(await pending(delta({ ops: [{ op: 'remove', id: 's7' }] }), landscape), 2); // s7 and its line to s6
  assert.equal(await pending(ONLY_ADD, landscape), 2); // the new one and its line
  assert.equal(await pending(ONLY_ADD, { notation: 'c4', level: 'context', scope: 'novo' }), 2); // a view the base does not have lost nothing
}));

test('visão só com o que o rascunho remove é desenhada', () => withServer(async post => {
  const v = (await post('plan/view', { draft: draftOf(delta({ ops: [{ op: 'remove', id: 's7' }] })), spec: { notation: 'c4', level: 'landscape', include: ['s7'] }, answer: true })).body;
  assert.equal(v.data.nodes.s7.change, 'removed');
}));

test('quem desiste do pedido para de esperar o desenho', async () => {
  let started;
  const first = new Promise(done => { started = done; });
  const pool = poolWith(() => ({ draw: () => { started(); return new Promise(() => {}); } }));
  await withServer(async (post, srv) => {
    const ctl = new AbortController();
    const r = post('plan/view', { draft: draftOf(ONLY_ADD), spec: { key: 'delta' } }, { signal: ctl.signal });
    await first;
    ctl.abort();
    await assert.rejects(r, { name: 'AbortError' });
    assert.equal((await fetch(`${srv.url}/api/info`)).status, 200);
  }, { pool });
});

test('visão grande demais no rascunho volta como mapa, sem espera', () => withServer(async post => {
  const v = (await post('plan/view', { draft: draftOf(ONLY_ADD), spec: PANORAMA })).body;
  assert.equal(v.summary.kind, 'map');
  assert.ok(!('pending' in v));
}, { path: large }));

test('prévia sem visões: nada é desenhado, e as salvas afetadas vêm numa lista', async () => {
  let drawn = 0;
  const pool = poolWith(real => ({ draw: (...a) => { drawn++; return real.draw(...a); } }));
  await withServer(async post => {
    const d = delta({ elements: [sys('s1', 'Faturamento')] });
    const { body } = await post('plan/preview', { draft: draftOf(d), specs: [] });
    assert.equal(drawn, 0);
    assert.deepEqual(body.views, []);
    assert.deepEqual(body.changes.map(c => c.id), ['s1']);
    assert.ok(body.report && 'opsHash' in body);
    assert.ok(body.affected.some(v => v.key === PERTO.key && v.title === PERTO.title && v.spec.focus && !v.error));
  }, { pool });
});
