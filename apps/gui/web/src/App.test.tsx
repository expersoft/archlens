import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), getBases: vi.fn(), getCatalog: vi.fn(), getView: vi.fn(), getElement: vi.fn(), getActions: vi.fn(), flip: vi.fn(), find: vi.fn(), getDoc: vi.fn() }));
vi.mock('./bridge', async (orig) => ({ ...(await orig<typeof import('./bridge')>()), send: vi.fn() }));

import * as api from './api';
import * as bridge from './bridge';
import { App } from './App';
import { openPanorama } from './openPanorama';

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void; let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
const mkView = (title: string, spec: api.ViewSpec = { k: title }): api.ViewResult => ({
  html: `<p>${title}</p>`, data: null, alerts: [], nodes: [1, 2], ms: { resolve: 1, layout: 1, render: 1 }, spec, title, cached: false,
});

const getView = vi.mocked(api.getView);
const getElement = vi.mocked(api.getElement);
const getActions = vi.mocked(api.getActions);
const flip = vi.mocked(api.flip);
const find = vi.mocked(api.find);
const send = vi.mocked(bridge.send);

beforeEach(() => {
  vi.resetAllMocks();
  Object.defineProperty(window, 'innerWidth', { value: 1600, configurable: true, writable: true });
  vi.mocked(api.getBases).mockResolvedValue([{ id: 'b', name: 'B', ok: true }]);
  vi.mocked(api.getCatalog).mockResolvedValue({
    id: 'b', name: 'Base', views: [{ key: 'v', title: 'Inicial', spec: { level: 'landscape' }, saved: true }],
    elements: ['A', 'B', 'C'].map((n) => ({ id: n, name: `Elem ${n}`, type: 't', layer: 'l' })),
  });
  getView.mockImplementation(async (_b, spec) => mkView(spec.level === 'landscape' ? 'Inicial' : String(spec.k), spec));
  getElement.mockResolvedValue({ card: null, actions: [] }); // o cartão da seleção
  getActions.mockResolvedValue({ actions: [] }); // os gráficos do cartão
  localStorage.setItem('archlens-left', 'chat'); // o histórico e a conversa à vista
});

async function boot() {
  const r = render(<App />);
  await openPanorama();
  await new Promise((res) => setTimeout(res, 50)); // deixa o srcDoc do jsdom terminar de carregar
  const frame = r.container.querySelector('iframe')!;
  const post = (data: Record<string, unknown>) => act(() => {
    window.dispatchEvent(new MessageEvent('message', { data: { source: 'archlens', ...data }, source: frame.contentWindow, origin: 'null' }));
  });
  return { frame, post };
}
const trail = () => screen.getByRole('navigation', { name: 'Trilha' }).textContent;
/** Escolhe um elemento pela busca do topo, que acha um só. */
async function pick(id: string) {
  find.mockResolvedValueOnce([{ id, name: `Elem ${id}`, type: 't', score: 1 }]);
  await userEvent.type(screen.getByLabelText('Buscar'), `elem ${id}{Enter}`);
}
const primary = (k: string) => ({ actions: [{ label: 'Abrir', spec: { k }, primary: true }] });

