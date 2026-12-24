import { describe, expect, it } from 'vitest';
import type { SummaryUnit, ViewSummary } from './api';
import { cutOf, elapsedText, fold, listOf, specKey } from './summary';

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
  it('com foco: junta a unidade do foco uma vez só', () => {
    const cut = (id: string): SummaryUnit => ({ ...unit(id, id), spec: { level: 'landscape', focus: ['erp'], depth: 1, groups: { only: [id, 'plat'] } } });
    expect(cutOf('P', [cut('a'), cut('b')])).toEqual({ title: 'P — a e b', level: 'landscape', focus: ['erp'], depth: 1, groups: { only: ['a', 'plat', 'b'] } });
  });
  it('recortes que listam os elementos: junta as listas', () => {
    const cut = (id: string): SummaryUnit => ({ ...unit(id, id), spec: { level: 'landscape', focus: ['erp', `${id}1`], depth: 0, groups: { frames: true } } });
    expect(cutOf('P', [cut('a'), cut('b')])).toEqual({ title: 'P — a e b', level: 'landscape', focus: ['erp', 'a1', 'b1'], depth: 0, groups: { frames: true } });
  });
  it('"Sem unidade" não tem recorte', () => {
    expect(cutOf('Panorama', [{ id: 'summary:none', name: 'Sem unidade', count: 1, what: 'sistemas', spec: null }])).toBeNull();
  });
});

it('specKey: identifica o spec inteiro, qualquer que seja a ordem das chaves', () => {
  const spec = { level: 'landscape', groups: { only: ['a'], frames: true } };
  expect(specKey(spec)).toBe(specKey({ groups: { frames: true, only: ['a'] }, level: 'landscape' }));
  for (const other of [{ ...spec, notation: 'c4' }, { ...spec, groups: { only: ['b'], frames: true } }, { ...spec, focus: ['x'] }]) expect(specKey(other)).not.toBe(specKey(spec));
});

describe('listOf', () => {
  const none = (count: number, what: SummaryUnit['what']): SummaryUnit => ({ id: 'summary:none', name: 'Sem unidade', count, what, spec: null });
  const systems = [{ id: 'x', name: 'X', links: 1, units: ['a', 'summary:none'], spec: {} }, { id: 'y', name: 'Y', links: 0, units: ['a'], spec: {} }];
  const sum = (kind: ViewSummary['kind'], n: SummaryUnit): ViewSummary => ({ kind, note: '', full: { nodes: 2, edges: 0 }, units: [unit('a', 'A'), n], systems });
  it('do mapa: só os sem unidade, com título', () => {
    expect(listOf(sum('map', none(1, 'sistemas')))).toMatchObject({ systems: [systems[0]], title: 'Sistemas sem unidade (1)' });
  });
  it('sem mapa: todos, sem título', () => {
    expect(listOf(sum('list', none(1, 'sistemas')))).toEqual({ systems });
  });
  it('quando o que está sem unidade não é sistema, diz o que é', () => {
    const l = listOf({ ...sum('map', none(3, 'elementos')), systems: [systems[1]] });
    expect(l).toEqual({ systems: [], title: 'Sistemas sem unidade (0)', empty: 'Nenhum sistema sem unidade; o que está sem unidade são 3 elementos de outros tipos.' });
  });
});

it('elapsedText: minutos e segundos', () => {
  expect([0, 999, 12_000, 65_400, 300_000].map(elapsedText)).toEqual(['0:00', '0:00', '0:12', '1:05', '5:00']);
});
it('fold: sem acento nem maiúscula', () => {
  expect(fold('  Logística ')).toBe('logistica');
});
