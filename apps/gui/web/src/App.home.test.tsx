// A página inicial ligada à GUI: abrir sem pedir diagrama, voltar ao Início, respostas atrasadas e o Planejar.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('./api', async (orig) => ({
  ...(await orig<typeof import('./api')>()),
  getBases: vi.fn(), getCatalog: vi.fn(), getInfo: vi.fn(), getView: vi.fn(), getElement: vi.fn(), getActions: vi.fn(),
  find: vi.fn(), flip: vi.fn(), getCrossing: vi.fn(), ask: vi.fn(), getDoc: vi.fn(), planElement: vi.fn(),
}));
vi.mock('./bridge', async (orig) => ({ ...(await orig<typeof import('./bridge')>()), send: vi.fn() }));
// só o que interessa aqui: o Planejar avisa que aplicou o plano, às vezes depois de sair da tela
const applied = vi.hoisted(() => ({ last: {} as Record<string, () => void> }));
vi.mock('./draft/apply', async (orig) => {
  const { createApplying, ...rest } = await orig<typeof import('./draft/apply')>();
  return { ...rest, createApplying: (...[session, conversation, on]: Parameters<typeof createApplying>) => {
    applied.last[session.base] = on.applied;
    return createApplying(session, conversation, on);
  } };
});
vi.mock('./plan/PlanView', () => ({
  PlanView: ({ owner }: { owner: { session: { base: string } } }) => (
    <button type="button" onClick={() => applied.last[owner.session.base]()}>aplicar o plano</button>
  ),
}));

import * as api from './api';
import * as bridge from './bridge';
import { App } from './App';
import { openPanorama } from './openPanorama';

const getView = vi.mocked(api.getView);
const getCatalog = vi.mocked(api.getCatalog);
const getActions = vi.mocked(api.getActions);
const find = vi.mocked(api.find);
const send = vi.mocked(bridge.send);

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void; let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const START: api.ViewSpec = { level: 'landscape' };
const mkView = (title: string, spec: api.ViewSpec = { k: title }, html = title): api.ViewResult => ({
  html: `<p>${html}</p>`, data: { nodes: {}, edges: [] }, alerts: [], nodes: [], ms: { resolve: 1, layout: 1, render: 1 }, spec, title, cached: false,
});
const system = (id: string): api.ElementEntry => ({ id, name: `Elem ${id}`, type: 'application-component', layer: 'application', kind: 'softwareSystem' });
const catalogOf = (id: string, over: Partial<api.Catalog> = {}): api.Catalog => ({
  id, name: `Base ${id}`,
  views: [{ key: 'v', title: 'Inicial', spec: START, saved: true }, { key: 'w', title: 'Outra', spec: { k: 'Outra' }, saved: true }],
  elements: [system('A'), system('B'), { id: 'u1', name: 'Atacado', type: 'grouping', layer: 'other' }],
  ...over,
});
const planOn = { ask: { enabled: false }, plan: { enabled: true, maxRounds: 8, timeoutMs: 1000 } } as const;
const askOn = { ask: { enabled: true, provider: 'x', model: 'm', mode: 'tools' } } as const;
const card = (id: string): api.Card => ({
  element: { id, name: `Elem ${id}`, type: 'application-component', layer: 'application' }, parent: null, children: [], outgoing: {}, incoming: {}, properties: { dono: 'time' },
});

beforeEach(() => {
  vi.resetAllMocks();
  Object.defineProperty(window, 'innerWidth', { value: 1600, configurable: true, writable: true });
  vi.mocked(api.getBases).mockResolvedValue([{ id: 'b', name: 'B', ok: true }, { id: 'c', name: 'C', ok: true }]);
  vi.mocked(api.getInfo).mockResolvedValue({ ask: { enabled: false } });
  getCatalog.mockImplementation(async (id) => catalogOf(id));
  getView.mockImplementation(async (_b, spec) => mkView(spec.level ? 'Inicial' : String(spec.k), spec));
  vi.mocked(api.getElement).mockImplementation(async (_b, id) => ({ card: card(id), actions: [] }));
  vi.mocked(api.getDoc).mockResolvedValue({ text: null });
  vi.mocked(api.planElement).mockImplementation(async (_b, _d, id) => ({ card: card(id), doc: null, docRaw: null, docs: false, removed: false }));
  getActions.mockImplementation(async (_b, id) => ({ actions: [{ label: 'Contexto (C4)', spec: { k: `ctx ${id}` }, main: true }] }));
});
afterEach(() => vi.restoreAllMocks());

