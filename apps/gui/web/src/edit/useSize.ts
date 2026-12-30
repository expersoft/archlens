import { useLayoutEffect, useState, type RefObject } from 'react';
import type { Size } from './place';

/** The size of what `ref` holds, kept as it changes; {0, 0} before the first measure. `key`: another one is another element. */
export function useSize(ref: RefObject<HTMLElement>, key?: unknown): Size {
  const [size, setSize] = useState<Size>({ w: 0, h: 0 });
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` says when the element is another one
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => setSize((s) => (s.w === el.offsetWidth && s.h === el.offsetHeight ? s : { w: el.offsetWidth, h: el.offsetHeight }));
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, [ref, key]);
  return size;
}
