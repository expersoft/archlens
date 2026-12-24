import { useEffect, useRef, useState } from 'react';
import type { SummarySystem, ViewSpec } from './api';
import { fold } from './summary';

export interface SystemListProps {
  /** Do mais ligado para o menos, como o servidor manda. */
  systems: SummarySystem[];
  onOpen: (spec: ViewSpec, name: string) => void;
  /** A lista foi aberta a partir do mapa: a volta. */
  onBack?: () => void;
  title?: string;
  /** O que dizer quando não há nada para listar, com ou sem filtro. */
  empty?: string;
  disabled?: boolean;
}

/** A lista que fica no lugar do mapa: os sistemas da visão, com filtro por nome. */
export function SystemList({ systems, onOpen, onBack, title, empty, disabled }: SystemListProps) {
  const [filter, setFilter] = useState('');
  const box = useRef<HTMLInputElement>(null);
  // aberta a partir do mapa, o foco estava no que sumiu da tela
  const fromMap = useRef(!!onBack);
  useEffect(() => { if (fromMap.current) box.current?.focus(); }, []);
  const f = fold(filter);
  const found = systems.filter((s) => fold(s.name).includes(f));
  return (
    <div className="system-list">
      {title && <h2>{title}</h2>}
      <div className="system-find">
        {onBack && <button type="button" disabled={disabled} onClick={onBack}>Voltar ao mapa</button>}
        <input ref={box} disabled={disabled} type="search" className="xfilter" aria-label="Filtrar pelo nome" placeholder="Filtrar pelo nome…" value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      {found.length > 0 ? (
        <ul className="hits">
          {found.map((s) => (
            <li key={s.id}><button type="button" disabled={disabled} onClick={() => onOpen(s.spec, s.name)}>{s.name}<span className="t">{s.links} {s.links === 1 ? 'ligação' : 'ligações'}</span></button></li>
          ))}
        </ul>
      ) : <p className="muted">{systems.length === 0 && empty ? empty : `Nenhum nome com “${filter.trim()}”.`}</p>}
    </div>
  );
}
