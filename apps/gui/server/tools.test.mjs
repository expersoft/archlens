import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBaseRegistry } from './bases.ts';
import { resolveView } from '../../../scripts/lib/query.ts';
import { ALL_TOOLS, QUERY_TOOLS, FINAL_TOOLS, DOC_LLM_MAX, drawHere, runTool, finalize } from './ask/tools.ts';
import { runPlanTool } from './plan/tools.ts';
import { chainBase, PANORAMA, PERTO, viewError } from './test-bases.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const open = async () => {
  const registry = createBaseRegistry({ port: 0, bases: [{ id: 'loja', path: join(root, 'examples/loja-online/architecture') }] }, { checkMs: 1e6 });
  await registry.ready;
  return { registry, ctx: registry.get('loja') };
};
const SUPORTE = { notation: 'archimate', viewpoint: 'layered', anchor: 'bp-checkout', traverse: { mode: 'supporters' }, granularity: 'container' };

test('tool order is stable', () => {
  assert.deepEqual(ALL_TOOLS.map(t => t.name), ['find_elements', 'element_card', 'relations', 'try_view', 'show_view', 'show_element', 'clarify']);
  assert.equal(QUERY_TOOLS.length + FINAL_TOOLS.length, ALL_TOOLS.length);
});

test('try_view summarises without JSON', async () => {
  const { registry, ctx } = await open();
  try {
    const r = await runTool(ctx, 'try_view', { spec: SUPORTE }, { draw: drawHere });
    assert.ok(r.ok, r.content);
    assert.ok(r.content.includes('nós:') && r.content.includes('Aplicação'));
    assert.ok(!r.content.includes('{"'));
    assert.equal(r.best.nodes, resolveView(ctx.model, { key: 'ask', ...SUPORTE }).nodes.length);
  } finally { registry.close(); }
});

test('try_view answers an empty where without failing', async () => {
  const { registry, ctx } = await open();
  try {
    const r = await runTool(ctx, 'try_view', { spec: { notation: 'c4', level: 'landscape', where: { owner: 'ninguém' } } }, { draw: drawHere });
    assert.ok(r.ok, r.content);
    assert.ok(r.content.includes('Nenhum nó desta visão tem esse valor'));
    assert.equal(r.best, undefined);
  } finally { registry.close(); }
});

test('where sem resultado na visão diz o que há fora dela', async () => {
  const { registry, ctx } = await vaultWith('');
  try {
    const spec = { notation: 'c4', level: 'landscape', where: { squad: 'Checkout' } };
    const tried = await runTool(ctx, 'try_view', { spec }, { draw: drawHere });
    assert.ok(tried.ok, tried.content);
    assert.match(tried.content, /Fora dela, 3 nós têm o valor: /);
    const out = finalize(ctx, 'show_view', { spec });
    assert.equal(out.result.kind, 'none');
    assert.match(out.result.warning, /^Nenhum nó desta visão tem esse valor em "where"\. Fora dela, 3 nós têm o valor: /);
  } finally { registry.close(); }
});

test('try_view counts where results apart from their frames', async () => {
  const { registry, ctx } = await open();
  try {
    const spec = { notation: 'archimate', viewpoint: 'application', include: ['loja.pedidos'], where: { owner: 'ninguém' } };
    const r = await runTool(ctx, 'try_view', { spec }, { draw: drawHere });
    assert.ok(r.ok, r.content);
    const lines = r.content.split('\n');
    assert.ok(lines.includes('nós: 1'), r.content);
    assert.ok(lines.includes('nomes: API de Pedidos'), r.content);
    assert.ok(lines.includes('molduras: Plataforma de E-commerce'), r.content);
  } finally { registry.close(); }
});

test('show_view ends an empty where with the answer', async () => {
  const { registry, ctx } = await open();
  try {
    const out = finalize(ctx, 'show_view', { spec: { notation: 'c4', level: 'landscape', where: { owner: 'ninguém' } } });
    assert.deepEqual(out, { ok: true, result: { kind: 'none', warning: 'Nenhum nó desta visão tem esse valor em "where".' } });
  } finally { registry.close(); }
});

test('try_view warns that a dynamic view ignores where', async () => {
  const { registry, ctx } = await open();
  try {
    const steps = [{ from: 'loja.pedidos', to: 'loja.web', description: 'x' }];
    const r = await runTool(ctx, 'try_view', { spec: { notation: 'c4', level: 'dynamic', scope: 'loja', steps, where: { owner: 'x' } } }, { draw: drawHere });
    assert.ok(r.ok, r.content);
    assert.ok(r.content.includes('ignora "where"'));
  } finally { registry.close(); }
});

test('try_view reports core errors', async () => {
  const { registry, ctx } = await open();
  try {
    const r = await runTool(ctx, 'try_view', { spec: { notation: 'archimate', viewpoint: 'layered', anchor: 'nao-existe' } }, { draw: drawHere });
    assert.equal(r.ok, false);
    assert.ok(r.content.includes('nao-existe'));
  } finally { registry.close(); }
});

