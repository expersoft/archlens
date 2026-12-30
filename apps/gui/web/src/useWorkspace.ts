// The base on screen with its draft: what is shown, how it moves from one version to the other, and how a draft ends.
import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { onSessionBack, type Quota, type ViewSpec } from './api';
import { CHANGE, isChange, onlyEmptyUnits, settled } from './changeView';
import { useChanges } from './draft/useChanges';
import { useDraft, useStore } from './draft/useStore';
import type { Step } from './history';
import { useNavigation, type NavigationProps } from './nav/useNavigation';
import { hasChanges } from './plan/draftStore';
import { useScreen } from './screen';
import { INITIAL_SHOWN, shownReducer, type Shown } from './shown';
import { draftSource, savedSource, type Source } from './source';

/** A view to open once the screen shows what it is about, unless the person went elsewhere since `moved`. */
export interface Waiting { spec: ViewSpec; label: string; kind: Step['kind']; moved: number; onlyDraft?: boolean }

export interface WorkspaceProps extends Pick<NavigationProps, 'selected' | 'select' | 'leave'> {
  base: string | null;
  canPlan: boolean;
  quota(q: Quota): void;
}

export function useWorkspace({ base, canPlan, selected, select, leave, quota }: WorkspaceProps) {
  /** Grows when the base on screen is written. */
  const [baseRev, setBaseRev] = useState(0);
  const baseNow = useRef(base);
  baseNow.current = base;
  const applied = useRef(false);
  const owner = useDraft(base, canPlan, {
    applied: (b) => { if (b === baseNow.current) { applied.current = true; setBaseRev((n) => n + 1); } }, quota,
  });
  const session = owner?.session ?? null;
  const drafted = useStore(session);
  const draft = drafted?.draft ?? null, rev = drafted?.rev ?? 0, changes = hasChanges(draft);
  useEffect(() => { void session?.open(); }, [session]);

  const [pick, dispatch] = useReducer(shownReducer, INITIAL_SHOWN);
  // while drawing, so that no version that is not wanted is ever asked for
  if (session ? pick.rev !== rev : pick.rev !== 0) dispatch(session ? { type: 'draft', rev, changes } : { type: 'base' });

  const saved = useMemo(() => (base ? savedSource(base, baseRev) : null), [base, baseRev]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `rev` says when what the draft changes in the base is other
  const drafting = useMemo(() => (base && draft && changes ? draftSource(base, draft, baseRev, rev) : null), [base, changes, baseRev, rev]);
  /** Why the draft cannot be shown: the screen stays on the saved base until it changes or is asked for again. */
  const [refused, setRefused] = useState<{ stamp: string; text: string } | null>(null);
  // what the lost session refused is asked for again
  useEffect(() => onSessionBack(() => setRefused(null)), []);
  const blocked = refused && refused.stamp === drafting?.stamp ? refused.text : null;
  const wanted = pick.shown !== 'saved' && drafting && blocked === null ? drafting : saved;

  /** Set from the end of a draft until the screen left it. */
  const ending = useRef(false);
  const waiting = useRef<Waiting | null>(null);
  const [, poke] = useState(0);
  const before = useRef<{ session: unknown; changes: boolean } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the draft gaining or losing its changes counts
  useEffect(() => { // before the one of useScreen, which starts the way out
    const was = before.current;
    before.current = { session, changes };
    if (!session || was?.session !== session || was.changes === changes) return;
    ending.current = !changes;
    if (changes) applied.current = false;
    if (changes && nav.hist.home) waiting.current ??= { spec: CHANGE, label: CHANGE.title, kind: 'Mudança', moved: nav.moved(), onlyDraft: true };
  }, [session, changes]);

  const redraw = useRef<Parameters<typeof useScreen>[1]>(async () => null);
  const screen = useScreen(wanted, (s, signal) => redraw.current(s, signal));
  const { source, catalog } = screen;
  const nav = useNavigation({ source, catalog, selected, select, leave });
  const onDraft = source?.showing === 'draft';
  const read = useChanges({ session, rev, changes, baseRev, step: nav.step, stamp: onDraft ? source.stamp : null });

  /** What the draft was at last, for its change view: the one drawn may be of an earlier moment. */
  const last = useRef<{ stamp: string; touched: string[] | null } | null>(null);
  if (drafting) {
    const touched = read.list && [...new Set(read.list.flatMap((c) => (c.kind === 'relationship' ? c.ends ?? [] : [c.id])))];
    last.current = { stamp: drafting.stamp, touched };
  }
  const finish = async (to: Source, signal: AbortSignal) => {
    const wrote = applied.current;
    const now = wrote ? new Set((await to.catalog()).elements.map((e) => e.id)) : null;
    const put = await nav.ended(to, signal, (change) => {
      if (!now) return null;
      const { spec } = change.view as { spec: ViewSpec & { focus?: string[]; include?: string[] } };
      const { stamp, touched } = last.current ?? {};
      const whole = change.stamp === stamp || !touched ? spec : { ...spec, ...(spec.focus ? { focus: touched } : {}), ...(spec.include ? { include: touched } : {}) };
      return settled(whole, (id) => now.has(id));
    });
    return () => { ending.current = false; applied.current = false; put(); };
  };
  redraw.current = (to, signal) => (ending.current && to.showing === 'base' ? finish(to, signal) : nav.redraw(to, signal));

  const settledHere = !screen.wanted && !screen.error && !!source;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a draft that ends with the saved base on screen moves nothing: its views go all the same
  useEffect(() => {
    if (!ending.current || !settledHere || onDraft) return undefined;
    const ctl = new AbortController();
    finish(source, ctl.signal).then((put) => { if (!ctl.signal.aborted) put(); }, () => { /* the next reading of the base tries again */ });
    return () => ctl.abort();
  }, [changes, settledHere, source]);

  const failed = screen.error;
  useEffect(() => { if (failed && failed.stamp === drafting?.stamp) setRefused(failed); }, [failed, drafting]);

  const waiters = useRef<{ ok(): void; no(e: Error): void }[]>([]);
  useEffect(() => {
    const all = waiters.current;
    if (!all.length) return;
    if (onDraft && !screen.wanted) { waiters.current = []; for (const w of all) w.ok(); }
    else if (blocked !== null || !changes || pick.shown === 'saved') { waiters.current = []; for (const w of all) w.no(new Error(blocked ?? '')); }
  }, [onDraft, screen.wanted, blocked, changes, pick.shown]);
  /** The screen goes to the draft; resolves when it is there. Without changes there is nowhere to go. */
  const toDraft = () => {
    if (!changes || (onDraft && !screen.wanted)) return Promise.resolve();
    setRefused(null);
    dispatch({ type: 'edit' });
    return new Promise<void>((ok, no) => { waiters.current.push({ ok, no }); });
  };

  useEffect(() => {
    const w = waiting.current;
    if (!w || !settledHere) return;
    if (w.onlyDraft && onDraft && nav.moved() === w.moved && catalog && onlyEmptyUnits(catalog)) return;
    waiting.current = null;
    if (nav.moved() === w.moved && (!w.onlyDraft || onDraft)) nav.openSpec(w.spec, w.label, { kind: w.kind });
  });

  const showing: Shown = onDraft ? (pick.shown === 'side' ? 'side' : 'draft') : 'saved';
  return {
    owner, session, drafted, changes, source, catalog, nav, read, toDraft, blocked: pick.shown === 'saved' ? null : blocked, showing,
    /** Moving to the other version; what is on screen stays meanwhile. */
    moving: !!source && !!screen.wanted,
    /** Why the base itself could not be read. */
    error: failed && failed.stamp === saved?.stamp ? failed.text : null,
    show: (s: Shown) => { if (s !== 'saved') setRefused(null); dispatch({ type: 'pick', shown: s }); },
    /** Opens it when the screen is still, unless the person moved since. */
    openLater: (w: Waiting) => { waiting.current = w; poke((n) => n + 1); },
    /** Another base: nothing of this one goes on. */
    reset: () => { waiting.current = null; ending.current = false; applied.current = false; setRefused(null); nav.reset(); },
    isChange: !!nav.step && isChange(nav.step.asked),
  };
}
export type Workspace = ReturnType<typeof useWorkspace>;
