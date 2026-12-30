import { Fragment, useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { planElement, type Draft, type Mark, type PropValue, type ScreenEdit } from '../api';
import { Details, type DetailsProps } from '../Details';
import { DocTab } from '../DocTab';
import type { DraftSession } from '../draft/session';
import type { NodeAct } from '../edit/NodeBar';
import { EditIcon } from '../icons';
import { DocEditor } from '../plan/DocEditor';
import { lockText, type Lock } from '../plan/lock';
import { PropsEditor } from '../plan/PropsEditor';
import { actOf, isNodeKey } from '../shortcuts';
import type { Source, SourceElement } from '../source';

export interface DetailsPaneProps {
  source: Source;
  id: string | null;
  /** The draft an edit goes into; null: nothing is edited. */
  session: DraftSession | null;
  lock: Lock;
  /** In the saved base, how the draft leaves this node. */
  change?: Mark;
  /** Before editing: the screen moves to the draft; resolves when it is there. */
  toDraft(): Promise<void>;
  /** There is text not confirmed: who takes the person elsewhere asks first. */
  onDirty(dirty: boolean): void;
  /** Opens what edits the element itself, by the node in the view or here. */
  onOpen?(kind: NodeAct, id: string): void;
  /** Opens the card of a relationship. */
  onLine?: DetailsProps['onLine'];
  /** The card open here. */
  card?: ReactNode;
  /** What Details shows of the view and the navigation, as today. */
  details: Omit<DetailsProps, 'card' | 'base' | 'docsEnabled' | 'slots' | 'actions' | 'editing' | 'nodeId' | 'edits' | 'editCard' | 'onLine'>;
}

type Kind = 'properties' | 'doc';
type Loaded = { id: string; showing: Source['showing'] } & ({ el: SourceElement; error?: undefined } | { error: string; el?: undefined });
/** It keeps what it started from: a later reading, failed or not, neither swaps nor closes it. */
type Editing = { id: string; kind: Kind; props: Record<string, PropValue>; docRaw: string };

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const propsOf = (el: SourceElement | null | undefined) => (el?.card?.properties ?? {}) as Record<string, PropValue>;
/** The properties the screen already changed on the node: a new edit keeps them. */
const screenProps = (d: Draft | null, id: string) =>
  ((d?.edits as Record<string, { properties?: Record<string, PropValue | null> }> | undefined)?.[id]?.properties) ?? {};

/** The card of the chosen element, as the source on screen has it, with its properties and documentation to edit. */
export function DetailsPane({ source, id, session, lock, change, toDraft, onDirty, onOpen, onLine, card: editCard, details }: DetailsPaneProps) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [busy, setBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  // The host's callback may change on every render: it is read through a ref, never a dependency.
  const said = useRef(onDirty);
  said.current = onDirty;
  const setDirty = useCallback((d: boolean) => { said.current(d); }, []);
  useEffect(() => () => { said.current(false); }, []);
  const at = useRef(id);
  at.current = id;
  // Another node never inherits the editor of the one before (the host already asked).
  // biome-ignore lint/correctness/useExhaustiveDependencies: another node, or the same id in another base, is what closes it
  useEffect(() => { setEditing(null); setEditError(null); setBusy(false); setDirty(false); }, [id, source.base, setDirty]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the stamp says when what the source answers changed
  useEffect(() => {
    if (!id) return undefined;
    let stale = false;
    const { showing } = source;
    source.element(id).then(
      (el) => { if (!stale) setLoaded({ id, showing, el }); },
      (e: unknown) => { if (!stale) setLoaded({ id, showing, error: errMsg(e) }); },
    );
    return () => { stale = true; };
  }, [id, source.stamp]);

  // The answer of before stays while the same node is read again; one of another node, or of the other side, never shows.
  const cur = loaded && loaded.id === id && loaded.showing === source.showing ? loaded : null;
  const el = cur?.el ?? null, card = el?.card ?? null;
  const drafted = source.showing === 'draft';
  const mine = editing && editing.id === id ? editing : null;

  const close = () => { setEditing(null); setEditError(null); setDirty(false); };
  const open = async (kind: Kind) => {
    if (!id || !session) return;
    setEditError(null);
    if (drafted && el) { setEditing({ id, kind, props: propsOf(el), docRaw: el.docRaw ?? '' }); return; }
    setBusy(true);
    try {
      await toDraft();
      // what the draft leaves, not what was on screen: an edit never covers another without the person seeing it
      const now = await planElement(session.base, session.get().draft, id);
      if (at.current === id && !now.removed) setEditing({ id, kind, props: propsOf(now), docRaw: now.docRaw ?? '' });
    } catch (e) { if (at.current === id) setEditError(errMsg(e)); }
    if (at.current === id) setBusy(false);
  };
  const save = async (edit: ScreenEdit | ((d: Draft | null) => ScreenEdit)) => {
    if (!session) return;
    setBusy(true);
    setEditError(null);
    const r = await session.edit(edit);
    if (at.current !== id) return;
    if (r.ok) close(); else setEditError(r.error);
    setBusy(false);
  };

  const editable = !!session && !!el && !el.removed && change !== '−';
  const wait = !!lock || busy;
  const why = lock ? lockText(lock) : undefined;
  const err = editError && <p className="warn np-edit-err" role="alert">{editError}</p>;
  const editBtn = (kind: Kind, label: string) => (editable && !mine
    ? <button type="button" className="linkish" aria-label={`Editar ${label}`} disabled={wait} title={why} onClick={() => void open(kind)}><EditIcon size={14} /> Editar</button> : undefined);
  const write = editable && (
    <>
      <p className="muted">Este nó ainda não tem documentação.</p>
      <button type="button" className="linkish" disabled={wait} title={why} onClick={() => void open('doc')}>Escrever</button>
    </>
  );
  const props = Object.entries(propsOf(el));
  const element = card?.element;
  const docWin = {
    title: `Documentação · ${element?.name ?? id}`, layer: element?.layer,
    labels: [element?.c4Label, element?.typeLabel ? `ArchiMate ${element.typeLabel}` : undefined].filter((x): x is string => !!x),
  };
  const slots: DetailsProps['slots'] = {
    properties: mine?.kind === 'properties' ? (
      <>
        {err}
        <PropsEditor base={mine.props} value={mine.props} busy={wait} onDirty={setDirty} onCancel={close}
          onConfirm={(changes) => void save((d) => ({ op: 'properties', id: mine.id, properties: { ...screenProps(d, mine.id), ...changes } }))} />
      </>
    ) : props.length ? (
      <dl>{props.map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{Array.isArray(v) ? v.join(', ') : String(v)}</dd></Fragment>)}</dl>
    ) : card && session ? <p className="muted">Este nó não tem propriedades.</p> : undefined,
    doc: mine?.kind === 'doc' ? (
      <DocEditor {...docWin} text={mine.docRaw} busy={wait} error={editError} onDirty={setDirty} onCancel={close} onConfirm={(text) => void save({ op: 'doc', id: mine.id, text })} />
    ) : el && id ? <DocTab key={`${source.stamp}`} {...docWin} base={source.base} id={id} max empty={write} {...(drafted ? { text: el.doc ?? null } : {})} /> : undefined,
  };
  const canOpen = editable && onOpen && id ? (kind: NodeAct) => onOpen(kind, id) : undefined;
  const onKey = (e: KeyboardEvent) => {
    if (!canOpen || !isNodeKey(e) || e.shiftKey || (e.target as Element).closest('input,textarea,select,[role=dialog]')) return;
    e.preventDefault();
    canOpen(actOf(e.key));
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys are of what has the focus in it
    <div className="node-panel" onKeyDown={onKey}>
      {el?.removed && <p className="warn node-removed" role="status">Este nó é removido pelo rascunho.</p>}
      {!drafted && change && <p className="warn node-removed" role="status">{change === '−' ? 'O rascunho remove ou aposenta este elemento.' : 'O rascunho altera este elemento.'}</p>}
      {drafted && cur?.error && <p className="warn np-edit-err" role="alert">{cur.error}</p>}
      {!mine && err}
      <Details
        {...details}
        card={card}
        nodeId={id}
        edits={canOpen && { wait: why, unit: element?.type === 'grouping', onOpen: canOpen }}
        editCard={editCard}
        onLine={onLine}
        base={source.base}
        docsEnabled={mine?.kind === 'doc' || el?.docs}
        layer={details.layer ?? element?.layer}
        editing={mine?.kind ?? null}
        slots={slots}
        actions={{ properties: editBtn('properties', 'propriedades'), doc: el?.docs ? editBtn('doc', 'documentação') : undefined }}
      />
    </div>
  );
}
