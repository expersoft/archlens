// Only inside the GUI: while it asks for the other end of a relationship, a click or Enter on a node, or on the name of a frame, tells which.
import { FRAME_LABEL, frameIn, frameOf, postBox } from './box.ts';
import { post } from './bridge.ts';
import { clearPreview, hideCard, unpin } from './card.ts';
import { $$, around, nodeIn } from './dom.ts';
import { stop } from './play.ts';
import { state, svg } from './state.ts';

export function setPick(from: string | null, not: string[], at?: string): void {
  const s = svg();
  $$('.no-pick', s).forEach(e => e.classList.remove('no-pick'));
  s.classList.toggle('picking', from !== null);
  if (from === null) state.picking = null;
  else {
    if (!state.picking) { stop(); clearPreview(); unpin(); hideCard(); }
    state.picking = { not: new Set([from, ...not]), at };
    for (const id of state.picking.not) (nodeIn(s, id) ?? frameIn(s, id))?.classList.add('no-pick');
  }
  postBox();
}

/** True: the event was of the choice, and means nothing else. */
export function pickAt(e: Event): boolean {
  if (!state.picking) return false;
  const t = around(e, `.node, ${FRAME_LABEL}`), id = t && (t.dataset.node ?? frameOf(t));
  if (id && !state.picking.not.has(id)) post({ type: 'picked', id });
  return true;
}
