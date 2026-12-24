// O mapa resumido no Navegar: respostas atrasadas, troca de base e de visão, histórico e pedidos abortados.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), getBases: vi.fn(), getCatalog: vi.fn(), getInfo: vi.fn(), getView: vi.fn(), getElement: vi.fn(), getActions: vi.fn(), flip: vi.fn(), find: vi.fn(), ask: vi.fn(), planPreview: vi.fn(), planOpen: vi.fn() }));
vi.mock('./bridge', async (orig) => ({ ...(await orig<typeof import('./bridge')>()), send: vi.fn() }));

import * as api from './api';
import { App } from './App';
import { openPanorama } from './openPanorama';

const getView = vi.mocked(api.getView);
const getActions = vi.mocked(api.getActions);
const getElement = vi.mocked(api.getElement);

/** Um pedido `full` ou `force` à espera da resposta do teste. */
type Call = { base: string; spec: api.ViewSpec; mode: string; signal: AbortSignal; resolve: (v: api.ViewResult) => void; reject: (e: unknown) => void };
let calls: Call[];
/** O que o modo `auto` responde, pela visão pedida. */
let auto: (base: string, spec: api.ViewSpec) => api.ViewResult;

const PANORAMA = { key: 'p', level: 'landscape', notation: 'c4' };
const whole = (title: string, spec: api.ViewSpec): api.ViewResult => ({
  html: `<p>${title}</p>`, data: { nodes: { s1: { name: 'Sistema 1' } }, edges: [] }, alerts: [], nodes: ['s1'], ms: { resolve: 1, layout: 1, render: 1 }, spec, title, cached: false,
});
const NOTE = 'Mapa resumido: a visão completa tem 70 caixas e 69 ligações';
const units: api.SummaryUnit[] = [
  { id: 'u0', name: 'Vendas', count: 35, what: 'sistemas', spec: { ...PANORAMA, title: 'Panorama — Vendas', groups: { only: ['u0'] } } },
  { id: 'u1', name: 'Frete', count: 35, what: 'sistemas', spec: { ...PANORAMA, title: 'Panorama — Frete', groups: { only: ['u1'] } } },
  { id: 'summary:none', name: 'Sem unidade', count: 2, what: 'sistemas', spec: null },
];
const sys = (n: number, unit: string): api.SummarySystem => ({ id: `s${n}`, name: `Sistema ${n}`, links: 2, units: [unit], spec: { notation: 'c4', level: 'context', scope: `s${n}` } });
const systems = [sys(1, 'summary:none'), sys(2, 'u0'), sys(3, 'summary:none')];
const map = (over: Partial<api.ViewResult> = {}, sum: Partial<api.ViewSummary> = {}): api.ViewResult => ({
  ...whole('Panorama', PANORAMA), html: '<p>mapa</p>', data: { nodes: { u0: { name: 'Vendas' }, u1: { name: 'Frete' }, 'summary:none': { name: 'Sem unidade' } }, edges: [] },
  nodes: ['u0', 'u1', 'summary:none'], nest: { mode: 'edges', except: [], holders: ['u0'], open: [] },
  summary: { kind: 'map', note: NOTE, full: { nodes: 70, edges: 69 }, units, systems, ...sum }, ...over,
});
const list = (over: Partial<api.ViewResult> = {}): api.ViewResult => ({
  ...map(), html: null, data: null, nodes: [], nest: null,
  summary: { kind: 'list', note: 'Visão grande demais para desenhar: 151 caixas e 150 ligações', full: { nodes: 151, edges: 150 }, units: [units[2]], systems }, ...over,
});
const DONE = whole('Panorama', PANORAMA);

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.setItem('archlens-left', 'chat'); // o histórico à vista
  Object.defineProperty(window, 'innerWidth', { value: 1600, configurable: true, writable: true });
  calls = [];
  auto = (_b, spec) => (spec.groups || spec.scope || spec.k ? whole(String(spec.title ?? spec.scope ?? spec.k), spec) : map());
  vi.mocked(api.getBases).mockResolvedValue([{ id: 'b', name: 'B', ok: true }, { id: 'c', name: 'C', ok: true }]);
  vi.mocked(api.getInfo).mockResolvedValue({ ask: { enabled: true, provider: 'x', model: 'm', mode: 'tools' } });
  vi.mocked(api.getCatalog).mockImplementation(async (id) => ({
    id, name: `Base ${id}`, views: [{ key: 'p', title: 'Panorama', spec: id === 'b' ? PANORAMA : { ...PANORAMA, k: 'da base c' }, saved: true }],
    elements: [{ id: 's1', name: 'Sistema 1', type: 't', layer: 'application' }, { id: 'u0', name: 'Vendas', type: 'grouping', layer: 'other' }],
  }));
  getElement.mockResolvedValue({ card: null, actions: [] });
  getActions.mockResolvedValue({ actions: [] });
  getView.mockImplementation((base, spec, o) => {
    if (!o?.mode) return Promise.resolve(auto(base, spec));
    return new Promise((resolve, reject) => { calls.push({ base, spec, mode: o.mode!, signal: o.signal!, resolve, reject }); });
  });
});

