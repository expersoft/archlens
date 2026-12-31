// The edition of the chosen node on the whole screen: where its bar and its card are, and what is said after a creation.
import { useCallback, useEffect, useRef, useState, type Dispatch, type PointerEvent, type ReactNode, type SetStateAction } from 'react';
import type { Catalog, Notation, Palette, PreviewChange, ViewData } from '../api';
import { drawsIt, type Selection } from '../center/useBridge';
import type { EditItem } from '../ContextMenu';
import type { DraftSession } from '../draft/session';
import type { Step } from '../history';
import { lockText, type Lock } from '../plan/lock';
import { actOf } from '../shortcuts';
import type { Source } from '../source';
import { EditCard } from './EditCard';
import { EditLayer } from './EditLayer';
import { LifeCard } from './LifeCard';
import { LinkPoints } from './LinkPoints';
import { LinkThread } from './LinkThread';
import { NewCard } from './NewCard';
import { NodeBar, type CardKind, type NodeAct } from './NodeBar';
import { loadPalette, typeName } from './palette';
import type { Rect } from './place';
import { Popover } from './Popover';
import { RemoveCard } from './RemoveCard';
import { useLine } from './useLine';
import { useLinkDrag, type Point } from './useLinkDrag';
import { useLinking } from './useLinking';
import { useNodeEdit, type OpenCard } from './useNodeEdit';
import { useTreeEdit } from './useTreeEdit';

export interface EditorProps {
  sel: Selection;
  /** Null: nothing is edited here. */
  session: DraftSession | null;
  toDraft(): Promise<void>;
  source: Source | null;
  catalog: Catalog | null;
  /** What the draft changes, as last read. */
  list: PreviewChange[] | null;
  step: Step | undefined;
  /** A diagram with its nodes is on screen: not a map, a matrix, a list nor the home page. */
  drawn: boolean;
  /** The home page is on screen: `step` is the view of before. */
  home: boolean;
  presenting: boolean;
  /** The column on the right covers the diagram: the cards open in it. */
  covered: boolean;
  notation: Notation;
  /** Why a card waits: the chat, or a writing. */
  lock: Lock;
  /** Why opening one waits: that, or a view on its way. */
  opening: Lock;
  /** The text not confirmed of a card: asks first; false: the person stays. */
  leave(): boolean;
  /** There is a text not confirmed. */
  dirty: { readonly current: boolean };
  onDirty(d: boolean): void;
  say: Dispatch<SetStateAction<string | null>>;
  onElement(id: string): void;
  /** Details comes into sight: the card is in it. */
  onDetails(): void;
  /** The column that covers the diagram closes. */
  onUncover(): void;
}

const LABEL: Record<CardKind, string> = { edit: 'Editar', life: 'Ciclo de vida de', new: 'Novo a partir de', remove: 'Excluir' };
const MENU: [NodeAct, string][] = [['edit', 'Editar nome e descrição'], ['life', 'Ciclo de vida'], ['new', 'Novo a partir daqui'], ['link', 'Ligar a…'], ['remove', 'Excluir']];
const NO_ONE: string[] = [];
export interface Made { id: string; name: string; /** Chosen before it. */ from: string | null; /** The new version is on screen. */ here: boolean; asked?: unknown }

/** What the screen can do about a node the draft takes away; null: nothing, the chat did it. */
export function wayBack(list: PreviewChange[] | null, id: string): { label: string; id: string; field: string } | null | undefined {
  const c = list?.find((x) => x.kind === 'element' && x.id === id && x.sign === '−');
  if (!c) return undefined;
  if (c.with) {
    const root = list!.find((x) => x.kind === 'element' && x.id === c.with);
    return root?.undo?.includes('remove') ? { label: `Desfazer a exclusão de ${root.name}`, id: root.id, field: 'remove' } : null;
  }
  if (c.undo?.includes('remove')) return { label: 'Desfazer a exclusão', id, field: 'remove' };
  return c.undo?.includes('status') ? { label: 'Desfazer a aposentadoria', id, field: 'status' } : null;
}

