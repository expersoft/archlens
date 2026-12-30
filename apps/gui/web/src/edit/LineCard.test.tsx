import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { LineRel } from '../api';
import { LineCard, type LineCardProps } from './LineCard';

const help = { title: 'serve', sentence: 'Banco serve Loja.', meaning: 'Sentido.', reading: 'Leitura.', impact: 'Impacto.', c4: '', derived: 'Linha tracejada: derivada.' };
const rel = (to: string, over: Partial<LineRel> = {}): LineRel => ({ ref: { id: `r${to}`, from: 'a', to, type: 'serving' }, sentence: `A serve ${to}.`, origin: 'base', ...over });
function card(over: Partial<LineCardProps> = {}) {
  const on = { onRemove: vi.fn(), onUndo: vi.fn(), onGlossary: vi.fn(), onClose: vi.fn() };
  const props: LineCardProps = { help, derived: false, rels: undefined, alone: () => [], canUndo: () => true, busy: false, error: null, ...on, ...over };
  const r = render(<LineCard {...props} />);
  return { ...on, again: (more: Partial<LineCardProps>) => r.rerender(<LineCard {...props} {...more} />) };
}
const button = (name: string | RegExp) => screen.queryByRole<HTMLButtonElement>('button', { name });
const boxes = () => screen.queryAllByRole<HTMLInputElement>('checkbox');

describe('o cartão da linha', () => {
  it('quem só consulta: a explicação, e nenhum botão de editar', () => {
    const { onGlossary, onClose } = card();
    expect(screen.getByRole('heading').textContent).toBe('Banco serve Loja.');
    for (const t of ['Sentido.', 'Leitura.', 'Impacto.']) expect(screen.getByText(t)).toBeTruthy();
    expect(button(/Excluir/)).toBeNull();
    expect(document.activeElement?.textContent).not.toMatch(/Excluir/);
    fireEvent.click(button('Como ler este tipo de relação?')!);
    fireEvent.click(button('Fechar')!);
    expect([onGlossary.mock.calls.length, onClose.mock.calls.length]).toEqual([1, 1]);
  });

  it('uma relação: Excluir direto, dizendo antes quem fica sem nenhuma', () => {
    const { onRemove } = card({ rels: [rel('b', { ref: { id: 'rb', from: 'a', to: 'b', type: 'serving', description: 'consulta', technology: 'REST' } })], alone: (c) => (c.length ? ['Banco'] : []) });
    expect(boxes()).toEqual([]);
    expect(screen.getByText('consulta, REST')).toBeTruthy();
    expect(screen.getByText('Banco fica sem nenhuma ligação.')).toBeTruthy();
    fireEvent.click(button('Excluir')!);
    fireEvent.click(button('Excluir')!);
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onRemove).toHaveBeenCalledWith([expect.objectContaining({ id: 'rb' })]);
  });

  it('várias: desmarcadas, e Excluir apagado até marcar', () => {
    const alone = vi.fn((c: number[]) => (c.length === 2 ? ['A', 'B'] : []));
    const { onRemove } = card({ rels: [rel('b'), rel('c')], alone });
    expect(screen.getByRole('group').textContent).toContain('2 ligações nesta linha');
    expect(boxes().map((b) => b.checked)).toEqual([false, false]);
    expect(button('Excluir')!.disabled).toBe(true);
    fireEvent.click(boxes()[1]);
    expect(button('Excluir')!.disabled).toBe(false);
    fireEvent.click(boxes()[0]);
    expect(screen.getByText('A e B ficam sem nenhuma ligação.')).toBeTruthy();
    fireEvent.click(boxes()[1]);
    fireEvent.click(button('Excluir')!);
    expect(onRemove).toHaveBeenCalledWith([rel('b').ref]);
  });

  it('derivada: diz que não está gravada e traz o caminho, desmarcado mesmo com uma só', () => {
    const { again } = card({ derived: true, rels: [rel('b')] });
    expect(screen.getByText('Esta linha não está gravada: resume o caminho abaixo.')).toBeTruthy();
    expect(boxes().map((b) => b.checked)).toEqual([false]);
    again({ derived: true, rels: undefined });
    expect(screen.getByText('Linha tracejada: derivada.')).toBeTruthy();
  });

  it('só do desenho: explica, e nada a excluir', () => {
    card({ rels: [] });
    expect(screen.getByText(/^Esta linha não está gravada: vem do lugar/)).toBeTruthy();
    expect(button(/Excluir/)).toBeNull();
  });

  it('presa a uma visão salva: diz por que e não se marca; de saída: desfaz só o que é da tela', () => {
    const leaving = rel('c', { leaving: true });
    const { onUndo, onRemove, again } = card({ rels: [rel('b', { locked: 'É um passo da visão "Compra".' }), leaving] });
    expect(screen.getByText('É um passo da visão "Compra".')).toBeTruthy();
    expect(boxes().map((b) => b.disabled)).toEqual([true, true]);
    expect(button('Excluir')).toBeNull();
    fireEvent.click(button('Desfazer a exclusão')!);
    expect(onUndo).toHaveBeenCalledWith(leaving.ref);
    expect(onRemove).not.toHaveBeenCalled();
    again({ rels: [leaving], canUndo: () => false });
    expect(button('Desfazer a exclusão')).toBeNull();
    expect(screen.getByText('sai com o rascunho')).toBeTruthy();
  });

  it('enquanto lê, espera ou guarda; a lista lida de novo desmarca; o erro deixa tentar outra vez', () => {
    const { again, onRemove } = card({ rels: null });
    expect(screen.getByRole('status').textContent).toBe('Vendo o que está gravado…');
    expect(button(/Excluir/)).toBeNull();
    again({ rels: [rel('b')], wait: 'Aguarde a resposta do chat.' });
    expect(button('Excluir')!.disabled).toBe(true);
    const two = [rel('b'), rel('c')];
    again({ rels: two });
    fireEvent.click(boxes()[0]);
    fireEvent.click(button('Excluir')!);
    again({ rels: two, busy: true });
    expect(button('Guardando…')!.disabled).toBe(true);
    again({ rels: two, error: 'não deu' });
    expect(screen.getByRole('alert').textContent).toBe('não deu');
    fireEvent.click(button('Excluir')!);
    expect(onRemove).toHaveBeenCalledTimes(2);
    again({ rels: [...two] });
    expect(boxes().map((b) => b.checked)).toEqual([false, false]);
  });

  it('recusado duas vezes com o mesmo motivo: lida de novo, a lista deixa tentar outra vez', () => {
    const { again, onRemove } = card({ rels: [rel('b')], error: 'mudou' });
    for (let i = 1; i < 4; i++) {
      fireEvent.click(button('Excluir')!);
      expect(onRemove).toHaveBeenCalledTimes(i);
      again({ rels: [rel('b')], error: 'mudou' });
    }
  });

  it('mais do que cabe: diz', () => {
    card({ rels: [rel('b'), rel('c')], cut: true });
    expect(screen.getByText(/^Há mais ligações nesta linha/)).toBeTruthy();
  });
});