test('element_card and find_elements', async () => {
  const { registry, ctx } = await open();
  try {
    const c = await runTool(ctx, 'element_card', { id: 'loja.pedidos' });
    assert.ok(c.ok && c.content.includes('API de Pedidos'));
    assert.equal((await runTool(ctx, 'element_card', { id: 'loja.pedido' })).ok, false);
    const n = await runTool(ctx, 'find_elements', { text: 'zzzqqq' });
    assert.ok(n.ok && n.content === 'nenhum elemento para "zzzqqq"');
  } finally { registry.close(); }
});

test('show_view accepts a saved view key', async () => {
  const { registry, ctx } = await open();
  try {
    const r = finalize(ctx, 'show_view', { view: 'suporte-checkout' });
    assert.ok(r.ok);
    assert.equal(r.result.kind, 'view');
    assert.deepEqual(r.result.spec, ctx.model.views.find(v => v.key === 'suporte-checkout'));
  } finally { registry.close(); }
});

test('show_view asks for a cut above 40 nodes', async () => {
  const { registry, ctx } = await open();
  try {
    // 'application' has only 29 nodes in this example; 'layered' has 60
    const spec = { notation: 'archimate', viewpoint: 'layered' };
    const n = resolveView(ctx.model, { key: 'ask', ...spec }).nodes.length;
    assert.ok(n > 40, `example has ${n} nodes`);
    const r = finalize(ctx, 'show_view', { spec });
    assert.equal(r.ok, false);
    assert.ok(r.content.includes(String(n)));
    assert.ok(finalize(ctx, 'show_view', { spec, confirmLarge: true }).ok);
  } finally { registry.close(); }
});

test('show_view rejects bad specs, show_element suggests', async () => {
  const { registry, ctx } = await open();
  try {
    assert.equal(finalize(ctx, 'show_view', { spec: { notation: 'c4', level: 'context', scope: 'nao-existe' } }).ok, false);
    assert.equal(finalize(ctx, 'show_view', {}).ok, false);
    assert.deepEqual(finalize(ctx, 'show_element', { id: 'loja' }).result, { kind: 'element', id: 'loja' });
    assert.equal(finalize(ctx, 'show_element', { id: 'loja.pedido' }).ok, false);
  } finally { registry.close(); }
});

test('clarify drops unknown ids', async () => {
  const { registry, ctx } = await open();
  try {
    const r = finalize(ctx, 'clarify', { question: 'qual?', options: ['loja.pedidos', 'x'] });
    assert.ok(r.ok);
    assert.equal(r.result.options.length, 1);
    assert.equal(r.result.options[0].name, 'API de Pedidos');
    assert.ok(r.result.options[0].typeLabel);
    assert.equal(finalize(ctx, 'clarify', { question: 'q', options: ['x'] }).ok, false);
  } finally { registry.close(); }
});

test('relations caps the list', async () => {
  const { registry, ctx } = await open();
  try {
    const ids = [...ctx.model.elements.keys()];
    const r = await runTool(ctx, 'relations', { ids });
    assert.ok(r.ok);
    assert.ok(r.content.split('\n').filter(l => l.includes('->')).length <= 80);
    const few = await runTool(ctx, 'relations', { ids: ['loja.web'] });
    assert.ok(few.content.includes('(') && few.content.includes('-serving->'));
  } finally { registry.close(); }
});

// --- Documentation of a node, over a copy of the vault example. ---
const vaultWith = async text => {
  const dir = join(mkdtempSync(join(tmpdir(), 'archlens-tools-')), 'arch');
  cpSync(join(root, 'examples/loja-online-vault/architecture'), dir, { recursive: true });
  const page = join(dir, 'application-component/loja.pedidos.md');
  const t = readFileSync(page, 'utf8');
  const end = '<!-- archlens:end -->';
  writeFileSync(page, `${t.slice(0, t.indexOf(end) + end.length)}\n\n${text}\n`);
  const registry = createBaseRegistry({ port: 0, bases: [{ id: 'v', path: dir }] }, { checkMs: 1e6 });
  await registry.ready;
  return { registry, ctx: registry.get('v') };
};

test('element_card traz a documentação do nó', async () => {
  const { registry, ctx } = await vaultWith('Texto da API de Pedidos.');
  try {
    const r = await runTool(ctx, 'element_card', { id: 'loja.pedidos' });
    assert.ok(r.ok, r.content);
    assert.ok(r.content.includes('## Documentação') && r.content.includes('Texto da API de Pedidos.'));
    assert.ok(!(await runTool(ctx, 'element_card', { id: 'loja.web' })).content.includes('Texto da API de Pedidos.'));
  } finally { registry.close(); }
});

