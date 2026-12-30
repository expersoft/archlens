// What the draft on screen changes, and what of it the open view leaves out.
import { useCallback, useEffect, useRef, useState } from 'react';
import { onSessionBack, planPreview, type PlanPreviewResult, type PreviewChange, type ViewData, type ViewSpec } from '../api';
import { isChange, leftOut } from '../changeView';
import type { Step } from '../history';
import { hasChanges } from '../plan/draftStore';
import type { DraftSession } from './session';

type Read = { key: string; result?: PlanPreviewResult; error?: string };
/** `at`: the view that was open when the change came; the notice is about it only. */
type Fresh = { before: PreviewChange[]; now: PreviewChange[]; at: ViewSpec | undefined };

export function useChanges({ session, rev, changes, baseRev, step, stamp }: {
  session: DraftSession | null; rev: number; changes: boolean; baseRev: number;
  step: Step | undefined;
  /** Of the draft, when it is what the screen shows. */
  stamp: string | null;
}) {
  const [read, setRead] = useState<Read | null>(null);
  const [tries, setTries] = useState(0);
  const [fresh, setFresh] = useState<Fresh | null>(null);
  /** The changes last heard of; null: whatever comes first was already there. */
  const seen = useRef<{ session: DraftSession; list: PreviewChange[] | null } | null>(null);
  const asked = step?.asked;
  const at = useRef(asked);
  at.current = asked;

  const key = session && changes ? `${session.base}\u0000${rev}\u0000${baseRev}` : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key says when what the draft changes may be other
  useEffect(() => {
    if (!session) return undefined;
    if (seen.current?.session !== session) seen.current = { session, list: changes ? null : [] };
    setFresh(null);
    if (!key) { seen.current.list = []; setRead(null); return undefined; }
    const { draft } = session.get();
    if (!draft || !hasChanges(draft)) return undefined;
    const ctl = new AbortController();
    planPreview(session.base, draft, [], undefined, ctl.signal).then((result) => {
      if (ctl.signal.aborted) return;
      const before = seen.current?.list ?? result.changes;
      seen.current = { session, list: result.changes };
      setFresh({ before, now: result.changes, at: at.current });
      setRead({ key, result });
      session.conflicts(result.screenConflicts ?? []);
    }, (e: unknown) => { if (!ctl.signal.aborted) setRead({ key, error: e instanceof Error ? e.message : String(e) }); });
    return () => ctl.abort();
  }, [session, key, tries]);

  const mine = key && read?.key === key ? read : null;
  const failed = useRef(false);
  failed.current = !!mine?.error;
  // the login came back: the draft is planned again before what it refused is asked again
  useEffect(() => onSessionBack(() => { if (failed.current) void session?.reopen().finally(() => setTries((n) => n + 1)); }), [session]);

  const view = step?.view;
  const out = fresh && view?.data && !view.summary && stamp !== null && step?.stamp === stamp && fresh.at === step.asked && !isChange(step.asked)
    ? leftOut(fresh.before, fresh.now, view.data as unknown as ViewData).length : 0;
  return {
    result: mine?.result ?? null,
    error: mine?.error ?? null,
    /** The last ones known, also while the next are read. */
    list: changes ? read?.result?.changes ?? null : null,
    leftOut: out,
    dismiss: useCallback(() => setFresh(null), []),
  };
}
