import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { FindHit } from '../api';
import { typeHint } from '../labels';

export interface LinkStripProps {
  /** Who is being linked. */
  name: string;
  /** Why the last one chosen cannot be. */
  error: string | null;
  hidden: boolean;
  /** The search takes the focus as it opens. */
  focus: boolean;
  /** Those that may be the other end, by name. */
  find(q: string): Promise<FindHit[]>;
  /** Where each one is: its parent, or its unit. */
  placeOf(id: string): string | undefined;
  /** False: the open view does not show it. */
  drawn(id: string): boolean;
  onPick(id: string): void;
  onCancel(): void;
}

const PAUSE = 180;
/** The server gives one more when there are others. */
const SHOWN = 50;

/** Over the diagram, while the other end is chosen: there, in the tree or by its name here. */
export function LinkStrip({ name, error, hidden, focus, find, placeOf, drawn, onPick, onCancel }: LinkStripProps) {
  const id = useId();
  const [q, setQ] = useState('');
  const [got, setGot] = useState<{ q: string; hits: FindHit[]; error?: string } | null>(null);
  const [at, setAt] = useState(0);
  const field = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null);
  const ask = useRef(find);
  ask.current = find;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only as it opens
  useEffect(() => { if (focus) field.current?.focus({ preventScroll: true }); }, []);
  const text = q.trim();
  useEffect(() => {
    if (!text) { setGot(null); return undefined; }
    let dead = false;
    const t = setTimeout(() => {
      ask.current(text).then(
        (hits) => { if (!dead) { setGot({ q: text, hits }); setAt(0); } },
        (e: unknown) => { if (!dead) setGot({ q: text, hits: [], error: e instanceof Error ? e.message : String(e) }); },
      );
    }, PAUSE);
    return () => { dead = true; clearTimeout(t); };
  }, [text]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the active one is what scrolls
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' }); }, [at]);

  const all = got && text ? got.hits : [], hits = all.slice(0, SHOWN);
  // an answer of what was written before is not chosen by Enter
  const fresh = got?.q === text;
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') onCancel();
    else if (e.key === 'ArrowDown' && hits.length) setAt((at + 1) % hits.length);
    else if (e.key === 'ArrowUp' && hits.length) setAt((at - 1 + hits.length) % hits.length);
    else if (e.key === 'Enter' && !e.nativeEvent.isComposing) { if (fresh && !e.repeat && hits[at]) onPick(hits[at].id); } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys are of what has the focus in it
    <section className="link-strip" aria-label="Ligar" hidden={hidden} onKeyDown={onKey}>
      <p id={`${id}t`}>Escolha a quem <b>{name}</b> se liga: no diagrama, na árvore ou pelo nome.</p>
      <div className="link-find">
        <input
          ref={field} type="search" role="combobox" aria-labelledby={`${id}t`} aria-expanded={hits.length > 0} aria-controls={`${id}l`} aria-autocomplete="list"
          aria-activedescendant={hits[at] ? `${id}o${at}` : undefined} placeholder="Nome do elemento" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)}
        />
        <button type="button" onClick={onCancel}>Cancelar</button>
      </div>
      {error && <p className="card-err" role="alert">{error}</p>}
      {got?.error && <p className="card-err" role="alert">{got.error}</p>}
      {got && fresh && !got.error && !hits.length && <p className="card-note" role="status">Nenhum outro elemento com esse nome.</p>}
      <div ref={list} className="link-list" id={`${id}l`} role="listbox" aria-label="Elementos" hidden={!hits.length}>
        {hits.map((h, i) => {
          const where = placeOf(h.id);
          return (
            // biome-ignore lint/a11y/useKeyWithClickEvents: the field treats the keyboard
            // biome-ignore lint/a11y/useFocusableInteractive: the focus stays in the field
            <div key={h.id} id={`${id}o${i}`} role="option" aria-selected={i === at} onClick={() => onPick(h.id)}>
              <span>{h.name}</span> <small>{[typeHint(h), where && `em ${where}`, !drawn(h.id) && 'fora desta visão'].filter(Boolean).join(', ')}</small>
            </div>
          );
        })}
      </div>
      {all.length > SHOWN && <p className="card-note" role="status">Mostrando {SHOWN}. Escreva mais do nome, ou também onde ele está.</p>}
    </section>
  );
}
