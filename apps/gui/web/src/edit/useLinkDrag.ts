// Linking by pulling a line: from a point of the chosen node, from its button or from a row of the tree, to whoever is under the pointer.
// It writes nothing: letting go over someone opens the card, as choosing by a click does.
import { useEffect, useRef, useState, type Dispatch, type PointerEvent as ReactPointerEvent, type SetStateAction } from 'react';
import { send } from '../bridge';
import type { Picking, Selection } from '../center/useBridge';
import type { Step } from '../history';
import { lockText, type Lock } from '../plan/lock';
import { isNodeKey } from '../shortcuts';

/** Px: less than this is a click. */
export const THRESHOLD = 5;
/** What the diagram has to say who is where the line was let go. */
export const ANSWER_MS = 300;
/** How long it is said that there was nobody there. */
export const MISS_MS = 5000;
/** A long touch has no click of the browser: after this, it counts all the same. */
const CLICK_MS = 100;
const EDGE = 24;
const SCROLL = 10;
export const MISS = 'Solte sobre um elemento para ligar.';
const REDRAWN = 'O arrasto parou: a visão mudou.';

export interface Point { x: number; y: number }
/** In px of the window. */
export interface Dragged { from: string; x0: number; y0: number; x: number; y: number; over: string | null }
export interface LinkDrag {
  /** Null: nothing is dragged. It changes with each frame: whoever draws by it subscribes. */
  get(): Dragged | null;
  subscribe(fn: () => void): () => void;
  /** For onPointerDown of a point, of the button or of a row. `click`: what it does below the threshold; without it, the click of the browser. `origin`: where the line begins. */
  start(from: string, e: ReactPointerEvent, o?: { click?(): void; origin?: Point }): void;
  onOver(e: { n: number; id: string | null }): void;
  stop(why?: string): void;
}
export interface LinkDragProps {
  sel: Pick<Selection, 'frame' | 'pick'>;
  /** Another one, or another of the ones below, ends it. */
  step: Step | undefined; base: string | undefined; drawn: boolean; presenting: boolean;
  lock: Lock;
  can(from: string): boolean;
  /** Why this one cannot be the other end. */
  why(id: string, from: string): string | null;
  /** The ones of the diagram that cannot be. */
  not: Picking['not'];
  onDrop(from: string, to: string): void;
  say: Dispatch<SetStateAction<string | null>>;
}

interface Run extends Point {
  pointer: number; from: string; at: Point; origin: Point; click?: () => void;
  moved: boolean; dropped: boolean; inPage: boolean;
  /** The question whose answer counts; 0: none. */
  asked: number;
  over: string | null; row: Element | null; raf: number; timer?: ReturnType<typeof setTimeout>;
  off(): void;
}

/** By the keyboard, or by who reads the screen: it is no end of a press. */
const typed = (e: Event) => (e as MouseEvent).detail === 0;

/** Runs `fn` in the click the browser makes of this press, and in its place. Not before: with a finger that click is still to come, and if `fn` takes what was pressed away it goes to who was under it. */
function onClickOf(fn: () => void): void {
  const run = () => { off(); fn(); };
  const eat = (e: Event) => { if (typed(e)) return; e.preventDefault(); e.stopPropagation(); run(); };
  const timer = setTimeout(run, CLICK_MS);
  const off = () => { clearTimeout(timer); window.removeEventListener('click', eat, true); };
  window.addEventListener('click', eat, true);
}

/** The click the browser makes of the end of a drag chooses nothing. */
function swallow(released: boolean): void {
  const eat = (e: Event) => { if (typed(e)) return; e.preventDefault(); e.stopPropagation(); };
  const later = () => setTimeout(off, 0);
  const off = () => { for (const [k, fn] of [['click', eat], ['pointerup', later], ['pointercancel', later], ['pointerdown', off]] as const) window.removeEventListener(k, fn, true); };
  window.addEventListener('click', eat, true);
  if (released) { later(); return; }
  window.addEventListener('pointerup', later, true);
  window.addEventListener('pointercancel', later, true);
  window.addEventListener('pointerdown', off, true);
}

