import { act, fireEvent, render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { LinkPoints } from './LinkPoints';
import { LinkThread } from './LinkThread';
import type { Dragged, LinkDrag } from './useLinkDrag';

const box = { id: 'a', x: 400, y: 300, w: 100, h: 60, visible: true }, stage = { w: 1000, h: 600 };
const points = () => [...document.querySelectorAll<HTMLElement>('.link-point')];

it('quatro pontos, fora do Tab e do leitor de tela; cada um diz de onde sai', () => {
  const onPull = vi.fn();
  const { rerender } = render(<LinkPoints box={box} stage={stage} onPull={onPull} />);
  expect(points()).toHaveLength(4);
  for (const p of points()) expect([p.tabIndex, !!p.closest('[aria-hidden="true"]')]).toEqual([-1, true]);
  fireEvent.pointerDown(points()[1]);
  expect(onPull).toHaveBeenCalledWith(expect.anything(), { x: 500, y: 330 });
  rerender(<LinkPoints box={{ ...box, visible: false }} stage={stage} onPull={onPull} />);
  expect(points()).toHaveLength(0);
});

it('a linha vai de onde começou ao ponteiro, e some com o arrasto', () => {
  let at: Dragged | null = null, tell = () => {};
  const drag = { get: () => at, subscribe: (fn: () => void) => { tell = fn; return () => {}; } } as unknown as LinkDrag;
  render(<LinkThread drag={drag} />);
  const line = () => document.querySelector('.link-thread line');
  expect(line()).toBeNull();
  act(() => { at = { from: 'a', x0: 1, y0: 2, x: 30, y: 40, over: null }; tell(); });
  expect(['x1', 'y1', 'x2', 'y2'].map((k) => line()!.getAttribute(k))).toEqual(['1', '2', '30', '40']);
  expect(line()!.closest('svg')!.getAttribute('aria-hidden')).toBe('true');
  act(() => { at = null; tell(); });
  expect(line()).toBeNull();
});
