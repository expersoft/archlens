import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Impact, ViewData } from '../api';
import { RemoveCard, type RemoveCardProps } from './RemoveCard';

const el = (id: string) => ({ id, name: `Nome ${id}`, type: 't' });
const rel = (id: string) => ({ id, type: 'serving', from: 'a', to: id, fromName: 'Loja', toName: `Nome ${id}` });
const many = <T,>(n: number, make: (id: string) => T) => Array.from({ length: n }, (_, i) => make(`${i + 1}`));
const impact = (over: Partial<Impact> = {}): Impact => ({ elements: [], relationships: [], members: [], views: [], ...over });
const view = (...ids: string[]): ViewData => ({ nodes: {}, edges: ids.map((id) => ({ id, from: 'x', to: 'y', type: 'serving' })) });
const card = (p: Partial<RemoveCardProps> = {}) => {
  const f = { onRemove: vi.fn(), onRetire: vi.fn(), onCancel: vi.fn() };
  render(<RemoveCard name="Loja" unit={false} action="remove" fresh={false} impact={impact()} viewData={view()} busy={false} error={null} {...f} {...p} />);
  return f;
};
const text = () => screen.getByTestId('impact').textContent;
const btn = (name: string) => screen.queryByRole<HTMLButtonElement>('button', { name });