describe('App', () => {
  it('(a) duplo clique em A e depois B, B resolve primeiro: termina em B sem A depois', async () => {
    const { post } = await boot();
    const ea = deferred<{ actions: api.Action[] }>(); const eb = deferred<{ actions: api.Action[] }>();
    getActions.mockImplementation((_b, id) => (id === 'A' ? ea.promise : eb.promise));
    post({ type: 'expand', id: 'A' });
    post({ type: 'expand', id: 'B' });
    await act(async () => { eb.resolve(primary('vb')); });
    await waitFor(() => expect(trail()).toContain('vb'));
    await act(async () => { ea.resolve(primary('va')); });
    expect(trail()).toBe('Inicial › vb');
  });

  it('(b) flip lento superado por uma busca: a visão virada não aparece', async () => {
    await boot();
    const f = deferred<{ spec: api.ViewSpec }>();
    flip.mockReturnValue(f.promise);
    fireEvent.click(screen.getByRole('button', { name: 'C4' }));
    getActions.mockResolvedValue({ actions: [{ label: 'Contexto (C4)', spec: { k: 'menu' } }] });
    find.mockResolvedValueOnce([{ id: 'A', name: 'Elem A', type: 't', score: 1 }]);
    await userEvent.type(screen.getByLabelText('Buscar'), 'elem{Enter}');
    await waitFor(() => expect(trail()).toContain('menu'));
    await act(async () => { f.resolve({ spec: { k: 'flipped' } }); });
    expect(trail()).not.toContain('flipped');
    expect(getView).not.toHaveBeenCalledWith('b', { k: 'flipped' }, expect.anything());
  });

  it('(c) getActions falho no duplo clique mostra erro na barra e mantém os passos', async () => {
    const { post } = await boot();
    getActions.mockRejectedValue(new Error('falhou geral'));
    post({ type: 'expand', id: 'A' });
    expect(getActions).toHaveBeenCalledWith('b', 'A', { level: 'landscape' }); // o clique duplo manda a visão mostrada
    await waitFor(() => expect(document.querySelector('.status')!.textContent).toBe('falhou geral'));
    expect(screen.getByRole('navigation', { name: 'Trilha' }).textContent).toBe('Inicial');
  });

  it('(d) o menu fecha quando chega um select do diagrama', async () => {
    const { post } = await boot();
    getActions.mockResolvedValue({ actions: [{ label: 'Ver', spec: { k: 'x' } }] });
    post({ type: 'context', id: 'A', x: 5, y: 5 });
    await screen.findByText('Ver');
    expect(getActions).toHaveBeenCalledWith('b', 'A', { level: 'landscape' }); // o menu manda a visão mostrada
    post({ type: 'select', id: 'B' });
    expect(screen.queryByText('Ver')).toBeNull();
  });

  it('(e) rever um passo de matriz reenvia act:matrix no ready', async () => {
    const { post } = await boot();
    getActions.mockResolvedValue({ actions: [{ label: 'Ver matriz', spec: { k: 'm' }, matrix: true }] });
    post({ type: 'context', id: 'A', x: 5, y: 5 });
    await screen.findByText('Ver matriz');
    await userEvent.click(screen.getByText('Ver matriz'));
    await waitFor(() => expect(trail()).toContain('m'));
    const matrixCalls = () => send.mock.calls.filter((c) => (c[1] as { act?: string }).act === 'matrix').length;
    post({ type: 'ready' });
    expect(matrixCalls()).toBe(1);
    post({ type: 'ready' });
    expect(matrixCalls()).toBe(1);
    await userEvent.click(screen.getByText('Visão').closest('button')!);
    post({ type: 'ready' });
    expect(matrixCalls()).toBe(1);
    await userEvent.click(screen.getByText('Menu').closest('button')!);
    post({ type: 'ready' });
    expect(matrixCalls()).toBe(2);
  });

  it('(f) escolher na busca um elemento fora da visão abre o Contexto pelo caminho com ticket', async () => {
    await boot();
    getActions.mockResolvedValue({ actions: [{ label: 'Outra', spec: { k: 'o' } }, { label: 'Contexto (C4)', spec: { k: 'ctx' } }] });
    await pick('A');
    await waitFor(() => expect(trail()).toBe('Inicial › ctx'));
    expect(getActions).toHaveBeenCalledWith('b', 'A', { level: 'landscape' }); // no pickElement a visão atual é a mostrada
  });

  it('escolha na busca numa visão ArchiMate abre em ArchiMate', async () => {
    getView.mockImplementation(async (_b, spec) => mkView(spec.level === 'landscape' ? 'Inicial' : String(spec.k), spec.level === 'landscape' ? { level: 'landscape', notation: 'archimate' } : spec));
    await boot();
    getActions.mockResolvedValue({ actions: [
      { label: 'Contexto (C4)', spec: { k: 'ctx', notation: 'c4' } },
      { label: 'Ver em ArchiMate (camadas)', spec: { k: 'am', notation: 'archimate' } }] });
    await pick('A');
    await waitFor(() => expect(trail()).toBe('Inicial › am'));
  });

  it('escolha na busca numa visão C4 segue abrindo o contexto', async () => {
    getView.mockImplementation(async (_b, spec) => mkView(spec.level === 'landscape' ? 'Inicial' : String(spec.k), spec.level === 'landscape' ? { level: 'landscape', notation: 'c4' } : spec));
    await boot();
    getActions.mockResolvedValue({ actions: [
      { label: 'Ver em ArchiMate (camadas)', spec: { k: 'am', notation: 'archimate' } },
      { label: 'Contexto (C4)', spec: { k: 'ctx', notation: 'c4' } }] });
    await pick('A');
    await waitFor(() => expect(trail()).toBe('Inicial › ctx'));
  });

  it('escolha na busca numa visão sem notação explícita (landscape por level) segue abrindo o contexto', async () => {
    getView.mockImplementation(async (_b, spec) => mkView(spec.level === 'landscape' ? 'Inicial' : String(spec.k), spec));
    await boot();
    getActions.mockResolvedValue({ actions: [
      { label: 'Ver em ArchiMate (camadas)', spec: { k: 'am', notation: 'archimate' } },
      { label: 'Contexto (C4)', spec: { k: 'ctx', notation: 'c4' } }] });
    await pick('A');
    await waitFor(() => expect(trail()).toBe('Inicial › ctx'));
  });

  it('(g) elemento que está na visão só manda select pela ponte', async () => {
    vi.mocked(api.getView).mockResolvedValue({ ...mkView('Inicial', { level: 'landscape' }), data: { nodes: { A: { name: 'Elem A' } }, edges: [] } });
    await boot();
    getActions.mockResolvedValue({ actions: [{ label: 'Contexto (C4)', spec: { k: 'ctx' } }] });
    await pick('A');
    expect(send).toHaveBeenCalledWith(expect.anything(), { type: 'select', id: 'A', focus: true });
    expect(trail()).toBe('Inicial');
  });

  it('status sem repetição: com visão aberta e sem erro, o status fica vazio', async () => {
    await boot();
    expect(document.querySelector('.status')!.textContent).toBe('');
  });

  it('o painel esquerdo não repete o título "Conversa e histórico"', async () => {
    await boot();
    expect(screen.getByTestId('side-left')).toBeTruthy();
    expect(screen.queryByText('Conversa e histórico')).toBeNull();
  });

  it('(h) busca: nada, um e vários resultados', async () => {
    await boot();
    getActions.mockResolvedValue({ actions: [{ label: 'Contexto (C4)', spec: { k: 'ctx' } }] });
    const box = screen.getByLabelText('Buscar');
    find.mockResolvedValueOnce([]);
    await userEvent.type(box, 'zzz{Enter}');
    await waitFor(() => expect(document.querySelector('.status')!.textContent).toBe('nada encontrado para "zzz"'));
    find.mockResolvedValueOnce([{ id: 'A', name: 'Elem A', type: 't', score: 1 }, { id: 'B', name: 'Elem B', type: 't', score: 1 }]);
    await userEvent.clear(box);
    await userEvent.type(box, 'elem{Enter}');
    await userEvent.click(await screen.findByRole('button', { name: /Elem B/ }));
    await waitFor(() => expect(trail()).toBe('Inicial › ctx'));
  });

  it('(i) trocar de base reseta histórico e carrega a nova; inválida fica desabilitada', async () => {
    vi.mocked(api.getBases).mockResolvedValue([{ id: 'b', name: 'B', ok: true }, { id: 'c', name: 'C', ok: true }, { id: 'd', name: 'D', ok: false, error: 'quebrada' }]);
    await boot();
    const sel = screen.getByLabelText('Base') as HTMLSelectElement;
    expect(Array.from(sel.options).find((o) => o.value === 'd')!.disabled).toBe(true);
    expect(Array.from(sel.options).find((o) => o.value === 'd')!.title).toBe('quebrada');
    vi.mocked(api.getCatalog).mockResolvedValueOnce({ id: 'c', name: 'Outra', views: [{ key: 'w', title: 'Nova', spec: { level: 'landscape', z: 1 }, saved: true }], elements: [{ id: 'A', name: 'Elem A', type: 't', layer: 'l' }] });
    getView.mockResolvedValueOnce(mkView('Nova'));
    await userEvent.selectOptions(sel, 'c');
    await openPanorama();
    await waitFor(() => expect(trail()).toBe('Nova'));
    expect(getView).toHaveBeenLastCalledWith('c', { level: 'landscape', z: 1 }, { signal: expect.any(AbortSignal) });
  });

  it('(j) catálogo lento da base antiga não sobrescreve a base escolhida depois', async () => {
    vi.mocked(api.getBases).mockResolvedValue([{ id: 'b', name: 'B', ok: true }, { id: 'c', name: 'C', ok: true }]);
    const slow = deferred<api.Catalog>();
    vi.mocked(api.getCatalog).mockImplementation((id) => (id === 'b' ? slow.promise : Promise.resolve({
      id: 'c', name: 'Outra', views: [{ key: 'w', title: 'Nova', spec: { level: 'landscape', z: 1 }, saved: true }], elements: [{ id: 'A', name: 'Elem A', type: 't', layer: 'l' }],
    })));
    getView.mockImplementation(async (_b, spec) => mkView(spec.z ? 'Nova' : 'Antiga', spec));
    render(<App />);
    const sel = (await screen.findByLabelText('Base')) as HTMLSelectElement;
    await waitFor(() => expect(sel.options.length).toBe(2));
    await userEvent.selectOptions(sel, 'c');
    await openPanorama();
    await waitFor(() => expect(trail()).toBe('Nova'));
    await act(async () => { slow.resolve({ id: 'b', name: 'Base', views: [{ key: 'v', title: 'Antiga', spec: { level: 'landscape' }, saved: true }], elements: [] }); });
    await new Promise((r) => setTimeout(r, 50));
    expect(trail()).toBe('Nova');
    expect((screen.getByLabelText('Base') as HTMLSelectElement).value).toBe('c');
    expect(getView).not.toHaveBeenCalledWith('b', expect.anything(), expect.anything());
  });
  it('(k) carga em andamento: "Carregando…" na barra e aria-busy no diagrama, some ao chegar ou falhar', async () => {
    const { post } = await boot();
    const status = () => document.querySelector('.status')!.textContent;
    const busy = () => document.querySelector('.diagram')!.getAttribute('aria-busy');
    expect(busy()).not.toBe('true');
    const v = deferred<api.ViewResult>();
    getView.mockReturnValueOnce(v.promise);
    getActions.mockResolvedValue({ actions: [{ label: 'Ver', spec: { k: 'lenta' } }] });
    post({ type: 'context', id: 'A', x: 5, y: 5 });
    const ver = await screen.findByText('Ver');
    vi.useFakeTimers(); // o aviso na barra espera os 300 ms de useDelayed: o relógio é do teste
    try {
      fireEvent.click(ver);
      expect(busy()).toBe('true'); // o bloqueio vem na hora
      act(() => { vi.advanceTimersByTime(300); });
      expect(status()).toBe('Carregando “Ver: Elem A”…');
    } finally {
      vi.useRealTimers();
    }
    await act(async () => { v.resolve(mkView('lenta')); });
    await waitFor(() => expect(trail()).toContain('lenta'));
    expect(status()).not.toContain('Carregando');
    expect(busy()).not.toBe('true');
    const w = deferred<api.ViewResult>();
    getView.mockReturnValueOnce(w.promise);
    post({ type: 'context', id: 'A', x: 5, y: 5 });
    await userEvent.click(await screen.findByText('Ver'));
    await waitFor(() => expect(busy()).toBe('true'));
    await act(async () => { w.reject(new Error('quebrou')); });
    await waitFor(() => expect(status()).toBe('quebrou'));
    expect(busy()).not.toBe('true');
  });

  it('(l) duplo clique numa folha (sem ação primária) não derruba a carga em andamento', async () => {
    const { post } = await boot();
    const v = deferred<api.ViewResult>();
    getView.mockReturnValueOnce(v.promise);
    getActions.mockResolvedValue({ actions: [{ label: 'Ver', spec: { k: 'menu' } }] });
    post({ type: 'context', id: 'A', x: 5, y: 5 });
    await userEvent.click(await screen.findByText('Ver'));
    post({ type: 'expand', id: 'C' });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await act(async () => { v.resolve(mkView('menu')); });
    await waitFor(() => expect(trail()).toBe('Inicial › menu'));
  });

  it('(m) resultado tardio de um duplo clique superado não abre nada', async () => {
    const { post } = await boot();
    const ea = deferred<{ actions: api.Action[] }>();
    getActions.mockImplementation((_b, id) => (id === 'A' ? ea.promise : Promise.resolve({ actions: [{ label: 'Ver', spec: { k: 'menu' } }] })));
    post({ type: 'expand', id: 'A' });
    post({ type: 'context', id: 'B', x: 5, y: 5 });
    await userEvent.click(await screen.findByText('Ver'));
    await waitFor(() => expect(trail()).toBe('Inicial › menu'));
    await act(async () => { ea.resolve(primary('va')); });
    expect(trail()).toBe('Inicial › menu');
  });

  it('(n) uma nova busca limpa o aviso "nada encontrado" mesmo quando acha um só', async () => {
    vi.mocked(api.getView).mockResolvedValue({ ...mkView('Inicial', { level: 'landscape' }), data: { nodes: { A: { name: 'Elem A' } }, edges: [] } });
    await boot();
    getActions.mockResolvedValue({ actions: [] });
    const box = screen.getByLabelText('Buscar');
    find.mockResolvedValueOnce([]);
    await userEvent.type(box, 'zzz{Enter}');
    await waitFor(() => expect(document.querySelector('.status')!.textContent).toBe('nada encontrado para "zzz"'));
    find.mockResolvedValueOnce([{ id: 'A', name: 'Elem A', type: 't', score: 1 }]);
    await userEvent.clear(box);
    await userEvent.type(box, 'elem a{Enter}');
    await waitFor(() => expect(send).toHaveBeenCalledWith(expect.anything(), { type: 'select', id: 'A', focus: true }));
    expect(document.querySelector('.status')!.textContent).not.toContain('nada encontrado');
  });

  it('(o) o menu abre na hora com "Carregando…" e troca pelas ações quando chegam', async () => {
    const { post } = await boot();
    const d = deferred<{ actions: api.Action[] }>();
    getActions.mockReturnValue(d.promise);
    post({ type: 'context', id: 'A', x: 5, y: 5 });
    expect(screen.getByText('Carregando…')).toBeTruthy();
    expect(screen.getByText('Elem A')).toBeTruthy();
    await act(async () => { d.resolve({ actions: [{ label: 'Ver', spec: { k: 'menu' } }] }); });
    expect(screen.queryByText('Carregando…')).toBeNull();
    expect(screen.getByText('Ver')).toBeTruthy();
    expect(getElement).not.toHaveBeenCalledWith('b', 'A');
  });

  it('(p) falha ao buscar as ações fecha o menu e mostra o erro na barra', async () => {
    const { post } = await boot();
    getActions.mockRejectedValue(new Error('sem ações'));
    post({ type: 'context', id: 'A', x: 5, y: 5 });
    await waitFor(() => expect(document.querySelector('.status')!.textContent).toBe('sem ações'));
    expect(screen.queryByText('Carregando…')).toBeNull();
  });
});

