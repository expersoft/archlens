import { useId, useState, type KeyboardEvent } from 'react';
import type { Held } from '../api';
import { HeldList } from './Held';

export const NO_NAME = 'Dê um nome ao elemento.';
export interface EditCardProps {
  start: { name: string; description: string };
  busy: boolean;
  /** Why it waits, when it is not for its own writing. */
  wait?: string;
  error: string | null;
  held: Held[];
  onSave(name: string, description: string, distinct?: boolean): void;
  onCancel(): void;
  onDirty(d: boolean): void;
  onOpen(id: string): void;
  /** The names left out no longer say anything of what is typed. */
  onForget?(): void;
}

/** Name and description. */
export function EditCard({ start, busy, wait, error, held, onSave, onCancel, onDirty, onOpen, onForget }: EditCardProps) {
  const id = useId();
  const [name, setName] = useState(start.name);
  const [text, setText] = useState(start.description);
  const [empty, setEmpty] = useState(false);
  const stop = busy || !!wait;
  const typed = (n: string, t: string) => { setName(n); setText(t); setEmpty(false); onDirty(n !== start.name || t !== start.description); if (n !== name) onForget?.(); };
  const save = (distinct?: boolean) => {
    if (stop) return;
    if (!name.trim()) { setEmpty(true); return; }
    if (distinct) onSave(name, text, true); else onSave(name, text);
  };
  const enter = (e: KeyboardEvent) => e.key === 'Enter' && !e.nativeEvent.isComposing;
  const problem = empty ? NO_NAME : error;
  return (
    <form className="card-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <label htmlFor={`${id}n`}>Nome</label>
      <input
        id={`${id}n`} value={name} autoComplete="off" readOnly={busy} aria-invalid={empty || undefined} aria-describedby={problem ? `${id}e` : undefined}
        onChange={(e) => typed(e.target.value, text)} onKeyDown={(e) => { if (enter(e)) { e.preventDefault(); save(); } }}
      />
      <label htmlFor={`${id}d`}>Descrição</label>
      <textarea
        id={`${id}d`} rows={3} value={text} readOnly={busy}
        onChange={(e) => typed(name, e.target.value)} onKeyDown={(e) => { if (enter(e) && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); } }}
      />
      {problem && <p id={`${id}e`} className="card-err" role="alert">{problem}</p>}
      {held.some((h) => h.name === name.trim()) && <HeldList held={held} verb="salvar" busy={stop} onOpen={onOpen} onDistinct={() => save(true)} />}
      {wait && <p className="card-note" role="status">{wait}</p>}
      <div className="card-acts">
        <button type="button" onClick={onCancel}>Cancelar</button>
        <button type="submit" className="primary" disabled={stop}>{busy ? 'Guardando…' : 'Salvar'}</button>
      </div>
    </form>
  );
}
