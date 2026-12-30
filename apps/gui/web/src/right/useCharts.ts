import { useEffect, useState } from 'react';
import type { Action, Notation, ViewSpec } from '../api';
import type { Source } from '../source';

/** The charts of the chosen element, in the notation on screen. When only the view changes, the ones before stay until the new come. */
export function useCharts(source: Source | null, id: string | null, current: ViewSpec | Notation | undefined): Action[] | null {
  const [got, setGot] = useState<{ base: string; showing: Source['showing']; id: string; actions: Action[] } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the stamp says when what the source answers changed
  useEffect(() => {
    if (!source || !id) { setGot(null); return undefined; }
    let dead = false;
    const { base, showing } = source;
    source.actions(id, current)
      .then((d) => { if (!dead) setGot({ base, showing, id, actions: d.actions }); })
      .catch(() => { if (!dead) setGot(null); }); // no charts: the rest of the card goes on
    return () => { dead = true; };
  }, [source?.stamp, id, current]);
  return got && got.base === source?.base && got.showing === source.showing && got.id === id ? got.actions : null;
}
