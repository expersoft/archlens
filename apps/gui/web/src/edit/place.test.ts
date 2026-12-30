import { describe, expect, it } from 'vitest';
import { place, type Rect } from './place';

const stage = { w: 1000, h: 600 }, bar = { w: 150, h: 40 };
const box = (x: number, y: number, w = 100, h = 60): Rect => ({ x, y, w, h });

describe('place', () => {
  it.each<[string, Rect, 'above' | 'below' | 'inside', { x: number; y: number }]>([
    ['no meio', box(400, 300), 'above', { x: 375, y: 252 }],
    ['colado no topo', box(400, 5), 'below', { x: 375, y: 73 }],
    ['maior que a tela', box(-200, -200, 1600, 1200), 'inside', { x: 425, y: 8 }],
    ['alto demais para cima e para baixo', box(400, 20, 100, 560), 'inside', { x: 375, y: 28 }],
    ['minúsculo', box(500, 300, 2, 2), 'above', { x: 426, y: 252 }],
    ['no canto de cima', box(0, 0), 'below', { x: 0, y: 68 }],
    ['no canto de baixo', box(950, 580), 'above', { x: 850, y: 532 }],
    ['fora da tela', box(-900, -900), 'inside', { x: 0, y: 8 }],
  ])('%s', (_n, b, side, at) => {
    const p = place(b, bar, stage);
    expect(p).toEqual({ side, ...at });
    expect(p.x).toBeGreaterThanOrEqual(0);
    expect(p.x).toBeLessThanOrEqual(stage.w - bar.w);
    expect(p.y).toBeGreaterThanOrEqual(0);
    expect(p.y).toBeLessThanOrEqual(stage.h - bar.h);
  });

  it('o cartão prefere ficar embaixo; sem lugar, em cima', () => {
    expect(place(box(400, 100), { w: 300, h: 200 }, stage, 8, 'below')).toMatchObject({ side: 'below', y: 168 });
    expect(place(box(400, 400), { w: 300, h: 200 }, stage, 8, 'below')).toMatchObject({ side: 'above', y: 192 });
  });

  it('o que não cabe na tela começa no alto dela', () => {
    expect(place(box(400, 300), { w: 1200, h: 800 }, stage)).toMatchObject({ x: 0, y: 0 });
  });
});
