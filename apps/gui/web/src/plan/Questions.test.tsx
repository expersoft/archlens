import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Questions } from './Questions';

const q = (key: string, options: string[], assumed: string | null = null) => ({ key, question: `Pergunta ${key}`, options, assumed });

it('cada pergunta com seus botões; a resposta leva a chave dela', () => {
  const onAnswer = vi.fn();
  render(<Questions questions={[q('1', ['keep', 'take', 'value:<x>']), q('2', ['same', 'different']), q('3', ['yes', 'no'])]} lock={false} onAnswer={onAnswer} />);
  expect(screen.getByRole('heading', { name: 'Perguntas abertas (3)' })).toBeTruthy();
  expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Manter o da base', 'Usar o proposto', 'É o mesmo', 'É outro', 'Confirmar', 'Não fazer']);
  fireEvent.click(screen.getByRole('button', { name: 'Não fazer' }));
  expect(onAnswer).toHaveBeenCalledWith('3', 'no');
});
it('a que só aceita texto manda responder na Conversa; o assumido aparece com as palavras dos botões', () => {
  render(<Questions questions={[q('1', ['value:<x>']), q('2', ['yes', 'no'], 'yes')]} lock={false} onAnswer={vi.fn()} />);
  expect(screen.getByText('Responda na Conversa.')).toBeTruthy();
  expect(screen.getByText('Assumido: Confirmar')).toBeTruthy();
});
it('com o chat rodando, desabilitados, com o motivo', () => {
  render(<Questions questions={[q('1', ['yes', 'no'])]} lock="chat" onAnswer={vi.fn()} />);
  for (const b of screen.getAllByRole<HTMLButtonElement>('button')) { expect(b.disabled).toBe(true); expect(b.title).toBe('Aguarde o chat terminar para editar'); }
});
