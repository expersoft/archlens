import { useCallback, useEffect, useRef, useState } from 'react';
import { getBases, onStale, sessionBack, type BaseInfo } from './api';

/** How often it asks for the bases the server is still reading. */
const LOADING_POLL_MS = 1000;
/** And whether the one on screen, out of reach, is back. */
const LOST_POLL_MS = 10_000;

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

  const take = useCallback((all: BaseInfo[]) => {
    setBases(all);
    setNone(all.length === 0);
    if (!waiting.current) return;
    const first = all.find((x) => x.ok || x.loading) ?? all.find((x) => x.lost);
    setOpening(first?.id ?? null);
    setStatus(!first ? 'Nenhuma base disponível' : first.loading ? 'Carregando a base…' : first.ok ? 'Carregando…' : first.error ?? '');
    if (first?.ok) { waiting.current = false; setBase(first.id); }
  }, []);

  useEffect(() => {
    let dead = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async (again: boolean) => {
      let more = again; // a failure only ends the search when it is the first
      try {
        const all = await getBases();
        if (dead) return;
        take(all);
        more = all.some((x) => x.loading);
      } catch (e) {
        if (!dead && waiting.current) setStatus(e instanceof Error ? e.message : String(e));
      }
      if (more && !dead) timer = setTimeout(() => { void look(true); }, LOADING_POLL_MS);
    };
    void look(false);
    return () => { dead = true; clearTimeout(timer); };
  }, [take]);

  useEffect(() => onStale((id, since) => setBases((all) => {
    const known = all.find((x) => x.id === id);
    return !known || (known.lost ?? null) === since ? all : all.map((x) => (x === known ? { ...x, lost: since ?? undefined } : x));
  })), []);

  const shown = base ?? opening;
  const info = bases.find((x) => x.id === shown);
  const away = !!info?.lost;
  /** The one that was out of reach at the last look. */
  const gone = useRef<string | null>(null);
  useEffect(() => {
    if (!away) {
      const back = gone.current !== null && gone.current === shown;
      gone.current = null;
      if (back) sessionBack(); // what the outage refused is asked for again, as after a login
      return undefined;
    }
    gone.current = shown;
    let dead = false;
    const timer = setInterval(() => { getBases().then((all) => { if (!dead) take(all); }, () => { /* the next one tries again */ }); }, LOST_POLL_MS);
    return () => { dead = true; clearInterval(timer); };
  }, [away, shown, take]);

  const open = useCallback((id: string) => { waiting.current = false; setStatus('Carregando…'); setBase(id); }, []);
  /** `lost`: since when what is on screen is the last reading of a base out of reach. */
  return { bases, none, base, shown, status, open, info, lost: (info?.ok && info.lost) || null };
}
