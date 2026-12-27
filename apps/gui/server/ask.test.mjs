import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './app.mjs';
import { scripted } from './ask/scripted.mjs';
import { runAsk } from './ask/agent.mjs';
import { runPlan } from './plan/agent.mjs';
import { chainBase, PANORAMA, poolWith } from './test-bases.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const config = () => ({ port: 0, bases: [{ id: 'loja', path: join(root, 'examples/loja-online/architecture') }] });
const USAGE = { input: 1, output: 1, cacheRead: 0 };
const turn = (calls = []) => ({ text: '', calls: calls.map(([name, input], i) => ({ id: `t${i}`, name, input })), ms: 1, usage: USAGE });
const SUPORTE = { notation: 'archimate', viewpoint: 'layered', anchor: 'bp-checkout', traverse: { mode: 'supporters' }, granularity: 'container' };

async function withServer(opts, fn) {
  const srv = await startServer({ config: config(), ...opts });
  try { await fn(srv.url, srv); } finally { await srv.close(); }
}
const ask = (url, body, init = {}) => fetch(`${url}/api/bases/loja/ask`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), ...init });
const lines = async res => (await res.text()).split('\n').filter(Boolean).map(l => JSON.parse(l));
const Q = { question: 'o que suporta o checkout?' };

test('ask streams stages, result with view, then done', () => withServer({ provider: scripted([turn([['show_view', { spec: SUPORTE }]])]) }, async url => {
  const res = await ask(url, Q);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^application\/x-ndjson; charset=utf-8/);
  const evs = await lines(res);
  assert.ok(evs.some(e => e.type === 'stage'));
  const result = evs.find(e => e.type === 'result');
  assert.equal(result.result.kind, 'view');
  assert.ok(result.view.html.includes('data-node'));
  const last = evs.at(-1);
  assert.equal(last.type, 'done');
  assert.equal(last.metrics.rounds, 1);
  assert.equal(typeof last.metrics.render, 'number');
}));

test('answer: true brings the markdown', () => withServer({ provider: scripted([turn([['show_view', { spec: SUPORTE, answer: true }]])]) }, async url => {
  const r = (await lines(await ask(url, Q))).find(e => e.type === 'result');
  assert.ok(r.markdown.startsWith('# '));
  assert.ok(r.answer.sections.length > 0);
}));

test('ask disabled is 503', () => withServer({}, async url => {
  const res = await ask(url, Q);
  assert.equal(res.status, 503);
  assert.equal((await res.json()).code, 'E_GUI_ASK_OFF');
  assert.equal((await (await fetch(`${url}/api/info`)).json()).ask.enabled, false);
}));

test('llm from the config file without a key starts with the search off and says why', async () => {
  const srv = await startServer({ config: { ...config(), llm: { provider: 'anthropic' }, llmSource: 'file', env: {} } });
  try {
    assert.match(srv.askOff, /ANTHROPIC_API_KEY/);
    const info = (await (await fetch(`${srv.url}/api/info`)).json()).ask;
    assert.equal(info.enabled, false);
    assert.match(info.reason, /defina ANTHROPIC_API_KEY \(ambiente ou \.env\)/);
    const res = await ask(srv.url, Q);
    assert.equal(res.status, 503);
    assert.match((await res.json()).error, /ANTHROPIC_API_KEY/);
    assert.equal((await fetch(`${srv.url}/api/bases/loja/catalog`)).status, 200);
  } finally { await srv.close(); }
});

test('llm from the command line without a key still refuses to start', async () => {
  await assert.rejects(startServer({ config: { ...config(), llm: { provider: 'anthropic' }, llmSource: 'cli', env: {} } }),
    e => e.code === 'E_GUI_CONFIG' && /ANTHROPIC_API_KEY/.test(e.message));
});

test('a malformed llm in the config file is still fatal', async () => {
  await assert.rejects(startServer({ config: { ...config(), llm: { provider: 'openai' }, llmSource: 'file', env: { OPENAI_API_KEY: 'k' } } }),
    e => e.code === 'E_GUI_CONFIG' && /model/.test(e.message));
});

test('info describes the enabled search', () => withServer({ provider: scripted([]) }, async url => {
  assert.deepEqual((await (await fetch(`${url}/api/info`)).json()).ask, { enabled: true, provider: 'scripted', model: 'scripted', mode: 'tools', maxHistory: 4 });
}));

test('empty or huge question is 400', () => withServer({ provider: scripted([]) }, async url => {
  assert.equal((await ask(url, { question: '  ' })).status, 400);
  assert.equal((await ask(url, {})).status, 400);
  assert.equal((await ask(url, { question: 'x'.repeat(2001) })).status, 400);
  assert.equal((await fetch(`${url}/api/bases/nao-existe/ask`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(Q) })).status, 400);
}));

test('provider error ends the stream with error', () => withServer({
  provider: scripted([Object.assign(new Error('o provedor de LLM respondeu 429: limite'), { code: 'E_LLM_HTTP' })]),
}, async url => {
  const evs = await lines(await ask(url, Q));
  const err = evs.find(e => e.type === 'error');
  assert.match(err.error, /429/);
  assert.equal(err.code, 'E_LLM_HTTP');
  assert.equal(evs.at(-1).type, 'done');
}));