describe('excluir', () => {
  it.each<[string, Impact, string]>([
    ['nada', impact(), 'Nada mais muda.'],
    ['1 elemento', impact({ elements: many(1, el) }), 'Some junto 1 elemento dentro dele.'],
    ['2 elementos', impact({ elements: many(2, el) }), 'Somem junto 2 elementos dentro dele.'],
    ['1 relação, à vista', impact({ relationships: [rel('1')] }), 'Some junto 1 relação.'],
    ['1 relação, fora da visão', impact({ relationships: [rel('9')] }), 'Some junto 1 relação, que não aparece nesta visão.'],
    ['2 e 2, 1 delas fora', impact({ elements: many(2, el), relationships: [rel('1'), rel('9')] }), 'Somem junto 2 elementos dentro dele e 2 relações, 1 delas não aparece nesta visão.'],
    ['1 e 3, 2 delas fora', impact({ elements: many(1, el), relationships: [rel('1'), rel('8'), rel('9')] }), 'Somem junto 1 elemento dentro dele e 3 relações, 2 delas não aparecem nesta visão.'],
    ['1 sem unidade', impact({ members: many(1, el) }), '1 elemento fica sem unidade.'],
    ['8 sem unidade', impact({ members: many(8, el) }), '8 elementos ficam sem unidade.'],
    ['1 visão muda', impact({ views: [{ key: 'v', title: 'V', action: 'trim' }] }), '1 visão salva muda.'],
    ['visões', impact({ views: [{ key: 'a', title: 'A', action: 'trim' }, { key: 'b', title: 'B', action: 'trim' }, { key: 'c', title: 'Componentes de Pedidos', action: 'remove' }] }), '2 visões salvas mudam; 1 deixa de existir: Componentes de Pedidos.'],
    ['só some visão', impact({ views: [{ key: 'c', title: 'C', action: 'remove' }, { key: 'd', title: 'D', action: 'remove' }] }), '2 visões salvas deixam de existir: C, D.'],
  ])('%s', (_n, i, want) => {
    card({ impact: i, viewData: view('1') });
    expect(text()).toBe(want);
  });

  it('em C4 a linha tem outro id e outro sentido, e junta várias: conta pelo que ela representa', () => {
    const viewData: ViewData = { nodes: {}, edges: [{ id: 'web->loja', from: 'web', to: 'loja', type: 'uses' }], stands: { 'web->loja': { rels: ['1', '2'], via: [] } } };
    card({ impact: impact({ relationships: [rel('1'), rel('2')] }), viewData });
    expect(text()).toBe('Somem junto 2 relações.');
  });

  it('uma linha derivada mostra as relações do caminho; a caixa dentro da outra, a composição', () => {
    const viewData: ViewData = { nodes: { b: { name: 'B', nestedIn: 'a' } }, edges: [{ id: 'derived', from: 'z', to: 'a', type: 'serving' }], stands: { derived: { rels: [], via: ['3'] } } };
    card({ impact: impact({ relationships: [rel('3'), { ...rel('b'), type: 'composition' }, rel('9')] }), viewData });
    expect(text()).toBe('Somem junto 3 relações, 1 delas não aparece nesta visão.');
  });

  it('sem visão aberta não fala dela', () => {
    card({ impact: impact({ relationships: [rel('9')] }), viewData: null });
    expect(text()).toBe('Some junto 1 relação.');
  });

  it('uma unidade é "dela"', () => {
    card({ unit: true, impact: impact({ elements: many(2, el) }) });
    expect(text()).toBe('Somem junto 2 elementos dentro dela.');
  });

  it('os números abrem a lista de nomes, um de cada vez', async () => {
    card({ impact: impact({ elements: many(2, el), relationships: [rel('1')], members: many(1, el) }) });
    await userEvent.click(btn('2 elementos')!);
    expect(btn('2 elementos')!.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getAllByRole('listitem').map((x) => x.textContent)).toEqual(['Nome 1', 'Nome 2']);
    await userEvent.click(btn('1 relação')!);
    expect(screen.getAllByRole('listitem').map((x) => x.textContent)).toEqual(['Loja → Nome 1']);
    await userEvent.click(btn('1 relação')!);
    expect(screen.queryByRole('listitem')).toBeNull();
  });

  it('Excluir, Aposentar no lugar e Cancelar; o foco começa em Cancelar', async () => {
    const f = card();
    expect(screen.getByRole('heading').textContent).toBe('Excluir Loja?');
    expect(btn('Cancelar')!.dataset.autofocus).toBeDefined();
    await userEvent.click(btn('Excluir')!);
    await userEvent.click(btn('Aposentar no lugar')!);
    await userEvent.click(btn('Cancelar')!);
    for (const fn of Object.values(f)) expect(fn).toHaveBeenCalledTimes(1);
  });

  it('impacto a caminho: Excluir espera', () => {
    card({ impact: null });
    expect(screen.getByRole('status').textContent).toBe('Vendo o que some junto…');
    expect(btn('Excluir')!.disabled).toBe(true);
  });

  it('recusado: o motivo no lugar do botão', () => {
    card({ impact: impact({ refused: 'A visão Mapa lista esta unidade.' }) });
    expect(btn('Excluir')).toBeNull();
    expect(screen.getByRole('alert').textContent).toBe('A visão Mapa lista esta unidade.');
  });

  it('criado no rascunho: sem "Aposentar no lugar"', () => {
    card({ fresh: true });
    expect(btn('Aposentar no lugar')).toBeNull();
  });
});

describe('aposentar', () => {
  it('diz o que fica e o que deixa de mostrar', async () => {
    const hide = (key: string) => ({ key, title: `Visão ${key}`, action: 'hide' as const });
    const f = card({ action: 'retired', impact: impact({ views: [hide('a'), hide('b')] }) });
    expect(screen.getByRole('heading').textContent).toBe('Aposentar Loja?');
    expect(text()).toBe('O registro e as relações ficam. Ele deixa de aparecer nas visões comuns.2 visões salvas deixam de mostrá-lo.');
    await userEvent.click(btn('2 visões salvas')!);
    expect(screen.getAllByRole('listitem').map((x) => x.textContent)).toEqual(['Visão a', 'Visão b']);
    expect(btn('Aposentar no lugar')).toBeNull();
    await userEvent.click(btn('Aposentar')!);
    expect(f.onRemove).toHaveBeenCalledTimes(1);
  });
  it('uma visão só', () => {
    card({ action: 'retired', unit: true, impact: impact({ views: [{ key: 'a', title: 'A', action: 'hide' }] }) });
    expect(text()).toBe('O registro e as relações ficam. Ela deixa de aparecer nas visões comuns.1 visão salva deixa de mostrá-la.');
  });
});
