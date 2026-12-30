import type { Shown } from '../shown';

const OPTIONS: [Shown, string][] = [['saved', 'Gravado'], ['draft', 'Com mudanças'], ['side', 'Lado a lado']];

/** What the whole screen shows. While it waits for the other version the buttons stay, with the focus. */
export function ShownPicker({ shown, busy, onPick }: { shown: Shown; busy: boolean; onPick(s: Shown): void }) {
  return (
    <div className="seg shown-picker" role="group" aria-label="O que mostrar" aria-busy={busy || undefined}>
      {OPTIONS.map(([id, label]) => <button key={id} type="button" className={shown === id ? 'on' : ''} aria-pressed={shown === id} onClick={() => onPick(id)}>{label}</button>)}
    </div>
  );
}