test('erro inesperado na busca: o fluxo leva o texto genérico, sem o detalhe da máquina', async t => {
  const logged = t.mock.method(console, 'error', () => {});
  await withServer({ provider: scripted([new Error('EACCES: /home/alguem/.config/segredo')]) }, async url => {
    const evs = await lines(await ask(url, Q));
    const err = evs.find(e => e.type === 'error');
    assert.deepEqual(err, { type: 'error', error: 'erro interno do servidor' });
    assert.equal(evs.at(-1).type, 'done');
  });
  assert.ok(logged.mock.calls.some(c => /segredo/.test(String(c.arguments[0]?.message))));
});

test('conexão fechada aborta o agente', () => {
  let sig;
  const provider = {
    name: 'espera', model: 'm', tools: true,
    open: () => ({ send: (_i, { signal }) => { sig = signal; return new Promise(() => {}); } }),
  };
  return withServer({ provider }, async url => {
    const ctl = new AbortController();
    const p = ask(url, Q, { signal: ctl.signal }).catch(() => {});
    for (let i = 0; i < 100 && !sig; i++) await new Promise(r => setTimeout(r, 10));
    assert.ok(sig, 'o provedor foi chamado');
    ctl.abort();
    await p;
    for (let i = 0; i < 50 && !sig.aborted; i++) await new Promise(r => setTimeout(r, 10));
    assert.equal(sig.aborted, true);
  });
});

test('telemetry records without the question by default', () => withServer({ provider: scripted([turn([['show_view', { spec: SUPORTE }]])]) }, async (url, srv) => {
  await (await ask(url, Q)).text();
  const s = await (await fetch(`${url}/api/telemetry`)).json();
  assert.equal(s.n, 1);
  assert.equal(s.byOutcome.view, 1);
  const e = srv.telemetry.recent()[0];
  assert.ok(!('question' in e));
  assert.equal(e.base, 'loja');
  assert.equal(e.rounds, 1);
}));

test('POST cross-site: text/plain é 415 e o provedor não é chamado; origem de fora é 403; a mesma origem passa', () => {
  const provider = scripted([turn([['show_view', { spec: SUPORTE }]])]);
  return withServer({ provider }, async url => {
    const plain = await fetch(`${url}/api/bases/loja/ask`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(Q) });
    assert.equal(plain.status, 415);
    assert.equal((await plain.json()).code, 'E_GUI_CONTENT_TYPE');
    assert.equal(provider.seen.length, 0);
    const json = { 'content-type': 'application/json; charset=utf-8' };
    const evil = await ask(url, Q, { headers: { ...json, origin: 'http://evil.example' } });
    assert.equal(evil.status, 403);
    assert.equal((await evil.json()).code, 'E_GUI_ORIGIN');
    const site = await ask(url, Q, { headers: { ...json, 'sec-fetch-site': 'cross-site' } });
    assert.equal(site.status, 403);
    assert.equal(provider.seen.length, 0);
    const ok = await ask(url, Q, { headers: { ...json, origin: new URL(url).origin } });
    assert.equal(ok.status, 200);
    await ok.text();
  });
});

const planInfo = async url => (await (await fetch(`${url}/api/info`)).json()).plan;
const PLAN = { maxRounds: 40, timeoutMs: 600000 };

