import type { PointerEvent } from 'react';
import type { Box } from '../center/useBridge';
import { pointsOf, type Size } from './place';

/** On the sides of the chosen node, to pull a line from. The button "Ligar" does the same by the keyboard, so these are only for the pointer. */
export function LinkPoints({ box, stage, onPull }: { box: Box; stage: Size; /** `from`: where the line begins, in px of the page of the diagram. */ onPull(e: PointerEvent, from: { x: number; y: number }): void }) {
  if (!box.visible) return null;
  return (
    <div className="link-points" aria-hidden="true">
      {pointsOf(box, stage).map(({ side, x, y }) => <div key={side} className="link-point" title="Puxe até outro elemento para ligar" style={{ left: x, top: y }} onPointerDown={(e) => onPull(e, { x, y })} />)}
    </div>
  );
}
