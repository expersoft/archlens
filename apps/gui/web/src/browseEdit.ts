import { useEffect, useState } from 'react';
import { planElement, type Draft, type PlanElement } from './api';
import { useStore } from './draft/useStore';
import type { DraftSession } from './draft/session';

/** The draft is only in memory (too big to store): Navegar does not edit it. */
export const UNSAVED = 'O rascunho atual é grande demais para salvar; continue no Planejar';

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface BrowseNode {
  /** The node as the saved draft leaves it; null without a saved draft (Navegar shows the base's card). */
  el: PlanElement | null;
  /** The node as the server answered (the base's when there is no draft): the raw doc the editor starts from. */
  node: PlanElement | null;
  error: string | null;
  loading: boolean;
}

/**
 * The selected node of Navegar as the draft leaves it. Read again when what the draft changes, or who is writing it,
 * changes, and when `session` comes back (Navegar on screen again); null: nothing is asked.
 */
export function useBrowseNode(session: DraftSession | null, id: string | null): BrowseNode {
  const now = useStore(session);
  const base = session?.base;
  const key = session && now && id ? `${base}\u0000${id}\u0000${now.rev}|${String(now.lock)}` : null;
  const [st, setSt] = useState<{ key: string; node: PlanElement | null; fromDraft: boolean; error: string | null } | null>(null);
  useEffect(() => {
    if (!key || !session || !id) return undefined;
    session.sync(); // another tab may have changed it since
    const { draft }: { draft: Draft | null } = session.get();
    let stale = false;
    planElement(session.base, draft, id).then(
      (node) => { if (!stale) setSt({ key, node, fromDraft: !!draft, error: null }); },
      (e: unknown) => { if (!stale) setSt({ key, node: null, fromDraft: !!draft, error: errMsg(e) }); },
    );
    return () => { stale = true; };
  }, [key, session, id]);
  const cur = key && st?.key === key ? st : null;
  if (!key) return { el: null, node: null, error: null, loading: false };
  // A new key keeps what was shown until the new answer comes (same node): no flicker back to the base card.
  const shown = cur ?? (st && st.key.startsWith(`${base}\u0000${id}\u0000`) ? st : null);
  return {
    el: shown?.fromDraft ? shown.node : null,
    node: shown?.node ?? null,
    error: shown?.error ?? null,
    loading: !cur,
  };
}
