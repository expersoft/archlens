import { useMemo, useRef } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api', async (orig) => ({ ...(await orig<typeof import('../api')>()), getView: vi.fn() }));
import * as api from '../api';
import { useNavigation, type Navigation } from '../nav/useNavigation';
import type { Source } from '../source';
import { Center, type CenterProps } from './Center';
import { useBigView } from './useBigView';

const getView = vi.mocked(api.getView);
const CATALOG: api.Catalog = { id: 'b', name: 'Loja', views: [], elements: [{ id: 'a', name: 'Site', type: 'application-component', layer: 'application' }] };
const NOTE = 'Mapa resumido: a visão completa tem 70 caixas';
const summary: api.ViewSummary = {
  kind: 'map', note: NOTE, full: { nodes: 70, edges: 1 },
  units: [{ id: 'u0', name: 'Vendas', count: 2, what: 'sistemas', spec: { k: 'vendas' } }, { id: 'summary:none', name: 'Sem unidade', count: 1, what: 'sistemas', spec: null }],
  systems: [{ id: 's1', name: 'Sistema 1', links: 2, units: ['summary:none'], spec: { k: 's1' } }],
};
const drawn = (spec: api.ViewSpec, over: Partial<api.ViewResult> = {}): api.ViewResult => ({ html: `<p>${String(spec.k)}</p>`, data: { nodes: {}, edges: [] }, alerts: [], nodes: [], ms: { resolve: 1, layout: 1, render: 1 }, spec, title: `Visão ${String(spec.k)}`, cached: false, ...over });
const view = vi.fn<Source['view']>();
const src = (showing: Source['showing'], stamp: string = showing): Source => ({ base: 'b', showing, stamp, view } as unknown as Source);

let nav!: Navigation;
type Over = Partial<Omit<CenterProps, 'nav' | 'source' | 'big'>> & { showing?: Source['showing'] };
function Host({ showing = 'base', ...p }: Over) {
  const source = useMemo(() => src(showing), [showing]);
  nav = useNavigation({ source, catalog: CATALOG, selected: null, select: vi.fn(), leave: () => true });
  const big = useBigView({ nav, source });
  return (
    <Center nav={nav} source={source} big={big} catalog={CATALOG} shown={showing === 'draft' ? 'draft' : 'saved'} changes={showing === 'draft'} busy={false} blocked={null} onShown={vi.fn()}
      leftOut={0} onSeeChange={vi.fn()} onCloseLeftOut={vi.fn()} status="" theme="light" onTheme={vi.fn()} frame={useRef(null)} onEvent={vi.fn()} onCut={(ids, of) => nav.openCut(ids, of)} alertActions={[]} canPresent={() => true}
      home={{ askEnabled: false, onAsk: vi.fn(), onSearch: vi.fn(), onOpenUnit: vi.fn(), onFolder: vi.fn(), onAllViews: vi.fn() }} {...p} />
  );
}
const open = async (k: string) => { act(() => nav.openSpec({ k }, k)); await waitFor(() => expect(nav.view?.spec.k).toBe(k)); };
const btn = (name: string) => screen.queryByRole<HTMLButtonElement>('button', { name });
const bar = () => screen.queryByTestId('shown-bar');
const frames = () => [...document.querySelectorAll('iframe')].map((f) => f.getAttribute('srcdoc'));
beforeEach(() => {
  vi.resetAllMocks();
  view.mockImplementation(async (spec) => drawn(spec, spec.k === 'grande' ? { summary, data: { nodes: { u0: { name: 'Vendas' } }, edges: [] } } : {}));
  getView.mockImplementation(async (_b, spec) => drawn(spec, { html: '<p>gravada</p>' }));
});