const homeOf = (base: string) => screen.findByRole('heading', { level: 1, name: `Por onde você quer entender Base ${base}?` });
const atHome = () => !!screen.queryByRole('heading', { level: 1 }) && !document.querySelector('iframe') && !screen.queryByRole('navigation', { name: 'Trilha' });
const homeButton = () => screen.getByRole('button', { name: 'Início' });
const goHome = () => userEvent.click(homeButton());
const click = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const trail = () => screen.getByRole('navigation', { name: 'Trilha' }).textContent;
const status = () => document.querySelector('.status')?.textContent;
const tree = () => screen.getByRole('tree', { name: 'Árvore da arquitetura' });
const item = (label: string) => within(tree()).getAllByRole('treeitem').find((r) => r.querySelector('.at-label')?.textContent === label);
async function boot() {
  const r = render(<App />);
  await homeOf('b');
  return r;
}

describe('Início: abrir', () => {
  it('abrir a base mostra a página inicial sem pedir nenhuma visão', async () => {
    await boot();
    expect(atHome()).toBe(true);
    expect(homeButton().getAttribute('aria-current')).toBe('page');
    expect(getView).not.toHaveBeenCalled();
    expect(getActions).not.toHaveBeenCalled();
    expect(status()).toBe('');
  });

  it('não espera o que a GUI sabe do servidor: sem a resposta de /api/info a página já serve', async () => {
    const info = deferred<api.Info>();
    vi.mocked(api.getInfo).mockReturnValue(info.promise);
    await boot();
    expect(screen.getByRole('searchbox', { name: 'Buscar elemento pelo nome' })).toBeTruthy();
    await openPanorama();
    await goHome();
    await act(async () => { info.resolve(askOn); });
    expect(screen.getByRole('textbox', { name: 'Pergunte sobre a arquitetura' })).toBeTruthy();
  });

  it('o panorama fica a um clique, com a spec da visão inicial, e o foco vai para o título', async () => {
    await boot();
    await openPanorama();
    expect(getView).toHaveBeenCalledTimes(1);
    expect(getView).toHaveBeenCalledWith('b', START, { signal: expect.any(AbortSignal) });
    expect(trail()).toBe('Inicial');
    expect(homeButton().getAttribute('aria-current')).toBeNull();
    expect(document.activeElement?.textContent).toBe('Inicial');
  });

  it('base vazia, sem unidades nem landscape: a página abre e não pede nada', async () => {
    getCatalog.mockImplementation(async (id) => (id === 'b' ? catalogOf(id, { elements: [], views: [] }) : catalogOf(id, { elements: [system('A')], views: [] })));
    await boot();
    expect(within(screen.getByRole('main')).getByText('Esta base ainda não tem elementos.')).toBeTruthy();
    await userEvent.selectOptions(screen.getByLabelText('Base'), 'c');
    await homeOf('c');
    expect(screen.queryByRole('button', { name: 'Panorama da empresa' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Sistemas 1' })).toBeTruthy();
    expect(getView).not.toHaveBeenCalled();
  });

  it('o catálogo que falha aparece no centro', async () => {
    getCatalog.mockRejectedValue(new Error('base ilegível'));
    render(<App />);
    await waitFor(() => expect(document.querySelector('.empty')?.textContent).toBe('base ilegível'));
  });
});

describe('Início: as portas', () => {
  it('uma pasta abre a aba Árvore nela, de novo a cada clique', async () => {
    localStorage.setItem('archlens-left', 'chat');
    await boot();
    await click('Sistemas 2');
    expect(item('Elem A')).toBeTruthy();
    await userEvent.click(item('Sistemas')!);
    expect(item('Elem A')).toBeUndefined();
    await click('Sistemas 2');
    expect(item('Elem A')).toBeTruthy();
    expect(atHome()).toBe(true);
  });

  it('a pasta pedida numa base não se abre na outra', async () => {
    await boot();
    await click('Sistemas 2');
    expect(item('Elem A')).toBeTruthy();
    await userEvent.selectOptions(screen.getByLabelText('Base'), 'c');
    await homeOf('c');
    expect(item('Sistemas')).toBeTruthy();
    expect(item('Elem A')).toBeUndefined();
    await click('Sistemas 2');
    expect(item('Elem A')).toBeTruthy();
  });

  it('"Ver todas" abre a aba Visões', async () => {
    await boot();
    await click('Ver todas');
    expect(document.querySelectorAll('.explorer .views .vt')).toHaveLength(2);
  });

  it('o foco do teclado vai para a árvore, na pasta pedida, e para a lista de visões, também com a lateral fechada', async () => {
    localStorage.setItem('archlens-left', 'null');
    await boot();
    expect(screen.queryByTestId('side-left')).toBeNull();
    await click('Sistemas 2');
    expect(document.activeElement).toBe(tree());
    expect(document.getElementById(tree().getAttribute('aria-activedescendant')!)).toBe(item('Sistemas'));
    await click('Ver todas');
    expect(document.activeElement).toBe(document.querySelector('.explorer .views button'));
    await click('Sistemas 2');
    expect(document.activeElement).toBe(tree());
  });

  it('uma unidade sem gráfico, vazia ou aposentada: dois cliques dizem por quê e nada se abre', async () => {
    getCatalog.mockImplementation(async (id) => catalogOf(id, { elements: [system('A'),
      { id: 'u1', name: 'Atacado', type: 'grouping', layer: 'other', empty: true },
      { id: 'u2', name: 'Velha', type: 'grouping', layer: 'other', status: 'retired' }] }));
    getActions.mockResolvedValue({ actions: [] });
    await boot();
    expect(screen.queryByRole('button', { name: 'Atacado' })).toBeNull();
    await userEvent.dblClick(item('Atacado')!);
    await waitFor(() => expect(status()).toBe('Esta unidade ainda não tem elementos.'));
    expect(screen.getByTestId('side-right').querySelector('.np-charts')).toBeNull();
    await userEvent.dblClick(item('Velha')!);
    await waitFor(() => expect(status()).toBe('Unidade aposentada: não há gráfico.'));
    expect(getView).not.toHaveBeenCalled();
    expect(atHome()).toBe(true);
  });

  it('uma unidade abre o gráfico principal dela', async () => {
    await boot();
    await click('Atacado');
    await waitFor(() => expect(trail()).toBe('ctx u1'));
    expect(getView).toHaveBeenCalledWith('b', { k: 'ctx u1', title: 'Contexto (C4): Atacado' }, expect.anything());
  });

  it('Ctrl+K leva à busca e Ctrl+B fecha a lateral, como nas visões', async () => {
    find.mockResolvedValue([{ id: 'A', name: 'Elem A', type: 't', score: 1 }]);
    await boot();
    fireEvent.keyDown(window, { code: 'KeyB', ctrlKey: true });
    expect(screen.queryByTestId('side-left')).toBeNull();
    fireEvent.keyDown(window, { code: 'KeyK', ctrlKey: true });
    expect(document.activeElement).toBe(screen.getByLabelText('Buscar'));
    await userEvent.type(screen.getByLabelText('Buscar'), 'elem a{Enter}');
    await waitFor(() => expect(trail()).toBe('ctx A'));
  });
});

describe('Início: voltar', () => {
  it('com um desenho em andamento, aborta o pedido, e a resposta tardia não sai do Início', async () => {
    await boot();
    const late = deferred<api.ViewResult>();
    getView.mockReturnValue(late.promise);
    await click('Panorama da empresa');
    expect(atHome()).toBe(true);
    await goHome();
    expect(getView.mock.calls[0][2]?.signal?.aborted).toBe(true);
    await act(async () => { late.resolve(mkView('Tarde')); });
    expect(atHome()).toBe(true);
    expect(screen.queryByRole('button', { name: /^Voltar para/ })).toBeNull();
  });

  it('o que ainda procurava para onde ir (dois cliques na árvore, a busca) também não sai do Início', async () => {
    await boot();
    const acts = deferred<{ actions: api.Action[] }>();
    const hits = deferred<api.FindHit[]>();
    await click('Sistemas 2');
    getActions.mockReturnValue(acts.promise);
    await userEvent.dblClick(item('Elem A')!);
    find.mockReturnValue(hits.promise);
    await userEvent.type(screen.getByLabelText('Buscar'), 'elem b{Enter}');
    await goHome();
    await act(async () => {
      acts.resolve({ actions: [{ label: 'Ver', spec: { k: 'x' }, main: true }] });
      hits.resolve([{ id: 'B', name: 'Elem B', type: 't', score: 1 }]);
    });
    expect(getView).not.toHaveBeenCalled();
    expect(atHome()).toBe(true);
  });

  it('trocar de base leva ao Início da outra, e a visão da anterior não entra', async () => {
    await boot();
    const late = deferred<api.ViewResult>();
    getView.mockReturnValue(late.promise);
    await click('Panorama da empresa');
    await userEvent.selectOptions(screen.getByLabelText('Base'), 'c');
    await homeOf('c');
    expect(getView.mock.calls[0][2]?.signal?.aborted).toBe(true);
    await act(async () => { late.resolve(mkView('Da base b')); });
    expect(atHome()).toBe(true);
    expect(getView).toHaveBeenCalledTimes(1);
  });

  it('a partir de uma visão, trocar de base também abre no Início, sem histórico', async () => {
    await boot();
    await openPanorama();
    await userEvent.selectOptions(screen.getByLabelText('Base'), 'c');
    await homeOf('c');
    expect(screen.queryByRole('button', { name: /^Voltar para/ })).toBeNull();
    expect(getView).toHaveBeenCalledTimes(1);
  });

  it('guarda a trilha: "Voltar para" e o histórico voltam ao passo, e uma visão nova continua dele', async () => {
    localStorage.setItem('archlens-left', 'chat');
    await boot();
    await openPanorama();
    await goHome();
    expect(atHome()).toBe(true);
    const steps = () => within(screen.getByRole('list', { name: 'Histórico' })).getAllByRole('button');
    expect(steps().map((b) => b.getAttribute('aria-current'))).toEqual([null]);
    await click('Voltar para Inicial');
    expect(trail()).toBe('Inicial');
    await goHome();
    await click('Outra salva');
    await waitFor(() => expect(trail()).toBe('Inicial › Outra'));
    await goHome();
    expect(screen.getByRole('button', { name: 'Voltar para Outra' })).toBeTruthy();
    await userEvent.click(steps()[0]);
    expect(trail()).toBe('Inicial');
    expect(getView).toHaveBeenCalledTimes(2); // voltar não pede de novo
  });

  it('um editor com texto pergunta antes; recusar deixa tudo como estava', async () => {
    vi.mocked(api.getInfo).mockResolvedValue(planOn);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await boot();
    await openPanorama();
    await userEvent.click(item('Sistemas')!);
    await userEvent.click(item('Elem A')!);
    await userEvent.click(await screen.findByRole('button', { name: 'Editar propriedades' }));
    fireEvent.change(screen.getByLabelText('Valor de dono'), { target: { value: 'novo' } });
    await goHome();
    expect(confirm).toHaveBeenCalledWith('Descartar a edição não confirmada?');
    expect(trail()).toBe('Inicial');
    expect(screen.getByLabelText<HTMLInputElement>('Valor de dono').value).toBe('novo');
    confirm.mockReturnValue(true);
    await goHome();
    expect(atHome()).toBe(true);
    expect(screen.queryByTestId('side-right')).toBeNull();
  });
});

describe('Início: sem diagrama', () => {
  it('a notação fica desabilitada', async () => {
    await boot();
    const buttons = () => within(screen.getByRole('group', { name: 'Notação' })).getAllByRole<HTMLButtonElement>('button').map((b) => b.disabled);
    expect(buttons()).toEqual([true, true]);
    await openPanorama();
    expect(buttons()).toEqual([false, false]);
    await goHome();
    expect(buttons()).toEqual([true, true]);
  });

  it('na página, os gráficos seguem a notação da última visão, na árvore e na busca; em base nova não há notação', async () => {
    getView.mockImplementation(async (_b, spec) => mkView(spec.level ? 'Inicial' : String(spec.k), { ...spec, notation: 'archimate' }));
    getActions.mockImplementation(async (_b, id) => ({ actions: [
      { label: 'Contexto (C4)', spec: { notation: 'c4', k: `ctx ${id}` } },
      { label: 'Ver em ArchiMate (camadas)', spec: { notation: 'archimate', k: `am ${id}` }, main: true },
    ] }));
    await boot();
    await openPanorama();
    await goHome();
    await click('Sistemas 2');
    await userEvent.dblClick(item('Elem B')!);
    expect(getActions.mock.calls.filter((c) => c[1] === 'B').slice(0, 2)).toEqual([['b', 'B', 'archimate'], ['b', 'B', 'archimate']]);
    await waitFor(() => expect(getView.mock.lastCall?.[1]).toMatchObject({ notation: 'archimate', k: 'am B' }));
    await goHome();
    vi.mocked(api.find).mockResolvedValue([{ id: 'A', name: 'Elem A', type: 'application-component' } as api.FindHit]);
    await userEvent.type(screen.getByLabelText('Buscar'), 'Elem A{Enter}');
    await waitFor(() => expect(getView.mock.lastCall?.[1]).toMatchObject({ notation: 'archimate', k: 'am A' }));
    await userEvent.selectOptions(screen.getByLabelText('Base'), 'c');
    await homeOf('c');
    getActions.mockClear();
    await userEvent.click(item('Elem A') ?? (await click('Sistemas 2'), item('Elem A')!));
    await waitFor(() => expect(getActions).toHaveBeenLastCalledWith('c', 'A', undefined));
  });

  it('escolher um nó na árvore mostra o cartão com os gráficos sobre a página, sem falar com diagrama nenhum', async () => {
    await boot();
    await openPanorama();
    await goHome();
    send.mockClear();
    await click('Sistemas 2');
    await userEvent.click(item('Elem A')!);
    await userEvent.click(item('Elem B')!);
    expect(await screen.findByRole('heading', { name: 'Elem B' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Contexto (C4)' })).toBeTruthy();
    expect(getActions).toHaveBeenLastCalledWith('b', 'B', undefined);
    expect(screen.queryByText('Não aparece nesta visão')).toBeNull();
    expect(atHome()).toBe(true);
    await click('Fechar o cartão');
    expect(screen.queryByTestId('side-right')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
    expect(send).not.toHaveBeenCalled();
  });

  it('o cartão fixado só ocupa a coluna quando há um nó escolhido', async () => {
    localStorage.setItem('archlens-card-pinned', 'true');
    await boot();
    expect(screen.queryByTestId('side-right')).toBeNull();
    await click('Sistemas 2');
    await userEvent.click(item('Elem A')!);
    expect(screen.getByTestId('side-right').dataset.mode).toBe('pinned');
  });

  it('o erro ao abrir uma visão aparece no status, e o Início continua', async () => {
    await boot();
    getView.mockRejectedValueOnce(new Error('não deu'));
    await click('Panorama da empresa');
    await waitFor(() => expect(status()).toBe('não deu'));
    expect(atHome()).toBe(true);
    await openPanorama();
    expect(status()).toBe('');
  });
});

describe('Início: perguntar', () => {
  it('abre a Conversa, e o Início fica até a resposta trazer uma visão', async () => {
    vi.mocked(api.getInfo).mockResolvedValue(askOn);
    let emit!: (e: api.AskEvent) => void;
    vi.mocked(api.ask).mockImplementation((_b, _req, on) => { emit = on; return new Promise<void>(() => {}); });
    await boot();
    await userEvent.type(await screen.findByRole('textbox', { name: 'Pergunte sobre a arquitetura' }), 'o que sustenta o Pix?{Enter}');
    expect(within(screen.getByRole('list', { name: 'Turnos' })).getByText('o que sustenta o Pix?')).toBeTruthy();
    expect(atHome()).toBe(true);
    act(() => emit({ type: 'stage', stage: 'procurando' }));
    expect(atHome()).toBe(true);
    act(() => emit({ type: 'result', result: { kind: 'view', spec: {} }, view: mkView('Suporte') }));
    expect(trail()).toBe('Suporte');
  });

  it('leva o nó escolhido na árvore; a resposta sem visão fica no Início, e Início cancela a pergunta', async () => {
    vi.mocked(api.getInfo).mockResolvedValue(askOn);
    const runs: { req: api.AskRequest; on: (e: api.AskEvent) => void; signal: AbortSignal }[] = [];
    vi.mocked(api.ask).mockImplementation((_b, req, on, signal) => { runs.push({ req, on, signal }); return new Promise<void>(() => {}); });
    await boot();
    await click('Sistemas 2');
    await userEvent.click(item('Elem A')!);
    const box = await screen.findByRole('textbox', { name: 'Pergunte sobre a arquitetura' });
    await userEvent.type(box, 'quem usa?{Enter}');
    expect(runs[0].req.context).toEqual({ selected: 'A' });
    act(() => runs[0].on({ type: 'result', result: { kind: 'none' } }));
    expect(atHome()).toBe(true);
    await userEvent.type(box, 'e agora?{Enter}');
    await goHome();
    expect(runs[1].signal.aborted).toBe(true);
    act(() => runs[1].on({ type: 'result', result: { kind: 'view', spec: {} }, view: mkView('Tarde') }));
    expect(atHome()).toBe(true);
  });
});

describe('Início e Planejar', () => {
  beforeEach(() => { vi.mocked(api.getInfo).mockResolvedValue(planOn); });
  const toPlan = async () => userEvent.click(await screen.findByRole('button', { name: 'Planejar' }));
  const grown = () => getCatalog.mockImplementation(async (id) => catalogOf(id, { elements: [system('A'), system('B'), system('C')] }));

  it('ida e volta fica no Início; aplicar um plano atualiza os totais', async () => {
    await boot();
    expect(screen.getByText('1 unidade e 2 sistemas')).toBeTruthy();
    await toPlan();
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    grown();
    await click('aplicar o plano');
    await click('Navegar');
    expect(await screen.findByText('3 sistemas')).toBeTruthy();
    expect(atHome()).toBe(true);
    expect(getView).not.toHaveBeenCalled();
  });

  it('numa visão, aplicar um plano a redesenha no lugar, sem passo novo', async () => {
    await boot();
    await openPanorama();
    await toPlan();
    grown();
    getView.mockImplementation(async (_b, spec) => mkView('Inicial', spec, 'com o plano'));
    await click('aplicar o plano');
    await waitFor(() => expect(getView).toHaveBeenCalledTimes(2));
    expect(getView).toHaveBeenLastCalledWith('b', START);
    await click('Navegar');
    expect(trail()).toBe('Inicial');
    expect(document.querySelector('iframe')!.getAttribute('srcdoc')).toContain('com o plano');
  });

  it('se a visão não existe mais depois do plano, fica a de antes e o status diz', async () => {
    await boot();
    await openPanorama();
    await toPlan();
    getView.mockRejectedValue(new Error('elemento não existe'));
    await click('aplicar o plano');
    await waitFor(() => expect(status()).toBe('A visão aberta não foi atualizada: elemento não existe'));
    await click('Navegar');
    expect(trail()).toBe('Inicial');
  });

  it('aplicado no Início, "Voltar para" pede a visão de novo antes de mostrá-la, uma vez, no mesmo passo', async () => {
    await boot();
    await openPanorama();
    await goHome();
    await toPlan();
    grown();
    await click('aplicar o plano');
    await click('Navegar');
    expect(await screen.findByText('3 sistemas')).toBeTruthy();
    expect(getView).toHaveBeenCalledTimes(1); // no Início nada é pedido
    const late = deferred<api.ViewResult>();
    getView.mockReturnValueOnce(late.promise);
    await click('Voltar para Inicial');
    expect(getView).toHaveBeenLastCalledWith('b', START, { signal: expect.any(AbortSignal) });
    expect(atHome()).toBe(true); // o estado de antes do plano não aparece
    await act(async () => { late.resolve(mkView('Inicial', START, 'com o plano')); });
    expect(trail()).toBe('Inicial');
    expect(document.querySelector('iframe')!.getAttribute('srcdoc')).toContain('com o plano');
    await goHome();
    await click('Voltar para Inicial');
    expect(trail()).toBe('Inicial');
    expect(getView).toHaveBeenCalledTimes(2);
  });

  it('aplicar um plano apaga o aviso de que nada cruza', async () => {
    getCatalog.mockImplementation(async (id) => { const cat = catalogOf(id); return { ...cat, elements: [...cat.elements, { id: 'u2', name: 'Varejo', type: 'grouping', layer: 'other' }] }; });
    vi.mocked(api.getCrossing).mockResolvedValue({ title: 'x', archimate: null, c4: null });
    await boot();
    for (const n of ['Atacado', 'Varejo']) await userEvent.click(item(n)!.querySelector('input')!);
    await click('Ver o que cruza (2 unidades)');
    expect(await screen.findByText('Nada cruza entre Atacado e Varejo')).toBeTruthy();
    await toPlan();
    await click('aplicar o plano');
    await click('Navegar');
    expect(screen.queryByText(/^Nada cruza/)).toBeNull();
  });

  it('se a visão não existe mais, "Voltar para" diz o erro e fica no Início', async () => {
    await boot();
    await openPanorama();
    await goHome();
    await toPlan();
    await click('aplicar o plano');
    await click('Navegar');
    getView.mockRejectedValue(new Error('elemento não existe'));
    await click('Voltar para Inicial');
    await waitFor(() => expect(status()).toBe('elemento não existe'));
    expect(atHome()).toBe(true);
  });

  it('ir ao Planejar com uma visão carregando a cancela: na volta nada ficou esperando', async () => {
    await boot();
    const late = deferred<api.ViewResult>();
    getView.mockReturnValueOnce(late.promise);
    await click('Panorama da empresa');
    await waitFor(() => expect(status()).toBe('Carregando “Inicial”…'));
    await toPlan();
    expect(getView.mock.calls[0][2]?.signal?.aborted).toBe(true);
    await click('Navegar');
    await act(async () => { late.resolve(mkView('Tarde')); await new Promise((r) => setTimeout(r, 350)); });
    expect(status()).toBe('');
    expect(atHome()).toBe(true);
    await openPanorama();
    expect(trail()).toBe('Inicial');
  });

  it('ir ao Planejar com uma pergunta em andamento a cancela', async () => {
    vi.mocked(api.getInfo).mockResolvedValue({ ...planOn, ...askOn });
    let signal!: AbortSignal;
    vi.mocked(api.ask).mockImplementation((_b, _req, _on, s) => { signal = s!; return new Promise<void>(() => {}); });
    await boot();
    await userEvent.type(await screen.findByRole('textbox', { name: 'Pergunte sobre a arquitetura' }), 'quem usa?{Enter}');
    await waitFor(() => expect(status()).toBe('Carregando “quem usa?”…'));
    await toPlan();
    expect(signal.aborted).toBe(true);
    await click('Navegar');
    await act(async () => { await new Promise((r) => setTimeout(r, 350)); });
    expect(status()).toBe('');
    expect(screen.getByText('cancelada')).toBeTruthy();
  });

  it('trocar de base antes de o catálogo voltar não traz a base anterior', async () => {
    await boot();
    await toPlan();
    const late = deferred<api.Catalog>();
    getCatalog.mockImplementation((id) => (id === 'b' ? late.promise : Promise.resolve(catalogOf(id))));
    await click('aplicar o plano');
    await click('Navegar');
    await userEvent.selectOptions(screen.getByLabelText('Base'), 'c');
    await homeOf('c');
    await act(async () => { late.resolve(catalogOf('b')); });
    expect(screen.getByRole('heading', { level: 1, name: /Base c/ })).toBeTruthy();
    expect(screen.getByLabelText<HTMLSelectElement>('Base').value).toBe('c');
  });

  it('o plano que termina de ser aplicado depois da troca de base não mexe na base nova', async () => {
    await boot();
    await toPlan();
    const late = applied.last.b;
    await click('Navegar');
    await userEvent.selectOptions(screen.getByLabelText('Base'), 'c');
    await homeOf('c');
    getCatalog.mockClear();
    grown();
    await act(async () => { late(); });
    expect(screen.getByRole('heading', { level: 1, name: /Base c/ })).toBeTruthy();
    expect(screen.getByText('1 unidade e 2 sistemas')).toBeTruthy();
    // e com uma visão aberta
    await openPanorama();
    getView.mockClear();
    getView.mockImplementation(async (_b, spec) => mkView('Da base b', spec));
    await act(async () => { late(); });
    expect(trail()).toBe('Inicial');
    expect(getView).not.toHaveBeenCalled();
    expect(getCatalog).not.toHaveBeenCalled();
  });

  it('quem foi a outra base e voltou vê o plano que terminou de ser aplicado', async () => {
    await boot();
    await toPlan();
    const late = applied.last.b;
    await click('Navegar');
    await userEvent.selectOptions(screen.getByLabelText('Base'), 'c');
    await homeOf('c');
    await userEvent.selectOptions(screen.getByLabelText('Base'), 'b');
    await homeOf('b');
    grown();
    await act(async () => { late(); });
    expect(await screen.findByText('3 sistemas')).toBeTruthy();
  });
});
