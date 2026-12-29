import { expect, it } from 'vitest';
import { replyText } from './replyText';

const spec = { notation: 'c4', level: 'landscape' } as const;

it('o texto de cada resposta, que também volta ao agente no histórico', () => {
  expect(replyText({ kind: 'view', title: 'Suporte ao checkout', text: 'Três sistemas.', spec, answer: true })).toBe('Três sistemas.\nVisão: Suporte ao checkout');
  expect(replyText({ kind: 'view', title: 'Suporte ao checkout', spec, answer: false })).toBe('Visão: Suporte ao checkout');
  expect(replyText({ kind: 'element', id: 'loja', name: 'Loja', text: 'É esta.' })).toBe('É esta.\nElemento: Loja (loja)');
  expect(replyText({ kind: 'element', id: 'loja', name: 'Loja' })).toBe('Elemento: Loja (loja)');
  expect(replyText({ kind: 'clarify', question: 'Qual deles?', options: [{ id: 'a', name: 'A', typeLabel: 'Sistema' }] })).toBe('Qual deles?\n- A (a)');
  expect(replyText({ kind: 'text', text: 'oi' })).toBe('oi');
  expect(replyText({ kind: 'question', question: 'Qual?' })).toBe('Qual?');
  expect(replyText({ kind: 'decision', item: { n: 1, key: 'k', question: 'Mesmo?', options: [], recommendation: 'x' } })).toBe('Mesmo?');
  expect(replyText({ kind: 'notes', overview: 'o', notes: 'n' })).toBe('');
  expect(replyText({ kind: 'none', warning: 'w' })).toBe('');
});