describe('o seletor', () => {
  it('some sem mudanças; com elas aparece também na página inicial', () => {
    const { rerender } = render(<Host />);
    expect(bar()).toBeNull();
    const onShown = vi.fn();
    rerender(<Host changes onShown={onShown} />);
    expect(screen.getByRole('heading', { name: /Loja/ })).toBeTruthy();
    fireEvent.click(btn('Com mudanças')!);
    expect(onShown).toHaveBeenCalledWith('draft');
  });

  it('Com mudanças: a barra tem data-shown="draft"; Gravado, não', async () => {
    const { rerender } = render(<Host changes />);
    expect(bar()!.dataset.shown).toBeUndefined();
    rerender(<Host showing="draft" />);
    expect(bar()!.dataset.shown).toBe('draft');
    rerender(<Host showing="draft" shown="side" />);
    expect(bar()!.dataset.shown).toBe('draft');
  });

  it('enquanto espera a outra versão, o que está na tela fica esmaecido', async () => {
    const { rerender } = render(<Host changes busy />);
    expect(screen.getByTestId('center-body').getAttribute('aria-busy')).toBe('true');
    rerender(<Host changes />);
    await open('x');
    rerender(<Host changes busy />);
    expect(document.querySelector('.diagram')!.getAttribute('aria-busy')).toBe('true');
    expect(screen.getByRole('group', { name: 'O que mostrar' }).getAttribute('aria-busy')).toBe('true');
  });

  it('na apresentação só fica o diagrama', async () => {
    render(<Host showing="draft" presenting leftOut={2} />);
    await open('x');
    expect(bar()).toBeNull();
    expect(screen.queryByText(/não aparece/)).toBeNull();
    expect(frames()).toHaveLength(1);
  });
});

describe('lado a lado', () => {
  it('mostra as duas; o desenho com mudanças não é refeito ao trocar', async () => {
    const { rerender } = render(<Host showing="draft" />);
    await open('x');
    const frame = document.querySelector('iframe');
    rerender(<Host showing="draft" shown="side" />);
    await waitFor(() => expect(frames()).toEqual(['<p>gravada</p>', '<p>x</p>']));
    expect(screen.getByRole('region', { name: 'Gravado' })).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Com mudanças' })).getByRole('navigation', { name: 'Trilha' })).toBeTruthy();
    expect(document.querySelectorAll('iframe')[1]).toBe(frame);
  });

  it('a da base avisa quando a visão não existe nela', async () => {
    getView.mockRejectedValue(new api.ApiError('não existe', 'E', 400));
    render(<Host showing="draft" shown="side" />);
    await open('x');
    expect(await screen.findByText(/Esta visão não existe no gravado/)).toBeTruthy();
    expect(frames()).toEqual(['<p>x</p>']);
  });

  it('na página inicial não há duas versões a comparar', () => {
    render(<Host showing="draft" shown="side" />);
    expect(screen.queryByRole('region', { name: 'Gravado' })).toBeNull();
    expect(getView).not.toHaveBeenCalled();
  });
});