describe('App: aninhamento', () => {
  const nestOf = (open: string[]): api.NestState => ({ mode: 'edges', except: [], holders: ['A'], open });
  it('agrupar tudo troca a visão e o voltar desfaz', async () => {
    const spec = { notation: 'archimate', level: 'landscape', k: 'x' };
    getView.mockImplementation(async (_b, s) => ({ ...mkView('Inicial', s), nest: s.nesting ? { ...nestOf(['A']), mode: 'nested' } : nestOf([]) }));
    vi.mocked(api.getCatalog).mockResolvedValue({ id: 'b', name: 'Base', views: [{ key: 'v', title: 'Inicial', spec, saved: true }], elements: [{ id: 'A', name: 'Elem A', type: 't', layer: 'l' }] });
    await boot();
    const bar = () => screen.getByRole('toolbar', { name: 'Ferramentas do diagrama' });
    await userEvent.click(within(bar()).getByRole('button', { name: 'Agrupar tudo' }));
    await waitFor(() => expect(getView).toHaveBeenLastCalledWith('b', { ...spec, nesting: 'nested' }, { signal: expect.any(AbortSignal) }));
    await screen.findByRole('button', { name: 'Desagrupar tudo' });
    expect(trail()).toBe('Inicial › Inicial');
    getView.mockClear();
    await userEvent.click(screen.getByRole('button', { name: 'Inicial' }));
    expect(screen.getByRole('button', { name: 'Agrupar tudo' })).toBeTruthy();
  });
  it('numa visão C4 (nest null) o botão não aparece', async () => {
    getView.mockImplementation(async (_b, s) => ({ ...mkView('Inicial', s), nest: null }));
    await boot();
    expect(screen.queryByRole('button', { name: /Agrupar tudo|Desagrupar tudo/ })).toBeNull();
  });
});

