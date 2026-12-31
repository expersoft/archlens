// Linking by choosing the two ends: from where it begins, through who the other end is, to the card that says what will be written.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { planLink, type Catalog, type LinkOptions, type PreviewChange, type ViewData } from '../api';
import { drawsIt, type Selection } from '../center/useBridge';
import type { DraftSession } from '../draft/session';
import { useStore } from '../draft/useStore';
import type { Step } from '../history';
import { lockText, type Lock } from '../plan/lock';
import type { Source } from '../source';
import { LinkCard, type LinkOp } from './LinkCard';
import { LinkStrip } from './LinkStrip';
import type { Rect } from './place';
import { Popover } from './Popover';

export interface LinkingProps {
  sel: Selection;
  session: DraftSession | null;
  source: Source | null;
  toDraft(): Promise<void>;
  catalog: Catalog | null;
  list: PreviewChange[] | null;
  step: Step | undefined;
  drawn: boolean; home: boolean; presenting: boolean; covered: boolean;
  lock: Lock;
  leave(): boolean;
  onDirty(d: boolean): void;
  say(text: string): void;
  /** The column that covers the diagram gives way to it. */
  onUncover(): void;
}
interface Made { from: string; to: string; type: string; restored: boolean; /** The version that has it is on screen, and does not draw it. */ here: boolean; asked?: unknown }

export const UNIT = 'Uma unidade não recebe ligações: ligue os elementos dela.';
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The view has a line for this relationship. */
export function drawsRel(step: Step | undefined, id: string): boolean {
  const data = step?.view.data as ViewData | null | undefined;
  return !!data?.edges?.some((e) => e.id === id || data.stands?.[e.id]?.rels.includes(id));
}

