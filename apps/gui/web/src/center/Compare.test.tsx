import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api', async (orig) => ({ ...(await orig<typeof import('../api')>()), getView: vi.fn() }));
import * as api from '../api';
import { Compare } from './Compare';

const getView = vi.mocked(api.getView);
const view = (over: Partial<api.ViewResult> = {}): api.ViewResult => ({ html: '<p>base</p>', data: { nodes: {}, edges: [] }, alerts: [], nodes: [], ms: { resolve: 1, layout: 1, render: 1 }, spec: { k: 1 }, title: 'V', cached: false, ...over });
const show = (spec: api.ViewSpec = { k: 1 }) => <Compare base="b" spec={spec} theme="light" />;
const frame = () => document.querySelector('iframe')?.getAttribute('srcdoc') ?? null;
beforeEach(() => { getView.mockReset(); });

describe('a base gravada ao lado', () => {
  it('desenha a mesma visão da base; o mesmo pedido, em outro objeto, não a desenha de novo', async () => {
    getView.mockResolvedValue(view());
    const { rerender } = render(show());
    expect(await screen.findByRole('toolbar', { name: 'Ferramentas do diagrama' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Gravado' })).toBeTruthy();
    expect(frame()).toContain('base');
    rerender(show({ k: 1 }));
    expect(getView).toHaveBeenCalledTimes(1);
    rerender(show({ k: 2 }));
    expect(getView).toHaveBeenCalledTimes(2);
    expect(getView.mock.calls[0][2]!.signal!.aborted).toBe(true);
  });

  it('a linha do gravado abre a explicação, sem nada a excluir', async () => {
    getView.mockResolvedValue(view({ data: { nodes: {}, edges: [{ id: 'e', from: 'a', to: 'b', type: 'serving', help: { sentence: 'A serve B.' } }] } }));
    render(show());
    await screen.findByRole('toolbar', { name: 'Ferramentas do diagrama' });
    const post = (data: object) => act(async () => { window.dispatchEvent(new MessageEvent('message', { data: { source: 'archlens', ...data }, source: document.querySelector('iframe')!.contentWindow, origin: 'null' })); });
    await post({ type: 'line', id: 'e', x: 5, y: 5 });
    const card = screen.getByRole('dialog', { name: 'Ligação' });
    expect(card.textContent).toContain('A serve B.');
    expect([...card.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Como ler este tipo de relação?', 'Fechar']);
    await post({ type: 'line', id: null });
    expect(screen.queryByRole('dialog')).toBeNull();
    await post({ type: 'line', id: 'outra', x: 5, y: 5 });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('avisa quando a visão não existe nela; um desenho que quebrou é dito como é', async () => {
    getView.mockRejectedValue(new api.ApiError('o elemento "novo" não existe', 'E', 400));
    const { unmount } = render(show());
    expect(await screen.findByText('Esta visão não existe no gravado: só aparece com as mudanças.')).toBeTruthy();
    unmount();
    getView.mockRejectedValue(new api.ApiError('o desenho falhou', 'E', 500));
    render(show());
    expect(await screen.findByText('o desenho falhou')).toBeTruthy();
  });

  it('uma visão grande vem como mapa, com a nota, e a completa entra sozinha', async () => {
    const summary = { kind: 'map' as const, note: 'Mapa resumido: 70 caixas', full: { nodes: 70, edges: 1 }, units: [], systems: [] };
    let whole!: (v: api.ViewResult) => void;
    getView.mockImplementation((_b, _s, o) => (o?.mode ? new Promise((r) => { whole = r; }) : Promise.resolve(view({ html: '<p>mapa</p>', summary, pending: true }))));
    render(show());
    expect((await screen.findByText(/Mapa resumido: 70 caixas/)).textContent).toContain('A visão completa está sendo desenhada');
    await act(async () => whole(view()));
    expect(frame()).toContain('base');
    expect(screen.queryByText(/Mapa resumido/)).toBeNull();
  });
});
