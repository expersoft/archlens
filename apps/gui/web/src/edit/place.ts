export interface Size { w: number; h: number }
export interface Rect extends Size { x: number; y: number }

const within = (n: number, max: number) => Math.max(0, Math.min(n, max));

/** Above the box, else below (or the other way round), else inside its top; always whole inside `stage`, when it fits there. */
export function place(box: Rect, size: Size, stage: Size, gap = 8, prefer: 'above' | 'below' = 'above'): { x: number; y: number; side: 'above' | 'below' | 'inside' } {
  // the middle of what of it is on the screen
  const left = within(box.x, stage.w), right = within(box.x + box.w, stage.w);
  const x = Math.round(within((left + right) / 2 - size.w / 2, stage.w - size.w));
  const at = { above: box.y - gap - size.h, below: box.y + box.h + gap };
  for (const side of prefer === 'above' ? ['above', 'below'] as const : ['below', 'above'] as const) {
    if (at[side] >= 0 && at[side] + size.h <= stage.h) return { x, y: Math.round(at[side]), side };
  }
  return { x, y: Math.round(within(Math.max(box.y, 0) + gap, stage.h - size.h)), side: 'inside' };
}
