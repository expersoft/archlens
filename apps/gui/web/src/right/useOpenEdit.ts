import { useCallback, useMemo, useRef, useState } from 'react';
import type { DraftSession } from '../draft/session';

const DISCARD_EDIT = 'Descartar a edição não confirmada?';

/** The editor open in Details: whether it holds a text not confirmed, and closing it. */
export function useOpenEdit() {
  const dirty = useRef(false);
  /** Another one opens Details again, without what was being edited. */
  const [epoch, setEpoch] = useState(0);
  /** The text not confirmed may be given up: the person says so, or there is none. */
  const agreed = useCallback(() => !dirty.current || window.confirm(DISCARD_EDIT), []);
  const close = useCallback(() => { dirty.current = false; setEpoch((n) => n + 1); }, []);
  /** The draft leaving, or another file taking its place, closes the editor: it shows what the draft had. */
  const over = useCallback((session: DraftSession): Pick<DraftSession, 'discard' | 'upload'> => ({
    discard: () => { if (agreed()) { close(); session.discard(); } },
    upload: async (text, confirmReplace) => {
      if (!agreed()) return { ok: false, error: '' };
      const r = await session.upload(text, confirmReplace);
      if (r.ok) close();
      return r;
    },
  }), [agreed, close]);
  return useMemo(() => ({ dirty, epoch, agreed, close, over }), [epoch, agreed, close, over]);
}
