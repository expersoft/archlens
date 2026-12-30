import { useEffect } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RightPanel, type RightPanelProps } from './RightPanel';
import { useRight, type RightTab } from './useRight';

const ALL: RightTab[] = ['details', 'chat', 'changes'];
const mounts = vi.fn();
function Pane({ name }: { name: string }) {
  useEffect(() => { mounts(name); }, [name]);
  return <input aria-label={`campo ${name}`} />;
}
let right!: ReturnType<typeof useRight>;
function Host({ tabs = ALL, ...p }: Partial<Omit<RightPanelProps, 'right' | 'panes'>>) {
  right = useRight(tabs);
  return <RightPanel tabs={tabs} right={right} overlay={false} panes={{ details: <Pane name="detalhes" />, chat: <Pane name="conversa" />, changes: <Pane name="mudanças" /> }} {...p} />;
}
const open = (tab: RightTab = 'details') => { localStorage.setItem('archlens-right-open', 'true'); localStorage.setItem('archlens-right-tab', tab); };
const tab = (name: string | RegExp) => screen.getByRole('tab', { name });
const column = () => screen.getByTestId('side-right');
const rail = () => within(screen.getByRole('navigation', { name: 'Painel direito' }));
beforeEach(() => { localStorage.clear(); mounts.mockClear(); });

describe('a coluna direita', () => {
  it('abas com setas do teclado, role tablist e contador em Mudanças', async () => {
    open();
    render(<Host changes={3} />);
    expect(screen.getAllByRole('tab').map((t) => [t.textContent, t.getAttribute('aria-selected'), t.tabIndex])).toEqual([['Detalhes', 'true', 0], ['Conversa', 'false', -1], ['Mudanças (3)', 'false', -1]]);
    expect(screen.getByRole('tabpanel', { name: 'Detalhes' })).toBeTruthy();
    tab('Detalhes').focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(tab('Conversa'));
    expect(screen.getByRole('tabpanel', { name: 'Conversa' })).toBeTruthy();
    await userEvent.keyboard('{End}{ArrowRight}');
    expect(document.activeElement).toBe(tab('Detalhes'));
    await userEvent.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(tab(/Mudanças/));
    await userEvent.keyboard('{Home}');
    expect(document.activeElement).toBe(tab('Detalhes'));
  });

  it('uma aba só: sem tablist', () => {
    open();
    render(<Host tabs={['details']} selected={{ id: 'a', name: 'Loja' }} />);
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.getByLabelText('campo detalhes')).toBeTruthy();
    expect(screen.queryByLabelText('campo conversa')).toBeNull();
  });

  it('todas as abas ficam montadas: um texto em edição sobrevive à troca, ao fechar e ao virar cartão solto', async () => {
    open();
    const { rerender } = render(<Host />);
    const field = screen.getByLabelText<HTMLInputElement>('campo detalhes');
    await userEvent.type(field, 'meio');
    await userEvent.click(tab('Conversa'));
    await userEvent.click(rail().getByRole('button', { name: 'Conversa' }));
    rerender(<Host card />);
    expect(screen.getByLabelText('campo detalhes')).toBe(field);
    expect(field.value).toBe('meio');
    expect(mounts.mock.calls.map(([n]) => n)).toEqual(['detalhes', 'conversa', 'mudanças']);
  });

  it('o trilho tem um botão por aba, que a abre, troca e fecha', async () => {
    render(<Host changes={2} />);
    expect(screen.queryByTestId('side-right')).toBeNull();
    const buttons = () => rail().getAllByRole('button').map((b) => [b.getAttribute('aria-label'), b.getAttribute('aria-expanded')]);
    expect(buttons()).toEqual([['Detalhes', 'false'], ['Conversa', 'false'], ['Mudanças (2)', 'false']]);
    await userEvent.click(rail().getByRole('button', { name: 'Conversa' }));
    expect(buttons()).toEqual([['Detalhes', 'false'], ['Conversa', 'true'], ['Mudanças (2)', 'false']]);
    expect(column().dataset.mode).toBe('column');
    await userEvent.click(rail().getByRole('button', { name: 'Conversa' }));
    expect(screen.queryByTestId('side-right')).toBeNull();
  });

  it('largura arrastada é lembrada, presa entre 320 e 640, e anda 16 px por seta', () => {
    open();
    render(<Host />);
    const grip = screen.getByRole('separator', { name: 'Largura da coluna' });
    vi.spyOn(column(), 'getBoundingClientRect').mockReturnValue({ right: 1000 } as DOMRect);
    expect(column().style.width).toBe('400px');
    const drag = (x: number) => { fireEvent.pointerDown(grip); fireEvent(window, new MouseEvent('pointermove', { clientX: x })); fireEvent(window, new MouseEvent('pointerup')); };
    drag(500);
    expect(column().style.width).toBe('500px');
    fireEvent(window, new MouseEvent('pointermove', { clientX: 600 })); // released: follows no more
    expect(column().style.width).toBe('500px');
    drag(10);
    expect(grip.getAttribute('aria-valuenow')).toBe('640');
    drag(990);
    expect(localStorage.getItem('archlens-right-width')).toBe('320');
    fireEvent.keyDown(grip, { key: 'ArrowLeft' });
    expect(column().style.width).toBe('336px');
    fireEvent.keyDown(grip, { key: 'ArrowRight' });
    expect(column().style.width).toBe('320px');
  });

  it('em janela estreita cobre o diagrama e Esc fecha, com o foco de volta no trilho', async () => {
    open('chat');
    render(<Host overlay />);
    expect(column().dataset.mode).toBe('overlay');
    screen.getByLabelText('campo conversa').focus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByTestId('side-right')).toBeNull();
    expect(document.activeElement).toBe(rail().getByRole('button', { name: 'Conversa' }));
  });

  it('com lugar para a coluna, Esc não a fecha', async () => {
    open('chat');
    render(<Host />);
    screen.getByLabelText('campo conversa').focus();
    await userEvent.keyboard('{Escape}');
    expect(column()).toBeTruthy();
  });

  it('com Conversa ou Mudanças aberta, a linha do nó escolhido tem o botão Ver detalhes', async () => {
    open('chat');
    const { rerender } = render(<Host />);
    expect(screen.queryByRole('button', { name: /Ver detalhes/ })).toBeNull();
    rerender(<Host selected={{ id: 'a', name: 'Loja' }} />);
    expect(screen.getByRole('status').textContent).toContain('Loja');
    await userEvent.click(tab(/Mudanças/));
    expect(screen.getByRole('status').textContent).toContain('Loja');
    await userEvent.click(screen.getByRole('button', { name: 'Ver detalhes' }));
    expect(right.tab).toBe('details');
    expect(document.activeElement).toBe(tab('Detalhes'));
    expect(screen.queryByRole('button', { name: 'Ver detalhes' })).toBeNull();
  });

  it('fechada, com um nó escolhido, mostra só o cartão solto; na apresentação, nada', () => {
    localStorage.setItem('archlens-right-tab', 'chat');
    const { rerender } = render(<Host card />);
    expect(column().dataset.mode).toBe('floating');
    expect(column().style.width).toBe('');
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryByRole('separator')).toBeNull();
    expect(screen.getByRole('textbox')).toBe(screen.getByLabelText('campo detalhes'));
    rerender(<Host card hidden />);
    expect(screen.queryByTestId('side-right')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Painel direito' })).toBeNull();
    expect(mounts).toHaveBeenCalledTimes(3);
  });
});
