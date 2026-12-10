import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useDiagramTheme, useTheme, type Theme } from './theme';

function systemIs(theme: Theme) {
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: theme === 'dark' && q.includes('dark'), media: q }));
}

afterEach(() => vi.unstubAllGlobals());

describe('temas', () => {
  it('interface sem escolha usa o sistema, não o diagrama', () => {
    systemIs('light');
    localStorage.setItem('archlens-theme', 'dark');
    const { result } = renderHook(() => useTheme());
    expect(result.current[0]).toBe('light');
  });

  it('diagrama sem escolha acompanha a interface', () => {
    const { result, rerender } = renderHook(({ ui }: { ui: Theme }) => useDiagramTheme(ui), { initialProps: { ui: 'dark' as Theme } });
    expect(result.current[0]).toBe('dark');
    rerender({ ui: 'light' });
    expect(result.current[0]).toBe('light');
    expect(localStorage.getItem('archlens-theme')).toBeNull();
  });

  it('diagrama com escolha fica independente', () => {
    const { result, rerender } = renderHook(({ ui }: { ui: Theme }) => useDiagramTheme(ui), { initialProps: { ui: 'dark' as Theme } });
    act(() => result.current[1]('light'));
    rerender({ ui: 'dark' });
    expect(result.current[0]).toBe('light');
    expect(localStorage.getItem('archlens-theme')).toBe('light');
  });

  it('escolha antiga preservada', () => {
    localStorage.setItem('archlens-theme', 'dark');
    const { result } = renderHook(() => useDiagramTheme('light'));
    expect(result.current[0]).toBe('dark');
  });
});
