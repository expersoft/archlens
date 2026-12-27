import { useEffect, useRef, type KeyboardEvent } from 'react';
import type { ApplyStepId, Behind, BuiltView, PlanApplyResult } from '../api';
import { CheckIcon, CloseIcon } from '../icons';
import { behindText, REFRESH } from './behind';

/** A step of the apply as the checklist shows it. */
export interface ApplyStepView {
  id: ApplyStepId;
  label: string;
  state: 'pending' | 'running' | 'done' | 'failed';
  /** The connector's write ("commit a1b2c3d", the folder), "k de n" of the views, or the failure's message. */
  detail?: string;
}

export interface ApplyDialogProps {
  /** confirm: the last stop before writing; running: the checklist, nothing to click; done/failed: the end, Fechar. */
  phase: 'confirm' | 'running' | 'done' | 'failed';
  /** "+N ~N −N" of the plan shown. */
  summary: string;
  /** What the window does, when it is not applying a plan: updating the saved files, over a base already written. */
  title?: string;
  /** Titles of the saved views the plan touches. */
  views: string[];
  steps: ApplyStepView[];
  /** How many changes are applied. */
  count: number;
  result?: PlanApplyResult;
  /** Why the apply stopped, and whether the base had been written by then. */
  failure?: { message: string; written: boolean };
  busy?: boolean;
  error?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
  /** Offered with a write refusal that planning again solves. */
  onReplan?: () => void;
  /** The saved files behind the base, told at the end with the button that updates them (`onRefresh`). */
  behind?: Behind[];
  onRefresh?: () => void;
  onClose: () => void;
}

const FOCUSABLE = 'button:not([disabled]),[href],input:not([disabled]),[tabindex]:not([tabindex="-1"])';
const MARK: Record<ApplyStepView['state'], JSX.Element | null> = { pending: null, running: null, done: <CheckIcon size={14} />, failed: <CloseIcon size={14} /> };

const changes = (n: number) => `${n} ${n === 1 ? 'mudança' : 'mudanças'}`;
const text = (v: unknown) => (typeof v === 'string' ? v : '');

const named = (views: BuiltView[]) => views.map((v) => (v.reason ? `${v.title} (${v.reason})` : v.title)).join('; ');

/** What the apply did, as the GUI showed it after Aplicar: the round, the commit, the views regenerated and their alerts. */
function Summary({ result }: { result: PlanApplyResult }) {
  const { entry, build, commit } = result;
  const keys = new Set((build?.results ?? []).map((r) => r.key));
  return (
    <ul className="apply-sum">
      {entry && <li>Rodada{text(entry.id) && ` ${text(entry.id)}`}: <b>{text(entry.summary)}</b></li>}
      {commit && <li>Commit {commit.slice(0, 7)}</li>}
      {build && !build.error && (build.available
        ? <li>{keys.size} visão(ões) regerada(s) · {build.problems} alerta(s) de legibilidade</li>
        : <li>Visões salvas regeradas sem a checagem visual{build.reason ? ` (${build.reason})` : ''}</li>)}
      {!!build?.summarized?.length && <li>Como mapa resumido: {named(build.summarized)}</li>}
      {!!build?.failed?.length && <li>Fora da página: {named(build.failed)}</li>}
    </ul>
  );
}

/**
 * The window of Aplicar, centered over everything: the confirmation, then the checklist of the steps while the base is
 * written (no Cancelar: a write is not stopped halfway), and the end with Fechar.
 */
export function ApplyDialog({ phase, title: given, summary, views, steps, count, result, failure, busy, error, onConfirm, onCancel, onReplan, behind, onRefresh, onClose }: ApplyDialogProps) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    root.current?.focus();
    return () => back?.focus?.();
  }, []);
  // A phase change unmounts the focused button (Confirmar e aplicar): the focus goes back to the window, never behind it.
  useEffect(() => {
    const el = root.current;
    if (el && !el.contains(document.activeElement)) el.focus();
  }, [phase]);
  const confirming = phase === 'confirm';
  const ended = phase === 'done' || phase === 'failed';
  const title = given ?? (confirming ? 'Confirmar a aplicação' : `Aplicando ${changes(count)} na base`);
  const failedStep = steps.some((s) => s.state === 'failed');

  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      if (confirming && !busy) onCancel();
      else if (ended) onClose();
      return;
    }
    if (ev.key !== 'Tab' || !root.current) return;
    const items = Array.from(root.current.querySelectorAll<HTMLElement>(FOCUSABLE));
    if (items.length === 0) { ev.preventDefault(); return; }
    const first = items[0], last = items[items.length - 1];
    if (ev.shiftKey && (document.activeElement === first || document.activeElement === root.current)) { ev.preventDefault(); last.focus(); }
    else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
  };

  return (
    <div className="apply-veil">
      <div className="apply-dialog" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={root} onKeyDown={onKey}>
        {confirming ? (
          <>
            <p>Aplicar grava este plano na base: <b>{summary}</b></p>
            {views.length > 0 && (
              <>
                <p className="meta">Visões afetadas</p>
                <ul>{views.map((v) => <li key={v}>{v}</li>)}</ul>
              </>
            )}
            {error && <p className="err">{error}</p>}
            <div className="acts">
              <button type="button" className="on" disabled={busy} onClick={onConfirm}>Confirmar e aplicar</button>
              {onReplan && <button type="button" disabled={busy} onClick={onReplan}>Replanejar</button>}
              <button type="button" disabled={busy} onClick={onCancel}>Cancelar</button>
            </div>
          </>
        ) : (
          <>
            <h3 className="apply-t">{title}</h3>
            <ol className="apply-steps">
              {steps.map((s) => {
                const detail = s.detail ?? (s.state === 'failed' ? failure?.message : undefined);
                return (
                  <li key={s.id} className={s.state} aria-busy={s.state === 'running' ? true : undefined}>
                    <span className="apply-mk" aria-hidden={s.state === 'running' || s.state === 'pending' ? true : undefined}>
                      {s.state === 'running' ? <span className="apply-spin" /> : MARK[s.state]}
                    </span>
                    <span className="apply-l">{s.label}</span>
                    {detail && <span className="apply-d">{detail}</span>}
                  </li>
                );
              })}
            </ol>
            {ended && result && <Summary result={result} />}
            {phase === 'failed' && !failedStep && given && <p className="err">{failure?.message}</p>}
            {phase === 'failed' && failure?.written && (
              <p className="warn">{given ? 'A base continua gravada.' : failedStep ? 'A base foi gravada; o que falhou depois dela está na etapa em vermelho.' : `A base foi gravada, mas algo falhou depois: ${failure.message}`}</p>
            )}
            {ended && !!behind?.length && <p className="note">{behindText(behind)}</p>}
            {ended && result?.entry && result.notesDraftNeeded && <p className="meta">A seguir: o chat propõe as notas de interpretação</p>}
            {ended && (
              <div className="acts">
                {!!behind?.length && onRefresh && <button type="button" disabled={busy} onClick={onRefresh}>{REFRESH}</button>}
                <button type="button" className="on" onClick={onClose}>Fechar</button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
