// A árvore ligada à GUI: selecionar, abrir o gráfico principal, os gráficos do cartão e o que cruza entre unidades.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('./api', async (orig) => ({
  ...(await orig<typeof import('./api')>()),
  getBases: vi.fn(), getCatalog: vi.fn(), getInfo: vi.fn(), getView: vi.fn(), getElement: vi.fn(), getActions: vi.fn(), getCrossing: vi.fn(), getFolder: vi.fn(),
  flip: vi.fn(), find: vi.fn(), getDoc: vi.fn(), planElement: vi.fn(),
}));
vi.mock('./bridge', async (orig) => ({ ...(await orig<typeof import('./bridge')>()), send: vi.fn() }));

import * as api from './api';
import * as bridge from './bridge';
import { App } from './App';
import { openPanorama } from './openPanorama';

const getView = vi.mocked(api.getView);
const getElement = vi.mocked(api.getElement);
const getActions = vi.mocked(api.getActions);
const getCrossing = vi.mocked(api.getCrossing);
const flip = vi.mocked(api.flip);
const send = vi.mocked(bridge.send);

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

const START: api.ViewSpec = { level: 'landscape' };
/** A visão inicial desenha só o Elem A; as outras, nada que o catálogo conheça. */
const mkView = (title: string, spec: api.ViewSpec, ids: string[] = []): api.ViewResult => ({
  html: `<p>${title}</p>`, data: { nodes: Object.fromEntries(ids.map((id) => [id, { name: `Elem ${id}` }])), edges: [] }, alerts: [], nodes: ids,
  ms: { resolve: 1, layout: 1, render: 1 }, spec, title, cached: false,
});
const cardOf = (id: string, name = `Elem ${id}`): api.Card => ({
  element: { id, name, type: 'application-component', layer: 'application' }, parent: null, children: [], outgoing: {}, incoming: {}, properties: { dono: `time ${id}` },
});
const actionsOf = (id: string): { actions: api.Action[] } => ({ actions: [
  { label: 'Contexto (C4)', spec: { notation: 'c4', level: 'context', scope: id }, main: true },
  { label: 'Ver em ArchiMate (camadas)', spec: { k: `am ${id}` } },
  { label: 'Matriz de dependência', spec: { k: `matriz ${id}` }, matrix: true },
] });
const catalogOf = (id: string): api.Catalog => ({
  id, name: `Base ${id}`, views: [{ key: 'v', title: 'Inicial', spec: START, saved: true }],
  elements: [
    ...['A', 'B', 'C'].map((n) => ({ id: n, name: `Elem ${n}`, type: 'application-component', layer: 'application' })),
    { id: 'u1', name: 'Atacado', type: 'grouping', layer: 'other' },
    { id: 'u2', name: 'Varejo', type: 'grouping', layer: 'other' },
    { id: 'u3', name: 'Zona franca', type: 'grouping', layer: 'other' },
  ],
});

beforeEach(() => {
  vi.resetAllMocks();
  Object.defineProperty(window, 'innerWidth', { value: 1600, configurable: true, writable: true });
  vi.mocked(api.getBases).mockResolvedValue([{ id: 'b', name: 'B', ok: true }, { id: 'c', name: 'C', ok: true }]);
  vi.mocked(api.getInfo).mockResolvedValue({ ask: { enabled: false } });
  vi.mocked(api.getCatalog).mockImplementation(async (id) => catalogOf(id));
  vi.mocked(api.getDoc).mockResolvedValue({ text: null });
  getView.mockImplementation(async (_b, spec) => (spec.level === 'landscape' && !spec.title ? mkView('Inicial', spec, ['A']) : mkView(String(spec.title ?? spec.k), spec)));
  getElement.mockImplementation(async (_b, id) => ({ card: cardOf(id), actions: [] }));
  getActions.mockImplementation(async (_b, id) => actionsOf(id));
});
afterEach(() => vi.restoreAllMocks());

const tree = () => screen.getByRole('tree', { name: 'Árvore da arquitetura' });
const item = (label: string) => within(tree()).getAllByRole('treeitem').find((r) => r.querySelector('.at-label')?.textContent === label)!;
const trail = () => screen.getByRole('navigation', { name: 'Trilha' }).textContent;
/** A base nova, na página inicial. */
const atHome = async () => {
  await screen.findByRole('button', { name: 'Panorama da empresa' });
  expect(screen.queryByRole('navigation', { name: 'Trilha' })).toBeNull();
};
const card = () => screen.queryByTestId('side-right');
const charts = () => [...document.querySelectorAll('.np-charts button')].map((b) => b.textContent);
const selects = () => send.mock.calls.map((c) => c[1]).filter((m) => m.type === 'select');
const settle = () => act(async () => { await new Promise((res) => setTimeout(res, 0)); });