function linkDrag(now: { readonly current: LinkDragProps }): LinkDrag {
  let run: Run | null = null, at: Dragged | null = null, count = 0;
  const heard = new Set<() => void>();
  const tell = (next: Dragged | null) => { if (next === at) return; at = next; for (const fn of [...heard]) fn(); };
  const publish = (r: Run) => tell({ from: r.from, x0: r.origin.x, y0: r.origin.y, x: r.x, y: r.y, over: r.over });
  /** On the body: rows and buttons come and go while the line is pulled. */
  const capture = (r: Run) => { try { document.body.setPointerCapture(r.pointer); } catch { /* already gone: its end arrives by itself */ } };

  const outOfPage = (r: Run) => {
    r.asked = 0;
    if (r.inPage) send(now.current.sel.frame.current, { type: 'over', n: ++count, x: null, y: null });
    r.inPage = false;
  };
  const light = (r: Run, row: Element | null) => {
    if (r.row === row) return;
    r.row?.removeAttribute('data-over');
    row?.setAttribute('data-over', '');
    r.row = row;
  };
  const end = () => {
    const r = run;
    if (!r) return;
    run = null;
    r.off();
    cancelAnimationFrame(r.raf);
    clearTimeout(r.timer);
    if (r.moved) {
      light(r, null);
      outOfPage(r);
      now.current.sel.pick(null);
      document.documentElement.classList.remove('pulling');
    }
    try { document.body.releasePointerCapture(r.pointer); } catch { /* not held */ }
    tell(null);
  };
  const stop = (why?: string) => {
    if (!run) return;
    const { moved, dropped } = run;
    if (moved && !dropped) swallow(false);
    end();
    if (moved && why) now.current.say(why);
  };
  const settle = (id: string | null) => {
    const { from } = run!;
    end();
    const no = id !== null && now.current.why(id, from);
    if (id === null) { const { say } = now.current; say(MISS); setTimeout(() => say((n) => (n === MISS ? null : n)), MISS_MS); } else if (no) now.current.say(no); else now.current.onDrop(from, id);
  };

  /** Who is under the pointer: the tree tells at once; the diagram is asked, and this is undefined. */
  const look = (r: Run): string | null | undefined => {
    const { sel, drawn, why } = now.current;
    const el = document.elementFromPoint(r.x, r.y), page = sel.frame.current;
    if (el && el === page && drawn) {
      const box = page.getBoundingClientRect();
      light(r, null);
      if (!r.inPage) r.over = null;
      r.inPage = true;
      r.asked = ++count;
      send(page, { type: 'over', n: r.asked, x: r.x - box.left - page.clientLeft, y: r.y - box.top - page.clientTop });
      return undefined;
    }
    outOfPage(r);
    const row = el?.closest<HTMLElement>('[data-link-id]') ?? null, id = row?.dataset.linkId ?? null;
    const ok = id !== null && !why(id, r.from);
    light(r, ok ? row : null);
    r.over = ok ? id : null;
    // near the edges of the tree, it scrolls while the pointer stays there
    const tree = el?.closest('.at-tree');
    if (tree && !r.dropped) {
      const box = tree.getBoundingClientRect(), before = tree.scrollTop;
      tree.scrollTop += r.y < box.top + EDGE ? -SCROLL : r.y > box.bottom - EDGE ? SCROLL : 0;
      if (tree.scrollTop !== before) next(r);
    }
    return id;
  };
  const next = (r: Run) => { r.raf ||= requestAnimationFrame(() => { r.raf = 0; look(r); publish(r); }); };

  /** True: it is a drag already. */
  const moving = (r: Run, e: PointerEvent): boolean => {
    r.x = e.clientX; r.y = e.clientY;
    if (r.moved) return true;
    if (Math.hypot(r.x - r.at.x, r.y - r.at.y) < THRESHOLD) return false;
    r.moved = true;
    capture(r);
    document.documentElement.classList.add('pulling');
    if (now.current.drawn) now.current.sel.pick({ from: r.from, not: now.current.not });
    return true;
  };

  const listen = (): (() => void) => {
    const mine = (e: PointerEvent) => (run && e.pointerId === run.pointer && !run.dropped ? run : null);
    const on: { [K in keyof WindowEventMap]?: (e: WindowEventMap[K]) => void } = {
      pointermove: (e) => {
        const r = mine(e);
        if (!r) return;
        // let go where the window does not hear of it
        if (e.pointerType === 'mouse' && !(e.buttons & 1)) { stop(); return; }
        if (moving(r, e)) next(r);
      },
      pointerup: (e) => {
        const r = mine(e);
        if (!r) return;
        if (!moving(r, e)) {
          const { click } = r;
          end();
          if (click) onClickOf(click);
          return;
        }
        swallow(true);
        cancelAnimationFrame(r.raf);
        r.dropped = true;
        const id = look(r);
        if (id !== undefined) { settle(id); return; }
        publish(r);
        r.timer = setTimeout(() => settle(null), ANSWER_MS);
      },
      pointercancel: (e) => { if (mine(e)) stop(); },
      lostpointercapture: (e) => { if (e.target === document.body && mine(e)) stop(); },
      // a second finger
      pointerdown: () => stop(),
      blur: (e) => { if (e.target === e.currentTarget) stop(); },
      keydown: (e) => {
        if (!run?.moved || (e.key !== 'Escape' && !isNodeKey(e))) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.key === 'Escape') stop();
      },
    };
    const all = Object.entries(on) as [string, (e: Event) => void][];
    for (const [k, fn] of all) window.addEventListener(k, fn, true);
    return () => { for (const [k, fn] of all) window.removeEventListener(k, fn, true); };
  };

  return {
    get: () => at,
    subscribe: (fn) => { heard.add(fn); return () => { heard.delete(fn); }; },
    start: (from, e, { click, origin } = {}) => {
      if (e.button !== 0 || !e.isPrimary) return;
      stop();
      if (!now.current.can(from)) return;
      const p = { x: e.clientX, y: e.clientY };
      run = { ...p, pointer: e.pointerId, from, at: p, origin: origin ?? p, click, moved: false, dropped: false, inPage: false, asked: 0, over: null, row: null, raf: 0, off: listen() };
      // the page of the diagram is right beside: without it, a quick pull goes in there and is not heard of again
      if (click) capture(run);
    },
    onOver: ({ n, id }) => {
      if (!run || n !== run.asked) return;
      if (run.dropped) { settle(id); return; }
      if (run.over !== id) { run.over = id; publish(run); }
    },
    stop,
  };
}

export function useLinkDrag(p: LinkDragProps): LinkDrag {
  const now = useRef(p);
  now.current = p;
  const [drag] = useState(() => linkDrag(now));
  const { step, base, drawn, presenting, lock } = p;
  // biome-ignore lint/correctness/useExhaustiveDependencies: another of these is what ends it
  useEffect(() => drag.stop(REDRAWN), [drag, step, base, drawn, presenting]);
  useEffect(() => { if (lock) drag.stop(lockText(lock)); }, [drag, lock]);
  useEffect(() => () => drag.stop(), [drag]);
  return drag;
}
