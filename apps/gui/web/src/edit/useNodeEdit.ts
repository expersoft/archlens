// The one place that edits a node: which card is open, what it asks the draft for, and what a refusal leaves on it.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { planElement, planImpact, type EditStatus, type Held, type Impact, type OtherElement, type ScreenEdit } from '../api';
import type { Done, DraftSession } from '../draft/session';
import { useStore } from '../draft/useStore';
import type { Lock } from '../plan/lock';
import type { CardKind } from './NodeBar';

export type CreateOp = Extract<ScreenEdit, { op: 'create' }>;
export interface OpenCard {
  kind: CardKind;
  /** Empty: a creation with no node to begin from. */
  id: string;
  /** What the card began from, as the draft leaves it. */
  start: { name: string; description: string; status: EditStatus; type: string };
  /** What `remove` confirms. */
  action: 'remove' | 'retired';
  /** The draft creates it: there is nothing in the base to retire. */
  fresh: boolean;
}
export interface NodeEdit {
  /** Null while nothing is open. */
  card: OpenCard | null;
  busy: boolean; error: string | null; held: Held[]; also: OtherElement[];
  /** What the removal takes along; null until known. */
  impact: Impact | null;
  /** What the open removal would take away, to paint. */
  gone: string[];
  open(kind: CardKind, id: string): Promise<void>;
  /** A creation with no node to begin from. */
  begin(): Promise<void>;
  close(): void;
  rename(name: string, description: string, distinct?: boolean): Promise<void>;
  status(s: EditStatus): Promise<void>;
  /** Confirms what the card shows: to remove or to retire. */
  remove(): Promise<void>;
  /** From the card of removal to the one of retiring. */
  retireInstead(): Promise<void>;
  /** The card stays: it says what was left out, or goes on to the next. */
  create(op: CreateOp): Promise<string[]>;
  /** Those with the same name and another type, of the last creation. */
  others(): OtherElement[];
  undo(id: string, field?: string): Promise<void>;
  /** The names left out are of no use any more. */
  forget(): void;
}
export interface NodeEditProps {
  session: DraftSession | null;
  toDraft(): Promise<void>;
  lock: Lock;
  /** There is, or not, a text not confirmed. */
  onDirty(d: boolean): void;
  /** What went wrong with no card to say it on. */
  say(text: string): void;
  isNew(id: string): boolean;
}

export const STALE = 'O rascunho mudou depois deste cálculo. Confira de novo o que some.';
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const NONE: { held: Held[]; also: OtherElement[] } = { held: [], also: [] };
const NO_ONE: string[] = [];

