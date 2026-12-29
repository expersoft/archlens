import { useCallback, useEffect, useRef, useState } from 'react';
import { onSessionBack, type Draft, type PlanPreviewResult, type Quota, type ScreenEdit, type ViewSpec } from '../api';
import { QuotaNotice } from '../QuotaNotice';
import { ApplyDialog } from './ApplyDialog';
import type { Theme } from '../theme';
import { PlanPreview, type PreviewNav } from './PlanPreview';
import { DeltaPanel } from './DeltaPanel';
import { NodePanel } from './NodePanel';
import { ScreenConflictDialog } from './ScreenConflictDialog';
import type { Lock } from './lock';
import { useStoredState } from '../store';
import { PlanChat } from './PlanChat';
import { Split } from './Split';
import { InfoIcon } from '../icons';
import { hasChanges, TRIMMED } from './draftStore';
import { behindNow } from '../draft/conversation';
import { useStore, type DraftOwner } from '../draft/useStore';

const TOO_BIG = 'o rascunho não cabe no navegador; baixe-o para não perder o trabalho';
const REPLACE = 'Substituir o rascunho atual pelo do arquivo? O atual se perde se não foi baixado.';
const DISCARD_EDIT = 'Descartar a edição não confirmada?';
const DISCARD = 'Descartar o rascunho atual? Ele se perde se não foi baixado.';
const CLEAR_PENDING = 'Há decisão ou notas esperando resposta nesta conversa. Limpar mesmo assim? O rascunho do delta continua.';
const ROUND_RUNNING = 'aguarde a rodada em andamento terminar antes de aplicar';
const WRITING = 'aguarde a edição da tela ser gravada';
const PREVIEW_FAILED = 'a prévia falhou; tente de novo';
const CONFLICT = 'O chat quer mudar algo que você editou; responda o aviso antes de aplicar';
const OPEN_QUESTIONS = 'responda as perguntas abertas antes de aplicar';
const REFRESHING = 'Atualizando os arquivos salvos';
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

const addNew = (have: ViewSpec[], more: ViewSpec[]) => {
  const seen = new Set(have.map((x) => JSON.stringify(x)));
  return [...have, ...more.filter((x) => { const k = JSON.stringify(x); return !seen.has(k) && !!seen.add(k); })];
};

const today = () => new Date().toISOString().slice(0, 10);

const readText = (f: File) => new Promise<string>((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result));
  r.onerror = () => rej(new Error('não foi possível ler o arquivo'));
  r.readAsText(f);
});