describe('App: espera por visão', () => {
  const nestOf = (open: string[]): api.NestState => ({ mode: 'edges', except: [], holders: ['A'], open });
  it('durante a espera, botão direito e clique duplo no diagrama não fazem nada', async () => {
    const { post } = await boot();
    flip.mockReturnValue(new Promise(() => {}));
    fireEvent.click(screen.getByRole('button', { name: 'C4' }));
    getActions.mockResolvedValue(primary('x'));
    post({ type: 'context', id: 'A', x: 5, y: 5 });
    post({ type: 'expand', id: 'A' });
    expect(getActions).not.toHaveBeenCalled();
    expect(screen.queryByText('Carregando…')).toBeNull();
  });
  it('durante a espera, um clique no diagrama devolve a seleção anterior', async () => {
    getView.mockImplementation(async (_b, spec) => ({ ...mkView('Inicial', spec), data: { nodes: { A: { name: 'Elem A' }, B: { name: 'Elem B' } }, edges: [] } }));
    const { post } = await boot();
    post({ type: 'select', id: 'A' });
    flip.mockReturnValue(new Promise(() => {}));
    fireEvent.click(screen.getByRole('button', { name: 'C4' }));
    send.mockClear();
    post({ type: 'select', id: 'B' });
    expect(send).toHaveBeenCalledWith(expect.anything(), { type: 'select', id: 'A' });
    expect(getElement).not.toHaveBeenCalledWith('b', 'B');
  });
  it('ArchiMate | C4 e Agrupar desabilitados durante a espera', async () => {
    const spec = { notation: 'archimate', level: 'landscape', k: 'x' };
    getView.mockImplementation(async (_b, s) => ({ ...mkView('Inicial', s), nest: nestOf([]) }));
    vi.mocked(api.getCatalog).mockResolvedValue({ id: 'b', name: 'Base', views: [{ key: 'v', title: 'Inicial', spec, saved: true }], elements: [{ id: 'A', name: 'Elem A', type: 't', layer: 'l' }] });
    await boot();
    const HINT = 'Disponível quando a visão terminar de carregar';
    const nest = () => screen.getByRole('button', { name: 'Agrupar tudo' }) as HTMLButtonElement;
    const c4 = () => screen.getByRole('button', { name: 'C4' }) as HTMLButtonElement;
    const am = () => screen.getByRole('button', { name: 'ArchiMate' }) as HTMLButtonElement;
    expect(nest().disabled).toBe(false);
    expect(c4().disabled).toBe(false);
    const v = deferred<api.ViewResult>();
    getView.mockReturnValueOnce(v.promise);
    fireEvent.click(nest());
    expect(nest().disabled).toBe(true);
    expect(nest().title).toBe(HINT);
    expect(c4().disabled).toBe(true);
    expect(am().disabled).toBe(true);
    expect(c4().title).toBe(HINT);
    await act(async () => { v.resolve({ ...mkView('Inicial', { ...spec, nesting: 'nested' }), nest: { ...nestOf(['A']), mode: 'nested' } }); });
    await waitFor(() => expect(c4().disabled).toBe(false));
    expect((screen.getByRole('button', { name: 'Desagrupar tudo' }) as HTMLButtonElement).disabled).toBe(false);
  });
  it('aviso visual só depois de 300 ms', async () => {
    await boot();
    vi.useFakeTimers();
    try {
      flip.mockReturnValue(new Promise(() => {}));
      fireEvent.click(screen.getByRole('button', { name: 'C4' }));
      expect(screen.queryByRole('progressbar')).toBeNull();
      expect(document.querySelector('.status')!.textContent).toBe('');
      act(() => { vi.advanceTimersByTime(299); });
      expect(screen.queryByRole('progressbar')).toBeNull();
      act(() => { vi.advanceTimersByTime(1); });
      expect(screen.getByRole('progressbar', { name: 'Carregando' })).toBeTruthy();
      expect(document.querySelector('.status')!.textContent).toBe('Carregando “Ver em C4”…');
      expect(screen.getByRole('button', { name: 'Cancelar' })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('App: busca em texto', () => {
  type Ev = Record<string, unknown>;
  const bodies: Record<string, unknown>[] = [];
  const signals: AbortSignal[] = [];
  let info: Partial<api.Info>;
  let handler: (n: number, signal: AbortSignal) => Response;
  const nd = (...evs: Ev[]) => new Response(evs.map((e) => JSON.stringify(e)).join('\n') + '\n', { headers: { 'content-type': 'application/x-ndjson' } });
  const hang = (signal: AbortSignal) => new Response(new ReadableStream({
    start(c) { signal.addEventListener('abort', () => c.error(new DOMException('abortado', 'AbortError'))); },
  }));
  const viewEv = (title: string, spec: api.ViewSpec = { k: title }, extra: Ev = {}): Ev[] => [
    { type: 'stage', stage: 'interpretando' },
    { type: 'result', result: { kind: 'view', spec }, view: mkView(title, spec), ...extra },
    { type: 'done', metrics: { total: 5 } },
  ];

  beforeEach(() => {
    bodies.length = 0; signals.length = 0; info = {};
    handler = () => nd(...viewEv('Resposta'));
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith('/api/info')) return Response.json({ ...info, ask: { enabled: true, provider: 'scripted', model: 'm1', mode: 'tools' } });
      if (String(url).endsWith('/ask')) {
        const h = new Headers(init?.headers);
        expect(h.get('content-type')).toBe('application/json');
        bodies.push(JSON.parse(String(init?.body)));
        signals.push(init!.signal!);
        return handler(bodies.length, init!.signal!);
      }
      throw new Error(`fetch inesperado: ${url}`);
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  const askBox = async () => {
    const box = await screen.findByLabelText('Pergunta') as HTMLTextAreaElement;
    await waitFor(() => expect(box.disabled).toBe(false));
    return box;
  };
  const srcdoc = (c: HTMLElement) => c.querySelector('iframe')!.getAttribute('srcdoc') ?? '';

  it('pergunta abre a visão do resultado', async () => {
    const r = render(<App />);
    await openPanorama();
    const box = await askBox();
    getView.mockClear();
    await userEvent.type(box, 'o que suporta o checkout?{Enter}');
    await waitFor(() => expect(trail()).toBe('Inicial › Resposta'));
    expect(getView).not.toHaveBeenCalled();
    expect(srcdoc(r.container)).toContain('<p>Resposta</p>');
    expect(screen.getByRole('list', { name: 'Histórico' }).textContent).toContain('Pergunta');
    expect(bodies[0]).toMatchObject({ question: 'o que suporta o checkout?', context: { spec: { level: 'landscape' } }, history: [] });
  });

  it('segunda pergunta cancela a primeira', async () => {
    handler = (n, signal) => (n === 1 ? hang(signal) : nd(...viewEv('Segunda')));
    const r = render(<App />);
    await openPanorama();
    const box = await askBox();
    await userEvent.type(box, 'primeira pergunta?{Enter}');
    await waitFor(() => expect(signals).toHaveLength(1));
    await userEvent.type(box, 'segunda pergunta?{Enter}');
    await waitFor(() => expect(trail()).toBe('Inicial › Segunda'));
    expect(signals[0].aborted).toBe(true);
    expect(screen.getByText('cancelada')).toBeTruthy();
    expect(srcdoc(r.container)).toContain('<p>Segunda</p>');
    expect(screen.queryByText('Carregando…')).toBeNull();
  });

  it('clique de navegação cancela a pergunta em andamento', async () => {
    handler = (_n, signal) => hang(signal);
    render(<App />);
    await openPanorama();
    const box = await askBox();
    await userEvent.type(box, 'primeira pergunta?{Enter}');
    await waitFor(() => expect(signals).toHaveLength(1));
    getActions.mockResolvedValue({ actions: [{ label: 'Contexto (C4)', spec: { k: 'ctx' } }] });
    await pick('A');
    await waitFor(() => expect(trail()).toBe('Inicial › ctx'));
    expect(signals[0].aborted).toBe(true);
    expect(screen.getByText('cancelada')).toBeTruthy();
  });

  it('busca do topo com pergunta vai para o agente', async () => {
    render(<App />);
    await openPanorama();
    await askBox();
    await userEvent.type(screen.getByLabelText('Buscar'), 'o que sustenta o checkout{Enter}');
    await waitFor(() => expect(trail()).toBe('Inicial › Resposta'));
    expect(bodies[0].question).toBe('o que sustenta o checkout');
    expect(find).not.toHaveBeenCalled();
  });

  it('busca do topo sem resultado por nome vira pergunta; nome com resultado segue a busca', async () => {
    render(<App />);
    await openPanorama();
    await askBox();
    find.mockResolvedValueOnce([]);
    await userEvent.type(screen.getByLabelText('Buscar'), 'pedidos{Enter}');
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(find).toHaveBeenCalledWith('b', 'pedidos');
  });

  it('clarify reenvia com a escolha', async () => {
    handler = (n) => (n === 1
      ? nd({ type: 'result', result: { kind: 'clarify', question: 'Qual?', options: [{ id: 'loja.pedidos', name: 'Pedidos', typeLabel: 'Sistema' }] } }, { type: 'done', metrics: { total: 1 } })
      : nd(...viewEv('Escolhida')));
    render(<App />);
    await openPanorama();
    const box = await askBox();
    await userEvent.type(box, 'quem usa pedidos?{Enter}');
    await userEvent.click(await screen.findByRole('button', { name: 'Pedidos · Sistema' }));
    await waitFor(() => expect(trail()).toBe('Inicial › Escolhida'));
    expect(bodies[1]).toMatchObject({ question: 'quem usa pedidos?', chosen: 'loja.pedidos' });
    expect(bodies[1].history).toEqual([{ question: 'quem usa pedidos?' }]);
  });

  describe('limite do dia', () => {
    const quota = (used: number) => ({ limit: 100, used, resetAt: new Date(Date.now() + 3_600_000).toISOString() });
    const notice = (t: RegExp) => screen.findByText(t);

    it('o que /api/info traz já aparece na conversa, e o fim de uma pergunta atualiza', async () => {
      info = { quota: quota(85) };
      handler = () => nd({ type: 'error', error: 'x' }, { type: 'done', metrics: { total: 1 }, quota: quota(93) });
      render(<App />);
      await openPanorama();
      expect((await notice(/já usou 85%/)).getAttribute('role')).toBe('status');
      await userEvent.type(await askBox(), 'oi{Enter}');
      expect(await notice(/já usou 93%/)).toBeTruthy();
    });

    it('a recusa mostra a mensagem do servidor e o aviso, e a caixa continua ligada', async () => {
      handler = () => Response.json({ error: 'você atingiu o limite de uso de hoje (100 tokens)', code: 'E_GUI_QUOTA', quota: quota(120) }, { status: 429 });
      render(<App />);
      await openPanorama();
      const box = await askBox();
      await userEvent.type(box, 'oi{Enter}');
      expect(await notice(/^Você atingiu o limite de hoje/)).toBeTruthy();
      expect(document.querySelector('.turns')!.textContent).toContain('limite de uso de hoje (100 tokens)');
      expect(box.disabled).toBe(false);
    });
  });

  it('erro do agente aparece no status e a navegação segue', async () => {
    handler = () => nd({ type: 'error', error: 'provedor fora do ar' }, { type: 'done', metrics: { total: 1 } });
    render(<App />);
    await openPanorama();
    const box = await askBox();
    await userEvent.type(box, 'o que suporta o checkout?{Enter}');
    await waitFor(() => expect(document.querySelector('.status')!.textContent).toBe('provedor fora do ar'));
    getActions.mockResolvedValue({ actions: [{ label: 'Contexto (C4)', spec: { k: 'ctx' } }] });
    await pick('B');
    await waitFor(() => expect(trail()).toBe('Inicial › ctx'));
  });

  it('o cartão Documentação segue o que a rota do cartão diz da base', async () => {
    handler = () => nd({ type: 'result', result: { kind: 'element', id: 'A' } }, { type: 'done', metrics: { total: 1 } });
    getElement.mockResolvedValue({ card: null, actions: [], docs: true });
    vi.mocked(api.getDoc).mockResolvedValue({ text: 'Texto do nó A' });
    render(<App />);
    await openPanorama();
    await userEvent.type(await askBox(), 'onde fica o elemento A?{Enter}');
    expect(await screen.findByText('Texto do nó A')).toBeTruthy();
    expect(api.getDoc).toHaveBeenCalledWith('b', 'A');
  });

  it('resultado element seleciona o elemento e abre os detalhes', async () => {
    handler = () => nd({ type: 'result', result: { kind: 'element', id: 'A' } }, { type: 'done', metrics: { total: 1 } });
    render(<App />);
    await openPanorama();
    const box = await askBox();
    getActions.mockResolvedValue({ actions: [{ label: 'Contexto (C4)', spec: { k: 'ctx' } }] });
    await userEvent.type(box, 'onde fica o elemento A?{Enter}');
    await waitFor(() => expect(getElement).toHaveBeenCalledWith('b', 'A'));
    await waitFor(() => expect(trail()).toBe('Inicial › ctx'));
  });

  it('(i) Mostrar só uma camada do selo abre a visão com a spec da camada', async () => {
    const big = { kind: 'legibility', text: 't', nodes: 50, minFontPx: 9 } as const;
    getView.mockImplementation(async (_b, spec) => ({
      ...mkView(spec.level === 'landscape' ? 'Inicial' : String(spec.k), spec),
      alertInfo: [big],
      data: { nodes: { A: { name: 'A', layer: 'business' }, B: { name: 'B', layer: 'technology' } }, edges: [] },
    }));
    await boot();
    await userEvent.click(await screen.findByRole('button', { name: 'Avisos da visão (1)' }));
    await userEvent.click(screen.getByRole('button', { name: 'Mostrar só uma camada' }));
    getView.mockClear();
    await userEvent.click(screen.getByRole('button', { name: 'Tecnologia' }));
    await waitFor(() => expect(getView).toHaveBeenCalledWith('b', { level: 'landscape', layers: ['technology'] }, { signal: expect.any(AbortSignal) }));
  });
});

describe('primeira carga em segundo plano', () => {
  const poll = () => act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
  const bases = (...states: ('ok' | 'loading' | 'erro')[]) => vi.mocked(api.getBases).mockResolvedValue(states.map((s, i) => (
    { id: `b${i}`, name: `Base ${i}`, ok: s === 'ok', ...(s === 'loading' ? { loading: true } : s === 'erro' ? { error: 'quebrada' } : {}) })));
  const center = () => document.querySelector('.center')!.textContent;
  const select = () => screen.getByLabelText('Base') as HTMLSelectElement;
  const opened = () => vi.mocked(api.getCatalog).mock.calls.map(([id]) => id);
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const start = async () => { render(<App />); await settle(); };

  it('espera a primeira base e a abre sozinha quando fica pronta; então para de perguntar', async () => {
    bases('loading', 'ok');
    await start();
    expect(center()).toContain('Carregando a base…');
    expect(select().value).toBe('b0'); // a que está sendo esperada, não a primeira habilitada
    const option = select().options[0];
    expect([option.disabled, option.title]).toEqual([true, 'Carregando…']);
    await poll();
    expect(api.getBases).toHaveBeenCalledTimes(2);
    expect(opened()).toEqual([]);
    bases('ok', 'ok');
    await poll();
    expect(opened()).toEqual(['b0']);
    expect(screen.getByRole('button', { name: 'Panorama da empresa' })).toBeTruthy();
    expect(select().options[0].disabled).toBe(false);
    await poll();
    expect(api.getBases).toHaveBeenCalledTimes(3);
  });

  it('se a primeira falha, abre a próxima que não falhou', async () => {
    bases('loading', 'loading', 'ok');
    await start();
    bases('erro', 'loading', 'ok');
    await poll();
    expect(opened()).toEqual([]);
    expect(select().value).toBe('b1');
    bases('erro', 'erro', 'ok');
    await poll();
    expect(opened()).toEqual(['b2']);
  });

  it('se todas falham, diz que não há base disponível', async () => {
    bases('loading', 'erro');
    await start();
    bases('erro', 'erro');
    await poll();
    expect(center()).toContain('Nenhuma base disponível');
  });

  it('quem escolhe outra base enquanto espera fica nela, e o seletor continua se atualizando', async () => {
    bases('loading', 'ok');
    await start();
    fireEvent.change(select(), { target: { value: 'b1' } });
    await settle();
    expect(opened()).toEqual(['b1']);
    bases('ok', 'ok');
    await poll();
    expect(opened()).toEqual(['b1']);
    expect(select().value).toBe('b1');
    expect(select().options[0].disabled).toBe(false);
  });

  it('uma pergunta que falha no meio da espera não a encerra', async () => {
    bases('loading');
    await start();
    vi.mocked(api.getBases).mockRejectedValueOnce(new Error('sem rede'));
    await poll();
    expect(center()).toContain('sem rede');
    bases('ok');
    await poll();
    expect(opened()).toEqual(['b0']);
  });
});
