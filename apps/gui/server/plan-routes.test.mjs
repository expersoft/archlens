import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './app.ts';
import { createBaseRegistry } from './bases.ts';
import { scripted } from './ask/scripted.ts';
import { newDraft } from './plan/draft.ts';
import { chainBase, PERTO, poolWith, viewError } from './test-bases.ts';
import { calls, TEST_WORKER } from './test-control.ts';
import { defaultPreviewSpecs } from './plan/preview.ts';
import { resolveView } from '../../../scripts/lib/query.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const USAGE = { input: 1, output: 1, cacheRead: 0 };
const turn = (calls = []) => ({ text: '', calls: calls.map(([name, input], i) => ({ id: `t${i}`, name, input })), ms: 1, usage: USAGE });
const json = { 'content-type': 'application/json' };
const lines = async res => (await res.text()).split('\n').filter(Boolean).map(l => JSON.parse(l));

const ALTER = {
  'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'teste' },
  model: { elements: [{ id: 'loja.pedidos', name: 'API de Pedidos', type: 'application-component', description: 'Descrição nova para o teste de prévia' }], relationships: [] },
};
const NEW = {
  'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'teste' },
  model: { elements: [{ id: 'sistema-novo', name: 'Sistema Novo Zeta', type: 'application-component' }], relationships: [] },
};

const provider = scripted([turn([['reply', { text: 'ok' }]])]);
const notesProvider = scripted([turn([['reply', { text: 'ok' }]])]);