const settle = () => act(async () => { await new Promise((res) => setTimeout(res, 50)); });
async function boot() {
  const r = render(<App />);
  await openPanorama();
  await settle(); // o srcDoc do jsdom termina de carregar
  const post = (data: Record<string, unknown>) => act(() => {
    window.dispatchEvent(new MessageEvent('message', { data: { source: 'archlens', ...data }, source: r.container.querySelector('iframe')!.contentWindow, origin: 'null' }));
  });
  return { ...r, post };
}
const trail = () => screen.getByRole('navigation', { name: 'Trilha' }).textContent;
const shown = () => document.querySelector('iframe')?.getAttribute('srcdoc') ?? null;
const back = () => userEvent.click(within(screen.getByRole('navigation', { name: 'Trilha' })).getByRole('button', { name: 'Panorama' }));
const answer = (c: Call, v: api.ViewResult) => act(async () => { c.resolve(v); });
const steps = () => within(screen.getByRole('list', { name: 'Histórico' })).getAllByRole('listitem').length;
const check = (name: RegExp) => userEvent.click(screen.getByRole('checkbox', { name }));
const drawAll = () => userEvent.click(screen.getByRole('button', { name: 'Desenhar tudo mesmo assim' }));

describe('mapa resumido: navegar', () => {
  it('a barra aparece com a nota, sem agrupar/desagrupar', async () => {
    await boot();
    expect(within(screen.getByRole('main')).getByRole('status').textContent).toContain(NOTE);
    expect(shown()).toContain('mapa');
    expect(screen.queryByRole('button', { name: /grupar tudo/ })).toBeNull();
  });

  it('clicar numa caixa do mapa abre a unidade, entra no histórico e Voltar retorna ao mapa', async () => {
    const { post } = await boot();
    post({ type: 'select', id: 'u0' });
    await waitFor(() => expect(trail()).toBe('Panorama › Panorama — Vendas'));
    expect(getView).toHaveBeenLastCalledWith('b', units[0].spec, { signal: expect.any(AbortSignal) });
    expect(getElement).not.toHaveBeenCalled();
    expect(steps()).toBe(2);
    await back();
    expect(shown()).toContain('mapa');
    expect(screen.getByRole('button', { name: 'Abrir seleção' })).toBeTruthy();
  });

  it('abrir seleção: as duas unidades num recorte só', async () => {
    await boot();
    await check(/Vendas/);
    await check(/Frete/);
    await userEvent.click(screen.getByRole('button', { name: 'Abrir seleção' }));
    await waitFor(() => expect(trail()).toBe('Panorama › Panorama — Vendas e Frete'));
    expect(getView).toHaveBeenLastCalledWith('b', { ...PANORAMA, title: 'Panorama — Vendas e Frete', groups: { only: ['u0', 'u1'] } }, { signal: expect.any(AbortSignal) });
  });

  it('no mapa não há cartão de elemento, menu de contexto nem duplo clique', async () => {
    const { post } = await boot();
    post({ type: 'context', id: 'u0', x: 1, y: 1 });
    post({ type: 'expand', id: 'u0' });
    expect(getActions).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.queryByTestId('side-right')).toBeNull();
  });

  it('o cartão do elemento selecionado antes some no mapa e volta com a outra visão', async () => {
    auto = (_b, spec) => (spec.level === 'landscape' && !spec.groups ? whole('Panorama', spec) : map());
    const { post } = await boot();
    post({ type: 'select', id: 's1' });
    expect(await screen.findByTestId('side-right')).toBeTruthy();
    getActions.mockResolvedValue({ actions: [{ label: 'Ver', spec: { k: 'x' } }] });
    post({ type: 'context', id: 's1', x: 1, y: 1 });
    await userEvent.click(await screen.findByText('Ver'));
    await waitFor(() => expect(shown()).toContain('mapa'));
    expect(screen.queryByTestId('side-right')).toBeNull();
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Trilha' })).getByRole('button'));
    expect(screen.getByTestId('side-right')).toBeTruthy();
  });

  it('"Sem unidade" abre a lista de sistemas, com volta ao mapa; um sistema abre o contexto dele', async () => {
    const { post } = await boot();
    post({ type: 'select', id: 'summary:none' });
    expect(screen.getByLabelText('Filtrar pelo nome')).toBeTruthy();
    expect(getView).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Voltar ao mapa' }));
    expect(shown()).toContain('mapa');
    await userEvent.click(screen.getByRole('button', { name: /Sem unidade/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Sistema 1/ }));
    await waitFor(() => expect(trail()).toBe('Panorama › s1'));
    expect(getView).toHaveBeenLastCalledWith('b', systems[0].spec, { signal: expect.any(AbortSignal) });
  });

  it('visão sem mapa (html null): a lista é outra tela, com a trilha', async () => {
    auto = (_b, spec) => (spec.scope ? whole('s1', spec) : list());
    await boot();
    expect(document.querySelector('iframe')).toBeNull();
    expect(within(screen.getByRole('main')).getByRole('status').textContent).toContain('Visão grande demais para desenhar');
    expect(screen.queryByRole('button', { name: 'Voltar ao mapa' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /^Sistema 1/ }));
    await waitFor(() => expect(trail()).toBe('Panorama › s1'));
    await back();
    expect(screen.getByLabelText('Filtrar pelo nome')).toBeTruthy();
  });

  it('escolher na busca uma caixa do mapa abre a unidade', async () => {
    await boot();
    vi.mocked(api.find).mockResolvedValue([{ id: 'u0', name: 'Vendas', type: 'grouping', score: 1 }]);
    await userEvent.type(screen.getByLabelText('Buscar'), 'vendas{Enter}');
    await waitFor(() => expect(trail()).toBe('Panorama › Panorama — Vendas'));
  });
});

