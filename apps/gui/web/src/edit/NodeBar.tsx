import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { Box } from '../center/useBridge';
import { EditIcon, LifeIcon, LinkIcon, PlusIcon, TrashIcon, UndoIcon } from '../icons';
import { lockText, type Lock } from '../plan/lock';
import { isNodeKey } from '../shortcuts';
import { barOf, place, type Size } from './place';
import { useSize } from './useSize';

export type CardKind = 'edit' | 'life' | 'new' | 'remove';
/** What is done to a node: a card of it, or linking it to another. */
export type NodeAct = CardKind | 'link';
export interface NodeBarProps {
  box: Box; stage: Size; name: string;
  /** It takes no relationship. */
  unit?: boolean;
  /** The card that is open. */
  open: CardKind | null;
  lock: Lock;
  /** The draft takes this node away: all there is to do is to undo it. */
  undo?: { label: string; run(): void };
  onOpen(k: NodeAct): void;
  /** "Ligar" is pressed: it may be pulled to the other end. Its click comes back by what this starts. */
  onPull?(e: PointerEvent): void;
}

const ITEMS: { kind: NodeAct; label: string; key?: string; Icon: typeof EditIcon }[] = [
  { kind: 'edit', label: 'Editar nome e descrição', key: 'F2', Icon: EditIcon },
  { kind: 'life', label: 'Ciclo de vida', Icon: LifeIcon },
  { kind: 'new', label: 'Novo', Icon: PlusIcon },
  { kind: 'link', label: 'Ligar', key: 'c', Icon: LinkIcon },
  { kind: 'remove', label: 'Excluir', key: 'Delete', Icon: TrashIcon },
];

function UndoBar({ box, stage, label, lock, undo }: Pick<NodeBarProps, 'box' | 'stage' | 'lock'> & { label: string; undo: { label: string; run(): void } }) {
  const ref = useRef<HTMLDivElement>(null);
  const p = place(box, useSize(ref), stage);
  return (
    <div ref={ref} className="node-bar undo" role="toolbar" aria-label={label} style={{ left: p.x, top: p.y }}>
      <button type="button" aria-disabled={!!lock || undefined} title={lock ? lockText(lock) : undefined} onClick={() => { if (!lock) undo.run(); }}><UndoIcon size={16} /> {undo.label}</button>
    </div>
  );
}

/** The icons by the chosen node. */
export function NodeBar({ box, stage, name, unit, open, lock, undo, onOpen, onPull }: NodeBarProps) {
  const [at, setAt] = useState(0);
  const bar = useRef<HTMLDivElement>(null);
  if (!box.visible) return null;
  const label = `Editar ${name}`;
  if (undo) return <UndoBar box={box} stage={stage} label={label} lock={lock} undo={undo} />;
  const items = ITEMS.filter((x) => !unit || x.kind !== 'link');
  const p = place(box, barOf(items.length), stage);
  const go = (i: number) => {
    const n = (i + items.length) % items.length;
    setAt(n);
    bar.current?.querySelectorAll('button')[n]?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: items.length - 1 }[e.key];
    const item = isNodeKey(e) ? items.find((x) => x.key?.toLowerCase() === e.key.toLowerCase()) : undefined;
    if (to !== undefined) go(to); else if (item && !lock) onOpen(item.kind); else return;
    e.preventDefault();
  };
  return (
    <div ref={bar} className="node-bar" role="toolbar" aria-label={label} style={{ left: p.x, top: p.y }} onKeyDown={onKey}>
      {items.map(({ kind, label: what, key, Icon }, i) => (
        // not `disabled`: the keyboard still reaches it, to hear why it waits
        <button
          key={kind} type="button" data-kind={kind} tabIndex={i === at ? 0 : -1} aria-label={what} {...(kind === 'link' ? {} : { 'aria-haspopup': 'dialog' as const, 'aria-expanded': open === kind })}
          aria-disabled={!!lock || undefined} title={lock ? `${what}: ${lockText(lock)}` : key ? `${what} (${key === 'c' ? 'C' : key})` : what}
          onFocus={() => setAt(i)} onPointerDown={kind === 'link' && !lock ? onPull : undefined} onClick={() => { if (!lock) onOpen(kind); }}
        ><Icon size={18} /><span className="tip" aria-hidden="true">{what}</span></button>
      ))}
    </div>
  );
}