export function useEditor(p: EditorProps) {
  const { sel, session, catalog, list, step, drawn, presenting, notation, lock } = p;
  const { selected } = sel;
  const now = useRef(p);
  now.current = p;
  const edit = useNodeEdit({
    session, toDraft: p.toDraft, lock: p.opening, onDirty: p.onDirty, say: p.say,
    isNew: (id) => !!list?.some((c) => c.kind === 'element' && c.id === id && c.sign === '+'),
  });
  const { card, close } = edit;
  const linking = useLinking(p);
  const { begin: link, end: endLink } = linking;
  const line = useLine({ ...p, before: () => { close(); endLink(); } });
  const { close: endLine } = line;
  const toLink = useRef(link);
  toLink.current = link;

  // a card is of the chosen node: another one, or none, closes it
  const target = useRef<string | null>(null);
  useEffect(() => { if (target.current !== null && target.current !== selected) { target.current = null; close(); } }, [selected, close]);

  const { mark } = sel;
  useEffect(() => mark(presenting ? NO_ONE : edit.gone), [mark, edit.gone, presenting]);

  const [palette, setPalette] = useState<Palette | null>(null);
  const creating = card?.kind === 'new', base = session?.base;
  useEffect(() => {
    if (!creating || !base) return undefined;
    let dead = false;
    loadPalette(base).then((got) => { if (!dead) setPalette(got); }, (e: unknown) => {
      if (!dead) { close(); now.current.say(e instanceof Error ? e.message : String(e)); }
    });
    return () => { dead = true; };
  }, [creating, base, close]);

  const isUnit = (id: string) => catalog?.elements.find((e) => e.id === id)?.type === 'grouping';
  /** Whether the open card is over the diagram, or in Details. Decided as it opens: going from one to the other would lose its text. */
  const [over, setOver] = useState(true);
  const open = useCallback((kind: NodeAct, id: string, search = false, to?: string) => {
    const { opening, sel: s, step: at, drawn: there, session: had, list: changes, leave } = now.current;
    if (!had || opening || now.current.presenting || wayBack(changes, id) !== undefined || !leave()) return;
    endLink();
    endLine();
    if (kind === 'link') { close(); toLink.current(id, search, to); return; }
    if (s.selected !== id) s.select(id, false, true);
    target.current = id;
    const onDiagram = there && !now.current.covered && drawsIt(at, id);
    setOver(onDiagram);
    if (!onDiagram) now.current.onDetails();
    void edit.open(kind, id);
  }, [edit.open, close, endLink, endLine]);

  const drag = useLinkDrag({
    sel, step, base: session?.base, drawn, presenting, lock: p.opening, why: linking.why, not: linking.not, say: p.say,
    can: (id) => !!session && !p.opening && !presenting && !linking.at && wayBack(list, id) === undefined && !isUnit(id),
    onDrop: (from, to) => open('link', from, false, to),
  });
  /** `at`: the point of the side it begins at, on the page of the diagram; without it, the one nearest to the button. */
  const pull = (e: PointerEvent, box: Rect & { id: string }, at?: Point) => {
    const page = sel.frame.current?.getBoundingClientRect(), it = e.currentTarget.getBoundingClientRect(), x = page?.left ?? 0, y = page?.top ?? 0;
    const near = (n: number, a: number, size: number) => Math.max(a, Math.min(n, a + size));
    const origin = at ? { x: x + at.x, y: y + at.y } : { x: near(it.left + it.width / 2, x + box.x, box.w), y: near(it.top + it.height / 2, y + box.y, box.h) };
    drag.start(box.id, e, { origin, click: () => open('link', box.id) });
  };

  const start = useCallback(() => {
    const { session: had, opening, presenting: showing, leave } = now.current;
    if (!had || opening || showing || !leave()) return;
    endLink();
    endLine();
    target.current = null;
    void edit.begin();
  }, [edit.begin, endLink, endLine]);
  /** What the open view is of: a system, a container, an element or a unit. */
  const spec = p.home ? undefined : (step?.view.spec as { scope?: string; anchor?: string; groups?: { only?: string[] } } | undefined);
  const subject = spec?.scope ?? spec?.anchor ?? (spec?.groups?.only?.length === 1 ? spec.groups.only[0] : undefined);
  const about = catalog?.elements.find((e) => e.id === subject && e.change !== '−') ?? null;

  const [made, setMade] = useState<Made | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the version that has it, on screen, is what is waited for
  useEffect(() => {
    if (!made || made.here || !catalog?.elements.some((e) => e.id === made.id)) return;
    setMade({ ...made, here: true, asked: step?.asked });
    if (selected === made.from) { sel.select(made.id, false, true); if (!drawn) p.onDetails(); }
  }, [made, catalog]);
  // it is about the view that was open, and only until something else happens
  const note = made?.here && step && !p.home && made.asked === step.asked && !drawsIt(step, made.id) && catalog?.elements.some((e) => e.id === made.id) ? made : null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: another base has another catalog
  useEffect(() => setMade(null), [base]);

  const began = useRef<Catalog['elements'][number] | null>(null);
  const wait = lock && !edit.busy ? lockText(lock) : undefined;
  const cardOf = (c: OpenCard): ReactNode => {
    const { busy, error, held } = edit;
    const shared = { busy, wait, error };
    const { name, type } = c.start;
    if (c.kind === 'edit') return <EditCard {...shared} start={c.start} held={held} onSave={(n, d, distinct) => void edit.rename(n, d, distinct)} onCancel={close} onDirty={p.onDirty} onOpen={p.onElement} onForget={edit.forget} />;
    if (c.kind === 'life') return <LifeCard {...shared} name={name} status={c.start.status} onPick={(s) => void edit.status(s)} />;
    if (c.kind === 'remove') {
      return (
        <RemoveCard
          {...shared} name={name} unit={type === 'grouping'} action={c.action} fresh={c.fresh} impact={edit.impact}
          viewData={drawn ? step?.view.data as ViewData | null : null} onRemove={() => void edit.remove()} onRetire={() => void edit.retireInstead()} onCancel={close}
        />
      );
    }
    // who it began from may leave the draft meanwhile (the chat, another tab): the text stays, and the server says what is wrong
    const free = !c.id, from = catalog?.elements.find((e) => e.id === c.id) ?? (began.current?.id === c.id ? began.current : undefined);
    began.current = from ?? null;
    return palette && (free || from) && (
      <NewCard
        {...shared} palette={palette} from={from ?? null} about={about} notation={notation} catalog={catalog!} held={held} also={edit.also}
        onCreate={edit.create} onCancel={close} onDirty={p.onDirty} onOpen={p.onElement} onForget={edit.forget}
        onDone={(id, n) => {
          const others = edit.others();
          setMade({ id, name: n, from: selected, here: false });
          close();
          if (others.length) p.say(others.map((o) => `Também existe ${o.name} (${typeName(palette, o.type)}).`).join(' '));
        }}
      />
    );
  };
  const popover = (at: Rect | null, stage: Rect | null) => {
    if (!card || (card.kind === 'new' && !palette)) return null;
    const label = !card.id ? 'Novo elemento' : `${card.kind === 'remove' && card.action === 'retired' ? 'Aposentar' : LABEL[card.kind]} ${card.start.name}`;
    return <Popover key={`${card.kind}/${card.id}/${card.action}`} box={at} stage={stage} label={label} onClose={() => { if (now.current.leave()) close(); }}>{cardOf(card)}</Popover>;
  };

  const undone = selected ? wayBack(list, selected) : undefined;
  const nameOf = (id: string) => catalog?.elements.find((e) => e.id === id)?.name ?? id;
  const run = (w: { id: string; field: string }) => { if (now.current.leave()) void edit.undo(w.id, w.field); };

  const menu = (id: string, node = true): EditItem[] => {
    if (!session || presenting || !catalog?.elements.some((e) => e.id === id)) return [];
    const back = wayBack(list, id), off = p.opening ? lockText(p.opening) : undefined;
    if (back === null) return [];
    if (back) return [{ label: back.label, off, run: () => run(back) }];
    const unit = isUnit(id);
    return MENU.filter(([kind]) => (node || kind !== 'new') && (!unit || kind !== 'link')).map(([kind, label]) => ({ label, off, run: () => open(kind, id, !node) }));
  };
  const tree = useTreeEdit({
    session, toDraft: p.toDraft, waiting: lock === 'chat', say: p.say, catalog, menu: (id) => menu(id, false), onPull: (id, e) => drag.start(id, e),
    // who is in the middle of another text stays with it
    onMade: (id) => { if (!p.dirty.current && !card && !linking.at) sel.select(id, false, true); },
  });

  return {
    open, close: () => { close(); endLink(); },
    /** Of the diagram: a line was clicked, or something else. */
    onLine: line.onLine, openLine: line.open,
    /** By the tree and by its search: true when it was the other end of a relationship that was chosen. */
    pick: linking.pick,
    /** Of the diagram: who is under the line being pulled. */
    onOver: drag.onOver,
    /** By the rows of the tree. */
    tree: tree.edit, mayGo: tree.mayGo,
    /** The button of the bar on top: from any screen. */
    create: session ? { run: start, off: p.opening ? lockText(p.opening) : undefined } : undefined,
    /** Before a creation is undone from the list. False: not now — the person stays in a text, or sees first what goes along. */
    mayUncreate: (id: string): boolean => {
      const all = catalog?.elements ?? [], parentOf = new Map(all.map((e) => [e.id, e.parent]));
      const within = (x?: string | null): boolean => !!x && (x === id || within(parentOf.get(x)));
      if (all.some((e) => e.change !== '−' && (e.unit === id || within(e.parent)))) { open('remove', id); return false; }
      if (!p.leave()) return false;
      close();
      return true;
    },
    /** Of the diagram and of the lists: the chosen one. */
    onKey: (key: string, id = selected) => { if (id) open(actOf(key), id); },
    /** Over the diagram. */
    layer: <>{line.card}{session && (<>
      <EditLayer
        frame={sel.frame} box={sel.box} hidden={presenting} over={() => document.querySelector('[data-mode="floating"]')} {...(linking.at ? { card: linking.at.to && linking.over ? linking.place ?? '' : null, cardAt: linking.card } : { card: card?.id && over ? card.id : null, cardAt: popover })}
        bar={(at, stage) => (!drawn || presenting || linking.at || undone === null || !catalog?.elements.some((e) => e.id === at.id) ? null : (<>
          {!undone && !p.opening && !isUnit(at.id) && <LinkPoints box={at} stage={stage} onPull={(e, from) => pull(e, at, from)} />}
          <NodeBar
            key={at.id} box={at} stage={stage} name={nameOf(at.id)} unit={isUnit(at.id)} open={card?.id === at.id ? card.kind : null} lock={p.opening}
            undo={undone && { label: undone.label, run: () => run(undone) }} onOpen={(k) => open(k, at.id)} onPull={(e) => pull(e, at)}
          />
        </>))}
      />
      <LinkThread drag={drag} />
      {linking.strip}
      {linking.at?.to && !linking.over && <div className="new-free" hidden={presenting}>{linking.card(null, null)}</div>}
      {card && !card.id && <div className="new-free" hidden={presenting}>{popover(null, null)}</div>}
    </>)}</>,
    /** In Details, of who is not in the view. */
    inPane: card?.id && !over ? popover(null, null) : null,
    menu: (id: string) => menu(id),
    /** What was made just now, when the open view does not show it. */
    note: linking.note ?? (note && !linking.at ? {
      text: <><b>{note.name}</b> não aparece nesta visão: ainda não tem ligação com o que ela mostra. Está na árvore e em O que muda.</>,
      see: true, onLink: () => open('link', note.id), onClose: () => setMade(null),
    } : null),
    /** Made just now, or on its way to the screen: it has its own notice. */
    making: linking.making || !!note || (!!made && !made.here),
  };
}
