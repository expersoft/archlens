import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, getBases, getCatalog, getView, onStale, planApplyStream, planPreview, type ApplyEvent } from './api';

afterEach(() => vi.unstubAllGlobals());

describe('planApplyStream', () => {
  it('envia stream: true e repassa os eventos NDJSON', async () => {
    const lines = [{ type: 'step', step: 'check', state: 'done' }, { type: 'check', done: 1, total: 2, key: 'ctx' }].map((e) => JSON.stringify(e)).join('\n') + '\n';
    const fetch = vi.fn(async () => new Response(lines, { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    const got: ApplyEvent[] = [];
    await planApplyStream('b', { x: 1 }, 'h1', (e) => got.push(e), new AbortController().signal);
    expect(JSON.parse((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toEqual({ draft: { x: 1 }, confirm: 'h1', stream: true });
    expect(got.map((e) => e.type)).toEqual(['step', 'check']);
  });

  it('uma linha vazia, no começo ou no meio, não é evento', async () => {
    const step = JSON.stringify({ type: 'step', step: 'check', state: 'done' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(`\n\n${step}\n\n\n${step}\n\n`, { status: 200 })));
    const got: ApplyEvent[] = [];
    await planApplyStream('b', {}, 'h1', (e) => got.push(e), new AbortController().signal);
    expect(got.map((e) => e.type)).toEqual(['step', 'step']);
  });

  it('a recusa antes do fluxo vira ApiError com o resto do corpo em extra', async () => {
    const body = { error: 'o plano mudou', code: 'E_GUI_PLAN_CHANGED', draft: { y: 2 }, opsHash: 'h2' };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 409 })));
    const err = await planApplyStream('b', {}, 'h1', () => {}, new AbortController().signal).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ message: 'o plano mudou', code: 'E_GUI_PLAN_CHANGED', status: 409, extra: { draft: { y: 2 }, opsHash: 'h2' } });
  });
});

describe('getView', () => {
  const answer = (body: string, status = 200) => { const f = vi.fn(async () => new Response(body, { status })); vi.stubGlobal('fetch', f); return f; };
  const sent = (f: ReturnType<typeof answer>) => JSON.parse((f.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);

  it('sem modo, só a spec; com modo, os dois', async () => {
    const f = answer('{"html":"x"}');
    await getView('b', { k: 1 });
    expect(sent(f)).toEqual({ spec: { k: 1 } });
    const g = answer('{"html":"x"}');
    await getView('b', { k: 1 }, { mode: 'full' });
    expect(sent(g)).toEqual({ spec: { k: 1 }, mode: 'full' });
  });
  it('corpo que começa com espaços é lido', async () => {
    answer('    {"html":"x"}');
    expect((await getView('b', {}, { mode: 'force' })).html).toBe('x');
  });
  it('erro tardio com status 200 vira ApiError', async () => {
    answer('  {"error":"quebrou","code":"E_VIEW_CRASH"}');
    await expect(getView('b', {}, { mode: 'force' })).rejects.toMatchObject({ name: 'ApiError', message: 'quebrou', code: 'E_VIEW_CRASH' });
  });
  it('resposta cortada no meio é erro, não uma visão vazia', async () => {
    answer('   ');
    await expect(getView('b', {}, { mode: 'force' })).rejects.toBeInstanceOf(ApiError);
  });
  it('abortado durante a leitura do corpo: AbortError', async () => {
    const ctl = new AbortController();
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => { ctl.abort(); throw new Error('aborted'); } })));
    await expect(getView('b', {}, { mode: 'force', signal: ctl.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('planPreview', () => {
  it('o sinal vai no pedido, e abortar durante a leitura do corpo é AbortError, não uma prévia vazia', async () => {
    const ctl = new AbortController();
    const f = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true, status: 200, json: async () => { ctl.abort(); throw new Error('aborted'); } }));
    vi.stubGlobal('fetch', f);
    await expect(planPreview('b', {}, undefined, 'c4', ctl.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(f.mock.calls[0][1].signal).toBe(ctl.signal);
    expect(JSON.parse(f.mock.calls[0][1].body as string)).toEqual({ draft: {}, notation: 'c4' });
  });
});

describe('onStale', () => {
  const T = '2027-01-02T17:32:00.000Z';
  const heard = async (res: Response, run: () => Promise<unknown>) => {
    vi.stubGlobal('fetch', vi.fn(async () => res));
    const told: [string, string | null][] = [];
    const stop = onStale((b, s) => told.push([b, s]));
    await run().catch(() => {});
    stop();
    return told;
  };
  const lost = JSON.stringify({ error: 'Sem contato', code: 'E_GUI_UNREACHABLE', since: T });
  const stream = () => planApplyStream('b', {}, 'h', () => {}, new AbortController().signal);

  it('cada resposta sobre uma base diz se sai da última leitura', async () => {
    expect(await heard(new Response('{}', { headers: { 'x-archlens-stale': T } }), () => getCatalog('a b'))).toEqual([['a b', T]]);
    expect(await heard(new Response('{}'), () => getCatalog('b'))).toEqual([['b', null]]);
    expect(await heard(new Response('{}'), () => getBases())).toEqual([]);
  });
  it('uma recusa só fala do contato quando é por ele, ou traz o cabeçalho', async () => {
    expect(await heard(new Response(lost, { status: 503 }), () => getCatalog('b'))).toEqual([['b', T]]);
    expect(await heard(new Response('{"error":"x"}', { status: 400, headers: { 'x-archlens-stale': T } }), () => getCatalog('b'))).toEqual([['b', T]]);
    expect(await heard(new Response('{"error":"x","code":"E_GUI_LOGIN"}', { status: 401 }), () => getCatalog('b'))).toEqual([]);
  });
  it('no fluxo: o cabeçalho, a recusa antes dele e o erro no meio', async () => {
    expect(await heard(new Response('', { headers: { 'x-archlens-stale': T } }), stream)).toEqual([['b', T]]);
    expect(await heard(new Response(lost, { status: 503 }), stream)).toEqual([['b', T]]);
    expect(await heard(new Response(`${JSON.stringify({ type: 'error', written: false, ...JSON.parse(lost) })}\n`), stream)).toEqual([['b', null], ['b', T]]);
  });
});