export function useNodeEdit({ session, toDraft, lock, onDirty, say, isNew }: NodeEditProps): NodeEdit {
  const [card, setCard] = useState<OpenCard | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [names, setNames] = useState(NONE);
  const [read, setRead] = useState<{ rev: number; impact: Impact } | null>(null);
  const rev = useStore(session)?.rev ?? 0, base = session?.base;
  /** Read when used: the host makes others on every render. */
  const now = useRef({ session, toDraft, lock, onDirty, say, isNew, card, read });
  now.current = { session, toDraft, lock, onDirty, say, isNew, card, read };
  const last = useRef<OtherElement[]>([]);
  /** Another card, or none: what was asked before answers no more. */
  const ticket = useRef(0);

  const reset = useCallback((next: OpenCard | null) => {
    ticket.current++;
    now.current.card = next;
    setCard(next); setBusy(false); setError(null); setNames(NONE); setRead(null);
    now.current.onDirty(false);
  }, []);
  const close = useCallback(() => reset(null), [reset]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another base is what closes it
  useEffect(() => close, [base, close]);

  // what the removal takes along, read again whenever the draft changes; not for what the card itself is writing
  const removing = card?.kind === 'remove' ? card : null;
  useEffect(() => {
    const { session: s } = now.current;
    if (!removing || !s || busy) return undefined;
    let stale = false;
    setRead(null);
    planImpact(s.base, s.get().draft, removing.id, removing.action).then(
      (impact) => { if (!stale) setRead({ rev, impact }); },
      (e: unknown) => { if (!stale) setError(errMsg(e)); },
    );
    return () => { stale = true; };
  }, [removing, rev, busy]);

  const doings = useMemo(() => {
    /** Asks the draft for it. Null: the card it was for is gone, or it was refused, which the card says. */
    const edit = async (op: ScreenEdit): Promise<Extract<Done, { ok: true }> | null> => {
      const { session: s } = now.current;
      if (!s) return null;
      const mine = ticket.current;
      setBusy(true); setError(null); setNames(NONE);
      const r = await s.edit(op);
      if (mine !== ticket.current) return null;
      setBusy(false);
      if (r.ok) return r;
      setError(r.error);
      return null;
    };
    const editAndClose = async (op: ScreenEdit) => {
      const r = await edit(op);
      if (!r) return;
      if (r.held?.length) setNames({ held: r.held, also: [] }); else reset(null);
    };
    const confirm = (from: OpenCard, action: OpenCard['action']) => reset({ ...from, kind: 'remove', action });

    return {
      async open(kind: CardKind, id: string) {
        const { session: s, lock: locked } = now.current;
        if (!s || locked) return;
        reset(null);
        const mine = ticket.current;
        setBusy(true);
        try {
          await now.current.toDraft();
          const el = await planElement(s.base, s.get().draft, id);
          if (mine !== ticket.current) return;
          if (el.removed) { reset(null); return; }
          const { name, description, status, type } = el.card.element;
          reset({ kind, id, action: 'remove', fresh: now.current.isNew(id), start: { name, description: description ?? '', status: (status ?? 'active') as EditStatus, type } });
        } catch (e) {
          if (mine !== ticket.current) return;
          reset(null);
          now.current.say(errMsg(e));
        }
      },
      async begin() {
        const { session: s, lock: locked } = now.current;
        if (!s || locked) return;
        reset(null);
        const mine = ticket.current;
        setBusy(true);
        try { await now.current.toDraft(); } catch (e) {
          if (mine === ticket.current) { reset(null); now.current.say(errMsg(e)); }
          return;
        }
        if (mine === ticket.current) reset({ kind: 'new', id: '', action: 'remove', fresh: false, start: { name: '', description: '', status: 'active', type: '' } });
      },
      async rename(name: string, description: string, distinct?: boolean) {
        const { card: c } = now.current;
        if (!c) return;
        const to = { ...(name.trim() !== c.start.name ? { name: name.trim() } : {}), ...(description.trim() !== c.start.description.trim() ? { description: description.trim() } : {}) };
        if (!Object.keys(to).length) { reset(null); return; }
        await editAndClose({ op: 'rename', id: c.id, ...to, ...(distinct ? { distinct } : {}) });
      },
      async status(s: EditStatus) {
        const { card: c } = now.current;
        if (!c) return;
        if (s === c.start.status) reset(null);
        else if (s === 'retired') confirm(c, 'retired');
        else await editAndClose({ op: 'status', id: c.id, status: s });
      },
      async retireInstead() { if (now.current.card) confirm(now.current.card, 'retired'); },
      async remove() {
        const { card: c, session: s } = now.current;
        if (!c || !s || !now.current.read) return;
        s.sync(); // another tab may have changed it: what was shown is no longer what would happen
        if (s.get().rev !== now.current.read.rev) { setError(STALE); return; }
        await editAndClose(c.action === 'retired' ? { op: 'status', id: c.id, status: 'retired' } : { op: 'remove', id: c.id });
      },
      async create(op: CreateOp) {
        const r = await edit(op);
        if (!r) return [];
        last.current = r.also ?? [];
        setNames({ held: r.held ?? [], also: last.current });
        return r.created ?? [];
      },
      others: () => last.current,
      async undo(id: string, field?: string) {
        const { session: s } = now.current;
        if (!s) return;
        const r = await s.edit({ op: 'undo', id, ...(field ? { field } : {}) });
        if (!r.ok && r.error) now.current.say(r.error);
      },
      forget() { setNames(NONE); setError(null); },
    };
  }, [reset]);

  const impact = read && read.rev === rev ? read.impact : null;
  const gone = useMemo(() => (removing?.action === 'remove' ? [removing.id, ...(impact?.elements ?? []).map((e) => e.id)] : NO_ONE), [removing, impact]);
  return { card, busy, error, ...names, impact, gone, close, ...doings };
}
