// The edition by the tree: its queue of creations, and what the screen does as they arrive.
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import type { Palette } from '../api';
import type { EditItem } from '../ContextMenu';
import type { DraftSession } from '../draft/session';
import { loadPalette } from './palette';
import { createQueue, type CreateQueue } from './queue';
import type { TreeEdit } from './useRowCreate';

export interface TreeEditProps {
  session: DraftSession | null;
  toDraft(): Promise<void>;
  /** The chat holds the draft. */
  waiting: boolean;
  say(text: string): void;
  /** Another catalog is on screen: a palette that failed is asked for again. */
  catalog: unknown;
  onMade(id: string): void;
  menu(id: string): EditItem[];
  onPull(id: string, e: PointerEvent): void;
}

export function useTreeEdit(p: TreeEditProps): { edit: TreeEdit | undefined; mayGo(): boolean } {
  const { session, catalog, waiting } = p, base = session?.base;
  const now = useRef(p);
  now.current = p;
  /** Written in the tree and not asked for: it goes with the base. */
  const writing = useRef('');
  const [queue, setQueue] = useState<{ of: DraftSession; q: CreateQueue } | null>(null);
  useEffect(() => {
    if (!session) return undefined;
    const q = createQueue(session);
    setQueue({ of: session, q });
    return () => { q.close(); setQueue(null); writing.current = ''; };
  }, [session]);

  const [palette, setPalette] = useState<Palette | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each catalog is another try
  useEffect(() => {
    if (!base || palette) return undefined;
    let dead = false;
    // without it the tree only shows, which is no reason for a warning
    Promise.resolve().then(() => loadPalette(base)).then((got) => { if (!dead && got) setPalette(got); }, () => {});
    return () => { dead = true; };
  }, [base, palette, catalog]);

  const mine = queue && queue.of === session ? queue.q : null;
  const doings = useMemo(() => ({
    onBegin: () => { now.current.toDraft().catch((e: unknown) => { const text = e instanceof Error ? e.message : String(e); if (text) now.current.say(text); }); },
    onMade: (id: string) => now.current.onMade(id),
    menu: (id: string) => now.current.menu(id),
    onPull: (id: string, e: PointerEvent) => now.current.onPull(id, e),
    onText: (text: string) => { writing.current = text.trim(); },
  }), []);
  return {
    edit: mine && palette ? { palette, queue: mine, waiting, ...doings } : undefined,
    /** Before the base is left: the names on their way, those that failed and the one being written do not get in after it. */
    mayGo: () => {
      const at = mine?.get();
      const n = (at?.waiting ?? []).reduce((k, w) => k + w.names.length, 0) + (at?.error?.names.length ?? 0) + (writing.current ? 1 : 0);
      return !n || window.confirm(`${n === 1 ? '1 nome ainda não entrou' : `${n} nomes ainda não entraram`} no rascunho. Sair mesmo assim?`);
    },
  };
}
