import { useRef, useState, type KeyboardEvent } from 'react';
import type { EditStatus } from '../api';
import { CheckIcon } from '../icons';
import { LIFE } from './life';

export interface LifeCardProps {
  name: string; status: EditStatus; busy: boolean; wait?: string; error: string | null;
  onPick(s: EditStatus): void;
}

/** The life cycle: a click is enough; what takes it out of the views asks first, which the dots say. */
export function LifeCard({ name, status, busy, wait, error, onPick }: LifeCardProps) {
  const [at, setAt] = useState(() => Math.max(0, LIFE.findIndex(([s]) => s === status)));
  const list = useRef<HTMLDivElement>(null);
  const stop = busy || !!wait;
  const onKey = (e: KeyboardEvent) => {
    const to = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: LIFE.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const n = (to + LIFE.length) % LIFE.length;
    setAt(n);
    list.current?.querySelectorAll('button')[n]?.focus();
  };
  return (
    <>
      <div ref={list} className="card-life" role="radiogroup" aria-label={`Ciclo de vida de ${name}`} onKeyDown={onKey}>
        {LIFE.map(([s, label], i) => (
          // biome-ignore lint/a11y/useSemanticElements: the arrows move without choosing, since choosing already saves
          <button
            key={s} type="button" role="radio" aria-checked={s === status} tabIndex={i === at ? 0 : -1} {...(i === at ? { 'data-autofocus': true } : {})}
            aria-disabled={stop || undefined} onFocus={() => setAt(i)} onClick={() => { if (!stop) onPick(s); }}
          ><span className={`dot ${s}`} aria-hidden="true" />{label}{s === 'retired' && s !== status && '…'}{s === status && <CheckIcon size={14} />}</button>
        ))}
      </div>
      {busy && <p className="card-note" role="status">Guardando…</p>}
      {wait && <p className="card-note" role="status">{wait}</p>}
      {error && <p className="card-err" role="alert">{error}</p>}
    </>
  );
}
