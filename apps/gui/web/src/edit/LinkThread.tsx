import { useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import type { LinkDrag } from './useLinkDrag';

/** The line being pulled, over the whole window: it may go from the diagram to the tree. */
export function LinkThread({ drag }: { drag: LinkDrag }) {
  const at = useSyncExternalStore(drag.subscribe, drag.get);
  return at && createPortal(
    <svg className="link-thread" aria-hidden="true"><line x1={at.x0} y1={at.y0} x2={at.x} y2={at.y} /><circle cx={at.x} cy={at.y} r="4" /></svg>,
    document.body,
  );
}
