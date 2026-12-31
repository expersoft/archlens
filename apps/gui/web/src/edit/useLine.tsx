// The card of a line: what it says and, for who edits, the relationships it stands for, to be excluded.
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { planLine, type LineHelp, type LineRels, type LinkRef, type PreviewChange, type ScreenEdit, type ViewData } from '../api';
import { send } from '../bridge';
import type { BoxStore } from '../center/useBridge';
import type { DraftSession } from '../draft/session';
import { useStore } from '../draft/useStore';
import type { Step } from '../history';
import { lockText, type Lock } from '../plan/lock';
import type { Source } from '../source';
import { EditLayer } from './EditLayer';
import { LineCard, type LineCardProps } from './LineCard';
import { Popover } from './Popover';
import { STALE } from './useNodeEdit';

/** A line of the view, or all there is between two elements (`sentence`: of the one it was asked by). */
export type LineAsk = { edge: string } | { between: [string, string]; sentence?: string };
export interface LineProps {
  sel: { frame: RefObject<HTMLIFrameElement> };
  session: DraftSession | null;
  source: Source | null;
  toDraft(): Promise<void>;
  list: PreviewChange[] | null;
  step: Step | undefined;
  drawn: boolean; presenting: boolean; covered: boolean;
  lock: Lock;
  leave(): boolean;
  say(text: string): void;
  onUncover(): void;
  /** What else is open closes. */
  before(): void;
}
interface Open {
  help: LineHelp; type?: string; derived: boolean; at: { x: number; y: number } | null; over: boolean;
  /** Asked by its two ends. */
  pair?: true;
  /** What to ask the server for; null: only the explanation. */
  ask: { rels: string[]; path?: string[]; cut: boolean } | null;
}

/** As the server accepts them. */
const MOST = 200, LONGEST = 20;
const BOTH = 'O que liga os dois';
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const nothing = () => {};
const noBox: BoxStore = { get: () => null, subscribe: () => nothing };
const over = () => document.querySelector('[data-mode="floating"]');
const same = (a: LinkRef, b: LinkRef) => (a.id || b.id ? a.id === b.id : a.from === b.from && a.to === b.to && a.type === b.type && (['description', 'technology', 'accessType'] as const).every((f) => (a[f] ?? '') === (b[f] ?? '')));

/** By the point that was clicked, or in the middle of the diagram. */
export function LineLayer({ frame, at, hidden, onClose, card }: { frame: RefObject<HTMLIFrameElement>; at: Open['at']; hidden: boolean; onClose(): void; card: LineCardProps }) {
  return (
    <EditLayer
      frame={frame} box={noBox} hidden={hidden} over={over} card="line" bar={() => null}
      cardAt={(middle, stage) => <Popover box={at ? { ...at, w: 0, h: 0 } : middle} stage={stage} label="Ligação" onClose={onClose}><LineCard {...card} /></Popover>}
    />
  );
}