function download(base: string, draft: Draft) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `archlens-draft-${base}-${today()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** The Planejar screen: conversation on the left, preview on the right. */
export interface PlanViewProps {
  /** Tema do diagrama (estado do App), repassado à prévia. */
  theme: Theme;
  onThemeChange?: (t: Theme) => void;
  /** O limite do dia, que o App guarda para as duas conversas. */
  quota?: Quota;
  /** The draft of the base, which this screen shows and changes but does not own. */
  owner: DraftOwner;
  /** Planejar is on screen: its shortcuts listen only then. */
  active?: boolean;
  /** The preview's notation and flip, for the top bar's ArchiMate | C4. */
  onNav?: (nav: PreviewNav) => void;
  /** When it changes, the node is selected and the panel opens on the Nó tab (through the discard confirmation). */
  focusNode?: { id: string; n: number };
}

export function PlanView({ owner: { session, conversation, applying }, active = true, onNav, focusNode, theme, onThemeChange, quota }: PlanViewProps) {
  const { base } = session;
  const { draft, chat, stored, conflicts, lock: held, unreadable } = useStore(session);
  const applyState = useStore(applying);
  const applyRun = applyState.run;
  const [previews, setPreviews] = useState<ViewSpec[]>([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [shown, setShown] = useState<PlanPreviewResult | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [panel, setPanel] = useStoredState<boolean>('archlens-plan-delta', true);
  // The panel keeps the last preview while the next one is drawn (`shown` goes null then, which only gates Aplicar).
  const [listed, setListed] = useState<PlanPreviewResult | null>(null);
  const [tab, setTab] = useStoredState<'delta' | 'node'>('archlens-plan-tab', 'delta');
  const [selected, setSelected] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null);
  const navigated = useCallback((spec: ViewSpec) => setPreviews((p) => addNew(p, [spec])), []);
  const unnavigated = useCallback((spec: ViewSpec) => { const k = JSON.stringify(spec); setPreviews((p) => p.filter((x) => JSON.stringify(x) !== k)); }, []);
  // The saved draft opens the first time this screen shows.
  useEffect(() => { void session.open(); }, [session]);
  // The views asked in the conversation are drawn beside the change view; without a draft there is nothing to draw them over.
  useEffect(() => conversation.onReply(({ reply, previews: asked }) => {
    const more = [...(asked ?? []), ...(reply.kind === 'view' ? [reply.spec] : [])];
    if (more.length) setPreviews((p) => addNew(p, more));
  }), [conversation]);
  const none = !draft;
  useEffect(() => { if (none) setPreviews([]); }, [none]);
  // The session is back: the preview it refused is drawn again, over the draft planned again.
  useEffect(() => onSessionBack(() => { if (previewFailed) void session.replan(); }), [previewFailed, session]);

  const roundRunning = chat.some((m) => m.status === 'running');
  const writing = held === 'save';
  // The screen controls' lock says why they wait; a preview being drawn pauses them too (it is no write: only here).
  const lock: Lock = held || (previewLoading ? 'view' : false);
  const reason = roundRunning ? ROUND_RUNNING : writing ? WRITING : conflicts.length ? CONFLICT : !shown ? (previewFailed ? PREVIEW_FAILED : 'nada planejado para aplicar') : shown.questions.length ? OPEN_QUESTIONS : shown.opsHash ? undefined : 'o plano ainda não está final';
  const savedViews = (shown?.views ?? []).filter((v) => v.kind === 'saved' && !v.error).map((v) => v.title);

  const apply = () => { if (shown?.opsHash) void applying.apply({ opsHash: shown.opsHash, count: shown.changes.length }); };
  const upload = async (file: File) => {
    try {
      if ((await session.upload(await readText(file), () => window.confirm(REPLACE))).ok) setPreviews([]);
    } catch (e) { session.note({ text: '', error: errMsg(e) }); }
  };
  const discard = () => { if (window.confirm(DISCARD)) session.discard(); };

  // Ctrl+Alt+B (as in Navegar) or Ctrl+Shift+B shows or hides the delta panel.
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.code !== 'KeyB' || !(e.altKey || e.shiftKey)) return;
      e.preventDefault();
      setPanel((v) => !v);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, setPanel]);

  const changed = hasChanges(draft);
  const editDirty = useRef(false);
  const leaveEdit = () => !editDirty.current || window.confirm(DISCARD_EDIT);
  const pick = (id: string) => { if (!leaveEdit()) return; setSelected(id); setTab('node'); setPanel(true); setFocus((f) => ({ id, n: (f?.n ?? 0) + 1 })); };
  // From the App (an edit made in Navegar): the node selected, on the Nó tab, through the same discard confirmation.
  useEffect(() => {
    if (focusNode) pick(focusNode.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusNode?.id, focusNode?.n]);
  // The rail button shows its tab; on the tab already shown it hides the panel.
  const railTo = (t: 'delta' | 'node') => {
    if (panel && tab === t) { if (leaveEdit()) setPanel(false); }
    else if (leaveEdit()) { setTab(t); setPanel(true); }
  };

  const [editError, setEditError] = useState<string | undefined>();
  const [epoch, setEpoch] = useState(0);
  /** A screen edit (undo, or the answer to a conflict) goes through the server, which plans again. */
  const screenEdit = async (op: ScreenEdit) => {
    if (!draft || held || !leaveEdit()) return;
    setEditError(undefined);
    const r = await session.edit(op);
    if (!r.ok) { setEditError(r.error); return; }
    editDirty.current = false;
    setEpoch((n) => n + 1); // the node editor, whose text was just discarded, starts closed
  };
  const firstConflict = conflicts[0];
  const nameOf = (id: string) => listed?.changes.find((c) => c.id === id)?.name ?? id;

  const saveBtn = <button type="button" aria-label="Salvar rascunho" title="Salvar o rascunho num arquivo .json" disabled={!draft} onClick={() => draft && download(base, draft)}>Salvar</button>;

  return (
    <div className="plan" data-testid="plan-view">
      <Split
        left={(
          <PlanChat
            chat={chat}
            onSend={(t, attach) => conversation.send({ message: t, ...(attach ? { attach } : {}) }, attach ? `${t}\n(anexo: ${attach.url}${attach.ref ? `@${attach.ref}` : ''})` : t)}
            repo={(draft?.repo as { url: string; ref?: string; commit?: string } | null | undefined) ?? null}
            onAnswer={conversation.answer}
            locked={writing}
            onNotes={conversation.notes}
            onRefresh={() => void applying.refresh()}
            onClear={() => conversation.clear(() => window.confirm(CLEAR_PENDING))}
            notice={<><QuotaNotice quota={quota} />{stored === 'too-big' ? (
              <div className="warn plan-notice" role="alert">
                <span>{TOO_BIG}</span> <button type="button" aria-label="Salvar rascunho" onClick={() => draft && download(base, draft)}>Salvar</button>
              </div>
            ) : stored === 'chat-trimmed' ? <div className="warn plan-notice" role="status">{TRIMMED}</div> : null}</>}
          />
        )}
        right={(
          <div className="plan-preview" data-testid="plan-preview">
            <div className="toolbar">
              <label className="filebtn" title="Abrir um rascunho salvo (.json)">
                Abrir
                <input type="file" accept="application/json,.json" aria-label="Abrir rascunho" disabled={writing} onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void upload(f);
                }} />
              </label>
              {saveBtn}
              <button type="button" aria-label="Descartar rascunho" disabled={(!draft && !unreadable) || writing} title={writing ? WRITING : undefined} onClick={discard}>Descartar</button>
              <button type="button" disabled={!!reason} title={reason} onClick={applying.start}>Aplicar</button>
            </div>
            {firstConflict && (
              <ScreenConflictDialog key={`${firstConflict.id}:${firstConflict.field}`} conflict={firstConflict} nodeName={nameOf(firstConflict.id)} locked={lock}
                onChoose={(choice) => void screenEdit({ op: 'resolve', id: firstConflict.id, field: firstConflict.field, choice })} />
            )}
            {editError && <p className="err" role="alert">{editError}</p>}
            {applyState.open && (applyRun || shown) && (
              <ApplyDialog phase={applyRun?.phase ?? 'confirm'} title={applyRun?.kind === 'refresh' ? REFRESHING : undefined} summary={shown?.summary ?? ''} views={savedViews} steps={applyRun?.steps ?? []}
                count={applyRun?.count ?? shown?.changes.length ?? 0} result={applyRun?.result} failure={applyRun?.failure}
                busy={writing} error={applyState.error} onConfirm={apply} onCancel={applying.cancel}
                onReplan={applyState.replannable ? () => void applying.replan() : undefined}
                behind={behindNow(chat)} onRefresh={() => void applying.refresh()} onClose={applying.close} />
            )}
            <PlanPreview theme={theme} onThemeChange={onThemeChange} base={base} draft={draft} previews={previews} onLoaded={(r, failed) => { setShown(r); if (r) { setListed(r); session.conflicts(r.screenConflicts ?? []); } setPreviewFailed(!!failed); }}
              onNavigate={navigated} onUnnavigate={unnavigated} onNav={onNav} onLoading={setPreviewLoading} onSelect={(id) => { if (!leaveEdit()) return; setSelected(id); if (id) { setTab('node'); setPanel(true); } }} focus={focus} />
          </div>
        )}
      />
      {panel && (
        <aside className="side r" data-testid="delta-panel" aria-label="Painel do nó e do delta">
          <div role="tablist" className="side-tabs">
            <button type="button" role="tab" aria-selected={tab === 'delta'} className={tab === 'delta' ? 'on' : ''} onClick={() => { if (leaveEdit()) setTab('delta'); }}>Delta ({changed ? listed?.changes.length ?? 0 : 0})</button>
            <button type="button" role="tab" aria-selected={tab === 'node'} className={tab === 'node' ? 'on' : ''} onClick={() => { if (leaveEdit()) setTab('node'); }}><InfoIcon size={14} /> Nó</button>
          </div>
          {tab === 'delta' ? (
            <DeltaPanel result={changed ? listed : null} selected={selected} onPick={pick} onUndo={(id) => void screenEdit({ op: 'undo', id })} locked={lock} />
          ) : (
            <NodePanel key={epoch} locked={lock} base={base} draft={draft} id={selected} onPick={pick} onEdit={session.edit} onDirty={(d) => { editDirty.current = d; }} />
          )}
        </aside>
      )}
      <nav className="rail r" aria-label="Painel direito">
        <button type="button" aria-label="Delta" title="Delta (Ctrl+Alt+B ou Ctrl+Shift+B)" className={panel && tab === 'delta' ? 'on' : ''} onClick={() => railTo('delta')}>Δ</button>
        <button type="button" aria-label="Nó" title="Nó (detalhes do item selecionado)" className={panel && tab === 'node' ? 'on' : ''} onClick={() => railTo('node')}><InfoIcon /></button>
      </nav>
    </div>
  );
}