describe('mapa resumido: a completa que vem sozinha', () => {
  beforeEach(() => { auto = (_b, spec) => (spec.groups || spec.scope || spec.k ? whole(String(spec.title ?? spec.scope ?? spec.k), spec) : map({ pending: true })); });

  it('pede mode full e troca pelo diagrama na mesma entrada do histórico', async () => {
    await boot();
    expect(calls.map((c) => [c.base, c.spec, c.mode])).toEqual([['b', PANORAMA, 'full']]);
    await answer(calls[0], DONE);
    expect(shown()).toContain('Panorama');
    expect(steps()).toBe(1);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByText('Visão completa desenhada').getAttribute('aria-live')).toBe('polite');
    expect(calls).toHaveLength(1);
  });

  it('completa que chega depois de navegar não troca a tela', async () => {
    const { post } = await boot();
    post({ type: 'select', id: 'u0' });
    await waitFor(() => expect(trail()).toBe('Panorama › Panorama — Vendas'));
    expect(calls[0].signal.aborted).toBe(true);
    await answer(calls[0], DONE);
    expect(shown()).toContain('Vendas');
    expect(steps()).toBe(2);
  });

  it('ao voltar, pede a completa de novo e a troca não empilha nem apaga o passo seguinte', async () => {
    const { post } = await boot();
    post({ type: 'select', id: 'u0' });
    await waitFor(() => expect(steps()).toBe(2));
    await back();
    expect(calls).toHaveLength(2);
    expect(calls[1].signal.aborted).toBe(false);
    await answer(calls[1], DONE);
    expect(shown()).toContain('<p>Panorama</p>');
    expect(steps()).toBe(2);
    expect(trail()).toBe('Panorama');
  });

  it('trocar de base durante o cálculo aborta o pedido', async () => {
    await boot();
    await userEvent.selectOptions(screen.getByLabelText('Base'), 'c');
    expect(calls[0].signal.aborted).toBe(true);
    await openPanorama();
    await waitFor(() => expect(shown()).toContain('da base c'));
    await answer(calls[0], DONE);
    expect(shown()).toContain('da base c');
    expect(steps()).toBe(1);
  });

  it('navegação que falha ou é cancelada deixa o mapa e volta a pedir a completa', async () => {
    const { post } = await boot();
    getView.mockImplementationOnce(() => Promise.reject(new Error('caiu')));
    post({ type: 'select', id: 'u0' });
    await waitFor(() => expect(document.querySelector('.status')!.textContent).toBe('caiu'));
    expect(calls.map((c) => c.signal.aborted)).toEqual([true, false]);
  });

  it('parou por tempo: o mapa fica, com a frase, e não pede de novo', async () => {
    await boot();
    await answer(calls[0], map({}, { reason: 'tempo' }));
    expect(within(screen.getByRole('main')).getByRole('status').textContent).toContain('O desenho completo passou do tempo');
    expect(screen.getByRole('button', { name: 'Desenhar tudo mesmo assim' })).toBeTruthy();
    expect(calls).toHaveLength(1);
  });

  it('erro no cálculo: a frase, sem repetir o pedido', async () => {
    await boot();
    await act(async () => { calls[0].reject(new Error('x')); });
    expect(within(screen.getByRole('main')).getByRole('status').textContent).toContain('Erro ao desenhar');
    expect(within(screen.getByRole('main')).getByRole('status').textContent).not.toContain('sendo desenhada');
    expect(calls).toHaveLength(1);
  });

  it('quem está usando a barra não perde o foco nem a seleção quando a completa chega', async () => {
    await boot();
    await check(/Vendas/);
    const box = screen.getByRole('checkbox', { name: /Vendas/ }) as HTMLInputElement;
    expect(document.activeElement).toBe(box);
    await answer(calls[0], DONE);
    expect(shown()).toContain('<p>Panorama</p>');
    expect(document.activeElement).toBe(box);
    expect(box.checked).toBe(true);
    expect(within(screen.getByRole('main')).getByRole('status').textContent).toContain('Visão completa desenhada');
    await userEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(shown()).toContain('<p>Panorama</p>');
  });

  it('a barra que ficou para quem a usava não volta depois de sair da visão', async () => {
    await boot();
    await check(/Vendas/);
    await answer(calls[0], DONE);
    await userEvent.click(screen.getByRole('button', { name: 'Abrir seleção' }));
    await waitFor(() => expect(trail()).toBe('Panorama › Panorama — Vendas'));
    await back();
    expect(shown()).toContain('<p>Panorama</p>');
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('a pergunta ao assistente não aborta o cálculo, que entra enquanto ela pensa', async () => {
    vi.mocked(api.ask).mockReturnValue(new Promise(() => {}));
    await boot();
    await userEvent.type(screen.getByLabelText('Pergunta'), 'o que mudou?{Enter}');
    expect(calls[0].signal.aborted).toBe(false);
    await answer(calls[0], DONE);
    expect(shown()).toContain('<p>Panorama</p>');
    expect(calls).toHaveLength(1);
  });

  it('navegação cancelada deixa o mapa e volta a pedir a completa', async () => {
    const { post } = await boot();
    getView.mockImplementationOnce(() => new Promise(() => {}));
    post({ type: 'select', id: 'u0' });
    const [,, o] = getView.mock.calls.at(-1)!;
    expect(calls.map((c) => c.signal.aborted)).toEqual([true]);
    await userEvent.click(await screen.findByRole('button', { name: 'Cancelar' }));
    expect(o!.signal!.aborted).toBe(true); // ninguém mais espera a visão da navegação
    expect(shown()).toContain('mapa');
    expect(calls.map((c) => c.signal.aborted)).toEqual([true, false]);
    await answer(calls[1], DONE);
    expect(shown()).toContain('<p>Panorama</p>');
    expect(steps()).toBe(1);
  });

  it('a completa falha, "Desenhar tudo", Cancelar: a barra não diz que está desenhando, e o botão volta', async () => {
    await boot();
    await act(async () => { calls[0].reject(new Error('x')); });
    await drawAll();
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(within(screen.getByRole('main')).getByRole('status').textContent).toBe(NOTE);
    expect(screen.getByRole('button', { name: 'Desenhar tudo mesmo assim' })).toBeTruthy();
    expect(calls.filter((c) => !c.signal.aborted && c.mode === 'force')).toEqual([]);
  });

  it('quem está filtrando a lista continua nela, e abre a completa quando quiser', async () => {
    auto = () => list({ pending: true });
    await boot();
    const box = screen.getByLabelText('Filtrar pelo nome') as HTMLInputElement;
    await userEvent.type(box, 'sis');
    await answer(calls[0], DONE);
    expect(document.activeElement).toBe(box);
    expect(box.value).toBe('sis');
    await userEvent.click(screen.getByRole('button', { name: 'Ver a visão completa' }));
    expect(shown()).toContain('<p>Panorama</p>');
  });

  it('lista com pending, sem ninguém nela, dá lugar ao diagrama', async () => {
    auto = () => list({ pending: true });
    await boot();
    await answer(calls[0], DONE);
    expect(shown()).toContain('<p>Panorama</p>');
    expect(screen.queryByLabelText('Filtrar pelo nome')).toBeNull();
  });

  it('resposta de uma pergunta com pending também é trocada pela completa', async () => {
    auto = (_b, spec) => whole('Inicial', spec);
    vi.mocked(api.ask).mockImplementation(async (_b, _q, on) => { on({ type: 'result', result: { kind: 'view', spec: PANORAMA }, view: map({ pending: true }) }); });
    await boot();
    await userEvent.type(screen.getByLabelText('Pergunta'), 'mostre tudo{Enter}');
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].mode).toBe('full');
    await answer(calls[0], DONE);
    expect(shown()).toContain('<p>Panorama</p>');
    expect(steps()).toBe(2);
  });

  it('pergunta respondida com uma lista (html null) não derruba a página', async () => {
    auto = (_b, spec) => whole('Inicial', spec);
    vi.mocked(api.ask).mockImplementation(async (_b, _q, on) => { on({ type: 'result', result: { kind: 'view', spec: PANORAMA }, view: list() }); });
    await boot();
    await userEvent.type(screen.getByLabelText('Pergunta'), 'mostre tudo{Enter}');
    expect(await screen.findByLabelText('Filtrar pelo nome')).toBeTruthy();
  });
});

