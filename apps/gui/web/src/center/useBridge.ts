// What is chosen and what the diagram says: its clicks, its menu, and what it is told back.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Action, ViewData } from '../api';
import { send, type BridgeEvent } from '../bridge';
import type { Step } from '../history';
import type { Navigation } from '../nav/useNavigation';
import { isNodeKey } from '../shortcuts';
import type { Source } from '../source';

/** `items` null: the actions are on their way (the menu is open already). */
export type Menu = { id: string; at: { x: number; y: number }; title: string; items: Action[] | null };

/** Where the chosen node, or frame, is on the page of the diagram. */
export interface Box { id: string; x: number; y: number; w: number; h: number; visible: boolean }

/** A node of the view, a frame of it or a system drawn around others. */
export const drawsIt = (step: Step | undefined, id: string) => {
  const data = step?.view.data as ViewData | null | undefined;
  return !!(data?.nodes?.[id] || data?.frames?.[id] || data?.boundaries?.includes(id));
};

/** It moves with each frame of a zoom: whoever draws by it subscribes, and the rest of the screen stays still. */
function boxStore(chosen: () => string | null) {
  let box: Box | null = null;
  const heard = new Set<() => void>();
  return {
    get: () => (box && box.id === chosen() ? box : null),
    set(b: Box | null) { if (b === box) return; box = b; for (const fn of [...heard]) fn(); },
    subscribe: (fn: () => void) => { heard.add(fn); return () => { heard.delete(fn); }; },
  };
}
export type BoxStore = Pick<ReturnType<typeof boxStore>, 'get' | 'subscribe'>;

export interface Picking { from: string; not: string[]; at?: string }

/** The chosen element. `step`: the view on screen, told by `now` on every render. */
export function useSelection() {
  const [selected, setSelected] = useState<string | null>(null);
  /** It came from the tree: only then its card shows over a map. */
  const [fromTree, setFromTree] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const now = useRef<{ selected: string | null; step?: Step }>({ selected });
  now.current.selected = selected;
  /** The other end of a relationship is being chosen in the diagram; `at`: the box told is of this one. */
  const picking = useRef<Picking | null>(null);
  const box = useMemo(() => boxStore(() => picking.current?.at ?? now.current.selected), []);
  const pick = useCallback((next: Picking | null) => {
    if (!next && !picking.current) return;
    picking.current = next;
    if (!now.current.step?.view.summary) send(frame.current, { type: 'pick', from: null, not: [], ...next });
  }, []);
  const marked = useRef<string[]>([]);
  /** Paints these as on their way out; another page of the diagram is told again. */
  const mark = useCallback((ids: string[]) => {
    if (!ids.length && !marked.current.length) return;
    marked.current = ids;
    if (!now.current.step?.view.summary) send(frame.current, { type: 'mark', ids });
  }, []);
  // The selects told to the page whose answer did not come yet: it answers each with the same one (or null, when it does
  // not draw the node). That answer is not the person choosing, not even when it comes after another choice.
  const echoes = useRef<(string | null)[]>([]);
  const tell = useCallback((id: string | null, focus?: boolean) => {
    if (!frame.current) return;
    echoes.current.push(id);
    send(frame.current, { type: 'select', id, ...(focus ? { focus: true } : {}) });
  }, []);
  const choose = useCallback((id: string | null, tree = false) => { setSelected(id); setFromTree(tree); }, []);
  /** Chooses it and highlights it in the view, or takes the highlight away. */
  const select = useCallback((id: string | null, focus?: boolean, tree = false) => {
    const { selected: prev, step } = now.current;
    // on a map the boxes are units that a click opens: there is no highlight to change
    if (!step?.view.summary) {
      if (id !== null && drawsIt(step, id)) tell(id, focus);
      else if (prev !== null && prev !== id && drawsIt(step, prev)) tell(null);
    }
    choose(id, tree);
  }, [tell, choose]);
  return { selected, fromTree, setFromTree, frame, now, echoes, tell, choose, select, box, mark, marked, pick, picking };
}
export type Selection = ReturnType<typeof useSelection>;

