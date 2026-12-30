import { describe, expect, it, vi } from 'vitest';
import type { PreviewChange, ViewData, ViewSpec } from './api';
import { CHANGE, isChange, lastThatOpens, leftOut, settled } from './changeView';
import type { Step } from './history';

it('O que muda é reconhecida pedida e desenhada; uma visão salva com a mesma chave, não', () => {
  expect([CHANGE, { ...CHANGE, notation: 'c4' }, { ...CHANGE, notation: 'c4', level: 'landscape', focus: ['a'] }].map(isChange)).toEqual([true, true, true]);
  expect([{}, { key: 'delta', title: 'Minha visão' }, { title: 'O que muda' }].map(isChange)).toEqual([false, false, false]);
});

describe('settled', () => {
  const c4: ViewSpec = { ...CHANGE, notation: 'c4', level: 'container', scope: 's', focus: ['a', 'b'], depth: 1 };
  const arch: ViewSpec = { ...CHANGE, notation: 'archimate', viewpoint: 'layered', anchor: 'a', include: ['a', 'b'], traverse: { mode: 'both', maxDepth: 1 } };
  const without = (...gone: string[]) => (id: string) => !gone.includes(id);

  it('com tudo na base, é a mesma visão sem a chave', () => {
    for (const s of [c4, arch]) { const { key: _, ...rest } = s; expect(settled(s, () => true)).toEqual(rest); }
  });
  it('fica o que restou', () => {
    expect(settled(c4, without('a'))).toMatchObject({ focus: ['b'], scope: 's' });
    expect(settled(arch, without('b'))).toMatchObject({ anchor: 'a', include: ['a'] });
  });
  it('sem a âncora, a seguinte', () => { expect(settled(arch, without('a'))).toMatchObject({ anchor: 'b', include: ['b'] }); });
  it('nada restou: nenhuma visão', () => { for (const s of [c4, arch]) expect(settled(s, without('a', 'b'))).toBeNull(); });
  it('em C4 sem o sistema em que ela está, nenhuma', () => { expect(settled(c4, without('s'))).toBeNull(); });
});

describe('lastThatOpens', () => {
  const steps = ['a', 'b', 'c'].map((label) => ({ label }) as Step);
  const from = (...ok: string[]) => vi.fn(async (s: Step) => ok.includes(s.label));
  it('a atual abre: ela, sem olhar as outras', async () => {
    const opens = from('a', 'c');
    expect(await lastThatOpens(steps, 2, opens)).toBe(2);
    expect(opens).toHaveBeenCalledTimes(1);
  });
  it('só a segunda anterior abre: ela', async () => { expect(await lastThatOpens(steps, 2, from('a'))).toBe(0); });
  it('uma posterior não conta', async () => { expect(await lastThatOpens(steps, 1, from('c'))).toBe(-1); });
  it('nenhuma: a página inicial', async () => {
    expect(await lastThatOpens(steps, 2, from())).toBe(-1);
    expect(await lastThatOpens([], -1, from('a'))).toBe(-1);
  });
});

describe('leftOut', () => {
  const el = (id: string, p: Partial<PreviewChange> = {}): PreviewChange => ({ sign: '+', kind: 'element', id, name: id.toUpperCase(), fields: [], origin: 'chat', ...p });
  const rel = (id: string, ...ends: string[]) => el(id, { kind: 'relationship', name: ends.join(' → '), ends });
  const view: ViewData = { nodes: { a: { name: 'A' }, b: { name: 'B' } }, edges: [], frames: { u: { name: 'U' } } };

  it('o elemento novo fora da visão conta; o desenhado e a moldura, não', () => { expect(leftOut([], [el('a'), el('u'), el('x')], view)).toEqual(['X']); });
  it('o que já estava de fora não conta de novo; se mudou outra vez, conta', () => {
    expect(leftOut([el('x')], [el('x'), el('y')], view)).toEqual(['Y']);
    expect(leftOut([el('x')], [el('x', { fields: [{ field: 'name', before: '—', after: 'X', origin: 'chat' }] })], view)).toEqual(['X']);
  });
  it('a relação precisa das duas pontas', () => { expect(leftOut([], [rel('r1', 'a', 'b'), rel('r2', 'a', 'x')], view)).toEqual(['a → x']); });
  it('a documentação conta pelo nó, uma vez só', () => { expect(leftOut([], [el('x'), el('x', { kind: 'doc', sign: '~' }), el('a', { kind: 'doc' })], view)).toEqual(['X']); });
});
