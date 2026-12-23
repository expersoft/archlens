import { useEffect, useRef, useState } from 'react';
import type { SummarySystem, ViewSpec } from './api';
import { fold } from './summary';

export interface SystemListProps {
  /** Do mais ligado para o menos, como o servidor manda. */
  systems: SummarySystem[];
  onOpen: (spec: ViewSpec, name: string) => void;
  /** A lista foi aberta a partir do mapa: a volta. */
  onBack?: () => void;
}

/** A lista que fica no lugar do mapa: os sistemas da visão, com filtro por nome. */
export function SystemList({ systems, onOpen, onBack }: SystemListProps) {
  const [filter, setFilter] = useState('');
  const box = useRef<HTMLInputElement>(null);
  // aberta a partir do mapa, o foco estava no que sumiu da tela
  const fromMap = useRef(!!onBack);
  useEffect(() => { if (fromMap.current) box.current?.focus(); }, []);
  const f = fold(filter);
  const found = systems.filter((s) => fold(s.name).includes(f));
  return (
    <div className="system-list">
      <div className="system-find">
        {onBack && <button type="button" onClick={onBack}>Voltar ao mapa</button>}
        <input ref={box} type="search" className="xfilter" aria-label="Filtrar pelo nome" placeholder="Filtrar pelo nome…" value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      {found.length > 0 ? (
        <ul className="hits">
          {found.map((s) => (
            <li key={s.id}><button type="button" onClick={() => onOpen(s.spec, s.name)}>{s.name}<span className="t">{s.links} {s.links === 1 ? 'ligação' : 'ligações'}</span></button></li>
          ))}
        </ul>
      ) : <p className="muted">Nenhum nome com “{filter.trim()}”.</p>}
    </div>
  );
}