describe('avisos', () => {
  it('diz quantas mudanças a visão não mostra, e leva a O que muda', async () => {
    const onSeeChange = vi.fn(), onCloseLeftOut = vi.fn();
    const { rerender } = render(<Host showing="draft" leftOut={2} onSeeChange={onSeeChange} onCloseLeftOut={onCloseLeftOut} />);
    await open('x');
    expect(screen.getByText('2 mudanças não aparecem nesta visão.')).toBeTruthy();
    fireEvent.click(btn('Ver o que muda')!);
    fireEvent.click(btn('Fechar o aviso')!);
    expect([onSeeChange.mock.calls.length, onCloseLeftOut.mock.calls.length]).toEqual([1, 1]);
    rerender(<Host showing="draft" leftOut={1} />);
    expect(screen.getByText('1 mudança não aparece nesta visão.')).toBeTruthy();
    rerender(<Host showing="draft" leftOut={0} />);
    expect(btn('Ver o que muda')).toBeNull();
  });

  it('visão que só existe no rascunho, em Gravado: o aviso com o botão, nunca o desenho de antes', async () => {
    const onShown = vi.fn();
    const { rerender } = render(<Host showing="draft" />);
    await open('x');
    view.mockRejectedValue(new api.ApiError('o elemento "novo" não existe', 'E', 400));
    rerender(<Host changes onShown={onShown} />);
    expect(frames()).toEqual([]);
    expect(await screen.findByText('Esta visão só existe com as mudanças do rascunho.')).toBeTruthy();
    expect(frames()).toEqual([]);
    expect(screen.getByRole('navigation', { name: 'Trilha' })).toBeTruthy();
    fireEvent.click(btn('Ver com mudanças')!);
    expect(onShown).toHaveBeenCalledWith('draft');
  });

  it('visão que o rascunho deixa sem o que desenhar: o motivo e o gravado', async () => {
    const onShown = vi.fn();
    const { rerender } = render(<Host />);
    await open('x');
    view.mockRejectedValue(new api.ApiError('a âncora foi removida', 'E', 400));
    rerender(<Host showing="draft" onShown={onShown} />);
    expect(await screen.findByText('a âncora foi removida')).toBeTruthy();
    fireEvent.click(btn('Ver o gravado')!);
    expect(onShown).toHaveBeenCalledWith('saved');
  });

  it('um passo desenhado de outra fonte nunca aparece como se fosse desta', async () => {
    const { rerender } = render(<Host showing="draft" />);
    await open('x');
    rerender(<Host status="Carregando…" />);
    expect(frames()).toEqual([]);
    expect(screen.getByText('Carregando…')).toBeTruthy();
  });

  it('o rascunho não pôde ser lido: o motivo no lugar da visão, e o seletor diz que a tela está no gravado', async () => {
    const onShown = vi.fn();
    render(<Host changes blocked="o plano está bloqueado" onShown={onShown} />);
    await open('x');
    expect(screen.getByRole('alert').textContent).toContain('o plano está bloqueado');
    expect(btn('Gravado')!.getAttribute('aria-pressed')).toBe('true');
    expect(frames()).toEqual([]);
    fireEvent.click(btn('Ver o gravado')!);
    expect(onShown).toHaveBeenCalledWith('saved');
  });
});

describe('visão grande', () => {
  it('no rascunho: mapa e lista, sem "Desenhar tudo mesmo assim"', async () => {
    render(<Host showing="draft" />);
    await open('grande');
    expect(screen.getByText(NOTE)).toBeTruthy();
    expect(btn('Desenhar tudo mesmo assim')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Sem unidade/ }));
    fireEvent.click(screen.getByRole('button', { name: /Sistema 1/ }));
    await waitFor(() => expect(nav.view?.spec.k).toBe('s1'));
    expect(getView).not.toHaveBeenCalled();
  });

  it('no gravado, desenha tudo a pedido', async () => {
    render(<Host />);
    await open('grande');
    fireEvent.click(btn('Desenhar tudo mesmo assim')!);
    await waitFor(() => expect(frames()).toEqual(['<p>gravada</p>']));
    expect(getView.mock.calls[0][2]).toMatchObject({ mode: 'force' });
    expect(screen.getByText('Visão completa desenhada')).toBeTruthy();
  });

  it('as caixas do mapa são unidades: o clique abre e não chega a quem trata os nós', async () => {
    const onEvent = vi.fn(), onMap = vi.fn();
    render(<Host onEvent={onEvent} onMap={onMap} />);
    await open('grande');
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    onEvent.mockClear();
    const post = (data: object) => act(() => { window.dispatchEvent(new MessageEvent('message', { data: { source: 'archlens', ...data }, source: document.querySelector('iframe')!.contentWindow, origin: 'null' })); });
    post({ type: 'context', id: 'u0', x: 1, y: 1 });
    post({ type: 'select', id: null });
    expect(onMap).not.toHaveBeenCalled();
    post({ type: 'select', id: 'summary:none' });
    expect(screen.getByRole('button', { name: 'Voltar ao mapa' })).toBeTruthy();
    fireEvent.click(btn('Voltar ao mapa')!);
    post({ type: 'select', id: 'u0' });
    await waitFor(() => expect(nav.view?.spec.k).toBe('vendas'));
    expect(onMap).toHaveBeenCalledTimes(1);
    expect(onEvent).not.toHaveBeenCalled();
  });
});
