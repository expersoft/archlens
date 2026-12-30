import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createApplying, type Applying } from './apply';
import { createConversation, type Conversation } from './conversation';
import { createDraftSession, type DraftSession } from './session';
import type { Quota } from '../api';

interface Store<T> { get(): T; subscribe(fn: () => void): () => void }
const NOTHING: Store<null> = { get: () => null, subscribe: () => () => {} };

/** What a store holds now; draws again when it changes. Null without a store. */
export function useStore<T>(store: Store<T>): T;
export function useStore<T>(store: Store<T> | null | undefined): T | null;
export function useStore<T>(store: Store<T> | null | undefined): T | null {
  const { subscribe, get } = store ?? NOTHING;
  return useSyncExternalStore(subscribe, get as () => T | null);
}

/** The draft of a base with what works over it. */
export interface DraftOwner { session: DraftSession; conversation: Conversation; applying: Applying }

/** The draft of the base on screen, one for every part of it; null while there is no base or planning is off. `applied`: the base was written. */
export function useDraft(base: string | null, enabled: boolean, on: { applied(base: string): void; quota(q: Quota): void }): DraftOwner | null {
  const [owner, setOwner] = useState<DraftOwner | null>(null);
  const said = useRef(on);
  said.current = on;
  useEffect(() => {
    if (!base || !enabled) return undefined;
    const session = createDraftSession(base);
    const conversation = createConversation(session, { quota: (q) => said.current.quota(q) });
    setOwner({ session, conversation, applying: createApplying(session, conversation, { applied: () => said.current.applied(base) }) });
    return () => { session.close(); setOwner(null); };
  }, [base, enabled]);
  return owner?.session.base === base ? owner : null;
}