test('app: plan desligado → POST /api/bases/x/plan responde 404', () => withServer({ provider: scripted([]) }, async url => {
  const off = await planInfo(url);
  assert.deepEqual(off, { enabled: false });
  assert.equal('build' in off, false);
  const res = await fetch(`${url}/api/bases/loja/plan`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(res.status, 404);
}));

test('app: plan ligado com provedor com ferramentas → info.plan enabled', async () => {
  const srv = await startServer({ config: { ...config(), plan: { ...PLAN, maxTokens: 1 } }, provider: scripted([]) });
  try {
    assert.equal(srv.planOff, null);
    const { build, ...rest } = await planInfo(srv.url);
    assert.deepEqual(rest, { enabled: true, ...PLAN });
    assert.equal(typeof build, 'boolean'); // one Chromium probe at startup; the web turns Aplicar off when false
  } finally { await srv.close(); }
});

test('app: plan do arquivo com llm sem chave → info.plan.enabled false com reason; servidor sobe', async () => {
  const srv = await startServer({ config: { ...config(), llm: { provider: 'anthropic' }, llmSource: 'file', env: {}, plan: PLAN, planSource: 'file' } });
  try {
    assert.match(srv.planOff, /ANTHROPIC_API_KEY/);
    const p = await planInfo(srv.url);
    assert.equal(p.enabled, false);
    assert.match(p.reason, /ANTHROPIC_API_KEY/);
  } finally { await srv.close(); }
});

test('app: --plan com llm sem chave → startServer rejeita com E_GUI_CONFIG', async () => {
  await assert.rejects(startServer({ config: { ...config(), llm: { provider: 'anthropic' }, llmSource: 'cli', env: {}, plan: PLAN, planSource: 'cli' } }),
    e => e.code === 'E_GUI_CONFIG' && /ANTHROPIC_API_KEY/.test(e.message));
});

test('app: provedor sem ferramentas → info.plan desligado com motivo', () => withServer({ config: { ...config(), plan: PLAN }, provider: scripted([], { tools: false }) }, async url => {
  assert.deepEqual(await planInfo(url), { enabled: false, reason: 'o planejamento exige um LLM com ferramentas (llm.tools)' });
}));

test('app: llm do arquivo sem chave com --plan na linha de comando → startServer rejeita', async () => {
  await assert.rejects(startServer({ config: { ...config(), llm: { provider: 'anthropic' }, llmSource: 'file', env: {}, plan: PLAN, planSource: 'cli' } }),
    e => e.code === 'E_GUI_CONFIG' && /ANTHROPIC_API_KEY/.test(e.message));
});

test('ask: visão que não cabe responde com o mapa', () => withServer({
  config: { port: 0, bases: [{ id: 'loja', path: chainBase() }] }, provider: scripted([turn([['show_view', { spec: PANORAMA, confirmLarge: true }]])]),
}, async url => {
  const { view } = (await lines(await ask(url, Q))).find(e => e.type === 'result');
  assert.equal(view.summary.kind, 'map');
  assert.equal(view.pending, undefined);
  assert.match(view.html, /data-node="u0"/);
}));

test('ask: interromper a conversa libera o desenho', async () => {
  let asked, released;
  const askedOnce = new Promise(done => { asked = done; }), releasedOnce = new Promise(done => { released = done; });
  const never = new Promise(() => {});
  const pool = poolWith(() => ({ view: () => { asked(); return { map: never, full: never, release: released }; } }));
  await withServer({ provider: scripted([turn([['show_view', { spec: SUPORTE }]])]), pool }, async url => {
    const ctl = new AbortController();
    const res = await ask(url, Q, { signal: ctl.signal });
    await askedOnce;
    ctl.abort();
    await assert.rejects(res.text());
    await releasedOnce;
  });
});

test('ask e plan: try_view e add_preview desenham pelo pool', async () => {
  const drawn = [];
  const pool = poolWith(() => ({ draw: async ({ view }) => { drawn.push(view.anchor); return { html: '', data: {}, alertInfo: [{ kind: 'layout', text: 'aviso do pool' }] }; } }));
  const calls = scripted([turn([['try_view', { spec: SUPORTE }]]), turn([['show_element', { id: 'loja' }]]),
    turn([['try_view', { spec: SUPORTE }], ['add_preview', { spec: SUPORTE }]]), turn([['reply', { text: 'ok' }]])]);
  await withServer({ config: { ...config(), llm: { provider: 'anthropic' }, plan: PLAN }, provider: calls, pool }, async url => {
    assert.equal((await lines(await ask(url, Q))).find(e => e.type === 'result').result.kind, 'element');
    assert.equal(drawn.length, 1);
    const planned = await fetch(`${url}/api/bases/loja/plan`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: 'mostre', history: [] }) });
    assert.equal((await lines(planned)).find(e => e.type === 'result').previews.length, 1);
    assert.equal(drawn.length, 3);
    const told = calls.seen.flatMap(s => s.input.results ?? []).filter(r => r.content.includes('aviso do pool'));
    assert.equal(told.length, 3);
  });
});

test('runAsk e runPlan sem draw recusam: nada desenha na thread do servidor sem querer', async () => {
  for (const run of [runAsk, runPlan]) await assert.rejects(run({}, { draft: {} }, { provider: scripted([]) }), /draw/);
});

test('ask: contexto, histórico e escolha de outro tipo são 400, sem chamar o provedor', async () => {
  const provider = scripted([turn([['show_element', { id: 'loja' }]]), turn([['show_element', { id: 'loja' }]])]);
  await withServer({ provider }, async url => {
    for (const extra of [{ context: 'x' }, { context: [] }, { context: { spec: 'x' } }, { context: { nodes: 'loja' } }, { context: { nodes: [{}] } }, { context: { selected: {} } },
      { history: 'x' }, { history: {} }, { history: [null] }, { history: [{ question: 1 }] }, { history: [{ question: 'a', title: {} }] }, { chosen: {} }]) {
      const res = await ask(url, { ...Q, ...extra });
      assert.equal(res.status, 400, JSON.stringify(extra));
      assert.match((await res.json()).error, /context|history|chosen/);
    }
    assert.equal(provider.seen.length, 0);
    const full = { ...Q, context: { spec: SUPORTE, nodes: ['loja'], selected: 'loja' }, history: [{ question: 'a', title: 'b' }, { question: 'c' }], chosen: 'loja' };
    for (const body of [full, { ...Q, context: { spec: null, nodes: null, selected: null }, history: null, chosen: null }]) {
      const res = await ask(url, body);
      assert.equal(res.status, 200);
      assert.equal((await lines(res)).find(e => e.type === 'result').result.kind, 'element');
    }
    assert.match(provider.seen[0].input.text, /Nós visíveis: loja[\s\S]*Conversa recente:\n- a → b\n- c →/);
  });
});