describe('mapa resumido: desenhar tudo', () => {
  it('pede mode force, com o mapa utilizável, e entra na mesma entrada do histórico', async () => {
    await boot();
    await drawAll();
    expect(calls.map((c) => [c.spec, c.mode])).toEqual([[PANORAMA, 'force']]);
    expect(shown()).toContain('mapa');
    await answer(calls[0], DONE);
    expect(shown()).toContain('<p>Panorama</p>');
    expect(steps()).toBe(1);
  });

  it('mostra o tempo decorrido', async () => {
    await boot();
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Desenhar tudo mesmo assim' }));
      expect(screen.getByText('0:00')).toBeTruthy();
      act(() => { vi.advanceTimersByTime(65_000); });
      expect(screen.getByText('1:05')).toBeTruthy();
    } finally { vi.useRealTimers(); }
  });

  it('Cancelar aborta e volta ao mapa, sem mensagem de erro', async () => {
    await boot();
    await drawAll();
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(calls[0].signal.aborted).toBe(true);
    await act(async () => { calls[0].reject(new DOMException('cancelado', 'AbortError')); });
    expect(shown()).toContain('mapa');
    expect(within(screen.getByRole('main')).getByRole('status').textContent).toBe(NOTE);
    expect(screen.getByRole('button', { name: 'Desenhar tudo mesmo assim' })).toBeTruthy();
  });

  it('desenhar, cancelar e desenhar de novo: a resposta do primeiro pedido não vale', async () => {
    await boot();
    await drawAll();
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    await drawAll();
    await answer(calls[0], DONE);
    expect(shown()).toContain('mapa');
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeTruthy();
  });

  it('trocar de visão aborta', async () => {
    const { post } = await boot();
    await drawAll();
    post({ type: 'select', id: 'u0' });
    expect(calls[0].signal.aborted).toBe(true);
    await waitFor(() => expect(shown()).toContain('Vendas'));
    await answer(calls[0], DONE);
    expect(shown()).toContain('Vendas');
    await back();
    expect(screen.getByRole('button', { name: 'Desenhar tudo mesmo assim' })).toBeTruthy();
  });

  it.each([
    ['tempo', 'Não deu para desenhar em 5 minutos'], ['memoria', 'Faltou memória para desenhar tudo'],
  ] as const)('parou por %s', async (reason, text) => {
    await boot();
    await drawAll();
    await answer(calls[0], map({}, { reason }));
    expect(within(screen.getByRole('main')).getByRole('status').textContent).toContain(text);
    expect(screen.getByRole('button', { name: 'Desenhar tudo mesmo assim' })).toBeTruthy();
    expect(shown()).toContain('mapa');
  });

  it('qualquer outra falha: Erro ao desenhar, e a nova tentativa limpa a frase', async () => {
    await boot();
    await drawAll();
    await act(async () => { calls[0].reject(new api.ApiError('detalhe interno', 'E_VIEW_CRASH', 200)); });
    expect(within(screen.getByRole('main')).getByRole('status').textContent).toContain('Erro ao desenhar');
    expect(document.body.textContent).not.toContain('detalhe interno');
    await drawAll();
    expect(within(screen.getByRole('main')).getByRole('status').textContent).not.toContain('Erro ao desenhar');
  });
});