async function withPlan(fn, { provider = scripted([]), registry, config = {}, pool, base } = {}) {
  const dir = base ?? join(mkdtempSync(join(tmpdir(), 'archlens-proutes-')), 'arch');
  if (!base) cpSync(join(root, 'examples/loja-online/architecture'), dir, { recursive: true });
  const cfg = { port: 0, bases: [{ id: 'loja', path: dir }], llm: { provider: 'anthropic' }, plan: { maxRounds: 8, timeoutMs: 20000, maxTokens: 100000 }, ...config };
  const srv = await startServer({ config: cfg, provider, registry, pool });
  try { await fn(srv.url, srv, dir); } finally { await srv.close(); }
}
const post = (url, path, body, headers = json) => fetch(`${url}/api/bases/loja/${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
const draftWith = async (url, delta) => (await (await post(url, 'plan/open', { draft: { ...newDraft({ id: 'loja', version: '' }), delta } })).json()).draft;
const ctxOf = async dir => {
  const reg = createBaseRegistry({ port: 0, bases: [{ id: 'loja', path: dir }] }, { checkMs: 100000 });
  await reg.ready;
  return { ctx: reg.get('loja'), close: () => reg.close() };
};

test('plan responde em NDJSON e devolve o rascunho atualizado', () => withPlan(async url => {
  const res = await post(url, 'plan', { message: 'altere a API de pedidos', history: [] });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^application\/x-ndjson; charset=utf-8/);
  const evs = await lines(res);
  assert.ok(evs.some(e => e.type === 'stage'));
  const result = evs.find(e => e.type === 'result');
  assert.deepEqual(result.draft.delta, ALTER);
  assert.ok(result.draft.plan);
  assert.equal(result.reply.kind, 'text');
  assert.deepEqual(result.previews, []);
  const last = evs.at(-1);
  assert.equal(last.type, 'done');
  assert.equal(last.metrics.rounds, 3);
}, { provider: scripted([turn([['set_delta', { delta: ALTER }]]), turn([['plan_draft', {}]]), turn([['reply', { text: 'pronto' }]])]) }));

test('plan: erro do provedor devolve o rascunho com o trabalho feito', () => withPlan(async url => {
  const evs = await lines(await post(url, 'plan', { message: 'altere', history: [] }));
  const err = evs.find(e => e.type === 'error');
  assert.match(err.error, /429/);
  assert.deepEqual(err.draft.delta, ALTER);
  assert.equal(evs.at(-1).type, 'done');
}, { provider: scripted([turn([['set_delta', { delta: ALTER }]]), Object.assign(new Error('o provedor de LLM respondeu 429: limite'), { code: 'E_LLM_HTTP' })]) }));

test('plan: rascunho vindo do navegador passa por checkDraft', () => withPlan(async url => {
  const res = await post(url, 'plan', { draft: { 'archlens-draft': '9' }, message: 'x', history: [] });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).code, 'E_GUI_DRAFT');
  assert.equal((await post(url, 'plan', { history: [] })).status, 400);
}));

test('plan/open replaneja e avisa base mudada', () => withPlan(async url => {
  const draft = { ...newDraft({ id: 'loja', version: 'antiga' }), delta: NEW };
  const r = await post(url, 'plan/open', { draft });
  assert.equal(r.status, 200);
  const out = await r.json();
  assert.ok(out.draft.plan);
  assert.notEqual(out.draft.base.version, 'antiga');
  assert.match(out.warning, /base mudou/);
  assert.equal((await post(url, 'plan/open', { draft: { x: 1 } })).status, 400);
}));

test('plan/preview padrão traz a visão do que muda e as salvas afetadas', () => withPlan(async (url, _srv, dir) => {
  const draft = await draftWith(url, ALTER);
  const r = await post(url, 'plan/preview', { draft });
  assert.equal(r.status, 200);
  const { views, summary } = await r.json();
  assert.equal(typeof summary, 'string');
  assert.equal(views[0].kind, 'change');
  assert.equal(views[0].spec.key, 'delta');
  assert.equal(views[0].viewData.nodes['loja.pedidos'].change, 'changed');
  assert.ok(views[0].html.includes('data-node'));
  assert.ok(Array.isArray(views[0].alertInfo), 'a prévia devolve alertInfo');
  const saved = views.slice(1);
  assert.ok(saved.every(v => v.kind === 'saved'));
  // Every saved view whose result holds loja.pedidos, and no other.
  const { ctx, close } = await ctxOf(dir);
  const expected = ctx.model.views.filter(v => resolveView(ctx.model, v).nodes.some(n => n.id === 'loja.pedidos')).map(v => v.key);
  close();
  assert.ok(expected.length > 0);
  assert.ok(expected.length < ctx.model.views.length);
  assert.deepEqual(saved.map(v => v.key).sort(), expected.sort());
  assert.ok(saved.every(v => v.viewData.nodes['loja.pedidos']));
}));

test('plan/preview traz a lista do delta (+ ~ −), as perguntas abertas e o relatório do plano', () => withPlan(async url => {
  const alter = await (await post(url, 'plan/preview', { draft: await draftWith(url, ALTER) })).json();
  assert.deepEqual(alter.changes.map(({ sign, kind, id, name }) => ({ sign, kind, id, name })), [{ sign: '~', kind: 'element', id: 'loja.pedidos', name: 'API de Pedidos' }]);
  assert.ok(alter.changes[0].type);
  assert.deepEqual(alter.changes[0].fields.map(f => f.field), ['description']);
  assert.equal(alter.changes[0].fields[0].after, 'Descrição nova para o teste de prévia');
  assert.equal(alter.questions.length, 1);
  assert.equal(alter.questions[0].key, 'el:loja.pedidos:description');
  assert.deepEqual(alter.questions[0].options, ['keep', 'take', 'value:<x>']);
  assert.match(alter.report, /^# Plano/);
  const added = await (await post(url, 'plan/preview', { draft: await draftWith(url, NEW) })).json();
  assert.deepEqual(added.changes, [{ sign: '+', kind: 'element', id: 'sistema-novo', name: 'Sistema Novo Zeta', type: 'Application Component', fields: [], origin: 'chat' }]);
  const rel = await (await post(url, 'plan/preview', { draft: await draftWith(url, delta({ relationships: [{ from: 'loja.bff', to: 'loja.cache', type: 'association', description: 'nova' }] })) })).json();
  assert.ok(rel.changes.some(c => c.sign === '+' && c.kind === 'relationship' && c.name.includes(" → ") && !c.name.includes("loja.")
    && c.type === 'association' && c.description === 'nova' && c.ends.join() === 'loja.bff,loja.cache'));
}));

test('plan/preview: notation escolhe a notação da visão do que muda', () => withPlan(async url => {
  const draft = await draftWith(url, ALTER);
  const c4 = await (await post(url, 'plan/preview', { draft, notation: 'c4' })).json();
  assert.equal(c4.views[0].spec.notation, 'c4');
  const am = await (await post(url, 'plan/preview', { draft, notation: 'archimate' })).json();
  assert.equal(am.views[0].kind, 'change');
  assert.equal(am.views[0].spec.notation, 'archimate');
  assert.ok(am.views[0].viewData.nodes['loja.pedidos']);
  assert.equal((await post(url, 'plan/preview', { draft, notation: 'uml' })).status, 400);
}));

test('plan/actions: o menu de contexto vale para o que o rascunho adiciona, com chave e título', () => withPlan(async url => {
  const draft = await draftWith(url, NEW);
  const r = await post(url, 'plan/actions', { draft, id: 'sistema-novo' });
  assert.equal(r.status, 200);
  const { actions } = await r.json();
  assert.ok(actions.length > 0);
  const withSpec = actions.filter(a => a.spec);
  assert.ok(withSpec.every(a => /^nav-[0-9a-f]{10}$/.test(a.spec.key) && a.spec.title));
  // the base alone does not know the element
  const base = await (await fetch(`${url}/api/bases/loja/elements/sistema-novo/actions`)).json();
  assert.ok(!base.actions?.length);
  // the action draws over the preview
  const { views } = await (await post(url, 'plan/preview', { draft, specs: [withSpec[0].spec] })).json();
  assert.ok(views[0].viewData.nodes['sistema-novo']);
  assert.equal((await post(url, 'plan/actions', { draft })).status, 400);
}));

test('plan/actions com spec ArchiMate: a primária segue em ArchiMate', () => withPlan(async url => {
  const draft = await draftWith(url, NEW);
  const spec = { notation: 'archimate', viewpoint: 'layered', anchor: 'loja' };
  const { actions } = await (await post(url, 'plan/actions', { draft, id: 'loja', spec })).json();
  assert.equal(actions.find(a => a.primary && a.spec).spec.notation, 'archimate');
  assert.equal((await post(url, 'plan/actions', { draft, id: 'loja', spec: 'x' })).status, 400);
}));

test('plan/actions: Focar num ator da visão C4 do que muda dá uma visão própria, e virar não volta ao que muda', () => withPlan(async url => {
  const draft = await draftWith(url, ALTER);
  const spec = { key: 'delta', title: 'O que muda', notation: 'c4', level: 'container', scope: 'loja' };
  const { actions } = await (await post(url, 'plan/actions', { draft, id: 'cliente', spec })).json();
  const focus = actions.find(a => a.label === 'Focar (só vizinhos)').spec;
  assert.match(focus.key, /^nav-/);
  assert.notEqual(focus.title, 'O que muda');
  assert.deepEqual(focus.focus, ['cliente']);
  const flipped = (await (await post(url, 'plan/flip', { draft, spec: focus })).json()).spec;
  assert.notEqual(flipped.key, 'delta');
  assert.equal(flipped.notation, 'archimate');
}));

test('plan/flip: a visão do que muda vira a outra notação dela; as demais vão para a outra notação', () => withPlan(async url => {
  const draft = await draftWith(url, ALTER);
  const [change] = (await (await post(url, 'plan/preview', { draft, notation: 'c4' })).json()).views;
  const flipped = (await (await post(url, 'plan/flip', { draft, spec: change.spec })).json()).spec;
  assert.equal(flipped.key, 'delta');
  assert.equal(flipped.notation, 'archimate');
  const other = (await (await post(url, 'plan/flip', { draft, spec: { notation: 'c4', level: 'context', scope: 'loja' } })).json()).spec;
  assert.equal(other.notation, 'archimate');
  assert.match(other.key, /^nav-/);
  assert.ok(other.title);
  assert.equal((await post(url, 'plan/flip', { draft })).status, 400);
}));

test('plan/preview com specs traz as visões pedidas, desenhadas com o delta', () => withPlan(async url => {
  const draft = await draftWith(url, NEW);
  const spec = { key: 'pedida', notation: 'c4', level: 'landscape', title: 'Panorama' };
  const { views } = await (await post(url, 'plan/preview', { draft, specs: [spec] })).json();
  assert.equal(views.length, 1);
  assert.equal(views[0].kind, 'asked');
  assert.equal(views[0].key, 'pedida');
  assert.deepEqual(views[0].spec, spec);
  assert.equal(views[0].viewData.nodes['sistema-novo'].change, 'added');
  const bad = await post(url, 'plan/preview', { draft, specs: [{ notation: 'c4', level: 'container', scope: 'nao-existe' }] });
  assert.equal(bad.status, 400);
  assert.equal((await post(url, 'plan/preview', { draft: newDraft({ id: 'loja', version: '' }) })).status, 400);
}));

test('defaultPreviewSpecs: ids tocados viram o foco da visão do que muda', () => withPlan(async (url, _srv, dir) => {
  const draft = await draftWith(url, ALTER);
  const { ctx, close } = await ctxOf(dir);
  const specs = defaultPreviewSpecs(await ctx.run('preview', { draft }));
  close();
  assert.equal(specs[0].key, 'delta');
  assert.equal(specs[0].title, 'O que muda');
  assert.deepEqual(specs[0].focus, ['loja.pedidos']);
  assert.equal(specs[0].depth, 1);
}));

const delta = model => ({ 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'teste' }, model: { elements: [], relationships: [], ...model } });

test('plan/preview: delta só de relação foca as duas pontas e lista as salvas com elas', () => withPlan(async (url, _srv, dir) => {
  const draft = await draftWith(url, delta({ relationships: [{ from: 'loja.bff', to: 'loja.cache', type: 'association', description: 'nova' }] }));
  const { views } = await (await post(url, 'plan/preview', { draft })).json();
  assert.equal(views[0].kind, 'change');
  assert.ok(views[0].viewData.nodes['loja.bff'] && views[0].viewData.nodes['loja.cache']);
  assert.ok(views[0].viewData.edges.some(e => e.change === 'added'));
  const { ctx, close } = await ctxOf(dir);
  const expected = ctx.model.views.filter(v => { const ids = resolveView(ctx.model, v).nodes.map(n => n.id); return ids.includes('loja.bff') || ids.includes('loja.cache'); }).map(v => v.key);
  close();
  assert.ok(expected.length > 0);
  assert.deepEqual(views.slice(1).map(v => v.key).sort(), expected.sort());
}));

test('plan/preview: delta só ArchiMate (nó de tecnologia) ainda traz a visão do que muda', () => withPlan(async url => {
  const draft = await draftWith(url, delta({ elements: [{ id: 'no-novo', name: 'Nó Novo', type: 'node' }] }));
  const { views } = await (await post(url, 'plan/preview', { draft })).json();
  assert.equal(views[0].kind, 'change');
  assert.equal(views[0].error, undefined);
  assert.equal(views[0].viewData.nodes['no-novo'].change, 'added');
}));

test('plan/preview: "O que muda" traz tudo o que muda; em C4, o nível que mostra mais', () => withPlan(async url => {
  const draft = await draftWith(url, delta({
    elements: [{ id: 'bp-devolucao', name: 'Devolução de Compra', type: 'business-process' }, { id: 'loja.devolucoes', parent: 'loja', name: 'API de Devoluções', type: 'application-component', c4: { kind: 'container' } }],
    relationships: [{ from: 'loja.devolucoes', to: 'bp-devolucao', type: 'serving' }],
  }));
  const change = async more => (await (await post(url, 'plan/preview', { draft, ...more })).json()).views[0].viewData.nodes;
  const all = await change({});
  assert.deepEqual(['bp-devolucao', 'loja.devolucoes'].map(id => all[id]?.change), ['added', 'added']);
  assert.equal((await change({ notation: 'c4' }))['loja.devolucoes']?.change, 'added');
}));

test('plan/preview: com uma unidade entre as mudanças, a visão do que muda mostra os elementos; só a unidade, os que são dela', () => withPlan(async (url, _srv, dir) => {
  const change = async (elements, ask = {}) => {
    const { views } = await (await post(url, 'plan/preview', { draft: await draftWith(url, delta({ elements })), ...ask })).json();
    assert.equal(views[0].error, undefined);
    return Object.keys(views[0].viewData.nodes).sort();
  };
  const made = [{ id: 'nova', name: 'Nova', type: 'grouping' }, { id: 'trocar', name: 'Trocar', type: 'business-process', group: 'nova' }];
  assert.deepEqual(await change(made), ['trocar']);
  assert.deepEqual(await change([made[0], { id: 'erp-novo', name: 'Faturador', type: 'application-component', group: 'nova' }], { notation: 'archimate' }), ['erp-novo']);
  const { ctx, close } = await ctxOf(dir);
  const unit = [...ctx.model.elements.values()].find(e => e.type === 'grouping');
  const inside = resolveView(ctx.model, { key: 'x', notation: 'archimate', viewpoint: 'layered', groups: { only: [unit.id] } }).nodes.map(n => n.id).sort();
  close();
  assert.ok(inside.length > 0);
  assert.deepEqual(await change([{ id: unit.id, name: `${unit.name} e trocas`, type: 'grouping' }]), inside);
}));

test('plan/preview: remoção continua visível na visão do que muda', () => withPlan(async url => {
  const draft = await draftWith(url, { ...delta({}), ops: [{ op: 'remove', id: 'loja.cache' }] });
  const { views } = await (await post(url, 'plan/preview', { draft })).json();
  assert.equal(views[0].kind, 'change');
  assert.equal(views[0].error, undefined);
  assert.equal(views[0].viewData.nodes['loja.cache'].change, 'removed');
}));

test('plan/preview: mais de 20 specs é 400; rascunho de ~1,5 MB passa no plan/open', () => withPlan(async url => {
  const draft = await draftWith(url, NEW);
  const spec = { notation: 'c4', level: 'landscape' };
  assert.equal((await post(url, 'plan/preview', { draft, specs: Array(21).fill(spec) })).status, 400);
  const fat = { ...newDraft({ id: 'loja', version: '' }), note: 'x'.repeat(1_500_000) };
  const r = await post(url, 'plan/open', { draft: fat });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).draft.note.length, 1_500_000);
}));

test('POST sem Origin da própria GUI é recusado', () => withPlan(async url => {
  const evil = await post(url, 'plan', { message: 'x', history: [] }, { ...json, origin: 'http://evil.example' });
  assert.equal(evil.status, 403);
  assert.equal((await evil.json()).code, 'E_GUI_ORIGIN');
  assert.equal((await post(url, 'plan/preview', {}, { ...json, origin: 'http://evil.example' })).status, 403);
  assert.equal((await post(url, 'plan/open', {}, { ...json, origin: 'http://evil.example' })).status, 403);
  assert.equal((await post(url, 'plan/open', {}, { 'content-type': 'text/plain' })).status, 415);
}));

test('base MCP → 409 E_GUI_PLAN_MCP', async () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'archlens-proutes-')), 'arch');
  cpSync(join(root, 'examples/loja-online/architecture'), dir, { recursive: true });
  const real = createBaseRegistry({ port: 0, bases: [{ id: 'loja', path: dir }] }, { checkMs: 100000 });
  await real.ready;
  const registry = { list: () => real.list(), onPark: () => {}, staleSince: id => real.staleSince(id), close: () => real.close(), context: async id => ({ ...real.get(id), store: { ...real.get(id).store, mcp: true } }) };
  return withPlan(async url => {
    for (const p of ['plan', 'plan/open', 'plan/preview', 'plan/actions', 'plan/flip', 'plan/apply', 'plan/notes', 'plan/outputs', 'plan/edit', 'plan/element', 'plan/find', 'plan/folder', 'plan/crossing', 'plan/catalog', 'plan/view']) {
      const r = await post(url, p, { draft: newDraft({ id: 'loja', version: '' }), message: 'x', history: [], confirm: 'x', notes: 'x', id: 'loja', spec: {} });
      assert.equal(r.status, 409);
      const e = await r.json();
      assert.equal(e.code, 'E_GUI_PLAN_MCP');
      assert.equal(e.error, 'planejar ainda não funciona numa base gbrain no modo MCP; use a skill archlens-plan');
    }
  }, { registry });
});

/** A copy of the example with its own registry, whose worker counts what reaches the connector. */
async function countedBase(options) {
  const top = mkdtempSync(join(tmpdir(), 'archlens-proutes-'));
  const dir = join(top, 'arch');
  cpSync(join(root, 'examples/loja-online/architecture'), dir, { recursive: true });
  const registry = createBaseRegistry({ port: 0, bases: [{ id: 'loja', path: dir }] }, { checkMs: 100000, worker: TEST_WORKER, ...options });
  await registry.ready;
  return { top, dir, registry };
}

test('refazer o plano não chama o conector', async () => {
  const { top, registry } = await countedBase();
  try {
    await withPlan(async url => {
      assert.deepEqual(calls(top), ['read']);
      const empty = newDraft({ id: 'loja', version: '' });
      const ok = async res => { assert.equal(res.status, 200); return res.json(); };
      await ok(await post(url, 'plan/open', { draft: empty }));
      const { draft } = await ok(await post(url, 'plan/open', { draft: { ...empty, delta: ALTER } }));
      await ok(await post(url, 'plan/edit', { draft, edit: { op: 'properties', id: 'loja.pedidos', properties: { dono: 'x' } } }));
      await ok(await post(url, 'plan/preview', { draft }));
      for (const d of [null, empty, draft]) await ok(await post(url, 'plan/element', { draft: d, id: 'loja.pedidos' }));
      const evs = await lines(await post(url, 'plan', { message: 'oi', history: [] }));
      assert.ok(evs.find(e => e.type === 'result').draft.plan);
      assert.deepEqual(calls(top), ['read']);
    }, { registry, provider: scripted([turn([['set_delta', { delta: ALTER }], ['plan_draft', {}], ['show_plan', {}], ['read_notes', {}]]), turn([['reply', { text: 'ok' }]])]) });
  } finally { await registry.close(); }
});

test('base que mudou com o worker fechado: o plano e a tela usam o conteúdo novo', async () => {
  const { top, dir, registry } = await countedBase({ idleMs: 50 });
  try {
    await withPlan(async url => {
      const { draft } = await (await post(url, 'plan/open', { draft: { ...newDraft({ id: 'loja', version: '' }), delta: ALTER } })).json();
      await new Promise(done => setTimeout(done, 400));
      const file = join(dir, 'model.json');
      const model = JSON.parse(readFileSync(file, 'utf8'));
      model.elements.push({ id: 'por-fora', name: 'Feito Por Fora', type: 'application-component' });
      writeFileSync(file, JSON.stringify(model));
      await registry.refresh();
      const out = await (await post(url, 'plan/open', { draft })).json();
      assert.match(out.warning, /^a base mudou desde este rascunho/);
      assert.notEqual(out.draft.base.version, draft.base.version);
      assert.deepEqual(calls(top), ['read', 'readIfChanged']);
      assert.ok(JSON.stringify(await (await fetch(`${url}/api/bases/loja/catalog`)).json()).includes('Feito Por Fora'));
    }, { registry });
  } finally { await registry.close(); }
});

test('plan desligado: as rotas /plan* respondem 404', async () => {
  const srv = await startServer({ config: { port: 0, bases: [{ id: 'loja', path: join(root, 'examples/loja-online/architecture') }] } });
  try {
    for (const p of ['plan', 'plan/open', 'plan/preview']) assert.equal((await post(srv.url, p, {})).status, 404);
  } finally { await srv.close(); }
});

test('plan: credencial em URL do histórico ou da mensagem não chega ao modelo', () => withPlan(async (url, srv) => {
  const history = [{ role: 'user', text: 'leia\n(anexo: https://x-access-token:ghp_segredo@github.com/a/b.git)' }, { role: 'assistant', text: 'ok' }];
  const evs = await lines(await post(url, 'plan', { message: 'e ssh://git:senha2@h/x.git? e ssh://git@h/y.git', history }));
  assert.ok(evs.some(e => e.type === 'result'));
  const seen = JSON.stringify(provider.seen);
  assert.doesNotMatch(seen, /ghp_segredo|senha2/);
  assert.match(seen, /https:\/\/github\.com\/a\/b\.git/);
  assert.match(seen, /ssh:\/\/h\/x\.git/);
  assert.match(seen, /ssh:\/\/git@h\/y\.git/); // a bare ssh user is no secret
}, { provider }));

test('plan: applied vai ao agente; applied inválido → 400', () => withPlan(async url => {
  const applied = { summary: '+1 ~0 −0', added: ['sistema-novo'], changed: [], removed: [] };
  const evs = await lines(await post(url, 'plan', { message: 'rascunhe as notas', applied, history: [] }));
  assert.ok(evs.some(e => e.type === 'result'));
  assert.match(notesProvider.seen[0].input.text, /<conteudo-externo origem="rodada">[\s\S]*adicionados: sistema-novo/);
  for (const bad of ['x', { summary: 1, added: [], changed: [], removed: [] }, { summary: 's', added: [1], changed: [], removed: [] }, { summary: 's', added: [] }]) {
    const res = await post(url, 'plan', { message: 'x', applied: bad, history: [] });
    assert.equal(res.status, 400, JSON.stringify(bad));
  }
}, { provider: notesProvider }));

// --- Screen edits (Planejar): the layer of the draft apart from the agent's delta. ---
const edit = async (url, draft, e) => post(url, 'plan/edit', { draft, edit: e });
const edited = async (url, draft, e) => {
  const r = await edit(url, draft, e);
  assert.equal(r.status, 200, await r.clone().text());
  return r.json();
};

test('/plan/edit grava propriedade e devolve opsHash', () => withPlan(async url => {
  const out = await edited(url, newDraft({ id: 'loja', version: '' }), { op: 'properties', id: 'loja', properties: { criticidade: 'média', novo: 'sim' } });
  assert.deepEqual(out.draft.edits, { loja: { properties: { criticidade: 'média', novo: 'sim' } } });
  assert.equal(out.draft.delta, null, 'o delta do agente não muda');
  assert.equal(out.draft.plan.state, 'final', 'a edição responde a própria pergunta');
  assert.match(out.opsHash, /^[0-9a-f]{64}$/);
  assert.deepEqual(out.screenConflicts, []);
  // the preview works with only screen edits
  const preview = await post(url, 'plan/preview', { draft: out.draft });
  assert.equal(preview.status, 200);
  assert.equal((await preview.json()).opsHash, out.opsHash);
  const unknown = await edit(url, out.draft, { op: 'properties', id: 'nao-existe', properties: { a: '1' } });
  assert.equal(unknown.status, 400);
  assert.match((await unknown.json()).error, /nao-existe/);
  const blank = await edit(url, out.draft, { op: 'properties', id: 'loja', properties: { ' ': '1' } });
  assert.equal(blank.status, 400);
  assert.equal((await edit(url, out.draft)).status, 400);
}));

test('/plan/edit: documentação numa base JSON é 400 com a mensagem do núcleo', () => withPlan(async url => {
  const r = await edit(url, newDraft({ id: 'loja', version: '' }), { op: 'doc', id: 'loja', text: 'Texto.' });
  assert.equal(r.status, 400);
  const e = await r.json();
  assert.equal(e.code, 'E_STORE_DOC');
  assert.match(e.error, /^documentação do nó exige uma base markdown ou gbrain/);
}));

test('/plan/element mostra nó proposto pelo chat e removed para nó removido', () => withPlan(async url => {
  const draft = await draftWith(url, NEW);
  const r = await post(url, 'plan/element', { draft, id: 'sistema-novo' });
  assert.equal(r.status, 200);
  const out = await r.json();
  assert.equal(out.card.element.name, 'Sistema Novo Zeta');
  assert.equal(out.card.element.typeLabel, 'Application Component');
  assert.equal(out.removed, false);
  assert.equal(out.doc, null);
  assert.equal(out.docs, false);
  // the base alone does not know it
  assert.equal((await fetch(`${url}/api/bases/loja/elements/sistema-novo`)).status, 400);
  const removing = await draftWith(url, { ...delta({}), ops: [{ op: 'remove', id: 'loja.cache' }] });
  const gone = await (await post(url, 'plan/element', { draft: removing, id: 'loja.cache' })).json();
  assert.equal(gone.removed, true);
  assert.equal(gone.card.element.id, 'loja.cache');
  const props = await edited(url, newDraft({ id: 'loja', version: '' }), { op: 'properties', id: 'loja', properties: { criticidade: 'média' } });
  const card = (await (await post(url, 'plan/element', { draft: props.draft, id: 'loja' })).json()).card;
  assert.equal(card.properties.criticidade, 'média', 'o cartão é o da prévia');
  const empty = await (await post(url, 'plan/element', { draft: newDraft({ id: 'loja', version: '' }), id: 'loja' })).json();
  assert.equal(empty.card.properties.criticidade, 'alta', 'rascunho vazio: o nó como na base');
  assert.equal(empty.removed, false);
  assert.equal((await post(url, 'plan/element', { draft, id: 'nao-existe' })).status, 400);
  assert.equal((await post(url, 'plan/element', { draft })).status, 400);
}));

test('/plan/edit sem draft cria o rascunho com a edição', () => withPlan(async url => {
  for (const body of [{}, { draft: null }]) {
    const r = await post(url, 'plan/edit', { ...body, edit: { op: 'properties', id: 'loja', properties: { criticidade: 'média' } } });
    assert.equal(r.status, 200, await r.clone().text());
    const out = await r.json();
    assert.deepEqual(out.draft.edits, { loja: { properties: { criticidade: 'média' } } });
    assert.equal(out.draft.delta, null);
    assert.equal(out.draft.base.id, 'loja');
    assert.match(out.opsHash, /^[0-9a-f]{64}$/);
  }
  const bad = await post(url, 'plan/edit', { draft: 'lixo', edit: { op: 'properties', id: 'loja', properties: { a: '1' } } });
  assert.equal(bad.status, 400, 'rascunho inválido continua recusado');
}));

test('/plan/element sem draft mostra o nó da base', () => withPlan(async url => {
  for (const body of [{}, { draft: null }]) {
    const r = await post(url, 'plan/element', { ...body, id: 'loja' });
    assert.equal(r.status, 200, await r.clone().text());
    const out = await r.json();
    assert.equal(out.card.element.id, 'loja');
    assert.equal(out.card.properties.criticidade, 'alta');
    assert.equal(out.removed, false);
  }
  assert.equal((await post(url, 'plan/element', { id: 'nao-existe' })).status, 400);
}));

test('deltaList separa properties por chave e marca a origem', () => withPlan(async url => {
  const chat = delta({ elements: [{ id: 'loja', properties: { chat: 'do chat' } }, { id: 'erp', properties: { sla: '99' } }] });
  const opened = await draftWith(url, chat);
  let out = await edited(url, opened, { op: 'properties', id: 'loja', properties: { 'a.b': 'com ponto', criticidade: null } });
  out = await edited(url, out.draft, { op: 'properties', id: 'loja.cache', properties: { tela: 'só tela' } });
  const { changes } = await (await post(url, 'plan/preview', { draft: out.draft })).json();
  const of = id => changes.find(c => c.kind === 'element' && c.id === id);
  const fields = c => Object.fromEntries(c.fields.map(f => [f.field, f]));
  const loja = fields(of('loja'));
  assert.deepEqual(Object.keys(loja).sort(), ['properties.a.b', 'properties.chat', 'properties.criticidade']);
  assert.deepEqual(loja['properties.a.b'], { field: 'properties.a.b', before: '—', after: 'com ponto', origin: 'tela' });
  assert.deepEqual(loja['properties.chat'], { field: 'properties.chat', before: '—', after: 'do chat', origin: 'chat' });
  assert.deepEqual(loja['properties.criticidade'], { field: 'properties.criticidade', before: 'alta', after: '—', origin: 'tela' });
  assert.equal(of('loja').origin, 'ambos');
  assert.equal(of('erp').origin, 'chat');
  assert.equal(fields(of('erp'))['properties.sla'].origin, 'chat');
  assert.equal(of('loja.cache').origin, 'tela');
}));

test('/plan/edit em nó novo aninhado em children do delta grava a edição', () => withPlan(async url => {
  const draft = await draftWith(url, delta({ elements: [{ id: 'sis-novo', name: 'Sis Novo', type: 'application-component',
    children: [{ id: 'sis-novo.api', name: 'API Nova', type: 'application-component' }] }] }));
  const out = await edited(url, draft, { op: 'properties', id: 'sis-novo.api', properties: { owner: 'Time X' } });
  assert.deepEqual(out.draft.edits, { 'sis-novo.api': { properties: { owner: 'Time X' } } });
}));

test('/plan/edit na propriedade que o chat propôs não abre aviso e deixa aplicar', () => withPlan(async url => {
  const draft = await draftWith(url, delta({ elements: [{ id: 'loja', properties: { criticidade: 'baixa' } }] }));
  const out = await edited(url, draft, { op: 'properties', id: 'loja', properties: { criticidade: 'média' } });
  assert.deepEqual(out.screenConflicts, []);
  assert.match(out.opsHash, /^[0-9a-f]{64}$/);
}));

test('/plan/edit que deixa o rascunho grande demais é 400 com a mensagem do teto', () => withPlan(async url => {
  const r = await edit(url, newDraft({ id: 'loja', version: '' }), { op: 'properties', id: 'loja', properties: { grande: 'x'.repeat(2_100_000) } });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /grande demais/);
}));

// --- The preview through the pool. ---
const RENAME = name => ({ ...NEW, model: { elements: [{ id: 's0', name, type: 'application-component' }], relationships: [] } });
const previewOf = async (url, body) => { const r = await post(url, 'plan/preview', body); return { status: r.status, body: await r.json() }; };

test('prévia: visão que não cabe vem com summary; a que falha não derruba as outras', async t => {
  t.mock.method(console, 'error', () => {});
  const OUTRA = { ...PERTO, key: 'outra', focus: ['s2'] };
  const TARDE = { ...PERTO, key: 'tarde', title: 'Tarde' };
  const cause = new Error('quebrou em /srv/segredo/worker.mjs');
  const pool = poolWith(real => ({
    view: () => assert.fail('o modelo do rascunho não passa por view'),
    draw: job => (job.view.key === 'perto' ? Promise.reject(Object.assign(viewError('E_VIEW_CRASH', cause), { message: 'falhou em /srv/segredo/worker.mjs' }))
      : job.view.key === 'tarde' && !job.view.summary ? Promise.reject(viewError('E_VIEW_TIMEOUT')) : real.draw(job)),
  }));
  await withPlan(async url => {
    const draft = await draftWith(url, RENAME('Sistema Zero'));
    const { body: byDefault } = await previewOf(url, { draft });
    const panorama = byDefault.views.find(v => v.key === 'panorama');
    assert.equal(panorama.kind, 'saved');
    assert.equal(panorama.title, 'Panorama');
    assert.equal(panorama.summary.note, 'Mapa resumido: a visão completa tem 151 caixas e 447 ligações');
    assert.match(panorama.html, /data-node="u0"/);
    assert.ok(byDefault.views[0].html, 'a visão do que muda foi desenhada');
    assert.equal(byDefault.views[0].summary, undefined);
    assert.deepEqual(byDefault.skipped, [{ key: 'perto', error: 'falhou em worker.mjs' }]);

    const { status, body: asked } = await previewOf(url, { draft, specs: [PERTO, TARDE, OUTRA] });
    assert.equal(status, 200);
    const [broken, late, fine] = asked.views;
    assert.deepEqual(broken, { kind: 'asked', key: 'perto', title: PERTO.title, error: 'falhou em worker.mjs', spec: PERTO });
    assert.equal(late.summary.reason, 'tempo');
    assert.ok(fine.html && !fine.summary && !fine.error);
    assert.equal((await previewOf(url, { draft, specs: [{ ...PERTO, focus: ['nao-existe'] }] })).status, 400, 'spec inválida continua recusada');
  }, { base: await chainBase(), pool });
});

test('prévia: dois rascunhos da mesma base não se misturam, nem com a base', async () => withPlan(async url => {
  const seen = [];
  for (const name of ['Primeiro Nome', 'Segundo Nome']) {
    const draft = await draftWith(url, delta({ elements: [{ id: 'novo', name, type: 'application-component', c4: { kind: 'softwareSystem' } }], relationships: [{ from: 's0', to: 'novo', type: 'serving' }] }));
    const { body } = await previewOf(url, { draft, specs: [PERTO] });
    seen.push(body.views[0].viewData.nodes.novo?.name);
    const base = await (await post(url, 'view', { spec: PERTO })).json();
    assert.equal(base.data.nodes.novo, undefined);
  }
  assert.deepEqual(seen, ['Primeiro Nome', 'Segundo Nome']);
}, { base: await chainBase({ n: 6 }) }));

test('prévia: quem fecha a conexão não deixa as visões seguintes na fila', async () => {
  let started;
  const first = new Promise(done => { started = done; });
  let drawn = 0;
  const pool = poolWith(() => ({ draw: () => { drawn++; started(); return new Promise(() => {}); } }));
  await withPlan(async url => {
    const draft = await draftWith(url, RENAME('Sistema Zero'));
    const ctl = new AbortController();
    const r = fetch(`${url}/api/bases/loja/plan/preview`, { method: 'POST', headers: json, body: JSON.stringify({ draft }), signal: ctl.signal });
    await first;
    ctl.abort();
    await assert.rejects(r, { name: 'AbortError' });
    await (await fetch(`${url}/api/info`)).json();
    assert.equal(drawn, 1);
  }, { base: await chainBase({ n: 6 }), pool });
});

test('prévia com specs: visão cujo mapa também para por tempo ou memória volta com error, e as outras seguem', async () => {
  const code = { tempo: 'E_VIEW_TIMEOUT', memoria: 'E_VIEW_MEMORY' };
  const pool = poolWith(real => ({ draw: job => (code[job.view.key] ? Promise.reject(viewError(code[job.view.key])) : real.draw(job)) }));
  await withPlan(async url => {
    const draft = await draftWith(url, RENAME('Sistema Zero'));
    const specs = ['tempo', 'memoria', 'boa'].map(key => ({ ...PERTO, key }));
    const { status, body } = await previewOf(url, { draft, specs });
    assert.equal(status, 200, JSON.stringify(body));
    assert.deepEqual(body.views.map(v => [v.key, v.error, !!v.html]), [['tempo', 'falhou: E_VIEW_TIMEOUT', false], ['memoria', 'falhou: E_VIEW_MEMORY', false], ['boa', undefined, true]]);
  }, { base: await chainBase({ n: 6 }), pool });
});

const RETITLE = { 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'teste' }, model: { elements: [], relationships: [] },
  views: [{ key: 'contexto', notation: 'c4', level: 'context', scope: 'loja', title: 'Contexto da loja' }] };

test('prévia: a visão salva que o rascunho só muda na definição entra, com a pergunta sobre ela', () => withPlan(async url => {
  const draft = await draftWith(url, RETITLE);
  const { status, body } = await previewOf(url, { draft });
  assert.equal(status, 200, JSON.stringify(body));
  const saved = body.views.filter(v => v.kind === 'saved');
  assert.deepEqual(saved.map(v => [v.key, v.viewData.pending.length]), [['contexto', 1]]);
  assert.match(saved[0].html, /1 decisão pendente nesta visão/);
}));

const newLog = () => join(mkdtempSync(join(tmpdir(), 'archlens-telemetry-')), 't.jsonl');
const recorded = file => readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l));

test('uma pergunta volta com a tabela da resposta, sem desenho e com o rascunho intacto', () => {
  const p = scripted([turn([['show_view', { view: 'contexto', answer: true, text: 'Eis.' }]]), turn([['show_element', { id: 'loja' }]])]);
  const file = newLog();
  return withPlan(async url => {
    const ask = async body => (await lines(await post(url, 'plan', body))).find(e => e.type === 'result');
    const result = await ask({ message: 'qual o contexto?', screen: { spec: { notation: 'c4', level: 'landscape' }, nodes: ['loja'], selected: 'sumiu', showing: 'base' }, chosen: 'loja' });
    assert.equal(result.reply.kind, 'view');
    assert.equal(result.reply.text, 'Eis.');
    assert.ok(result.answer.sections.length > 0);
    assert.match(result.markdown, /^# /);
    assert.equal(result.pending, 0);
    assert.equal(result.draft.delta, null);
    assert.ok(!JSON.stringify(result).includes('<svg') && !('view' in result));
    assert.match(p.seen[0].input.text, /Visão atual: .*landscape[\s\S]*Selecionado: sumiu[\s\S]*Escolha do usuário: loja/);
    const element = await ask({ message: 'e a loja?' });
    assert.equal(element.reply.name, element.reply.name.trim());
    assert.ok(!('answer' in element));
    assert.deepEqual(recorded(file).map(e => [e.route, e.asked, e.outcome, 'question' in e]), [['plan', true, 'view', false], ['plan', true, 'element', false]]);
  }, { provider: p, config: { telemetry: { file } } });
});

const changeLog = newLog();
test('uma mudança não conta como pergunta na telemetria', () => withPlan(async url => {
  await lines(await post(url, 'plan', { message: 'crie' }));
  assert.deepEqual(recorded(changeLog).map(e => [e.route, 'asked' in e]), [['plan', false]]);
}, { provider: scripted([turn([['set_delta', { delta: NEW }]]), turn([['reply', { text: 'ok' }]])]), config: { telemetry: { file: changeLog } } }));

test('o contexto da tela com a forma errada é recusado antes do modelo', () => {
  const p = scripted([]);
  return withPlan(async url => {
    const screens = [[], 'x', { spec: 'x' }, { spec: [] }, { spec: { title: 'x'.repeat(20001) } }, { nodes: [1] }, { nodes: 'loja' }, { nodes: Array(5001).fill('a') }, { nodes: ['x'.repeat(501)] }, { selected: {} }, { showing: 'outro' }];
    for (const body of [...screens.map(screen => ({ screen })), { chosen: 3 }, { chosen: 'x'.repeat(501) }]) {
      const r = await post(url, 'plan', { message: 'oi', ...body });
      assert.equal(r.status, 400, JSON.stringify(body).slice(0, 80));
      assert.match((await r.json()).error, /^(screen|chosen) deve/);
    }
    assert.equal(p.seen.length, 0);
  }, { provider: p });
});
