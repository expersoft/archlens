import { useState } from 'react';
import type { ViewSummary } from './api';
import { countText, elapsedText, reasonText } from './summary';

export interface SummaryBarProps {
  summary: ViewSummary;
  /** A visão completa está sendo desenhada e entra sozinha no lugar do resumo. */
  pending: boolean;
  /** Há quanto tempo "Desenhar tudo mesmo assim" está em andamento. */
  elapsedMs: number;
  /** "Desenhar tudo mesmo assim" em andamento. */
  drawing: boolean;
  error: string | null;
  /** Abre a visão recortada nas unidades escolhidas (os ids delas). */
  onOpen: (ids: string[]) => void;
  /** Ausentes numa tela que não desenha a completa (a prévia do Planejar). */
  onDrawAll?: () => void;
  onCancel?: () => void;
  /** Abre a lista de sistemas ("Sem unidade" não se recorta); `from` é o controle que a abriu. */
  onList?: (from: HTMLElement) => void;
  /** A completa já está na tela; a barra só continua para quem a estava usando, até ser fechada. */
  done?: { label: string; onClose: () => void };
  /** A tela está carregando outra coisa: nada da barra responde. */
  disabled?: boolean;
  /** Uma navegação está carregando: não começa um desenho que ela abortaria. */
  drawLocked?: boolean;
}

/**
 * Onde está o foco `at` dentro de `pane`: na escolha do que abrir ("pick"), no botão do desenho ("draw") ou em nenhum
 * dos dois (null).
 */
export function barFocus(pane: HTMLElement | null, at: Element | null): 'pick' | 'draw' | null {
  if (!at || !pane?.contains(at) || !at.closest('.summary-bar')) return null;
  return at.closest('[data-draw]') ? 'draw' : 'pick';
}

/** A barra de uma visão resumida: a nota, as unidades a abrir e o desenho completo. */
export function SummaryBar({ summary, pending, elapsedMs, drawing, error, onOpen, onDrawAll, onCancel, onList, done, disabled, drawLocked }: SummaryBarProps) {
  const [picked, setPicked] = useState<string[]>([]);
  const units = summary.kind === 'map' ? summary.units : [];
  const problem = drawing || done ? null : error ?? reasonText(summary.reason);
  const waiting = pending && !drawing && !done;
  // na ordem do mapa, qualquer que seja a dos cliques
  const chosen = units.filter((u) => picked.includes(u.id)).map((u) => u.id);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  return (
    <section className="summary-bar" aria-label="Visão resumida">
      <p className="summary-note" role="status">
        <b>{done ? 'Visão completa desenhada' : summary.note}</b>
        {waiting && <span className="muted"> A visão completa está sendo desenhada e aparece aqui quando ficar pronta.</span>}
        {drawing && <span className="muted"> Desenhando tudo: pode levar alguns minutos. Se outro desenho grande estiver na frente, este espera a vez.</span>}
        {problem && <span className="summary-err"> {problem}</span>}
      </p>
      {units.length > 0 && (
        <fieldset className="summary-units" disabled={disabled} aria-label="Escolher o que abrir">
          {units.map((u) => (u.spec ? (
            <label key={u.id}>
              <input type="checkbox" checked={picked.includes(u.id)} onChange={() => toggle(u.id)} />
              {u.name} <span className="muted">{countText(u)}</span>
            </label>
          ) : onList && (
            <button key={u.id} type="button" className="linkish" onClick={(e) => onList(e.currentTarget)}>{u.name} <span className="muted">{countText(u)}</span></button>
          )))}
        </fieldset>
      )}
      {units.length > 0 && summary.along && <p className="summary-along muted">{summary.along}</p>}
      <div className="summary-acts">
        {units.length > 0 && (
          <button type="button" disabled={disabled || chosen.length === 0} onClick={() => onOpen(chosen)}>Abrir seleção</button>
        )}
        {/* Um botão só, que muda de papel: o foco do teclado não se perde quando o desenho começa, para ou termina. O
            segundo clique de um clique duplo não conta, senão cancelaria o que o primeiro começou. */}
        {(done || (onDrawAll && !waiting)) && (
          <button type="button" data-draw="" disabled={disabled || (drawLocked && !done && !drawing)} onClick={(e) => { if (e.detail < 2) (done ? done.onClose : drawing ? onCancel : onDrawAll)?.(); }}>
            {done ? done.label : drawing ? 'Cancelar' : 'Desenhar tudo mesmo assim'}
          </button>
        )}
        {drawing && <span className="summary-time"><span className="muted">Desenhando há</span> <span>{elapsedText(elapsedMs)}</span></span>}
      </div>
    </section>
  );
}
