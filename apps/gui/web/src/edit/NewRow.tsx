import { useId, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import type { Catalog, Palette } from '../api';
import { useStore } from '../draft/useStore';
import { CloseIcon } from '../icons';
import { iconAt, typeName } from './palette';
import { typeAt, whereText, type Offer } from './places';
import { namesOf, type CreateQueue } from './queue';
import { Symbol } from './Symbol';

export interface NewRowProps {
  queue: CreateQueue; offer: Offer; catalog: Catalog; palette: Palette;
  /** The text it begins with: this row may leave the screen and come back. */
  start: string;
  startType: number;
  /** The chat holds the draft: what is created goes in later. */
  waiting: boolean;
  onText(text: string): void; onType(n: number): void; onClose(): void;
}

/** One name after another, in the tree, where they will be: Enter creates and goes on. Three rows high, always. */
export function NewRow({ queue, offer, catalog, palette, start, startType, waiting, onText, onType, onClose }: NewRowProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(start);
  const [n, setN] = useState(startType);
  const { error, also } = useStore(queue);
  const type = offer.types[n];
  const write = (t: string) => { setText(t); onText(t); };
  const create = () => {
    const names = namesOf(text);
    input.current?.focus();
    if (names.length && queue.add(names, offer, type)) write('');
  };
  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation(); // the arrows and the letters are of the text, not of the tree
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    if (e.key === 'Enter' && e.target === input.current) { e.preventDefault(); create(); }
  };
  const onPaste = (e: ClipboardEvent) => {
    const names = namesOf(e.clipboardData.getData('text'));
    if (names.length < 2) return;
    e.preventDefault();
    queue.add(names, offer, type);
  };
  const note = (error && !error.names.length ? error.text : null)
    ?? (waiting ? 'Entram quando o chat terminar.' : null)
    ?? (also.length ? also.map((o) => `Também existe ${o.name} (${typeName(palette, o.type)}).`).join(' ') : null);
  const where = whereText(type, offer.place, catalog);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: what is written here never reaches the keys and the clicks of the tree
    <div className="new-row" onKeyDown={onKeyDown} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <input ref={input} aria-label="Nome" aria-describedby={`${id}w`} placeholder="Nome" autoComplete="off" value={text} onChange={(e) => write(e.target.value)} onPaste={onPaste} />
      <div className="new-row-type">
        <Symbol icon={iconAt(type, offer.place)} />
        {offer.types.length > 1
          ? <select aria-label="Tipo" value={n} onChange={(e) => { const to = Number(e.target.value); setN(to); onType(to); }}>{offer.types.map((t, i) => <option key={typeAt(t, offer.place)} value={i}>{typeAt(t, offer.place)}</option>)}</select>
          : <span className="at-label">{typeAt(type, offer.place)}</span>}
        <button type="button" onClick={create}>Criar</button>
        <button type="button" className="x" aria-label="Encerrar a criação" title="Encerrar (Esc)" onClick={onClose}><CloseIcon size={14} /></button>
      </div>
      <p id={`${id}w`} className={note ? 'new-row-note' : undefined} title={note ?? where} role="status">{note ?? where}</p>
    </div>
  );
}