export function useBridge({ sel, nav, source, busy, leave, onKey, onPicked, onOver, onLine }: { sel: Selection; nav: Navigation; source: Source | null; busy: boolean; leave(): boolean; onKey(key: string): void; onPicked(id: string): void; onOver(e: { n: number; id: string | null }): void; onLine(line: { id: string; x: number; y: number } | null): void }) {
  const [menu, setMenu] = useState<Menu | null>(null);
  const menuTicket = useRef(0);
  const closeMenu = useCallback(() => { menuTicket.current++; setMenu(null); }, []);
  // the focus going into the diagram (a click, a scroll) closes the menu
  useEffect(() => {
    window.addEventListener('blur', closeMenu);
    return () => window.removeEventListener('blur', closeMenu);
  }, [closeMenu]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: what the menu offers is of the version on screen
  useEffect(() => closeMenu(), [source?.stamp, closeMenu]);
  // once per page: another view shown sends the matrix again on its `ready`
  const matrixSent = useRef<Step | null>(null);
  const { step } = nav;
  // biome-ignore lint/correctness/useExhaustiveDependencies: another step is what starts it again
  useEffect(() => { matrixSent.current = null; }, [step]);

  /** The matrix is over the diagram. */
  const [matrix, setMatrix] = useState(false);
  // another page (or none) is on its way: what the one before still says is of no use
  const html = step?.view.html, ready = useRef(false), { box } = sel;
  // biome-ignore lint/correctness/useExhaustiveDependencies: another drawing is what starts it again
  useLayoutEffect(() => { ready.current = false; box.set(null); setMatrix(false); }, [html, box]);

  const onEvent = (e: BridgeEvent) => {
    if (e.type === 'state') { setMatrix(e.matrix); return; }
    if (e.type === 'key') { if (isNodeKey(e)) onKey(e.key); return; }
    if (e.type === 'picked') { onPicked(e.id); return; }
    if (e.type === 'over') { onOver(e); return; }
    if (e.type === 'line') { if (ready.current && !(busy && e.id !== null)) onLine(e.id === null ? null : { id: e.id, x: e.x, y: e.y }); return; }
    if (e.type === 'box') { if (ready.current) box.set(e.id === null ? null : { id: e.id, x: e.x, y: e.y, w: e.w, h: e.h, visible: e.visible }); return; }
    const { frame, tell, echoes, selected: prev } = sel;
    if (busy && (e.type === 'context' || e.type === 'expand')) return;
    if (e.type === 'select') {
      closeMenu();
      // null answers the oldest select, whatever its id: the page (sometimes still the one before) does not draw the node
      const echo = e.id === null ? 0 : echoes.current.indexOf(e.id);
      if (echo >= 0 && echoes.current.length > 0) { echoes.current.splice(0, echo + 1); return; }
      if (e.id === prev) return;
      const drawn = prev !== null && drawsIt(step, prev);
      // while waiting, a click changes nothing, nor when the person stays in an edit: the highlight goes back
      if (busy || !leave()) { if (e.id !== null || drawn) tell(drawn ? prev : null); return; }
      sel.choose(e.id);
    } else if (e.type === 'ready') {
      echoes.current = []; // another page: the one before answers no more
      ready.current = true;
      setMatrix(false);
      box.set(null);
      if (sel.marked.current.length && !step?.view.summary) sel.mark(sel.marked.current);
      if (sel.picking.current) sel.pick(sel.picking.current);
      if (prev && !step?.view.summary && drawsIt(step, prev)) tell(prev);
      if (step?.matrix && matrixSent.current !== step) {
        matrixSent.current = step;
        send(frame.current, { type: 'act', act: 'matrix' });
      }
    } else if (e.type === 'context' && source) {
      const mine = ++menuTicket.current;
      nav.say(null);
      const rect = frame.current?.getBoundingClientRect();
      const open = { id: e.id, at: { x: (rect?.left ?? 0) + e.x, y: (rect?.top ?? 0) + e.y }, title: nav.nameOf(e.id) };
      setMenu({ ...open, items: null });
      source.actions(e.id, step?.view.spec).then((d) => { if (mine === menuTicket.current) setMenu({ ...open, items: d.actions }); }).catch((err: unknown) => {
        if (mine !== menuTicket.current) return;
        setMenu(null);
        nav.say(err instanceof Error ? err.message : String(err));
      });
    } else if (e.type === 'expand' && source) {
      closeMenu();
      nav.expand(e.id);
    }
  };
  return { menu, closeMenu, onEvent, matrix };
}