export function useLinking(p: LinkingProps) {
  const { sel, session, source, catalog, list, step, presenting } = p;
  const now = useRef(p);
  now.current = p;
  const [at, setAt] = useState<{ from: string; to: string | null } | null>(null);
  const [over, setOver] = useState(true);
  const [options, setOptions] = useState<LinkOptions | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<Made | null>(null);
  const [quiet, setQuiet] = useState(false);
  /** Read by what runs between two renders. */
  const live = useRef({ at, busy });
  live.current = { at, busy };
  /** Another beginning, or the end: what was asked before answers no more. */
  const ticket = useRef(0);
  /** Who had the focus before it. */
  const back = useRef<HTMLElement | null>(null);
  const rev = useStore(session)?.rev ?? 0, base = session?.base;

  const elements = useMemo(() => new Map(catalog?.elements.map((e) => [e.id, e])), [catalog]);
  const nameOf = (id: string) => elements.get(id)?.name ?? id;
  const why = (id: string, from: string): string | null => {
    const e = elements.get(id);
    if (id === from) return 'Escolha outro elemento: este é a origem.';
    if (!e) return 'Esse elemento não está mais no rascunho.';
    if (e.type === 'grouping') return UNIT;
    return e.change === '−' ? `${e.name} sai com o rascunho: não recebe ligações.` : null;
  };

  const end = useCallback(() => {
    ticket.current++;
    if (!live.current.at) return;
    live.current = { at: null, busy: false };
    setAt(null); setOptions(null); setBusy(false); setError(null);
    now.current.onDirty(false);
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another base is what ends it
  useEffect(() => () => { end(); setMade(null); }, [base, end]);

  /** `to`: who the other end is, known already. */
  const begin = (from: string, search = false, to: string | null = null) => {
    if (elements.get(from)?.type === 'grouping') { p.say(UNIT); return; }
    end();
    const mine = ticket.current;
    back.current = document.activeElement as HTMLElement | null;
    p.toDraft().then(() => {
      if (mine !== ticket.current) return;
      if (now.current.covered) now.current.onUncover();
      // on a touch screen the field would bring the keyboard over the diagram
      setQuiet(!search && !!window.matchMedia?.('(pointer: coarse)').matches);
      setMade(null);
      if (to !== null) setOver(now.current.drawn && !now.current.covered);
      setAt({ from, to });
    }, (e: unknown) => { const text = errMsg(e); if (text) now.current.say(text); });
  };

  /** True: linking, so it was the other end that was chosen, taken or not. */
  const pick = (id: string): boolean => {
    const { at: a, busy: writing } = live.current;
    if (!a) return false;
    if (writing || a.to === id) return true;
    const no = why(id, a.from);
    if (no) { setError(no); return true; }
    // a text in Details of the other pair goes with it; leaving it ends all, which begins again here
    if (a.to !== null && !p.leave()) return true;
    setOver(p.drawn && !now.current.covered);
    setOptions(null); setError(null);
    setAt({ from: a.from, to: id });
    return true;
  };

  const link = async (op: LinkOp) => {
    const { at: a, busy: writing } = live.current;
    if (!session || !a?.to || writing) return;
    const mine = ticket.current;
    live.current.busy = true;
    setBusy(true); setError(null);
    const r = await session.edit({ op: 'link', ...op });
    if (mine !== ticket.current) return;
    if (!r.ok) { setBusy(false); setError(r.error || null); return; }
    end();
    const { sel: s } = now.current;
    if (s.now.current.selected !== a.from) s.select(a.from, false, true);
    setMade({ from: op.from, to: op.to, type: op.type, restored: !!r.restored, here: false });
  };

  const from = at?.from, to = at?.to;
  // read again whenever the draft changes, for the card to tell what it would write now
  // biome-ignore lint/correctness/useExhaustiveDependencies: `rev` is the draft it reads
  useEffect(() => {
    if (!session || !from || !to || busy) return undefined;
    let dead = false;
    planLink(session.base, session.get().draft, from, to).then((o) => { if (!dead) setOptions(o); }, (e: unknown) => { if (!dead) setError(errMsg(e)); });
    return () => { dead = true; };
  }, [session, from, to, rev, busy]);

  // who leaves the draft meanwhile (the chat, another tab, an undoing)
  const seen = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another catalog, or another pair, is what is looked at
  useEffect(() => {
    if (!at || !catalog) { seen.current = null; return; }
    const gone = (id: string) => { const e = elements.get(id); return !e || e.change === '−'; };
    if (!gone(at.from)) seen.current = at.from;
    // one just created may come in the next catalog
    else if (seen.current === at.from) { end(); p.say('A ligação não continuou: a origem saiu do rascunho.'); return; }
    if (at.to && gone(at.to)) { setError(why(at.to, at.from)); setOptions(null); p.onDirty(false); setAt({ from: at.from, to: null }); }
  }, [catalog, at]);

  // the diagram: a click there chooses, and its place is of the card
  const place = [to, from].find((id) => !!id && drawsIt(step, id));
  const not = useMemo(() => {
    const data = step?.view.data as ViewData | null | undefined;
    const all = [...Object.keys(data?.nodes ?? {}), ...Object.keys(data?.frames ?? {}), ...(data?.boundaries ?? [])];
    return all.filter((id) => { const e = elements.get(id); return e?.type === 'grouping' || e?.change === '−'; });
  }, [step, elements]);
  const { pick: tellPick } = sel;
  useEffect(() => { tellPick(from && !presenting ? { from, not, ...(to && place ? { at: place } : {}) } : null); }, [tellPick, from, to, not, place, presenting]);

  const choosing = !!at && !at.to && !presenting;
  useEffect(() => {
    if (!choosing) return undefined;
    const key = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) end(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [choosing, end]);

  // the focus goes back to where it was, unless the person took it elsewhere
  const on = !!at, was = useRef(false);
  useEffect(() => {
    const ended = was.current && !on;
    was.current = on;
    if (!ended || (document.activeElement && document.activeElement !== document.body)) return;
    (back.current?.isConnected ? back.current : sel.frame.current)?.focus({ preventScroll: true });
  }, [on, sel.frame]);

  // what was linked, if the open view does not show it
  const id = made && !made.restored ? list?.find((c) => c.kind === 'relationship' && c.sign === '+' && c.link?.from === made.from && c.link.to === made.to && c.link.type === made.type)?.id : undefined;
  useEffect(() => {
    if (!made || made.here || !source) return;
    if (p.home) { setMade(null); return; }
    if (source.showing !== 'draft' || step?.stamp !== source.stamp || (!made.restored && !id)) return;
    setMade(id && drawsRel(step, id) ? null : { ...made, here: true, asked: step.asked });
  }, [made, id, source, step, p.home]);

  const card = (box: Rect | null, stage: Rect | null): ReactNode => at?.to && session && (
    <Popover key={`${at.from}/${at.to}`} box={box} stage={stage} label={`Ligar ${nameOf(at.from)} a ${nameOf(at.to)}`} onClose={() => { if (now.current.leave()) end(); }}>
      <LinkCard options={options} busy={busy} wait={p.lock && !busy ? lockText(p.lock) : undefined} error={error} onLink={(op) => void link(op)} onCancel={end} onDirty={p.onDirty} />
    </Popover>
  );
  return {
    at, over, place, begin, pick, end, card, why, not,
    strip: at && !at.to && source && (
      <LinkStrip
        name={nameOf(at.from)} error={error} hidden={presenting} focus={!quiet}
        find={async (q) => (await source.find(q, true)).filter((h) => !why(h.id, at.from))}
        placeOf={(x) => { const e = elements.get(x), up = e?.parent ?? e?.unit; return up ? nameOf(up) : undefined; }}
        drawn={(x) => p.home || drawsIt(step, x)} onPick={pick} onCancel={end}
      />
    ),
    note: made?.here && step && !p.home && made.asked === step.asked
      ? { text: made.restored ? 'A ligação que você tinha excluído voltou como estava.' : 'A ligação foi criada, mas não aparece nesta visão.', see: !made.restored, onClose: () => setMade(null) } : null,
    /** Linked just now, or on its way to the screen: it has its own notice. */
    making: !!made,
  };
}