async function boot() {
  const r = render(<App />);
  await openPanorama();
  await act(async () => { await new Promise((res) => setTimeout(res, 50)); }); // o srcDoc do jsdom termina de carregar
  await userEvent.click(item('Sistemas'));
  const post = (data: Record<string, unknown>) => act(() => {
    window.dispatchEvent(new MessageEvent('message', { data: { source: 'archlens', ...data }, source: r.container.querySelector('iframe')!.contentWindow, origin: 'null' }));
  });
  getView.mockClear();
  send.mockClear();
  return { ...r, post };
}
const historyRows = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Histórico' }));
  return within(screen.getByRole('list', { name: 'Histórico' })).getAllByRole('listitem').map((li) => [li.querySelector('.k')!.textContent, li.querySelector('.l')!.textContent]);
};

describe('árvore: um clique', () => {
  it('num nó fora da visão mostra o cartão com os gráficos, sem trocar o diagrama', async () => {
    await boot();
    await userEvent.click(item('Elem B'));
    expect(await screen.findByRole('heading', { name: 'Elem B' })).toBeTruthy();
    await waitFor(() => expect(charts()).toEqual(['Contexto (C4)', 'Ver em ArchiMate (camadas)', 'Matriz de dependência']));
    expect(getActions).toHaveBeenLastCalledWith('b', 'B', START);
    expect(within(card()!).getByText('Não aparece nesta visão')).toBeTruthy();
    expect(getView).not.toHaveBeenCalled();
    expect(selects()).toEqual([]); // nada a destacar nem a apagar
    expect(trail()).toBe('Inicial');
    expect(item('Elem B').getAttribute('aria-selected')).toBe('true');
  });

  it('num nó da visão, destaca-o nela; o seguinte, fora dela, tira o destaque e a resposta da página não o desmarca', async () => {
    const { post } = await boot();
    await userEvent.click(item('Elem A'));
    expect(selects()).toEqual([{ type: 'select', id: 'A' }]);
    await userEvent.click(item('Elem B'));
    expect(selects()).toEqual([{ type: 'select', id: 'A' }, { type: 'select', id: null }]);
    // a página responde a cada select, aqui atrasada: nem A volta a ser o escolhido, nem B se perde
    post({ type: 'select', id: 'A' });
    expect(item('Elem B').getAttribute('aria-selected')).toBe('true');
    post({ type: 'select', id: null });
    expect(await screen.findByRole('heading', { name: 'Elem B' })).toBeTruthy();
    // o que a pessoa faz depois no diagrama vale
    post({ type: 'select', id: 'A' });
    expect(await screen.findByRole('heading', { name: 'Elem A' })).toBeTruthy();
    post({ type: 'select', id: null });
    expect(card()).toBeNull();
  });

  it('a página da visão anterior responde null ao nó que não desenha: a seleção fica; um null da pessoa ainda a limpa', async () => {
    getView.mockImplementation(async (_b, spec) => (spec.k ? mkView('Com B', spec, ['B']) : mkView('Inicial', spec, ['A'])));
    const { post } = await boot();
    await userEvent.click(item('Elem C'));
    await userEvent.click(await screen.findByRole('button', { name: 'Ver em ArchiMate (camadas)' }));
    await waitFor(() => expect(trail()).toBe('Inicial › Com B'));
    // a visão nova já desenha B, mas o iframe ainda tem a página de antes
    await userEvent.click(item('Elem B'));
    expect(selects().at(-1)).toEqual({ type: 'select', id: 'B' });
    post({ type: 'select', id: null });
    expect(item('Elem B').getAttribute('aria-selected')).toBe('true');
    expect(await screen.findByRole('heading', { name: 'Elem B' })).toBeTruthy();
    send.mockClear();
    post({ type: 'ready' });
    expect(selects()).toEqual([{ type: 'select', id: 'B' }]);
    post({ type: 'select', id: 'B' });
    // sem resposta pendente, o null é a pessoa clicando no vazio
    post({ type: 'select', id: null });
    expect(card()).toBeNull();
    expect(item('Elem B').getAttribute('aria-selected')).toBe('false');
  });

  it('a unidade emoldurada na visão está nela: o cartão não diz que não aparece', async () => {
    getView.mockImplementation(async (_b, spec) => {
      const v = mkView('Inicial', spec, ['A']);
      return { ...v, data: { ...(v.data as api.ViewData), frames: { u1: { name: 'Atacado' } } } };
    });
    await boot();
    await userEvent.click(item('Atacado'));
    expect(await screen.findByRole('heading', { name: 'Elem u1' })).toBeTruthy();
    expect(within(card()!).queryByText('Não aparece nesta visão')).toBeNull();
    expect(within(card()!).queryByText('Nesta visão')).toBeNull();
    await userEvent.click(item('Varejo'));
    expect(await screen.findByRole('heading', { name: 'Elem u2' })).toBeTruthy();
    expect(within(card()!).getByText('Não aparece nesta visão')).toBeTruthy();
  });

  it('A e logo B: a resposta atrasada de A não aparece no cartão de B', async () => {
    await boot();
    const ea = deferred<api.ElementDetail>(); const aa = deferred<{ actions: api.Action[] }>();
    const ab = deferred<{ actions: api.Action[] }>();
    getElement.mockImplementation((_b, id) => (id === 'A' ? ea.promise : Promise.resolve({ card: cardOf(id), actions: [] })));
    getActions.mockImplementation((_b, id) => (id === 'A' ? aa.promise : ab.promise));
    await userEvent.click(item('Elem A'));
    await userEvent.click(item('Elem B'));
    await act(async () => {
      ea.resolve({ card: cardOf('A'), actions: [] });
      aa.resolve({ actions: [{ label: 'Gráfico de A', spec: { k: 'x' }, main: true }] });
    });
    expect(await screen.findByRole('heading', { name: 'Elem B' })).toBeTruthy();
    expect(screen.queryByText('time A')).toBeNull();
    expect(charts()).toEqual([]);
    await act(async () => { ab.resolve(actionsOf('B')); });
    expect(charts()[0]).toBe('Contexto (C4)');
  });

  it('os gráficos de A somem assim que B é escolhido, e trocar de base descarta as respostas', async () => {
    await boot();
    await userEvent.click(item('Elem A'));
    await waitFor(() => expect(charts()).toHaveLength(3));
    const late = deferred<{ actions: api.Action[] }>();
    getActions.mockReturnValue(late.promise);
    await userEvent.click(item('Elem B'));
    expect(charts()).toEqual([]);
    await userEvent.selectOptions(screen.getByLabelText('Base'), 'c');
    await openPanorama();
    await waitFor(() => expect(getView).toHaveBeenCalledWith('c', START, expect.anything()));
    await act(async () => { late.resolve(actionsOf('B')); });
    expect(card()).toBeNull();
  });

  it('a visão nova pede de novo os gráficos do nó escolhido, na notação dela', async () => {
    await boot();
    await userEvent.click(item('Elem B'));
    await userEvent.click(await screen.findByRole('button', { name: 'Ver em ArchiMate (camadas)' }));
    await waitFor(() => expect(getActions).toHaveBeenLastCalledWith('b', 'B', { k: 'am B' }));
  });

  it('o atalho leva o cartão para a coluna e de volta', async () => {
    await boot();
    await userEvent.click(item('Elem B'));
    expect(card()!.dataset.mode).toBe('floating');
    fireEvent.keyDown(window, { code: 'KeyB', ctrlKey: true, altKey: true });
    expect(card()!.dataset.mode).toBe('column');
    fireEvent.keyDown(window, { code: 'KeyB', ctrlKey: true, altKey: true });
    expect(card()!.dataset.mode).toBe('floating');
  });

  it('o que estava aberto na árvore continua ao trocar de aba e ao fechar a lateral', async () => {
    await boot();
    await userEvent.click(screen.getByRole('button', { name: 'Visões' }));
    expect(screen.queryByRole('tree')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Árvore da arquitetura' }));
    expect(item('Elem B')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Árvore da arquitetura' }));
    expect(screen.queryByRole('tree')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Árvore da arquitetura' }));
    expect(item('Elem B')).toBeTruthy();
  });
});

describe('árvore: abrir o gráfico principal', () => {
  it('dois cliques abrem a ação principal, com o passo da árvore e o título "ação: nome"', async () => {
    await boot();
    await userEvent.dblClick(item('Elem B'));
    await waitFor(() => expect(trail()).toBe('Inicial › Contexto (C4): Elem B'));
    expect(getView).toHaveBeenCalledTimes(1);
    expect(getView).toHaveBeenCalledWith('b', { notation: 'c4', level: 'context', scope: 'B', title: 'Contexto (C4): Elem B' }, { signal: expect.any(AbortSignal) });
    expect(screen.getByRole('heading', { name: 'Elem B' })).toBeTruthy();
    expect((await historyRows()).at(-1)).toEqual(['Árvore', 'Contexto (C4): Elem B']);
  });

  it('Enter seleciona e abre', async () => {
    await boot();
    fireEvent.keyDown(tree(), { key: 'End' });
    fireEvent.keyDown(tree(), { key: 'Enter' });
    await waitFor(() => expect(trail()).toBe('Inicial › Contexto (C4): Elem C'));
    expect(screen.getByRole('heading', { name: 'Elem C' })).toBeTruthy();
  });

  it('a principal que vem de um grupo leva o nome do grupo, também quando aberta pelo cartão', async () => {
    getActions.mockResolvedValue({ actions: [
      { label: 'Ver em ArchiMate (camadas)', spec: { k: 'am' } },
      { label: 'Do que depende (47)', sub: [{ label: 'Todos (47)', spec: { k: 'todos' }, main: true }, { label: 'Nó (3)', spec: { k: 'nós' } }] },
    ] });
    await boot();
    await userEvent.dblClick(item('Elem B'));
    await waitFor(() => expect(trail()).toBe('Inicial › Do que depende: Elem B'));
    await userEvent.click(screen.getByRole('button', { name: 'Do que depende: todos (47)' }));
    await waitFor(() => expect(trail()).toBe('Inicial › Do que depende: Elem B › Do que depende: Elem B'));
    // os outros itens ficam como no menu do nó
    await userEvent.click(screen.getByRole('button', { name: 'Do que depende (47)' }));
    await userEvent.click(screen.getByRole('button', { name: 'Nó (3)' }));
    await waitFor(() => expect(getView).toHaveBeenLastCalledWith('b', { k: 'nós' }, { signal: expect.any(AbortSignal) }));
    expect((await historyRows()).slice(-2)).toEqual([['Menu', 'Do que depende: Elem B'], ['Menu', 'Nó (3): Elem B']]);
  });

  it('a matriz aberta pelo cartão liga a matriz da visão', async () => {
    const { post } = await boot();
    await userEvent.click(item('Elem B'));
    await userEvent.click(await screen.findByRole('button', { name: 'Matriz de dependência' }));
    await waitFor(() => expect(trail()).toBe('Inicial › matriz B'));
    post({ type: 'ready' });
    expect(send).toHaveBeenCalledWith(expect.anything(), { type: 'act', act: 'matrix' });
  });

  it('abrir A e logo B, com A respondendo por último: fica B', async () => {
    await boot();
    const a = deferred<{ actions: api.Action[] }>();
    getActions.mockImplementation((_b, id) => (id === 'A' ? a.promise : Promise.resolve(actionsOf(id))));
    await userEvent.dblClick(item('Elem A'));
    await userEvent.dblClick(item('Elem B'));
    await waitFor(() => expect(trail()).toBe('Inicial › Contexto (C4): Elem B'));
    await act(async () => { a.resolve(actionsOf('A')); });
    await settle();
    expect(trail()).toBe('Inicial › Contexto (C4): Elem B');
    expect(getView).toHaveBeenCalledTimes(1);
  });

  it('selecionar outro nó durante a abertura não a cancela', async () => {
    await boot();
    const v = deferred<api.ViewResult>();
    getView.mockReturnValueOnce(v.promise);
    await userEvent.dblClick(item('Elem B'));
    await waitFor(() => expect(getView).toHaveBeenCalledTimes(1));
    await userEvent.click(item('Elem C'));
    expect(getView.mock.calls[0][2]!.signal!.aborted).toBe(false);
    await act(async () => { v.resolve(mkView('Aberta', { k: 'B' })); });
    await waitFor(() => expect(trail()).toBe('Inicial › Aberta'));
    expect(screen.getByRole('heading', { name: 'Elem C' })).toBeTruthy();
  });

  it('trocar de base durante a abertura descarta a resposta', async () => {
    await boot();
    const late = deferred<{ actions: api.Action[] }>();
    getActions.mockReturnValue(late.promise);
    await userEvent.dblClick(item('Elem B'));
    await userEvent.selectOptions(screen.getByLabelText('Base'), 'c');
    await atHome();
    await act(async () => { late.resolve(actionsOf('B')); });
    await settle();
    expect(getView).not.toHaveBeenCalled();
    await atHome();
  });

  it('sem ação principal ou com a busca das ações falhando, diz na barra e fica a visão', async () => {
    await boot();
    getActions.mockResolvedValue({ actions: [] });
    await userEvent.dblClick(item('Elem B'));
    await waitFor(() => expect(document.querySelector('.status')!.textContent).toBe('sem visão para Elem B'));
    getActions.mockRejectedValue(new Error('caiu'));
    await userEvent.dblClick(item('Elem C'));
    await waitFor(() => expect(document.querySelector('.status')!.textContent).toBe('caiu'));
    expect(trail()).toBe('Inicial');
  });
});

describe('árvore: com o mapa resumido na tela', () => {
  const unit = (id: string, name: string): api.SummaryUnit => ({ id, name, count: 2, what: 'sistemas', spec: { level: 'landscape', title: `Panorama ${name}`, groups: { only: [id] } } });
  beforeEach(() => {
    getView.mockImplementation(async (_b, spec) => (spec.title ? mkView(String(spec.title), spec) : {
      ...mkView('Mapa', spec), data: { nodes: { u1: { name: 'Atacado' }, u2: { name: 'Varejo' } }, edges: [] },
      summary: { kind: 'map', note: 'Mapa resumido', full: { nodes: 70, edges: 69 }, units: [unit('u1', 'Atacado'), unit('u2', 'Varejo')], systems: [] },
    }));
  });

  it('selecionar pela árvore mostra o cartão, sem abrir nem destacar a caixa; fechar volta a escondê-lo', async () => {
    const { post } = await boot();
    await userEvent.click(item('Elem B'));
    expect(await screen.findByRole('heading', { name: 'Elem B' })).toBeTruthy();
    expect(within(card()!).getByText('Não aparece nesta visão')).toBeTruthy();
    await userEvent.click(item('Varejo'));
    expect(await screen.findByRole('heading', { name: 'Elem u2' })).toBeTruthy();
    expect(within(card()!).queryByText('Nesta visão')).toBeNull(); // a caixa do mapa não é o elemento
    expect(within(card()!).queryByText('Não aparece nesta visão')).toBeNull();
    expect(selects()).toEqual([]);
    expect(getView).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Fechar o cartão' }));
    expect(card()).toBeNull();
    post({ type: 'select', id: null }); // a resposta da página ao select(null)
    await userEvent.click(item('Varejo'));
    expect(card()).toBeTruthy();
  });

  it('selecionar uma caixa do mapa abre a unidade, e o mapa volta sem cartão', async () => {
    const { post } = await boot();
    await userEvent.click(item('Elem B'));
    expect(card()).toBeTruthy();
    post({ type: 'select', id: 'u1' });
    await waitFor(() => expect(trail()).toBe('Mapa › Panorama Atacado'));
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Trilha' })).getByRole('button', { name: 'Mapa' }));
    expect(card()).toBeNull();
  });
});

describe('árvore: com o editor do cartão sujo', () => {
  beforeEach(() => {
    vi.mocked(api.getInfo).mockResolvedValue({ ask: { enabled: false }, plan: { enabled: true, maxRounds: 8, timeoutMs: 1000 } });
    vi.mocked(api.planElement).mockImplementation(async (_b, _d, id) => ({ card: cardOf(id), doc: null, docRaw: null, docs: false, removed: false }));
  });
  async function dirty() {
    await boot();
    await userEvent.click(item('Elem A'));
    fireEvent.click(await screen.findByRole('button', { name: 'Editar propriedades' }));
    fireEvent.change(await screen.findByLabelText('Valor de dono'), { target: { value: 'novo' } });
    getActions.mockClear();
  }
  const value = () => (screen.getByLabelText('Valor de dono') as HTMLInputElement).value;

  it('clicar noutro nó pergunta; recusar mantém a seleção e o texto', async () => {
    await dirty();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await userEvent.click(item('Elem B'));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('heading', { name: 'Elem A' })).toBeTruthy();
    expect(item('Elem A').getAttribute('aria-selected')).toBe('true');
    expect(value()).toBe('novo');
  });

  it('dois cliques perguntam uma vez só: recusar não abre, aceitar abre', async () => {
    await dirty();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await userEvent.dblClick(item('Elem B'));
    expect(confirm).toHaveBeenCalledTimes(1);
    await settle();
    expect(getActions).not.toHaveBeenCalled();
    expect(getView).not.toHaveBeenCalled();
    expect(value()).toBe('novo');
    confirm.mockReturnValue(true);
    await userEvent.dblClick(item('Elem B'));
    expect(confirm).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(trail()).toBe('Inicial › Contexto (C4): Elem B'));
    expect(screen.queryByLabelText('Valor de dono')).toBeNull();
  });

  it('Enter noutro nó também pergunta; no próprio nó abre sem perguntar e o texto fica', async () => {
    await dirty();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.keyDown(tree(), { key: 'ArrowDown' });
    fireEvent.keyDown(tree(), { key: 'Enter' });
    expect(confirm).toHaveBeenCalledTimes(1);
    await settle();
    expect(getView).not.toHaveBeenCalled();
    fireEvent.keyDown(tree(), { key: 'ArrowUp' });
    fireEvent.keyDown(tree(), { key: 'Enter' });
    await waitFor(() => expect(trail()).toBe('Inicial › Contexto (C4): Elem A'));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(value()).toBe('novo');
  });

  it('o que cruza pergunta: recusar mantém tudo e não abre; aceitar abre sem cartão', async () => {
    await dirty();
    const spec = { notation: 'archimate', title: 'Cruza' };
    getCrossing.mockResolvedValue({ title: 'Cruza', archimate: spec, c4: null });
    for (const n of ['Atacado', 'Varejo']) await userEvent.click(item(n).querySelector('input')!);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const go = () => userEvent.click(screen.getByRole('button', { name: /^Ver o que cruza/ }));
    await go();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(getCrossing).not.toHaveBeenCalled();
    expect(value()).toBe('novo');
    confirm.mockReturnValue(true);
    await go();
    await waitFor(() => expect(trail()).toBe('Inicial › Cruza'));
    expect(card()).toBeNull();
  });
});

describe('árvore: o que cruza', () => {
  const TITLE = 'Atacado e Varejo: o que cruza';
  const archimate = { notation: 'archimate', viewpoint: 'custom', title: TITLE };
  const c4 = { notation: 'c4', level: 'landscape', title: TITLE };
  const mark = async (...names: string[]) => { for (const n of names) await userEvent.click(item(n).querySelector('input')!); };
  const cross = () => userEvent.click(screen.getByRole('button', { name: /^Ver o que cruza/ }));
  const notation = (name: 'C4' | 'ArchiMate') => screen.getByRole('button', { name }) as HTMLButtonElement;

  it('abre a visão ArchiMate; C4 e ArchiMate trocam entre as duas, sem flip', async () => {
    getCrossing.mockResolvedValue({ title: TITLE, archimate, c4 });
    await boot();
    await mark('Atacado', 'Varejo');
    await cross();
    expect(getCrossing).toHaveBeenCalledWith('b', ['u1', 'u2']);
    await waitFor(() => expect(trail()).toBe(`Inicial › ${TITLE}`));
    expect(getView).toHaveBeenLastCalledWith('b', archimate, { signal: expect.any(AbortSignal) });
    await userEvent.click(notation('C4'));
    await waitFor(() => expect(getView).toHaveBeenLastCalledWith('b', c4, { signal: expect.any(AbortSignal) }));
    await waitFor(() => expect(notation('C4').className).toBe('on'));
    await userEvent.click(notation('ArchiMate'));
    await waitFor(() => expect(getView).toHaveBeenLastCalledWith('b', archimate, { signal: expect.any(AbortSignal) }));
    await waitFor(() => expect(notation('C4').disabled).toBe(false));
    expect(getView).toHaveBeenCalledTimes(3);
    expect(flip).not.toHaveBeenCalled();
    expect((await historyRows()).slice(1)).toEqual([['Árvore', TITLE], ['Notação', 'Ver em C4'], ['Notação', 'Ver em ArchiMate']]);
  });

  it('sem par em C4, o botão C4 fica desabilitado e diz por quê; noutro passo volta', async () => {
    getCrossing.mockResolvedValue({ title: TITLE, archimate, c4: null });
    await boot();
    await mark('Atacado', 'Varejo');
    await cross();
    await waitFor(() => expect(trail()).toContain(TITLE));
    expect(notation('C4').disabled).toBe(true);
    expect(notation('C4').title).toBe('Nenhum sistema nem pessoa cruza: não há o que mostrar em C4');
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Trilha' })).getByRole('button', { name: 'Inicial' }));
    expect(notation('C4').disabled).toBe(false);
  });

  it('agrupar no cruzamento mantém o par', async () => {
    getCrossing.mockResolvedValue({ title: TITLE, archimate, c4 });
    getView.mockImplementation(async (_b, spec) => ({ ...mkView(String(spec.title ?? 'Inicial'), spec), nest: { mode: spec.nesting ? 'nested' : 'edges', except: [], holders: ['A'], open: spec.nesting ? ['A'] : [] } }));
    await boot();
    await mark('Atacado', 'Varejo');
    await cross();
    await waitFor(() => expect(trail()).toContain(TITLE));
    await userEvent.click(screen.getByRole('button', { name: 'Agrupar tudo' }));
    await screen.findByRole('button', { name: 'Desagrupar tudo' });
    await userEvent.click(notation('C4'));
    await waitFor(() => expect(getView).toHaveBeenLastCalledWith('b', c4, { signal: expect.any(AbortSignal) }));
    await waitFor(() => expect(notation('C4').className).toBe('on'));
    await userEvent.click(notation('ArchiMate'));
    await waitFor(() => expect(getView).toHaveBeenLastCalledWith('b', { ...archimate, nesting: 'nested' }, { signal: expect.any(AbortSignal) }));
    expect(flip).not.toHaveBeenCalled();
  });

  it('limpa a seleção de antes e o destaque dela no diagrama', async () => {
    getCrossing.mockResolvedValue({ title: TITLE, archimate, c4 });
    const { post } = await boot();
    await userEvent.click(item('Elem A'));
    expect(card()).toBeTruthy();
    await mark('Atacado', 'Varejo');
    await cross();
    expect(card()).toBeNull();
    expect(selects()).toEqual([{ type: 'select', id: 'A' }, { type: 'select', id: null }]);
    await waitFor(() => expect(trail()).toBe(`Inicial › ${TITLE}`));
    post({ type: 'ready' });
    expect(card()).toBeNull();
    expect(item('Elem A').getAttribute('aria-selected')).toBe('false');
  });

  describe('ações do selo de avisos', () => {
    const crossed = { ...archimate, layers: [], include: ['A', 'B', 'P'], derive: false };
    const crossedC4 = { ...c4, focus: ['A', 'B'] };
    const open = async (pair: Pick<api.Crossing, 'archimate' | 'c4'>) => {
      vi.mocked(api.getCatalog).mockImplementation(async (id) => { const cat = catalogOf(id); return { ...cat, elements: [...cat.elements, { id: 'P', name: 'Elem P', type: 'product', layer: 'business' }] }; });
      getCrossing.mockResolvedValue({ title: TITLE, ...pair });
      getView.mockImplementation(async (_b, spec) => ({
        ...mkView(String(spec.title ?? 'Inicial'), spec),
        data: { nodes: { A: { name: 'Elem A', layer: 'application' }, P: { name: 'Elem P', layer: 'business' } }, edges: [] },
        alertInfo: [{ kind: 'size', text: 'grande', nodes: 70 }],
      }));
      const r = await boot();
      await mark('Atacado', 'Varejo');
      await cross();
      await waitFor(() => expect(trail()).toBe(`Inicial › ${TITLE}`));
      return r;
    };
    const badge = () => userEvent.click(document.querySelector('.alert-badge button, button.alert-badge')!);
    const last = () => getView.mock.lastCall![1];
    const focusOnA = async (post: (d: Record<string, unknown>) => void) => {
      post({ type: 'select', id: 'A' });
      await badge();
      await userEvent.click(screen.getByRole('button', { name: 'Focar no selecionado' }));
    };

    it('focar no selecionado mantém o par nas duas notações, sem flip', async () => {
      const { post } = await open({ archimate: crossed, c4: crossedC4 });
      await focusOnA(post);
      const focused = { ...crossed, focus: ['A'], depth: 1 };
      await waitFor(() => expect(last()).toEqual(focused));
      await waitFor(() => expect(notation('C4').disabled).toBe(false));
      await userEvent.click(notation('C4'));
      await waitFor(() => expect(last()).toEqual(crossedC4));
      await waitFor(() => expect(notation('C4').className).toBe('on'));
      await focusOnA(post);
      await waitFor(() => expect(last()).toEqual({ ...crossedC4, focus: ['A'], depth: 1 }));
      await waitFor(() => expect(notation('ArchiMate').disabled).toBe(false));
      await userEvent.click(notation('ArchiMate'));
      await waitFor(() => expect(last()).toEqual(focused));
      expect(flip).not.toHaveBeenCalled();
    });

    it('sem par em C4, focar deixa o C4 desabilitado', async () => {
      const { post } = await open({ archimate: crossed, c4: null });
      await focusOnA(post);
      await waitFor(() => expect(last()).toMatchObject({ focus: ['A'] }));
      await waitFor(() => expect(document.querySelector('.diagram')!.getAttribute('aria-busy')).not.toBe('true'));
      expect(notation('C4').disabled).toBe(true);
    });

    it('mostrar só uma camada fica no que cruza; em C4, só os sistemas e pessoas dela', async () => {
      await open({ archimate: crossed, c4: crossedC4 });
      const only = async (layer: string) => {
        await badge();
        await userEvent.click(screen.getByRole('button', { name: 'Mostrar só uma camada' }));
        await userEvent.click(screen.getByRole('button', { name: layer }));
      };
      await only('Aplicação');
      await waitFor(() => expect(last()).toEqual({ ...crossed, include: ['A', 'B'] }));
      await waitFor(() => expect(notation('C4').disabled).toBe(false));
      await userEvent.click(notation('C4'));
      await waitFor(() => expect(last()).toEqual(crossedC4));
      await waitFor(() => expect(notation('C4').className).toBe('on'));
      await userEvent.click(notation('ArchiMate'));
      await waitFor(() => expect(notation('C4').disabled).toBe(false));
      await waitFor(() => expect(notation('ArchiMate').className).toBe('on'));
      await userEvent.click(within(screen.getByRole('navigation', { name: 'Trilha' })).getAllByRole('button', { name: TITLE })[0]);
      await only('Negócio');
      await waitFor(() => expect(last()).toEqual({ ...crossed, include: ['P'] }));
      await waitFor(() => expect(notation('C4').title).toBe('Nenhum sistema nem pessoa nesta camada: não há o que mostrar em C4'));
      expect(notation('C4').disabled).toBe(true);
      expect(flip).not.toHaveBeenCalled();
    });
  });

  it('o aviso de que nada cruza some quando as marcas mudam e quando um gráfico é aberto', async () => {
    getCrossing.mockResolvedValue({ title: TITLE, archimate: null, c4: null });
    await boot();
    await mark('Atacado', 'Varejo');
    await cross();
    expect(await screen.findByText(/^Nada cruza/)).toBeTruthy();
    await mark('Zona franca');
    expect(screen.queryByText(/^Nada cruza/)).toBeNull();
    await cross();
    expect(await screen.findByText(/^Nada cruza/)).toBeTruthy();
    await userEvent.dblClick(item('Elem B'));
    await waitFor(() => expect(trail()).toBe('Inicial › Contexto (C4): Elem B'));
    expect(screen.queryByText(/^Nada cruza/)).toBeNull();
    await cross();
    expect(await screen.findByText(/^Nada cruza/)).toBeTruthy();
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Trilha' })).getByRole('button', { name: 'Inicial' }));
    expect(screen.queryByText(/^Nada cruza/)).toBeNull();
  });

  it('nada cruza: nenhuma visão abre e a árvore diz; o aviso some ao começar outro e ao trocar de base', async () => {
    getCrossing.mockResolvedValue({ title: TITLE, archimate: null, c4: null });
    await boot();
    await mark('Atacado', 'Varejo');
    await cross();
    expect(await screen.findByText('Nada cruza entre Atacado e Varejo')).toBeTruthy();
    expect(getView).not.toHaveBeenCalled();
    expect(document.querySelector('.diagram')!.getAttribute('aria-busy')).not.toBe('true');
    const next = deferred<api.Crossing>();
    getCrossing.mockReturnValueOnce(next.promise);
    await mark('Zona franca');
    await cross();
    expect(screen.queryByText(/^Nada cruza/)).toBeNull();
    await act(async () => { next.resolve({ title: 'x', archimate: null, c4: null }); });
    expect(screen.getByText('Nada cruza entre Atacado, Varejo e Zona franca')).toBeTruthy();
    await userEvent.selectOptions(screen.getByLabelText('Base'), 'c');
    await waitFor(() => expect(tree()).toBeTruthy());
    expect(screen.queryByText(/^Nada cruza/)).toBeNull();
  });

  it('a resposta que chega depois de abrir outra coisa ou de trocar de base não vale', async () => {
    await boot();
    const late = [deferred<api.Crossing>(), deferred<api.Crossing>()];
    getCrossing.mockReturnValueOnce(late[0].promise).mockReturnValueOnce(late[1].promise);
    await mark('Atacado', 'Varejo');
    await cross();
    await userEvent.dblClick(item('Elem B'));
    await waitFor(() => expect(trail()).toBe('Inicial › Contexto (C4): Elem B'));
    await act(async () => { late[0].resolve({ title: TITLE, archimate, c4 }); });
    await settle();
    expect(trail()).toBe('Inicial › Contexto (C4): Elem B');
    await cross();
    await userEvent.selectOptions(screen.getByLabelText('Base'), 'c');
    await atHome();
    await act(async () => { late[1].resolve({ title: TITLE, archimate: null, c4: null }); });
    expect(screen.queryByText(/^Nada cruza/)).toBeNull();
    await atHome();
  });

  it('a falha do pedido aparece na barra', async () => {
    getCrossing.mockRejectedValue(new Error('unidade aposentada'));
    await boot();
    await mark('Atacado', 'Varejo');
    await cross();
    await waitFor(() => expect(document.querySelector('.status')!.textContent).toBe('unidade aposentada'));
    expect(trail()).toBe('Inicial');
  });
});

describe('árvore: dois cliques numa pasta', () => {
  const archimate = { notation: 'archimate', k: 'pasta am' };
  const c4 = { notation: 'c4', k: 'pasta c4' };
  const getFolder = vi.mocked(api.getFolder);

  it('abre o diagrama da pasta na notação que o servidor diz, e a troca de notação usa o par', async () => {
    getFolder.mockResolvedValue({ archimate, c4, open: 'c4' });
    await boot();
    await userEvent.click(item('Elem A'));
    await userEvent.dblClick(item('Sistemas'));
    await waitFor(() => expect(getView.mock.lastCall?.[1]).toEqual(c4));
    expect(getFolder).toHaveBeenCalledWith('b', { title: 'Sistemas', ids: ['A', 'B', 'C'], around: false, notation: undefined });
    expect(trail()).toContain('pasta c4');
    expect(card()).toBeNull();
    await userEvent.click(within(screen.getByRole('group', { name: 'Notação' })).getByRole('button', { name: 'ArchiMate' }));
    await waitFor(() => expect(getView.mock.lastCall?.[1]).toEqual(archimate));
    expect(flip).not.toHaveBeenCalled();
  });

  it('sem o que mostrar, a visão fica e a árvore diz por quê', async () => {
    getFolder.mockResolvedValue({ archimate: null, c4: null, open: 'archimate' });
    await boot();
    await userEvent.dblClick(item('Sistemas'));
    expect(await screen.findByText(/estão aposentados: não há diagrama/)).toBeTruthy();
    expect(getView).not.toHaveBeenCalled();
  });

  it('"Unidades de negócio" abre os sistemas nas molduras delas', async () => {
    await boot();
    await userEvent.dblClick(item('Unidades de negócio'));
    await waitFor(() => expect(getView.mock.lastCall?.[1]).toMatchObject({ notation: 'c4', level: 'landscape', groups: { frames: true } }));
    expect(getFolder).not.toHaveBeenCalled();
  });
});
