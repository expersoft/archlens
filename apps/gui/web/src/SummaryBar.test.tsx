import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ViewSummary } from './api';
import { SummaryBar, type SummaryBarProps } from './SummaryBar';

const NOTE = 'Mapa resumido: a visão completa tem 406 caixas e 865 ligações';
const summary: ViewSummary = {
  kind: 'map', note: NOTE, full: { nodes: 406, edges: 865 }, systems: [],
  units: [
    { id: 'u0', name: 'Vendas', count: 35, what: 'sistemas', spec: { groups: { only: ['u0'] } } },
    { id: 'u1', name: 'Frete', count: 1, what: 'sistemas', spec: { groups: { only: ['u1'] } } },
    { id: 'summary:none', name: 'Sem unidade', count: 3, what: 'sistemas', spec: null },
  ],
};
const bar = (p: Partial<SummaryBarProps> = {}) => (
  <SummaryBar summary={summary} pending={false} elapsedMs={0} drawing={false} error={null} onOpen={vi.fn()} onDrawAll={vi.fn()} onCancel={vi.fn()} {...p} />
);
const status = () => screen.getByRole('status').textContent;

describe('SummaryBar', () => {
  it('a barra é operável por teclado e a nota é anunciada (role="status")', async () => {
    const u = userEvent.setup();
    const onOpen = vi.fn();
    const onDrawAll = vi.fn();
    render(bar({ onOpen, onDrawAll }));
    expect(status()).toContain(NOTE);
    await u.tab();
    expect(document.activeElement).toBe(screen.getByRole('checkbox', { name: /Vendas/ }));
    await u.keyboard(' ');
    await u.tab();
    await u.keyboard(' ');
    const open = screen.getByRole('button', { name: 'Abrir seleção' });
    while (document.activeElement !== open) await u.tab();
    await u.keyboard('{Enter}');
    expect(onOpen).toHaveBeenCalledWith(['u0', 'u1']);
    await u.tab();
    await u.keyboard('{Enter}');
    expect(onDrawAll).toHaveBeenCalledTimes(1);
  });

  it('uma caixa de seleção por unidade, sem contar "Sem unidade", que abre a lista', async () => {
    const onList = vi.fn();
    render(bar({ onList }));
    expect(screen.getAllByRole('checkbox')).toHaveLength(2);
    await userEvent.click(screen.getByRole('button', { name: /Sem unidade/ }));
    expect(onList).toHaveBeenCalledTimes(1);
  });

  it('"Abrir seleção" só com uma ou mais escolhidas', async () => {
    render(bar());
    const open = screen.getByRole('button', { name: 'Abrir seleção' }) as HTMLButtonElement;
    expect(open.disabled).toBe(true);
    await userEvent.click(screen.getByRole('checkbox', { name: /Vendas/ }));
    expect(open.disabled).toBe(false);
    await userEvent.click(screen.getByRole('checkbox', { name: /Vendas/ }));
    expect(open.disabled).toBe(true);
  });

  it('desenhando: tempo decorrido fora da região anunciada, Cancelar no lugar do botão, com o foco mantido', async () => {
    const onCancel = vi.fn();
    const { rerender } = render(bar({ onCancel }));
    screen.getByRole('button', { name: 'Desenhar tudo mesmo assim' }).focus();
    rerender(bar({ onCancel, drawing: true, elapsedMs: 65_000 }));
    const cancel = screen.getByRole('button', { name: 'Cancelar' });
    expect(document.activeElement).toBe(cancel);
    expect(screen.queryByRole('button', { name: 'Desenhar tudo mesmo assim' })).toBeNull();
    const time = screen.getByText('1:05');
    expect(time.closest('[role="status"]')).toBeNull();
    const said = status();
    rerender(bar({ onCancel, drawing: true, elapsedMs: 66_000 }));
    expect(status()).toBe(said);
    await userEvent.click(cancel);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('clique duplo em "Desenhar tudo mesmo assim" não cancela', () => {
    const onCancel = vi.fn();
    render(bar({ onCancel, drawing: true }));
    screen.getByRole('button', { name: 'Cancelar' }).dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('o erro aparece junto da nota, com "Desenhar tudo mesmo assim" ainda disponível', () => {
    render(bar({ error: 'Não deu para desenhar em 5 minutos' }));
    expect(status()).toContain(NOTE);
    expect(status()).toContain('Não deu para desenhar em 5 minutos');
    expect(screen.getByRole('button', { name: 'Desenhar tudo mesmo assim' })).toBeTruthy();
  });

  it.each([['tempo', 'O desenho completo passou do tempo'], ['memoria', 'Faltou memória para desenhar tudo']] as const)('falha lembrada (%s)', (reason, text) => {
    const { rerender } = render(bar({ summary: { ...summary, reason } }));
    expect(status()).toContain(text);
    rerender(bar({ summary: { ...summary, reason }, error: 'Erro ao desenhar' }));
    expect(status()).toContain('Erro ao desenhar');
    expect(status()).not.toContain(text);
  });

  it('enquanto a completa vem sozinha: diz isso e não oferece desenhar tudo', () => {
    render(bar({ pending: true }));
    expect(status()).toContain('está sendo desenhada');
    expect(screen.queryByRole('button', { name: 'Desenhar tudo mesmo assim' })).toBeNull();
  });

  it('diz o que abre junto com cada unidade, só quando há unidades a abrir', () => {
    const along = 'Cada unidade abre junto com a do elemento em foco: Plataforma.';
    const { rerender } = render(bar({ summary: { ...summary, along } }));
    expect(screen.getByText(along)).toBeTruthy();
    rerender(bar({ summary: { ...summary, along, kind: 'list' } }));
    expect(screen.queryByText(along)).toBeNull();
  });

  it('desenhando: não promete o prazo, que não conta a espera por outro desenho', () => {
    render(bar({ drawing: true }));
    expect(status()).not.toMatch(/5 minutos/);
    expect(status()).toContain('espera a vez');
  });

  it('na lista não há o que selecionar', () => {
    render(bar({ summary: { ...summary, kind: 'list' } }));
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Abrir seleção' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Desenhar tudo mesmo assim' })).toBeTruthy();
  });

  it('não escreve "Unidade de negócio"', () => {
    const { container } = render(bar());
    expect(container.innerHTML).not.toMatch(/unidade de neg[óo]cio/i);
  });
});
