import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import type { EditItem } from '../ContextMenu';

/** A menu opened from the tree: where to create, or what to do with a row. All with the keyboard; who opened it puts the focus back. */
export function RowMenu({ at, title, items, onClose }: { at: { x: number; y: number }; title: string; items: EditItem[]; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(at);
  const close = useRef(onClose);
  close.current = onClose;
  const all = () => [...(ref.current?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])];
  // biome-ignore lint/correctness/useExhaustiveDependencies: other items are another menu in the same place
  useLayoutEffect(() => {
    const r = ref.current!.getBoundingClientRect();
    setPos({ x: Math.max(0, Math.min(at.x, window.innerWidth - r.width)), y: Math.max(0, Math.min(at.y, window.innerHeight - r.height)) });
    all()[0]?.focus({ preventScroll: true });
  }, [at.x, at.y, title]);
  useEffect(() => {
    const out = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) close.current(); };
    const gone = () => close.current();
    window.addEventListener('mousedown', out, true);
    window.addEventListener('resize', gone);
    return () => { window.removeEventListener('mousedown', out, true); window.removeEventListener('resize', gone); };
  }, []);
  const run = (x: EditItem) => { if (x.off) return; close.current(); x.run(); };
  const onKeyDown = (e: KeyboardEvent) => {
    const list = all(), i = list.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: (i + 1) % list.length, ArrowUp: (i - 1 + list.length) % list.length, Home: 0, End: list.length - 1 }[e.key];
    if (to !== undefined) list[to]?.focus();
    else if (e.key === 'Enter' || e.key === ' ') run(items[i]);
    else if (e.key === 'Escape' || e.key === 'Tab') close.current();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return createPortal(
    <div ref={ref} className="menu" role="menu" aria-label={title} tabIndex={-1} style={{ left: pos.x, top: pos.y }} onKeyDown={onKeyDown} onContextMenu={(e) => e.preventDefault()}>
      <div className="mt">{title}</div>
      {items.map((x) => (
        // biome-ignore lint/a11y/useKeyWithClickEvents: the menu itself treats the keyboard
        <div key={x.label} role="menuitem" tabIndex={-1} className={x.off ? 'mi off' : 'mi'} aria-disabled={!!x.off || undefined} title={x.off} onClick={() => run(x)}><span>{x.label}</span></div>
      ))}
    </div>,
    document.body,
  );
}
