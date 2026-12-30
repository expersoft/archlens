import { useRef, useState, type KeyboardEvent } from 'react';
import type { Box } from '../center/useBridge';
import { EditIcon, LifeIcon, PlusIcon, TrashIcon, UndoIcon } from '../icons';
import { lockText, type Lock } from '../plan/lock';
import { place, type Size } from './place';
import { useSize } from './useSize';

export type CardKind = 'edit' | 'life' | 'new' | 'remove';
export interface NodeBarProps {
  box: Box; stage: Size; name: string;
  /** The card that is open. */
  open: CardKind | null;
  lock: Lock;
  /** The draft takes this node away: all there is to do is to undo it. */
  undo?: { label: string; run(): void };
  onOpen(k: CardKind): void;
}

const ITEMS: { kind: CardKind; label: string; key?: string; Icon: typeof EditIcon }[] = [
  { kind: 'edit', label: 'Editar nome e descrição', key: 'F2', Icon: EditIcon },
  { kind: 'life', label: 'Ciclo de vida', Icon: LifeIcon },
  { kind: 'new', label: 'Novo', Icon: PlusIcon },
  { kind: 'remove', label: 'Excluir', key: 'Delete', Icon: TrashIcon },
];
/** In px, as in styles.css: buttons of 34, 2 apart, inside a padding of 3 and a border of 1. */
export const barSize = (n: number): Size => ({ w: n * 34 + (n - 1) * 2 + 8, h: 42 });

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
export function NodeBar({ box, stage, name, open, lock, undo, onOpen }: NodeBarProps) {
  const [at, setAt] = useState(0);
  const bar = useRef<HTMLDivElement>(null);
  if (!box.visible) return null;
  const label = `Editar ${name}`;
  if (undo) return <UndoBar box={box} stage={stage} label={label} lock={lock} undo={undo} />;
  const p = place(box, barSize(ITEMS.length), stage);
  const go = (i: number) => {
    const n = (i + ITEMS.length) % ITEMS.length;
    setAt(n);
    bar.current?.querySelectorAll('button')[n]?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: ITEMS.length - 1 }[e.key];
    const item = ITEMS.find((x) => x.key === e.key);
    if (to !== undefined) go(to); else if (item && !lock) onOpen(item.kind); else return;
    e.preventDefault();
  };
  return (
    <div ref={bar} className="node-bar" role="toolbar" aria-label={label} style={{ left: p.x, top: p.y }} onKeyDown={onKey}>
      {ITEMS.map(({ kind, label: what, key, Icon }, i) => (
        // not `disabled`: the keyboard still reaches it, to hear why it waits
        <button
          key={kind} type="button" data-kind={kind} tabIndex={i === at ? 0 : -1} aria-label={what} aria-haspopup="dialog" aria-expanded={open === kind}
          aria-disabled={!!lock || undefined} title={lock ? `${what}: ${lockText(lock)}` : key ? `${what} (${key})` : what}
          onFocus={() => setAt(i)} onClick={() => { if (!lock) onOpen(kind); }}
        ><Icon size={18} /><span className="tip" aria-hidden="true">{what}</span></button>
      ))}
    </div>
  );
}
