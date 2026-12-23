import { describe, expect, it } from 'vitest';
import type { SummaryUnit } from './api';
import { cutOf, elapsedText, fold } from './summary';

const unit = (id: string, name: string): SummaryUnit => ({
  id, name, count: 2, what: 'sistemas', spec: { key: 'p', title: `Panorama — ${name}`, level: 'landscape', status: ['active'], groups: { frames: true, only: [id] } },
});

describe('cutOf', () => {
  it('uma unidade: o recorte que o servidor mandou', () => {
    expect(cutOf('Panorama', [unit('a', 'Vendas')])).toEqual(unit('a', 'Vendas').spec);
  });
  it('duas: junta os only e diz as duas no título', () => {
    expect(cutOf('Panorama', [unit('a', 'Vendas'), unit('b', 'Frete')])).toEqual({
      key: 'p', title: 'Panorama — Vendas e Frete', level: 'landscape', status: ['active'], groups: { frames: true, only: ['a', 'b'] },
    });
  });
  it('três ou mais: "A, B e mais N"', () => {
    const four = [unit('a', 'A'), unit('b', 'B'), unit('c', 'C'), unit('d', 'D')];
    expect(cutOf('Panorama', four)?.title).toBe('Panorama — A, B e mais 2');
    expect(cutOf('Panorama', four)?.groups).toEqual({ frames: true, only: ['a', 'b', 'c', 'd'] });
  });
  it('"Sem unidade" não tem recorte', () => {
    expect(cutOf('Panorama', [{ id: 'summary:none', name: 'Sem unidade', count: 1, what: 'sistemas', spec: null }])).toBeNull();
  });
});

it('elapsedText: minutos e segundos', () => {
  expect([0, 999, 12_000, 65_400, 300_000].map(elapsedText)).toEqual(['0:00', '0:00', '0:12', '1:05', '5:00']);
});
it('fold: sem acento nem maiúscula', () => {
  expect(fold('  Logística ')).toBe('logistica');
});
