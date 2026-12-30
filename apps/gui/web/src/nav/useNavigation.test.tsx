import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { Catalog, ViewResult, ViewSpec } from '../api';
import type { Source } from '../source';
import { useNavigation } from './useNavigation';

const drawn = (spec: ViewSpec): ViewResult => ({ html: '', data: { nodes: { a: { name: 'A' } }, edges: [] }, alerts: [], nodes: [], ms: { resolve: 1, layout: 1, render: 1 }, spec, title: String(spec.k), cached: false });
const source = (stamp: string): Source => ({ base: 'b', stamp, showing: 'base', view: vi.fn(async (spec: ViewSpec) => drawn(spec)), actions: vi.fn(async () => ({ actions: [] })) } as unknown as Source);
const catalog: Catalog = { id: 'b', name: 'B', views: [], elements: [{ id: 'a', name: 'A', type: 't', layer: 'l' }] };

it('moved() cresce quando a pessoa navega, e só então', async () => {
  const src = source('1');
  const { result } = renderHook(() => useNavigation({ source: src, catalog, selected: null, select: () => {}, leave: () => true, onStart: () => {} }));
  const nav = () => result.current;
  const start = nav().moved();
  act(() => nav().openSpec({ k: 'v1' }, 'v1'));
  await waitFor(() => expect(nav().view?.title).toBe('v1'));
  const opened = nav().moved();
  expect(opened).toBeGreaterThan(start);

  await act(async () => { (await nav().redraw(source('2'), new AbortController().signal))?.(); });
  expect(nav().step?.stamp).toBe('2');
  act(() => { nav().pick('a'); }); // drawn here: only selects
  expect(nav().moved()).toBe(opened);

  act(() => nav().openSpec({ k: 'v2' }, 'v2'));
  await waitFor(() => expect(nav().view?.title).toBe('v2'));
  const second = nav().moved();
  act(() => nav().goStep(0));
  const back = nav().moved();
  act(() => nav().goHome());
  expect([second > opened, back > second, nav().moved() > back]).toEqual([true, true, true]);
});
