// What the whole screen shows: the saved base, the base with the changes of the draft, or one beside the other.
export type Shown = 'saved' | 'draft' | 'side';
export type ShownEvent =
  /** `rev`: the draft's; `changes`: it changes something. */
  | { type: 'draft'; rev: number; changes: boolean }
  | { type: 'pick'; shown: Shown }
  /** An edit is about to start: it always starts from the draft. */
  | { type: 'edit' }
  | { type: 'base' };
export interface ShownState { shown: Shown; rev: number; changes: boolean }

export const INITIAL_SHOWN: ShownState = { shown: 'saved', rev: 0, changes: false };

/** Every new change shows itself; between two of them what the person picked stays. */
export function shownReducer(s: ShownState, e: ShownEvent): ShownState {
  switch (e.type) {
    case 'draft':
      if (e.rev === s.rev) return s;
      return { rev: e.rev, changes: e.changes, shown: !e.changes ? 'saved' : s.shown === 'side' ? 'side' : 'draft' };
    case 'pick': return { ...s, shown: s.changes ? e.shown : 'saved' };
    case 'edit': return s.changes && s.shown === 'saved' ? { ...s, shown: 'draft' } : s;
    case 'base': return INITIAL_SHOWN;
  }
}
