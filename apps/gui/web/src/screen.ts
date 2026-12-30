import { useEffect, useRef, useState } from 'react';
import { onSessionBack, type Catalog } from './api';
import type { Source } from './source';

/** What is on screen: always one source, with the catalog of it. */
export interface Screen {
  source: Source | null; catalog: Catalog | null;
  /** What it is waiting for; null: nothing. */
  wanted: Source | null;
  /** Why the source asked for did not come; what was on screen stays. */
  error: { stamp: string; text: string } | null;
}

type Shown = Pick<Screen, 'source' | 'catalog'>;
const NOTHING: Shown = { source: null, catalog: null };

/**
 * Moves the screen from one source to another at once: the catalog and the open view come first, and only then both change.
 * `redraw`: the open view over the new source; settles before the swap, and its failure does not stop it.
 */
export function useScreen(wanted: Source | null, redraw: (s: Source, signal: AbortSignal) => Promise<(() => void) | null>): Screen {
  const [state, setState] = useState<Shown>(NOTHING);
  const [error, setError] = useState<Screen['error']>(null);
  const [tries, setTries] = useState(0);
  const now = useRef({ wanted, redraw });
  now.current = { wanted, redraw };
  /** The last catalog of the base and of the draft: going from one to the other reads neither again. */
  const kept = useRef<Partial<Record<Source['showing'], { stamp: string; catalog: Catalog }>>>({});

  const shown = wanted && state.source?.base === wanted.base ? state : NOTHING;
  const stamp = wanted?.stamp ?? null, onScreen = shown.source?.stamp ?? null;
  useEffect(() => {
    const src = now.current.wanted;
    setError(null);
    if (!src || src.stamp === onScreen) return undefined;
    const ctl = new AbortController();
    const had = kept.current[src.showing];
    const drawn = Promise.resolve(now.current.redraw(src, ctl.signal)).catch(() => null);
    const read = had?.stamp === src.stamp ? Promise.resolve(had.catalog) : src.catalog();
    Promise.all([read, drawn]).then(([catalog, apply]) => {
      if (ctl.signal.aborted) return;
      kept.current[src.showing] = { stamp: src.stamp, catalog };
      setState({ source: src, catalog });
      apply?.();
    }, (e: unknown) => {
      if (ctl.signal.aborted) return;
      ctl.abort();
      setError({ stamp: src.stamp, text: e instanceof Error ? e.message : String(e) });
    });
    return () => ctl.abort();
  }, [stamp, onScreen, tries]);

  const failed = useRef(false);
  const mine = error && error.stamp === stamp ? error : null;
  failed.current = !!mine;
  useEffect(() => onSessionBack(() => { if (failed.current) setTries((n) => n + 1); }), []);

  return { ...shown, wanted: wanted && stamp !== onScreen && !mine ? wanted : null, error: mine };
}
