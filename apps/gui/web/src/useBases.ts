import { useCallback, useEffect, useRef, useState } from 'react';
import { getBases, type BaseInfo } from './api';

/** How often it asks for the bases the server is still reading. */
const LOADING_POLL_MS = 1000;

/** The bases of the person, and the one that is open. */
export function useBases() {
  const [bases, setBases] = useState<BaseInfo[]>([]);
  /** The server answered with none: with login, the account may see nothing. */
  const [none, setNone] = useState(false);
  const [base, setBase] = useState<string | null>(null);
  /** The one that will open by itself: the picker shows it meanwhile. */
  const [opening, setOpening] = useState<string | null>(null);
  const [status, setStatus] = useState('Carregando…');
  // It always opens the same base, the first that did not fail: one still being read is waited for, not skipped. Only a
  // choice of the person ends the wait; the list goes on being updated while any is being read.
  const waiting = useRef(true);

  useEffect(() => {
    let dead = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async (again: boolean) => {
      let more = again; // a failure only ends the search when it is the first
      try {
        const all = await getBases();
        if (dead) return;
        setBases(all);
        setNone(all.length === 0);
        more = all.some((x) => x.loading);
        const first = all.find((x) => x.ok || x.loading);
        if (waiting.current) {
          setOpening(first?.id ?? null);
          setStatus(!first ? 'Nenhuma base disponível' : first.loading ? 'Carregando a base…' : 'Carregando…');
          if (first?.ok) { waiting.current = false; setBase(first.id); }
        }
      } catch (e) {
        if (!dead && waiting.current) setStatus(e instanceof Error ? e.message : String(e));
      }
      if (more && !dead) timer = setTimeout(() => { void look(true); }, LOADING_POLL_MS);
    };
    void look(false);
    return () => { dead = true; clearTimeout(timer); };
  }, []);

  const open = useCallback((id: string) => { waiting.current = false; setStatus('Carregando…'); setBase(id); }, []);
  return { bases, none, base, shown: base ?? opening, status, open, info: bases.find((x) => x.id === (base ?? opening)) };
}
