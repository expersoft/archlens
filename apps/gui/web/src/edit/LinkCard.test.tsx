import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { LinkChoice, LinkOptions } from '../api';
import { LinkCard, type LinkCardProps } from './LinkCard';

const pick = (phrase: string, type: string, from: string, to: string, more: Partial<LinkChoice> = {}): LinkChoice => ({ phrase, type, from, to, sentence: `${from} ${type} ${to}.`, impact: `Se ${from} falhar.`, ...more });
const USES = pick('usa', 'serving', 'pag', 'chk'), USED = pick('é usado por', 'serving', 'chk', 'pag'), SENDS = pick('envia dados para', 'flow', 'chk', 'pag');
const OPTIONS: LinkOptions = {
  from: { id: 'chk', name: 'Checkout', type: 'application-component' }, to: { id: 'pag', name: 'Pagamentos', type: 'application-component' },
  phrases: [USES, USED, SENDS], now: [], inside: null,
  more: [USED, SENDS, pick('é composto por', 'composition', 'chk', 'pag', { rare: true }), USES, pick('faz parte de', 'composition', 'pag', 'chk')],
};
const card = (p: Partial<LinkCardProps> = {}) => {
  const f = { onLink: vi.fn(), onCancel: vi.fn(), onDirty: vi.fn() };
  const props = { options: OPTIONS, busy: false, error: null, ...f, ...p };
  const r = render(<LinkCard {...props} />);
  return { ...f, again: (q: Partial<LinkCardProps>) => r.rerender(<LinkCard {...props} {...q} />) };
};
const radio = (name: RegExp) => screen.getByRole<HTMLInputElement>('radio', { name });
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

describe('ligar', () => {
  it('a primeira frase vem marcada e com o foco; escolher outra troca o que se grava, com o sentido dela', async () => {
    const { onLink } = card();
    expect(radio(/^usa/).checked).toBe(true);
    expect(document.activeElement).toBe(radio(/^usa/));
    expect(screen.getByTestId('will-write').textContent).toBe('Vai gravar: pag serving chk. Se pag falhar.');
    await userEvent.click(radio(/envia dados/));
    expect(screen.getByTestId('will-write').textContent).toContain('chk flow pag.');
    fireEvent.keyDown(radio(/envia dados/), { key: 'Enter' });
    expect(onLink).toHaveBeenCalledWith({ from: 'chk', to: 'pag', type: 'flow' });
  });

  it('chegando depois as opções, o foco vai à primeira frase', () => {
    const { again } = card({ options: null });
    expect(screen.getByRole('status').textContent).toMatch(/Vendo/);
    again({ options: OPTIONS });
    expect(document.activeElement).toBe(radio(/^usa/));
  });

  it('mais tipos: um sentido por vez, com o que é pouco comum', async () => {
    const { onLink } = card();
    await userEvent.click(button('Mais tipos'));
    expect(screen.getAllByRole('radio').map((r) => r.closest('label')!.textContent)).toEqual(['usa serving', 'faz parte de composition']);
    expect(radio(/^usa/).checked).toBe(true);
    await userEvent.click(button('Inverter'));
    expect(screen.getAllByRole('radio')).toHaveLength(3);
    expect(radio(/é usado por/).checked).toBe(true);
    await userEvent.click(radio(/é composto por/));
    expect(radio(/é composto por/).closest('label')!.textContent).toContain('pouco comum aqui');
    await userEvent.click(button('Inverter'));
    expect(radio(/faz parte de/).checked).toBe(true);
    await userEvent.click(button('Ligar'));
    expect(onLink).toHaveBeenCalledWith({ from: 'pag', to: 'chk', type: 'composition' });
  });

  it('sem o outro sentido não há o que inverter', async () => {
    card({ options: { ...OPTIONS, more: [USED, SENDS] } });
    await userEvent.click(button('Mais tipos'));
    expect(screen.queryByRole('button', { name: 'Inverter' })).toBeNull();
  });

  it('detalhes: fechados; o texto vai aparado, e o vazio não vai', async () => {
    const { onLink, onDirty } = card({ options: { ...OPTIONS, phrases: [pick('lê', 'access', 'chk', 'pag', { accessType: 'read' })] } });
    expect(screen.queryByLabelText('Descrição')).toBeNull();
    await userEvent.click(button('Detalhes (opcional)'));
    await userEvent.type(screen.getByLabelText('Descrição'), ' cobra ');
    expect(onDirty).toHaveBeenLastCalledWith(true);
    await userEvent.type(screen.getByLabelText('Tecnologia'), ' ');
    await userEvent.click(button('Ligar'));
    expect(onLink).toHaveBeenCalledWith({ from: 'chk', to: 'pag', type: 'access', accessType: 'read', description: 'cobra' });
  });

  it('avisa o que já existe, a contrária e quem está dentro de quem', async () => {
    const { onLink, again } = card({ options: { ...OPTIONS, inside: 'from', now: [{ sentence: 'Pagamentos serve Checkout.', type: 'serving', from: 'pag', to: 'chk' }] } });
    expect(screen.getByText(/Checkout está dentro de Pagamentos/)).toBeTruthy();
    expect(screen.getByText('Essa ligação já existe: Pagamentos serve Checkout.')).toBeTruthy();
    expect(button('Ligar').disabled).toBe(true);
    fireEvent.keyDown(radio(/^usa/), { key: 'Enter' });
    expect(onLink).not.toHaveBeenCalled();
    await userEvent.click(radio(/é usado por/));
    expect(screen.getByText('Já existe a contrária: Pagamentos serve Checkout.')).toBeTruthy();
    expect(button('Ligar').disabled).toBe(false);
    again({ options: { ...OPTIONS, inside: 'to' } });
    expect(screen.getByText(/Pagamentos está dentro de Checkout/)).toBeTruthy();
  });

  it('recusada: só o motivo e a saída', () => {
    card({ options: { ...OPTIONS, phrases: [], more: [], refused: 'uma unidade não recebe ligações' } });
    expect(screen.getByRole('alert').textContent).toBe('uma unidade não recebe ligações');
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Cancelar']);
  });

  it('dois cliques e Enter segurado pedem uma vez; com erro, dá para tentar de novo', async () => {
    const { onLink, again } = card();
    fireEvent.keyDown(radio(/^usa/), { key: 'Enter', repeat: true });
    expect(onLink).not.toHaveBeenCalled();
    fireEvent.click(button('Ligar'));
    fireEvent.click(button('Ligar'));
    fireEvent.keyDown(radio(/^usa/), { key: 'Enter' });
    expect(onLink).toHaveBeenCalledTimes(1);
    again({ busy: true });
    expect(button('Guardando…').disabled).toBe(true);
    again({ error: 'não deu' });
    expect(screen.getByRole('alert').textContent).toBe('não deu');
    fireEvent.click(button('Ligar'));
    expect(onLink).toHaveBeenCalledTimes(2);
  });

  it('esperando, diz por quê', () => {
    const { onLink } = card({ wait: 'aguarde o chat' });
    expect(screen.getByRole('status').textContent).toBe('aguarde o chat');
    fireEvent.click(button('Ligar'));
    expect(onLink).not.toHaveBeenCalled();
  });
});
