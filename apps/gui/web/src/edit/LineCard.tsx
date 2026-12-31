import { useEffect, useId, useRef, useState } from 'react';
import type { LineHelp, LineRel, LinkRef } from '../api';

export interface LineCardProps {
  help: LineHelp;
  /** It goes through elements the view does not show: nothing written says it by itself. */
  derived: boolean;
  /** What is written behind it: null, on its way; undefined, nobody here edits it. */
  rels: LineRel[] | null | undefined;
  /** Only the first ones came. */
  cut?: boolean;
  /** Who is left with no relationship without these. */
  alone(chosen: number[]): string[];
  /** The exclusion was made on this screen, so it can take it back. */
  canUndo(rel: LinkRef): boolean;
  busy: boolean; wait?: string; error: string | null;
  onRemove(rels: LinkRef[]): void; onUndo(rel: LinkRef): void;
  /** Without it, the page has no glossary to open. */
  onGlossary?(): void; onClose(): void;
}

const WHO: Partial<Record<LineRel['origin'], string>> = { tela: 'criada no rascunho', chat: 'proposta pelo chat', ambos: 'criada no rascunho' };
const NONE: number[] = [];

/** What a line says and, for who edits, the relationships behind it. */
export function LineCard({ help, derived, rels, cut, alone, canUndo, busy, wait, error, onRemove, onUndo, onGlossary, onClose }: LineCardProps) {
  const id = useId();
  const [picked, setPicked] = useState<number[]>(NONE);
  // read again: what was ticked may not be the same any more
  // biome-ignore lint/correctness/useExhaustiveDependencies: another reading is what unticks them
  useEffect(() => setPicked(NONE), [rels]);
  /** A second click asks for nothing. */
  const sent = useRef(false);
  useEffect(() => { if (!busy) sent.current = false; }, [busy, error, rels]);

  const list = rels ?? [], one = !derived && list.length === 1;
  const free = (r: LineRel) => !r.leaving && !r.locked;
  const chosen = one ? (free(list[0]) ? [0] : NONE) : picked.filter((i) => list[i] && free(list[i]));
  const left = alone(chosen);
  const once = (run: () => void) => { if (busy || wait || sent.current) return; sent.current = true; run(); };
  const about = (r: LineRel) => [r.ref.description, r.ref.technology, WHO[r.origin], r.leaving && 'sai com o rascunho'].filter(Boolean).join(', ');
  const more = (r: LineRel) => (
    <>
      {about(r) && <small>{about(r)}</small>}
      {r.locked && <small className="card-err">{r.locked}</small>}
      {r.leaving && canUndo(r.ref) && <button type="button" className="linkish" disabled={busy || !!wait} onClick={() => once(() => onUndo(r.ref))}>Desfazer a exclusão</button>}
    </>
  );
  return (
    <div className="card-line">
      <h3>{help.sentence}</h3>
      {help.title && <p className="card-note">{help.title}</p>}
      {help.meaning && <p>{help.meaning}</p>}
      {help.c4 && <p>{help.c4}</p>}
      {help.reading && <p>{help.reading}</p>}
      {help.impact && <p>{help.impact}</p>}
      {derived && (rels ? <p>Esta linha não está gravada: resume o caminho abaixo.</p> : help.derived && <p>{help.derived}</p>)}
      {rels === null && !error && <p className="card-note" role="status">Vendo o que está gravado…</p>}
      {rels && !list.length && <p>Esta linha não está gravada: vem do lugar do elemento, dentro do outro. Não há o que excluir.</p>}
      {one && <div className="card-rel">{more(list[0])}</div>}
      {!one && list.length > 0 && (
        <fieldset className="card-rels">
          <legend>{derived ? 'O caminho' : `${list.length} ligações nesta linha`}</legend>
          {list.map((r, i) => (
            // the same relationship may come twice only with another text
            // biome-ignore lint/suspicious/noArrayIndexKey: the list is read whole
            <div key={i} className="card-rel">
              <label htmlFor={`${id}${i}`}>
                <input id={`${id}${i}`} type="checkbox" checked={chosen.includes(i)} disabled={busy || !free(r)} onChange={() => setPicked((p) => (p.includes(i) ? p.filter((x) => x !== i) : [...p, i]))} />
                <span>{r.sentence}</span>
              </label>
              {more(r)}
            </div>
          ))}
        </fieldset>
      )}
      {cut && <p className="card-note">Há mais ligações nesta linha do que cabem aqui. Abra uma visão mais detalhada para ver todas.</p>}
      {left.length > 0 && <p className="card-write" role="status">{left.length === 1 ? `${left[0]} fica` : `${left.slice(0, -1).join(', ')} e ${left.at(-1)} ficam`} sem nenhuma ligação.</p>}
      {error && <p className="card-err" role="alert">{error}</p>}
      {rels && wait && <p className="card-note" role="status">{wait}</p>}
      <div className="card-acts">
        {onGlossary && <button type="button" className="linkish" onClick={onGlossary}>Como ler este tipo de relação?</button>}
        <button type="button" data-autofocus onClick={onClose}>Fechar</button>
        {list.some(free) && <button type="button" className="danger" disabled={busy || !!wait || !chosen.length} onClick={() => once(() => onRemove(chosen.map((i) => list[i].ref)))}>{busy ? 'Guardando…' : chosen.length > 1 ? `Excluir ${chosen.length}` : 'Excluir'}</button>}
      </div>
    </div>
  );
}
