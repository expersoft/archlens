// What is chosen and what the diagram says: its clicks, its menu, and what it is told back.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Action, ViewData } from '../api';
import { send, type BridgeEvent } from '../bridge';
import type { Step } from '../history';
import type { Navigation } from '../nav/useNavigation';
import type { Source } from '../source';

/** `items` null: the actions are on their way (the menu is open already). */
export type Menu = { id: string; at: { x: number; y: number }; title: string; items: Action[] | null };

const drawsIt = (step: Step | undefined, id: string) => !!(step?.view.data as ViewData | null | undefined)?.nodes?.[id];

/** The chosen element. `step`: the view on screen, told by `now` on every render. */
export function useSelection() {
  const [selected, setSelected] = useState<string | null>(null);
  /** It came from the tree: only then its card shows over a map. */
  const [fromTree, setFromTree] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const now = useRef<{ selected: string | null; step?: Step }>({ selected });
  now.current.selected = selected;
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
  return { selected, fromTree, setFromTree, frame, now, echoes, tell, choose, select };
}
export type Selection = ReturnType<typeof useSelection>;

export function useBridge({ sel, nav, source, busy, leave }: { sel: Selection; nav: Navigation; source: Source | null; busy: boolean; leave(): boolean }) {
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

  const onEvent = (e: BridgeEvent) => {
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
  return { menu, closeMenu, onEvent };
}