export function useLine(p: LineProps) {
  const { session, source, step, list } = p;
  const now = useRef(p);
  now.current = p;
  const [open, setOpen] = useState<Open | null>(null);
  const [read, setRead] = useState<{ rev: number; got: LineRels | null; failed?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const writing = useRef(false);
  /** Another line, or none: what was asked before answers no more. */
  const ticket = useRef(0);
  const rev = useStore(session)?.rev ?? 0, base = session?.base;

  const close = useCallback(() => { ticket.current++; writing.current = false; setOpen(null); setRead(null); setError(null); setBusy(false); }, []);
  // another view, or the same one drawn again, may not have it; what is being written goes on
  // biome-ignore lint/correctness/useExhaustiveDependencies: the drawing and the base are what closes it
  useEffect(() => { if (!writing.current) close(); }, [step?.view.html, base, close]);

  const show = (next: Omit<Open, 'over'>) => {
    if (writing.current || p.presenting || !p.leave()) return;
    p.before();
    close();
    if (p.covered && !next.at) p.onUncover();
    setOpen({ ...next, over: p.drawn });
  };
  const openLine = (line: LineAsk, at: Open['at'] = null) => {
    if ('between' in line) {
      const [from, to] = line.between;
      show({ help: { sentence: line.sentence ?? BOTH }, pair: true, derived: false, at, ask: { rels: [], path: [from, to], cut: false } });
      return;
    }
    const data = step?.view.data as ViewData | null | undefined, e = data?.edges.find((x) => x.id === line.edge);
    if (!e) return;
    const { rels = [e.id], via = [] } = data!.stands?.[e.id] ?? {}, path = [e.from, ...via, e.to];
    show({
      help: e.help ?? { sentence: e.type }, type: step!.view.summary ? undefined : e.type, derived: !!e.derived, at,
      ask: step!.view.summary ? null : { rels: rels.slice(0, MOST), cut: rels.length > MOST, ...(e.derived && path.length <= LONGEST ? { path } : {}) },
    });
  };

  // of the draft only when it is what is on screen: the ids are of the version that was drawn
  const ask = open?.ask ?? null, showing = source?.showing;
  useEffect(() => {
    if (!ask || !session || busy) return undefined;
    let dead = false;
    setRead(null);
    planLine(session.base, showing === 'draft' ? session.get().draft : null, ask.rels, ask.path).then(
      (got) => { if (!dead) setRead({ rev, got }); },
      (e: unknown) => { if (!dead) setRead({ rev, got: null, failed: errMsg(e) }); },
    );
    return () => { dead = true; };
  }, [ask, session, showing, rev, busy]);

  const edit = async (op: ScreenEdit) => {
    const s = session;
    if (!s || !read?.got || writing.current) return;
    s.sync(); // another tab may have changed it
    if (s.get().rev !== read.rev) { setError(STALE); return; }
    const mine = ticket.current;
    writing.current = true;
    setBusy(true); setError(null);
    const failed = (text: string) => {
      if (mine === ticket.current) { writing.current = false; setBusy(false); setError(text || null); } else if (text) now.current.say(text);
    };
    try { await now.current.toDraft(); } catch (e) { failed(errMsg(e)); return; }
    const r = await s.edit(op);
    if (!r.ok) failed(r.error); else if (mine === ticket.current) close();
  };

  const got = read && read.rev === rev ? read.got : null;
  const alone = (chosen: number[]) => {
    if (!got) return [];
    const refs = chosen.map((i) => got.rels[i].ref);
    return Object.entries(got.links).filter(([id, { n }]) => n > 0 && n === refs.filter((r) => r.from === id || r.to === id).length).map(([, { name }]) => name);
  };
  const card: LineCardProps | null = open && {
    help: open.pair && got && got.rels.length > 1 ? { sentence: BOTH } : open.help, derived: open.derived, rels: open.ask && session ? got?.rels ?? null : undefined, cut: open.ask?.cut, alone, busy, error: error ?? (read?.rev === rev ? read.failed ?? null : null),
    canUndo: (ref) => !!list?.some((c) => c.kind === 'relationship' && c.sign === '−' && c.link && same(c.link, ref)),
    wait: p.lock && !busy ? lockText(p.lock) : undefined, onClose: close,
    onRemove: (rels) => void edit({ op: 'unlink', rels }), onUndo: (rel) => void edit({ op: 'undo-link', rel }),
    onGlossary: open.type && p.drawn ? () => { close(); send(p.sel.frame.current, { type: 'act', act: 'glossary', kind: open.type }); p.sel.frame.current?.focus(); } : undefined,
  };
  return {
    close, open: openLine,
    onLine: (line: { id: string; x: number; y: number } | null) => { if (line) openLine({ edge: line.id }, { x: line.x, y: line.y }); else if (!writing.current) close(); },
    card: card && open && (open.over ? <LineLayer key={ticket.current} frame={p.sel.frame} at={open.at} hidden={p.presenting} onClose={close} card={card} />
      : <div className="new-free" hidden={p.presenting}><Popover box={null} stage={null} label="Ligação" onClose={close}><LineCard {...card} /></Popover></div>),
  };
}