describe('mapa resumido: fim do desenho pedido', () => {
  const title = () => screen.getByRole('navigation', { name: 'Trilha' }).querySelector('b');
  const announced = () => document.querySelector('[aria-live="polite"]')!.textContent;

  it('com o foco ainda no botão, a barra fecha, o foco vai para o título e o fim é anunciado', async () => {
    await boot();
    await drawAll();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancelar' }));
    await answer(calls[0], DONE);
    expect(screen.queryByRole('region', { name: 'Visão resumida' })).toBeNull();
    expect(document.activeElement).toBe(title());
    expect(announced()).toBe('Visão completa desenhada');
  });

  it('também na lista: quem ficou no botão vê o diagrama', async () => {
    auto = () => list();
    await boot();
    await drawAll();
    await answer(calls[0], DONE);
    expect(shown()).toContain('<p>Panorama</p>');
    expect(document.activeElement).toBe(title());
  });

  it('quem já estava nas caixas de seleção fica nelas; Fechar leva o foco ao título', async () => {
    await boot();
    await drawAll();
    await check(/Vendas/);
    await answer(calls[0], DONE);
    expect(document.activeElement).toBe(screen.getByRole('checkbox', { name: /Vendas/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    expect(document.activeElement).toBe(title());
  });

  it('com o foco fora da barra, ele não é mexido', async () => {
    await boot();
    await drawAll();
    screen.getByLabelText('Buscar').focus();
    await answer(calls[0], DONE);
    expect(document.activeElement).toBe(screen.getByLabelText('Buscar'));
    expect(announced()).toBe('Visão completa desenhada');
  });

  it('a pergunta ao assistente não aborta o desenho pedido; "Desenhar tudo" espera uma navegação', async () => {
    vi.mocked(api.ask).mockReturnValue(new Promise(() => {}));
    await boot();
    await drawAll();
    await userEvent.type(screen.getByLabelText('Pergunta'), 'o que mudou?{Enter}');
    expect(calls[0].signal.aborted).toBe(false);
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.getByRole('button', { name: 'Desenhar tudo mesmo assim' }).matches(':disabled')).toBe(false);
    getView.mockImplementationOnce(() => new Promise(() => {}));
    await check(/Vendas/);
    await userEvent.click(screen.getByRole('button', { name: 'Abrir seleção' }));
    expect(screen.getByRole('button', { name: 'Desenhar tudo mesmo assim' }).matches(':disabled')).toBe(true);
  });
});

describe('mapa resumido: lista de "Sem unidade"', () => {
  it('traz só os sistemas sem unidade, com título que diz isso', async () => {
    await boot();
    await userEvent.click(screen.getByRole('button', { name: /Sem unidade/ }));
    expect(screen.getByRole('heading', { name: 'Sistemas sem unidade (2)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Sistema 1/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Sistema 3/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Sistema 2/ })).toBeNull();
  });

  it('Voltar ao mapa devolve o foco a quem abriu a lista ou, se foi o mapa, ao título', async () => {
    const { post } = await boot();
    await userEvent.click(screen.getByRole('button', { name: /Sem unidade/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Voltar ao mapa' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /Sem unidade/ }));
    await settle();
    post({ type: 'select', id: 'summary:none' });
    await userEvent.click(screen.getByRole('button', { name: 'Voltar ao mapa' }));
    expect(document.activeElement).toBe(screen.getByRole('navigation', { name: 'Trilha' }).querySelector('b'));
  });
});

describe('mapa resumido: pedidos que ninguém mais espera', () => {
  it('uma navegação nova, voltar pela trilha e trocar de base abortam o primeiro pedido da anterior', async () => {
    await boot();
    getView.mockImplementation(() => new Promise(() => {}));
    const last = () => getView.mock.calls.at(-1)![2]!.signal!;
    await check(/Vendas/);
    const open = () => userEvent.click(screen.getByRole('button', { name: 'Abrir seleção' }));
    await open();
    const first = last();
    expect(first.aborted).toBe(false);
    await open();
    expect(first.aborted).toBe(true);
    const second = last();
    await userEvent.click(within(screen.getByRole('list', { name: 'Histórico' })).getByRole('button'));
    expect(second.aborted).toBe(true);
    await open();
    const third = last();
    await userEvent.selectOptions(screen.getByLabelText('Base'), 'c');
    expect(third.aborted).toBe(true);
  });
});

it('voltar pela trilha vence um clique duplo cujas ações ainda não chegaram', async () => {
  const { post } = await boot();
  post({ type: 'select', id: 'u0' });
  await waitFor(() => expect(trail()).toBe('Panorama › Panorama — Vendas'));
  await settle();
  let arrive!: (r: { actions: api.Action[] }) => void;
  getActions.mockReturnValue(new Promise((ok) => { arrive = ok; }));
  post({ type: 'expand', id: 's1' });
  expect(getActions).toHaveBeenCalled();
  await back();
  const asked = getView.mock.calls.length;
  await act(async () => { arrive({ actions: [{ label: 'Abrir', primary: true, spec: { scope: 's1' } }] }); });
  expect(getView.mock.calls.length).toBe(asked);
  expect(trail()).toBe('Panorama');
});

describe('mapa resumido: com o Planejar aberto', () => {
  const mode = (name: string) => userEvent.click(screen.getByRole('button', { name }));
  beforeEach(() => {
    const draft = { 'archlens-draft': 1, base: { id: 'b', version: 'v' }, delta: { x: 1 }, plan: {} };
    localStorage.setItem('archlens-gui-draft:b', JSON.stringify(draft));
    vi.mocked(api.getInfo).mockResolvedValue({ ask: { enabled: false }, plan: { enabled: true, maxRounds: 8, timeoutMs: 1000 } });
    vi.mocked(api.planOpen).mockResolvedValue({ draft });
    // a prévia de verdade, também com um mapa: as mesmas barra e lista, na mesma página
    vi.mocked(api.planPreview).mockResolvedValue({
      views: [{ key: 'delta', title: 'O que muda', html: '<p>prévia</p>', kind: 'change', spec: { ...PANORAMA, key: 'delta' }, summary: map().summary }],
      skipped: [], summary: '+1', changes: [], questions: [], report: null,
    });
  });
  const previewBox = () => waitFor(() => {
    const box = document.querySelector<HTMLInputElement>('.plan-host .summary-units input');
    expect(box).toBeTruthy();
    return box!;
  });

  it('ir para Planejar aborta "Desenhar tudo", que não recomeça ao voltar; nada é anunciado lá', async () => {
    await boot();
    await drawAll();
    await mode('Planejar');
    expect(calls[0].signal.aborted).toBe(true);
    (await previewBox()).focus();
    await answer(calls[0], DONE);
    expect(document.body.textContent).not.toContain('Visão completa desenhada');
    await mode('Navegar');
    expect(shown()).toBeTruthy();
    expect(calls).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Desenhar tudo mesmo assim' })).toBeTruthy();
  });

  it('a completa que vinha sozinha é abortada e pedida de novo ao voltar', async () => {
    auto = () => map({ pending: true });
    await boot();
    await mode('Planejar');
    expect(calls.map((c) => c.signal.aborted)).toEqual([true]);
    await mode('Navegar');
    expect(calls.map((c) => c.signal.aborted)).toEqual([true, false]);
  });

  it('o foco numa barra da prévia não segura a barra do Navegar', async () => {
    auto = () => map({ pending: true });
    await boot();
    await mode('Planejar');
    const box = await previewBox();
    await mode('Navegar');
    box.focus();
    expect(document.activeElement).toBe(box);
    await answer(calls.at(-1)!, DONE);
    const own = [...document.querySelectorAll('.summary-bar')].filter((b) => !b.closest('.plan-host'));
    expect(own).toEqual([]);
  });

  it('o que já foi anunciado não é anunciado de novo ao voltar do Planejar', async () => {
    auto = () => map({ pending: true });
    await boot();
    await answer(calls[0], DONE);
    expect(document.body.textContent).toContain('Visão completa desenhada');
    await mode('Planejar');
    expect(document.body.textContent).not.toContain('Visão completa desenhada');
    await mode('Navegar');
    expect(document.body.textContent).not.toContain('Visão completa desenhada');
  });
});