test('element_card respeita DOC_LLM_MAX', async () => {
  const { registry, ctx } = await vaultWith('x'.repeat(DOC_LLM_MAX + 500));
  try {
    assert.equal(DOC_LLM_MAX, 8000);
    const { content } = await runTool(ctx, 'element_card', { id: 'loja.pedidos' });
    assert.ok(content.includes('x'.repeat(DOC_LLM_MAX)) && !content.includes('x'.repeat(DOC_LLM_MAX + 1)));
    assert.ok(content.includes(`[documentação cortada em ${DOC_LLM_MAX} caracteres]`));
  } finally { registry.close(); }
});

test('element_card de um id desconhecido segue dizendo o que há de parecido', async () => {
  const { registry, ctx } = await vaultWith('Texto.');
  try {
    const r = await runTool(ctx, 'element_card', { id: 'loja.pedido' });
    assert.equal(r.ok, false);
    assert.ok(r.content.includes('loja.pedidos'));
  } finally { registry.close(); }
});

const CARD = { id: 'loja.pedidos' };
const hung = () => new Promise(() => {});

test('falha ao ler a documentação custa só o texto: o cartão vem com o aviso, sem credencial', async () => {
  const { registry, ctx } = await open();
  try {
    const broken = { ...ctx, readDoc: async () => { throw new Error('git falhou em https://eu:segredo@host/repo\nsegunda linha'); } };
    const r = await runTool(broken, 'element_card', CARD);
    assert.ok(r.ok, r.content);
    assert.ok(r.content.startsWith('# API de Pedidos\n'));
    assert.ok(r.content.endsWith('## Documentação\n\n[documentação indisponível: git falhou em https://host/repo]\n'), r.content);
    const planned = await runPlanTool(broken, {}, 'element_card', CARD);
    assert.ok(planned.ok && planned.content.includes('[documentação indisponível: '), planned.content);
  } finally { registry.close(); }
});

test('leitura presa da documentação: o cartão não espera além do limite', async () => {
  const { registry, ctx } = await open();
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const pending = runTool({ ...ctx, readDoc: hung }, 'element_card', CARD);
    await new Promise(setImmediate);
    mock.timers.tick(5000);
    const r = await pending;
    assert.ok(r.ok, r.content);
    assert.ok(r.content.includes('[documentação indisponível: a leitura passou de 5 s]'), r.content);
  } finally { mock.timers.reset(); registry.close(); }
});

test('cancelar a busca solta o cartão que espera a documentação', async () => {
  const { registry, ctx } = await open();
  try {
    const stop = new AbortController();
    for (const run of [
      () => runTool({ ...ctx, readDoc: hung }, 'element_card', CARD, { signal: stop.signal }),
      () => runPlanTool({ ...ctx, readDoc: hung }, {}, 'element_card', CARD, { signal: stop.signal }),
    ]) {
      const pending = run();
      setImmediate(() => stop.abort());
      assert.ok((await pending).content.includes('[documentação indisponível: leitura cancelada]'));
    }
  } finally { registry.close(); }
});

const chained = async () => {
  const registry = createBaseRegistry({ port: 0, bases: [{ id: 'c', path: await chainBase() }] }, { checkMs: 1e6 });
  await registry.ready;
  return { registry, ctx: registry.get('c') };
};

test('try_view não calcula layout do que não cabe; devolve o alerta de tamanho', async () => {
  const { registry, ctx } = await chained();
  try {
    const draw = async () => assert.fail('calculou o layout');
    for (const run of [() => runTool(ctx, 'try_view', { spec: PANORAMA }, { draw }),
      () => runPlanTool(ctx, { previews: [] }, 'try_view', { spec: PANORAMA }, { draw }),
      () => runPlanTool(ctx, { previews: [] }, 'add_preview', { spec: PANORAMA }, { draw })]) {
      const r = await run();
      assert.ok(r.ok, r.content);
      assert.match(r.content, /nós: 151/);
      assert.match(r.content, /- Visão grande demais para desenhar: 151 caixas e 447 ligações; o usuário veria só o mapa resumido/);
      assert.match(r.content, /tem 151 nós; considere focus\/depth/);
    }
  } finally { registry.close(); }
});

test('try_view: o que cabe é desenhado por draw; tempo esgotado vira alerta, outra falha é erro', async () => {
  const { registry, ctx } = await chained();
  try {
    const seen = [];
    const ok = await runTool(ctx, 'try_view', { spec: PERTO }, { draw: async ({ view }) => { seen.push(view.key); return { alertInfo: [{ kind: 'layout', text: 'um aviso' }] }; } });
    assert.deepEqual(seen, ['perto']);
    assert.match(ok.content, /alertas:\n- um aviso/);
    const late = await runTool(ctx, 'try_view', { spec: PERTO }, { draw: async () => { throw viewError('E_VIEW_TIMEOUT'); } });
    assert.ok(late.ok);
    assert.match(late.content, /só o mapa resumido/);
    assert.equal((await runTool(ctx, 'try_view', { spec: PERTO }, { draw: async () => { throw viewError('E_VIEW_CRASH'); } })).ok, false);
  } finally { registry.close(); }
});
