export interface Size { w: number; h: number }
export interface Rect extends Size { x: number; y: number }

const GAP = 8;
const within = (n: number, max: number) => Math.max(0, Math.min(n, max));
/** The middle, across, of what of the box is on the screen. */
const middle = (box: Rect, stage: Size) => (within(box.x, stage.w) + within(box.x + box.w, stage.w)) / 2;

/** So many buttons of 34, 2 apart, inside a padding of 3 and a border of 1, as in styles.css. */
export const barOf = (n: number): Size => ({ w: 36 * n + 6, h: 42 });
export const BAR = barOf(5);

/** Above the box, else below, else inside its top; always whole inside `stage`, when it fits there. */
export function place(box: Rect, size: Size, stage: Size): { x: number; y: number; side: 'above' | 'below' | 'inside' } {
  const x = Math.round(within(middle(box, stage) - size.w / 2, stage.w - size.w));
  const at = { above: box.y - GAP - size.h, below: box.y + box.h + GAP };
  for (const side of ['above', 'below'] as const) {
    if (at[side] >= 0 && at[side] + size.h <= stage.h) return { x, y: Math.round(at[side]), side };
  }
  return { x, y: Math.round(within(Math.max(box.y, 0) + GAP, stage.h - size.h)), side: 'inside' };
}

/** Around the box and its bar, covering neither while there is room: below, above, then beside. */
export function placeCard(box: Rect, size: Size, stage: Size): { x: number; y: number } {
  const bar = place(box, BAR, stage);
  const x = Math.round(within(middle(box, stage) - size.w / 2, stage.w - size.w));
  // inside of it, the bar is what there is to stay clear of
  const [top, bottom, left, right] = bar.side === 'inside' ? [bar.y, bar.y + BAR.h, bar.x, bar.x + BAR.w]
    : [Math.min(box.y, bar.y), Math.max(box.y + box.h, bar.y + BAR.h), Math.min(box.x, bar.x), Math.max(box.x + box.w, bar.x + BAR.w)];
  const y = Math.round(within(top, stage.h - size.h));
  if (bottom + GAP + size.h <= stage.h) return { x, y: Math.round(bottom + GAP) };
  if (top - GAP - size.h >= 0) return { x, y: Math.round(top - GAP - size.h) };
  if (left - GAP - size.w >= 0) return { x: Math.round(left - GAP - size.w), y };
  if (right + GAP + size.w <= stage.w) return { x: Math.round(right + GAP), y };
  return { x, y };
}

/** The middle of each side, where a line can be pulled from: none in a node too small for them, nor out of the stage. */
export function pointsOf({ x, y, w, h }: Rect, stage: Size): { side: 'top' | 'right' | 'bottom' | 'left'; x: number; y: number }[] {
  if (w < 64 || h < 40) return [];
  const all = [{ side: 'top', x: x + w / 2, y }, { side: 'right', x: x + w, y: y + h / 2 }, { side: 'bottom', x: x + w / 2, y: y + h }, { side: 'left', x, y: y + h / 2 }] as const;
  return all.filter((p) => p.x >= 0 && p.x <= stage.w && p.y >= 0 && p.y <= stage.h);
}
