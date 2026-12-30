import type { Held } from '../api';

export interface HeldListProps {
  held: Held[];
  /** What the button does once it is another one: "É outro, criar". */
  verb: 'criar' | 'salvar';
  busy: boolean;
  onOpen(id: string): void;
  onDistinct(name: string): void;
}

export const said = ({ name, why, same, of }: Held) =>
  why === 'alias' ? `${name} é um nome antigo de ${of.name}. Dê outro nome.` : same ? `Já existe ${of.name}.` : `${name} é parecido com ${of.name}.`;

/** The names that were not taken, each with what can be done about it. */
export function HeldList({ held, verb, busy, onOpen, onDistinct }: HeldListProps) {
  if (!held.length) return null;
  return (
    <ul className="held" role="alert">
      {held.map((h) => (
        <li key={h.name}>
          <span>{said(h)}</span>
          <span className="held-acts">
            <button type="button" className="linkish" aria-label={`Abrir ${h.of.name}`} onClick={() => onOpen(h.of.id)}>Abrir</button>
            {h.why === 'alike' && <button type="button" className="linkish" disabled={busy} onClick={() => onDistinct(h.name)}>É outro, {verb}</button>}
          </span>
        </li>
      ))}
    </ul>
  );
}
