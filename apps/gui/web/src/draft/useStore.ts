import { useSyncExternalStore } from 'react';

/** What a store holds now; draws again when it changes. */
export function useStore<T>(store: { get(): T; subscribe(fn: () => void): () => void }): T {
  return useSyncExternalStore(store.subscribe, store.get);
}
