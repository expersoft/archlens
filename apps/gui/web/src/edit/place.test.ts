import { describe, expect, it } from 'vitest';
import { BAR, place, placeCard, pointsOf, type Rect } from './place';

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

  it('o que não cabe na tela começa no alto dela', () => {
    expect(place(box(400, 300), { w: 1200, h: 800 }, stage)).toMatchObject({ x: 0, y: 0 });
  });
});

describe('placeCard', () => {
  const card = { w: 300, h: 200 };
  it.each<[string, Rect, typeof card, { x: number; y: number }]>([
    ['embaixo do nó, com a barra em cima', box(400, 100), card, { x: 300, y: 168 }],
    ['embaixo da barra, quando ela não cabe em cima', box(400, 5), card, { x: 300, y: 123 }],
    ['em cima da barra, sem lugar embaixo', box(400, 400), card, { x: 300, y: 142 }],
    ['ao lado, à esquerda, sem lugar em cima nem embaixo', box(600, 250), { w: 300, h: 400 }, { x: 249, y: 200 }],
    ['ao lado, à direita, sem lugar à esquerda', box(100, 250), { w: 300, h: 400 }, { x: 251, y: 200 }],
    ['nó maior que a tela: embaixo da barra', box(-200, -200, 1600, 1200), card, { x: 350, y: 58 }],
  ])('%s', (_n, b, size, at) => {
    const p = placeCard(b, size, stage);
    expect(p).toEqual(at);
    const u = place(b, BAR, stage);
    const over = p.x < u.x + BAR.w && u.x < p.x + size.w && p.y < u.y + BAR.h && u.y < p.y + size.h;
    expect(over).toBe(false); // the icons stay within reach
  });
  it('sem lugar em volta, inteiro na tela mesmo por cima', () => {
    expect(placeCard(box(450, 250), { w: 600, h: 500 }, stage)).toEqual({ x: 200, y: 100 });
  });
});

describe('pointsOf', () => {
  const sides = (b: Rect) => pointsOf(b, stage).map((p) => p.side);
  it('no meio de cada lado', () => {
    expect(pointsOf(box(400, 300), stage)).toEqual([{ side: 'top', x: 450, y: 300 }, { side: 'right', x: 500, y: 330 }, { side: 'bottom', x: 450, y: 360 }, { side: 'left', x: 400, y: 330 }]);
  });
  it('num nó pequeno demais na tela, nenhum', () => {
    expect([sides(box(400, 300, 63, 60)), sides(box(400, 300, 100, 39)), sides(box(400, 300, 64, 40)).length]).toEqual([[], [], 4]);
  });
  it('sem os que caem fora da tela', () => {
    expect(sides(box(-20, 0))).toEqual(['top', 'right', 'bottom']);
    expect(sides(box(950, 560))).toEqual(['top', 'left']);
    expect(sides(box(-200, -200, 1600, 1200))).toEqual([]);
  });
});
