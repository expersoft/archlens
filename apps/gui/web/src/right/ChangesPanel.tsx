import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Draft, Held, PlanPreviewResult, ScreenEdit, ViewSpec } from '../api';
import { CHANGE } from '../changeView';
import type { Applying } from '../draft/apply';
import { behindNow } from '../draft/conversation';
import type { DraftSession } from '../draft/session';
import { useStore } from '../draft/useStore';
import { HeldList } from '../edit/Held';
import { ChangesIcon, CheckIcon, DownloadIcon, ListIcon, OpenIcon, TrashIcon } from '../icons';
import { lostApply } from '../lost';
import { ApplyDialog } from '../plan/ApplyDialog';
import { DeltaPanel } from '../plan/DeltaPanel';
import { hasChanges } from '../plan/draftStore';
import type { Lock } from '../plan/lock';
import { ScreenConflictDialog } from '../plan/ScreenConflictDialog';
import { PlanDialog } from './PlanDialog';

export interface ChangesPanelProps {
  base: string;
  session: DraftSession;
  applying: Applying;
  /** What the draft on screen changes; null while it is read, or when it failed (`error`). */
  result: PlanPreviewResult | null;
  error: string | null;
  lock: Lock;
  mayApply: boolean;
  /** Since when there is no contact with the base: nothing is written until it is back. */
  lost?: string;
  selected: string | null;
  onPick(id: string): void;
  /** Before a creation is undone; false: not now. */
  mayUncreate?(id: string): boolean;
  onOpenView(spec: ViewSpec, title: string): void;
}

export const TOO_BIG = 'o rascunho não cabe no navegador; baixe-o para não perder o trabalho';
const UNREADABLE = 'O rascunho salvo neste navegador está ilegível. Descarte-o para começar outro, ou abra um que você tenha baixado.';
const NOTHING = 'Nada mudou ainda. Peça uma mudança na Conversa ou edite um elemento em Detalhes.';
const REPLACE = 'Substituir o rascunho atual pelo do arquivo? O atual se perde se não foi baixado.';
const DISCARD = 'Descartar o rascunho atual? Ele se perde se não foi baixado.';
const ROUND_RUNNING = 'aguarde a rodada em andamento terminar antes de aplicar';
const WRITING = 'aguarde a edição da tela ser gravada';
const CONFLICT = 'O chat quer mudar algo que você editou; responda o aviso antes de aplicar';
const REFRESHING = 'Atualizando os arquivos salvos';
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

const readText = (f: File) => new Promise<string>((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result));
  r.onerror = () => rej(new Error('não foi possível ler o arquivo'));
  r.readAsText(f);
});

