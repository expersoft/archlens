import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { place, type Rect, type Size } from './place';
import { useSize } from './useSize';

const FIELDS = 'input:not(:disabled),textarea:not(:disabled),select:not(:disabled),button:not(:disabled)';

/** A card by the node; without one, where it is put. It never closes by itself on a click outside: whoever opened it knows whether there is a text to lose. */
export function Popover({ box, stage, label, onClose, children }: { box: Rect | null; stage: Size | null; label: string; onClose(): void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const size = useSize(ref); // an error, or a list opened in it, makes it grow

  useLayoutEffect(() => {
    const el = ref.current!, from = document.activeElement as HTMLElement | null;
    (el.querySelector<HTMLElement>('[data-autofocus]') ?? el.querySelector<HTMLElement>(FIELDS) ?? el).focus({ preventScroll: true });
    return () => {
      // it goes back only if it was here: the person may have moved on
      const now = document.activeElement;
      if ((el.contains(now) || now === document.body || !now) && from?.isConnected) from.focus({ preventScroll: true });
    };
  }, []);

  const p = box && stage && place(box, size, stage, 8, 'below');
  return (
    <div
      ref={ref} className={p ? 'node-card' : 'node-card in-pane'} role="dialog" aria-label={label} tabIndex={-1} style={p ? { left: p.x, top: p.y } : undefined}
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); onClose(); } }}
    >{children}</div>
  );
}
