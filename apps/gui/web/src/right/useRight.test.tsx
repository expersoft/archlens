import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { RIGHT, useRight, type RightTab } from './useRight';

const ALL: RightTab[] = ['details', 'chat', 'changes'];
const start = (tabs = ALL) => renderHook(({ t }) => useRight(t), { initialProps: { t: tabs } });
beforeEach(() => localStorage.clear());

describe('a coluna direita', () => {
  it('primeira vez fechada; archlens-card-pinned verdadeiro abre em Detalhes', () => {
    expect(start().result.current).toMatchObject({ open: false, tab: 'details', width: RIGHT.initial });
    localStorage.setItem('archlens-card-pinned', 'true');
    expect(start().result.current).toMatchObject({ open: true, tab: 'details' });
  });

  it('volta como foi deixada, mesmo para quem tinha o cartão fixado', () => {
    localStorage.setItem('archlens-card-pinned', 'true');
    const a = start();
    act(() => a.result.current.show('chat'));
    expect(start().result.current).toMatchObject({ open: true, tab: 'chat' });
    act(() => a.result.current.close());
    expect(start().result.current).toMatchObject({ open: false, tab: 'chat' });
  });

  it('tab guardada que a pessoa não pode ver cai na primeira', () => {
    localStorage.setItem('archlens-right-tab', 'changes');
    const { result, rerender } = start(['details', 'chat']);
    expect(result.current.tab).toBe('details');
    rerender({ t: ALL }); // o que ela pode chega depois: a guardada volta a valer
    expect(result.current.tab).toBe('changes');
    localStorage.setItem('archlens-right-tab', 'outra');
    expect(start().result.current.tab).toBe('details');
  });

  it('toggle abre, troca de aba e fecha', () => {
    const { result } = start();
    act(() => result.current.toggle('chat'));
    expect(result.current).toMatchObject({ open: true, tab: 'chat' });
    act(() => result.current.toggle('changes'));
    expect(result.current).toMatchObject({ open: true, tab: 'changes' });
    act(() => result.current.toggle('changes'));
    expect(result.current.open).toBe(false);
    act(() => result.current.toggle());
    expect(result.current).toMatchObject({ open: true, tab: 'changes' });
    act(() => result.current.toggle());
    expect(result.current.open).toBe(false);
  });

  it('a largura fica entre 320 e 640 e é lembrada', () => {
    const { result } = start();
    for (const [asked, got] of [[100, 320], [900, 640], [451.4, 451]]) {
      act(() => result.current.setWidth(asked));
      expect(result.current.width).toBe(got);
    }
    expect(start().result.current.width).toBe(451);
    localStorage.setItem('archlens-right-width', '"torto"');
    expect(start().result.current.width).toBe(RIGHT.initial);
  });
});