/** Saves the draft as a file of the person's. */
export function download(base: string, draft: Draft): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `archlens-draft-${base}-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** What the draft changes, with what is done to the whole of it: open, save, discard, apply. */
export function ChangesPanel({ base, session, applying, result, error, lock, mayApply, lost, selected, onPick, mayUncreate, onOpenView }: ChangesPanelProps) {
  const { draft, chat, conflicts, stored, unreadable } = useStore(session);
  const { open, run, error: applyError, replannable } = useStore(applying);
  const [plan, setPlan] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  /** The name tried for an element whose own was taken, when it is another's too. */
  const [held, setHeld] = useState<Held[]>([]);
  const changed = hasChanges(draft);
  // the list of before stays while the next one is read; only `result` vouches for the draft
  const last = useRef<PlanPreviewResult | null>(null);
  if (result) last.current = result;
  if (!changed) last.current = null;
  const listed = last.current;
  const writing = lock === 'save';

  const reason = lost ? lostApply(lost) : lock === 'chat' || lock === true ? ROUND_RUNNING : writing ? WRITING : conflicts.length ? CONFLICT
    : !changed || !result ? (error ? 'a prévia falhou; tente de novo' : 'nada planejado para aplicar')
      : result.questions.length ? 'responda as perguntas abertas antes de aplicar' : result.opsHash ? undefined : 'o plano ainda não está final';

  const edit = async (op: ScreenEdit) => {
    setEditError(null);
    setHeld([]);
    const r = await session.edit(op);
    if (r.ok) setHeld(r.held ?? []); else setEditError(r.error);
  };
  const upload = async (file: File) => {
    try { await session.upload(await readText(file), () => window.confirm(REPLACE)); }
    catch (e) { session.note({ text: '', error: errMsg(e) }); }
  };
  const conflict = conflicts[0];
  const affected = listed?.affected ?? [];

  return (
    <div className="changes">
      <div className="toolbar">
        <label className="filebtn" title="Abrir um rascunho salvo (.json)">
          <OpenIcon size={16} />Abrir
          <input type="file" accept="application/json,.json" aria-label="Abrir rascunho" disabled={writing} onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void upload(f);
          }} />
        </label>
        <button type="button" aria-label="Salvar rascunho" title="Salvar o rascunho num arquivo .json" disabled={!draft} onClick={() => draft && download(base, draft)}><DownloadIcon size={16} />Salvar</button>
        <button type="button" aria-label="Descartar rascunho" disabled={(!draft && !unreadable) || writing} title={writing ? WRITING : undefined} onClick={() => { if (window.confirm(DISCARD)) session.discard(); }}><TrashIcon size={16} />Descartar</button>
        {mayApply && <button type="button" className="primary" disabled={!!reason} title={reason} onClick={applying.start}><CheckIcon size={16} />Aplicar</button>}
      </div>
      {unreadable && <p className="warn plan-notice" role="alert">{UNREADABLE}</p>}
      {stored === 'too-big' && <p className="warn plan-notice" role="alert">{TOO_BIG}</p>}
      {error && changed && <p className="warn plan-notice" role="alert">{error}</p>}
      {result?.warning && <p className="warn plan-notice" role="status">{result.warning}</p>}
      {conflict && (
        <ScreenConflictDialog key={`${conflict.id}:${conflict.field}`} conflict={conflict} nodeName={listed?.changes.find((c) => c.id === conflict.id)?.name ?? conflict.id} locked={lock} of={conflicts.length}
          onChoose={(choice) => void edit({ op: 'resolve', id: conflict.id, field: conflict.field, choice })} onRename={(name) => void edit({ op: 'rename', id: conflict.id, name })}>
          <HeldList held={held} verb="salvar" busy={!!lock} onOpen={onPick} onDistinct={(name) => void edit({ op: 'rename', id: conflict.id, name, distinct: true })} />
        </ScreenConflictDialog>
      )}
      {editError && <p className="warn plan-notice" role="alert">{editError}</p>}
      {!changed ? !unreadable && <p className="meta delta-empty">{NOTHING}</p> : (
        <div className="changes-body">
          <div className="acts">
            <button type="button" onClick={() => onOpenView(CHANGE, CHANGE.title)}><ChangesIcon size={16} />{CHANGE.title}</button>
            {listed?.report && <button type="button" onClick={() => setPlan(true)}><ListIcon size={16} />Ver o plano</button>}
          </div>
          {listed ? <DeltaPanel result={listed} selected={selected} onPick={onPick} onUndo={(id, field) => { if (field !== 'create' || mayUncreate?.(id) !== false) void edit({ op: 'undo', id, field }); }} onUnlink={(rel) => void edit({ op: 'undo-link', rel })} onAnswer={(key, resolution) => void edit({ op: 'answer', key, resolution })} locked={lock} />
            : !error && <p className="meta delta-empty">Calculando o que muda…</p>}
          {affected.length > 0 && (
            <section className="affected">
              <h3>Visões salvas afetadas ({affected.length})</h3>
              <ul aria-label="Visões salvas afetadas">
                {affected.map((v) => (
                  <li key={v.key}>{v.error ? <>{v.title}<span className="meta">{v.error}</span></> : <button type="button" className="linkish" onClick={() => onOpenView(v.spec, v.title)}>{v.title}</button>}</li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
      {plan && listed?.report && <PlanDialog text={listed.report} onClose={() => setPlan(false)} />}
      {/* over everything, whatever tab is on screen: the conversation also starts it */}
      {open && (run || result) && createPortal(
        <ApplyDialog phase={run?.phase ?? 'confirm'} title={run?.kind === 'refresh' ? REFRESHING : undefined} summary={result?.summary ?? ''} views={affected.filter((v) => !v.error).map((v) => v.title)}
          steps={run?.steps ?? []} count={run?.count ?? result?.changes.length ?? 0} result={run?.result} failure={run?.failure}
          busy={writing || (!run && !!reason && !replannable)} error={applyError} onConfirm={() => { if (result?.opsHash) void applying.apply({ opsHash: result.opsHash, count: result.changes.length }); }} onCancel={applying.cancel}
          onReplan={replannable ? () => void applying.replan() : undefined}
          behind={behindNow(chat)} onRefresh={() => void applying.refresh()} onClose={applying.close} />, document.body)}
    </div>
  );
}
