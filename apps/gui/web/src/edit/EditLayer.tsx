import { useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import type { Box, BoxStore } from '../center/useBridge';
import type { Rect } from './place';

export interface EditLayerProps {
  /** The page of the diagram: the layer covers it, and nothing more. */
  frame: RefObject<HTMLIFrameElement>;
  box: BoxStore;
  /** The node the card is of; null: no card here. */
  card: string | null;
  /** Presenting: all stays as it is, out of sight. */
  hidden: boolean;
  /** `at`: where the chosen node is now, if known. */
  bar(at: Box, stage: Rect): ReactNode;
  /** `at`: where its node is, or was last seen, or the middle. */
  cardAt(at: Rect, stage: Rect): ReactNode;
}

const NOWHERE: Rect = { x: 0, y: 0, w: 0, h: 0 };
const same = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/** Where the page of the diagram is in what holds the layer. Kept while there is no page: the card stays where it was. */
function useStage(frame: RefObject<HTMLIFrameElement>, layer: RefObject<HTMLDivElement>): Rect {
  const [stage, setStage] = useState(NOWHERE);
  const [el, setEl] = useState<HTMLIFrameElement | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the page may be another after any render
  useLayoutEffect(() => { if (frame.current !== el) setEl(frame.current); });
  useLayoutEffect(() => {
    const holder = layer.current?.parentElement;
    if (!el || !holder) return undefined;
    const measure = () => {
      const a = el.getBoundingClientRect(), b = holder.getBoundingClientRect();
      const next = { x: a.left - b.left, y: a.top - b.top, w: a.width, h: a.height };
      setStage((s) => (same(s, next) ? s : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    seen.observe(holder);
    return () => seen.disconnect();
  }, [el, layer]);
  return stage;
}

/** What edits the chosen node, over the diagram. It is outside of it, so a card survives another drawing, or none. */
export function EditLayer({ frame, box, card, hidden, bar, cardAt }: EditLayerProps) {
  const layer = useRef<HTMLDivElement>(null);
  const stage = useStage(frame, layer);
  const at = useSyncExternalStore(box.subscribe, box.get);
  const seen = useRef<Box | null>(null);
  if (at) seen.current = at;
  const last = seen.current?.id === card ? seen.current : null;
  return (
    <div ref={layer} className="edit-layer" hidden={hidden} style={{ left: stage.x, top: stage.y, width: stage.w, height: stage.h }}>
      {at && bar(at, stage)}
      {card !== null && cardAt(last ?? { x: stage.w / 2, y: stage.h / 3, w: 0, h: 0 }, stage)}
    </div>
  );
}
