import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, isSessionLost, onSessionBack, planApplyStream, planEdit, planNotes, planOpen, planRefresh, planTurn, quotaIn, type AppliedRound, type ApplyEvent, type ApplyStepId, type Behind, type Draft, type PlanApplyResult, type PlanEvent, type PlanPreviewResult, type PlanRequest, type Quota, type RefreshEvent, type RepoAttach, type ScreenConflict, type ViewSpec } from '../api';
import { QuotaNotice } from '../QuotaNotice';
import { ApplyDialog, type ApplyDialogProps, type ApplyStepView } from './ApplyDialog';
import type { Theme } from '../theme';
import { PlanPreview, type PreviewNav } from './PlanPreview';
import { DeltaPanel } from './DeltaPanel';
import { NodePanel } from './NodePanel';
import { ScreenConflictDialog } from './ScreenConflictDialog';
import { LOCKED_SAVE, type Lock } from './lock';
import { useStoredState } from '../store';
import { PlanChat } from './PlanChat';
import { Split } from './Split';
import { InfoIcon } from '../icons';
import { clear, hasChanges, load, save, TRIMMED, withoutBehind, type ChatMsg } from './draftStore';
import { replyText } from './replyText';

const HISTORY_MAX = 40; // the server's limit
const TOO_BIG = 'o rascunho não cabe no navegador; baixe-o para não perder o trabalho';
const REPLACE = 'Substituir o rascunho atual pelo do arquivo? O atual se perde se não foi baixado.';
const DISCARD_EDIT = 'Descartar a edição não confirmada?';
const DISCARD = 'Descartar o rascunho atual? Ele se perde se não foi baixado.';
const CLEAR_PENDING = 'Há decisão ou notas esperando resposta nesta conversa. Limpar mesmo assim? O rascunho do delta continua.';
const KEPT = 'sua sessão venceu; o rascunho continua guardado neste navegador e abre quando você entrar de novo';
const BROKEN = 'o rascunho salvo não abre; descarte-o ("Descartar rascunho") ou suba outro';
const NOTES_ASK = 'rascunhe as notas de interpretação desta rodada';
const ROUND_RUNNING = 'aguarde a rodada em andamento terminar antes de aplicar';
const WRITING = 'aguarde a edição da tela ser gravada';
const PREVIEW_FAILED = 'a prévia falhou; tente de novo';
const REPLANNABLE = new Set(['E_STORE_CONFLICT', 'E_PLAN_STALE']);
const CONFLICT = 'O chat quer mudar algo que você editou; responda o aviso antes de aplicar';
const OPEN_QUESTIONS = 'responda as perguntas abertas antes de aplicar';
const NO_VISUAL_CHECK = 'checagem visual indisponível';
const CUT = 'a conexão com o servidor terminou antes do fim do Aplicar; recarregue a base para ver o que foi gravado';
const CUT_REFRESH = 'a conexão com o servidor terminou antes do fim da atualização; tente de novo';
const REFRESHING = 'Atualizando os arquivos salvos';
const STEPS: [ApplyStepId, string][] = [
  ['check', 'Conferindo o plano com a base atual'], ['write', 'Gravando a base'], ['doc', 'Gerando o ARCHITECTURE.md'], ['views', 'Regerando as visões salvas'],
];
const newStep = (id: ApplyStepId, state: ApplyStepView['state']): ApplyStepView => ({ id, label: STEPS.find(([x]) => x === id)![1], state });
/** The checklist when Confirmar e aplicar is clicked: the check running, the write to come. The others enter when they start: the base may not keep them. */
const firstSteps = (): ApplyStepView[] => [newStep('check', 'running'), newStep('write', 'pending')];
const setStep = (steps: ApplyStepView[], id: ApplyStepId, p: Partial<ApplyStepView>) =>
  (steps.some((s) => s.id === id) ? steps : [...steps, newStep(id, 'pending')]).map((s) => (s.id === id ? { ...s, ...p } : s));
/** The step a failure lands on: the one running, else the next to come (the write, when the base was not written); none when all ended. */
const failStep = (steps: ApplyStepView[], message: string) => {
  const at = steps.find((s) => s.state === 'running') ?? steps.find((s) => s.state === 'pending');
  return at ? setStep(steps, at.id, { state: 'failed', detail: message }) : steps;
};
/** The steps after `e`, a step or a check of the views. */
const advance = (steps: ApplyStepView[], e: Extract<ApplyEvent, { type: 'step' | 'check' }>) => (e.type === 'step'
  ? setStep(steps, e.step, { state: e.state === 'start' ? 'running' : 'done', ...(e.detail ? { detail: e.detail } : {}) })
  : setStep(steps, 'views', { detail: `${e.done} de ${e.total}` }));
/** The end of `run`: what failed after the write fails its step (the server does not end those steps). */
const settle = (run: ApplyRun, r: Pick<PlanApplyResult, 'doc' | 'build'>) => {
  if (r.doc && typeof r.doc === 'object') run.steps = setStep(run.steps, 'doc', { state: 'failed', detail: r.doc.error });
  if (r.build?.error) run.steps = setStep(run.steps, 'views', { state: 'failed', detail: r.build.error });
  else if (r.build && !r.build.available) run.steps = setStep(run.steps, 'views', { state: 'done', detail: NO_VISUAL_CHECK });
  const failed = run.steps.find((s) => s.state === 'failed');
  if (failed) { run.phase = 'failed'; run.failure = { message: failed.detail ?? '', written: true }; } else run.phase = 'done';
};
/** Aplicar after Confirmar, or the update of the saved files: its checklist, and how it ended. `result` is always the apply's, with what an update after it changed. */
type ApplyRun = Pick<ApplyDialogProps, 'steps' | 'count' | 'result' | 'failure'> & { kind: 'apply' | 'refresh'; phase: 'running' | 'done' | 'failed' };
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

const addNew = (have: ViewSpec[], more: ViewSpec[]) => {
  const seen = new Set(have.map((x) => JSON.stringify(x)));
  return [...have, ...more.filter((x) => { const k = JSON.stringify(x); return !seen.has(k) && !!seen.add(k); })];
};

/** The quality report of the rebuilt diagrams (or why nothing was checked), as the text the conversation shows. */
function buildText(b: PlanApplyResult['build']): string {
  if (!b) return '';
  if (b.error) return b.error;
  if (!b.available) return `Os diagramas salvos foram regenerados sem a checagem visual${b.reason ? ` (${b.reason})` : ''}.`; // the page is written all the same
  const lines = b.results.filter((r) => r.issues.length).flatMap((r) => [`${r.key} (${r.viewport}):`, ...r.issues.map((i) => `  ${i}`)]);
  return b.problems ? `Relatório de qualidade: ${b.problems} problema(s) de qualidade nos diagramas.\n${lines.join('\n')}` : 'Relatório de qualidade: os diagramas salvos foram regenerados sem problemas.';
}

const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
/** The changelog entry of the applied round, as the notes request carries it. */
const roundOf = (entry: Record<string, unknown>): AppliedRound => ({
  summary: typeof entry.summary === 'string' ? entry.summary : '', added: list(entry.added), changed: list(entry.changed), removed: list(entry.removed),
});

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
  onQuota?: (quota: Quota) => void;
  base: string;
  /** The base was written: reload it in the GUI. */
  onApplied?: () => void;
  /** Planejar is on screen: its shortcuts listen only then. */
  active?: boolean;
  /** The preview's notation and flip, for the top bar's ArchiMate | C4. */
  onNav?: (nav: PreviewNav) => void;
  /** Called whenever the lock changes: a chat round ('chat'), a write into the draft ('save') or neither (false). */
  onBusy?: (lock: Lock) => void;
  /**
   * When it changes, the draft and the conversation saved in the browser (by Navegar) are adopted and planned again, as
   * on mount. During a chat round or a write it waits for them to end.
   */
  reload?: number;
  /** When it changes, the node is selected and the panel opens on the Nó tab (through the discard confirmation). */
  focusNode?: { id: string; n: number };
  /**
   * Called whenever the draft starts or stops living only in memory (too big for the browser's storage): then a reload
   * keeps it and does not adopt what is saved, so Navegar should not write a draft meanwhile.
   */
  onUnsaved?: (unsaved: boolean) => void;
  /**
   * Navegar is writing an edit into the saved draft: like a write of its own, no chat round, Aplicar, Replanejar,
   * Abrir, Descartar or node write starts meanwhile (it is not reported back through `onBusy`).
   */
  externalLock?: boolean;
}

export function PlanView({ base, onApplied, active = true, onNav, onBusy, reload, focusNode, onUnsaved, externalLock = false, theme, onThemeChange, quota, onQuota }: PlanViewProps) {
  const [saved] = useState(() => load(base));
  const [draft, setDraft] = useState<Draft | null>(saved?.draft ?? null);
  const [chat, setChat] = useState<ChatMsg[]>(saved?.chat ?? []);
  const [stored, setStored] = useState<'ok' | 'chat-trimmed' | 'too-big'>('ok');
  const storedRef = useRef(stored);
  const [previews, setPreviews] = useState<ViewSpec[]>([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [shown, setShown] = useState<PlanPreviewResult | null>(null);
  const [conflicts, setConflicts] = useState<ScreenConflict[]>([]);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [replannable, setReplannable] = useState(false);
  const [applyOpen, setApplyOpen] = useState(false);
  const [applying, setApplyingState] = useState(false);
  // Aplicar (and its Replanejar) writes the draft at the end: it counts as busy for the App and for a reload.
  const applyingRef = useRef(false);
  const setApplying = useCallback((a: boolean) => { applyingRef.current = a; setApplyingState(a); }, []);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [applyRun, setApplyRun] = useState<ApplyRun | null>(null);
  const [panel, setPanel] = useStoredState<boolean>('archlens-plan-delta', true);
  // The panel keeps the last preview while the next one is drawn (`shown` goes null then, which only gates Aplicar).
  const [listed, setListed] = useState<PlanPreviewResult | null>(null);
  const [tab, setTab] = useStoredState<'delta' | 'node'>('archlens-plan-tab', 'delta');
  const [selected, setSelected] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null);
  const navigated = useCallback((spec: ViewSpec) => setPreviews((p) => addNew(p, [spec])), []);
  const unnavigated = useCallback((spec: ViewSpec) => { const k = JSON.stringify(spec); setPreviews((p) => p.filter((x) => JSON.stringify(x) !== k)); }, []);
  const draftRef = useRef(draft);
  const chatRef = useRef(chat);
  const seq = useRef(saved?.chat.reduce((n, m) => Math.max(n, m.id), 0) ?? 0);
  const run = useRef<{ ctl: AbortController; id: number } | null>(null);
  const alive = useRef(true);
  // Each opening of the saved draft (the mount's, a reload's) takes a number: only the latest one is adopted.
  const opening = useRef(0);
  // A screen edit, an undo, a conflict answer or an opened file is being written into the draft: until it returns,
  // nothing else writes it (a chat round would start from the old draft and drop the edit).
  const [writing, setWritingState] = useState(false);
  const writingRef = useRef(false);
  const setWriting = useCallback((w: boolean) => { writingRef.current = w; setWritingState(w); }, []);
  // Navegar's write counts as one of ours for what may start here; `held` is the one check every writer goes through.
  const externalRef = useRef(externalLock);
  externalRef.current = externalLock;
  const held = useCallback(() => writingRef.current || externalRef.current, []);
  const writingAny = writing || externalLock;

  const commit = useCallback((nextDraft: Draft | null, nextChat: ChatMsg[]) => {
    draftRef.current = nextDraft;
    chatRef.current = nextChat;
    setDraft(nextDraft);
    setChat(nextChat);
    storedRef.current = save(base, nextDraft, nextChat.filter((m) => m.status !== 'running'));
    setStored(storedRef.current);
  }, [base]);
  const setChatOnly = useCallback((fn: (c: ChatMsg[]) => ChatMsg[]) => {
    chatRef.current = fn(chatRef.current);
    setChat(chatRef.current);
  }, []);
  const patch = useCallback((id: number, p: Partial<ChatMsg>) => setChatOnly((c) => c.map((m) => (m.id === id ? { ...m, ...p } : m))), [setChatOnly]);
  const note = useCallback((m: Omit<ChatMsg, 'id' | 'role'>) => setChatOnly((c) => [...c, { id: ++seq.current, role: 'assistant', ...m }]), [setChatOnly]);

  // The message of the draft that did not open for want of a session: it leaves when the draft is opened again.
  const unopened = useRef<number | null>(null);
  const notOpened = useCallback((e: unknown) => {
    note({ text: '', error: isSessionLost(e) ? KEPT : `${errMsg(e)}; ${BROKEN}` });
    if (isSessionLost(e)) unopened.current = seq.current;
  }, [note]);

  /** The saved files behind the base, as the conversation last said. */
  const behindNow = (msgs: ChatMsg[]) => msgs.filter((m) => m.behind?.length).at(-1)?.behind ?? [];
  /** A message with the files now behind: the notice leaves the older ones, since it says all there is to update. */
  const noteBehind = useCallback((m: Omit<ChatMsg, 'id' | 'role' | 'behind'>, behind: Behind[]) => {
    setChatOnly((c) => c.map(withoutBehind));
    note({ ...m, ...(behind.length ? { behind } : {}) });
  }, [note, setChatOnly]);

  const cancel = useCallback(() => {
    const cur = run.current;
    if (!cur) return;
    run.current = null;
    cur.ctl.abort();
    patch(cur.id, { status: 'canceled', stage: undefined });
  }, [patch]);

  // Restore: the saved draft is validated and planned again by the server (it never trusts the browser).
  useEffect(() => {
    alive.current = true;
    if (saved?.draft) {
      const n = ++opening.current;
      planOpen(base, saved.draft).then((r) => {
        if (!alive.current || run.current || n !== opening.current) return;
        commit(r.draft, chatRef.current);
        setConflicts(r.screenConflicts ?? []);
        if (r.warning) { note({ text: '', warning: r.warning }); }
      }).catch((e) => { if (alive.current && n === opening.current) notOpened(e); });
    }
    return () => { alive.current = false; run.current?.ctl.abort(); run.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * Adopts `s`, the draft and the conversation saved in the browser (by Navegar) when the reload arrived, never the
   * draft in memory: it is planned again by the server as on mount, under the write flag so nothing else writes it
   * meanwhile. The messages only in memory (notes and errors are not saved) stay, after the saved ones. Nothing
   * readable saved (storage blocked), or a draft that lives only in memory (too big to save): the screen keeps what it
   * has (the too-big notice stays on).
   */
  const adopt = useCallback((s: ReturnType<typeof load>) => {
    if (!s || storedRef.current === 'too-big') return;
    const n = ++opening.current;
    const savedIds = new Set(s.chat.map((m) => m.id));
    // by id: a saved conversation trimmed to fit (only its newest messages) plus the older ones in memory keeps its order
    const nextChat = [...s.chat, ...chatRef.current.filter((m) => !savedIds.has(m.id) && m.status !== 'running')].sort((a, b) => a.id - b.id);
    seq.current = nextChat.reduce((m, x) => Math.max(m, x.id), seq.current);
    draftRef.current = s.draft;
    chatRef.current = nextChat;
    setDraft(s.draft);
    setChat(nextChat);
    setConflicts([]);
    if (!s.draft) return;
    setWriting(true);
    planOpen(base, s.draft).then((r) => {
      if (!alive.current || n !== opening.current) return;
      commit(r.draft, chatRef.current);
      setConflicts(r.screenConflicts ?? []);
      if (r.warning) note({ text: '', warning: r.warning });
    }).catch((e) => { if (alive.current && n === opening.current) notOpened(e); })
      .finally(() => { if (alive.current && n === opening.current) setWriting(false); });
  }, [base, commit, note, notOpened, setWriting]);

  /** `refused`: the server did not take the request. */
  const turn = (req: { message?: string; answer?: { key: string; resolution: string }; attach?: RepoAttach; applied?: AppliedRound }, userText: string, opts: { keepDraft?: boolean; refused?: () => void } = {}) => {
    if (held()) return;
    cancel();
    const history: PlanRequest['history'] = chatRef.current
      .filter((m) => m.status !== 'running' && m.status !== 'canceled' && m.text)
      .map((m) => ({ role: m.role, text: m.text })).slice(-HISTORY_MAX);
    const id = ++seq.current;
    const ctl = new AbortController();
    const startedAt = Date.now();
    run.current = { ctl, id };
    commit(draftRef.current, [...chatRef.current, { id: ++seq.current, role: 'user', text: userText }, { id, role: 'assistant', text: '', status: 'running' }]);
    const live = () => !ctl.signal.aborted;
    let finished = false;
    const onEvent = (e: PlanEvent) => {
      if (!live()) return;
      if (e.type === 'stage') patch(id, { stage: e.stage });
      else if (e.type === 'done') {
        if (e.quota) onQuota?.(e.quota);
        const call = { startedAt, endedAt: Date.now(), usage: e.metrics.usage };
        commit(draftRef.current, chatRef.current.map((m) => (m.id === id ? { ...m, call } : m)));
      } else if (e.type === 'result') {
        finished = true; if (run.current?.id === id) run.current = null;
        const { reply } = e;
        setConflicts(e.screenConflicts ?? []);
        const asked = [...(e.previews ?? []), ...(reply.kind === 'view' ? [reply.spec] : [])];
        if (asked.length) setPreviews((p) => addNew(p, asked));
        const msg: Partial<ChatMsg> = { status: undefined, stage: undefined, warning: reply.warning, text: replyText(reply) };
        if (reply.kind === 'notes') msg.notes = { overview: reply.overview, notes: reply.notes };
        else if (reply.kind === 'decision') msg.item = reply.item;
        if (reply.kind === 'view') msg.pending = e.pending;
        // without changes the preview draws nothing: the table is where the answer shows
        if (reply.kind === 'view' && (reply.answer || !hasChanges(e.draft))) msg.markdown = e.markdown;
        commit(opts.keepDraft === false ? null : e.draft, chatRef.current.map((m) => (m.id === id ? { ...m, ...msg } : m)));
      } else if (e.type === 'error') {
        finished = true; if (run.current?.id === id) run.current = null;
        commit(opts.keepDraft === false ? null : e.draft, chatRef.current.map((m) => (m.id === id ? { ...m, status: undefined, stage: undefined, error: e.error, warning: e.warning } : m)));
      }
    };
    const fail = (msg: string) => {
      if (run.current?.id === id) run.current = null;
      patch(id, { status: undefined, stage: undefined, error: msg });
    };
    planTurn(base, { ...(draftRef.current ? { draft: draftRef.current } : {}), ...req, history }, onEvent, ctl.signal)
      .then(() => { if (live() && !finished) fail('o planejamento terminou sem resposta'); })
      .catch((e) => {
        if (!live()) return;
        const left = quotaIn(e);
        if (left) onQuota?.(left);
        if (e instanceof ApiError) opts.refused?.();
        fail(errMsg(e));
      });
  };

  const onAnswer = (msg: ChatMsg, resolution: string) => {
    if (!msg.item || held()) return;
    patch(msg.id, { answered: resolution });
    turn({ answer: { key: msg.item.key, resolution } }, `Resposta: ${resolution}`, { refused: () => commit(draftRef.current, chatRef.current.map((m) => (m.id === msg.id ? { ...m, answered: undefined } : m))) });
  };

  const onNotes = (msg: ChatMsg, notes: { overview: string; notes: string } | null) => {
    if (!notes) { patch(msg.id, { notesState: 'skipped', error: undefined }); return; }
    patch(msg.id, { status: 'running', stage: 'gravando as notas', error: undefined });
    planNotes(base, notes).then(
      (r) => {
        patch(msg.id, { status: undefined, stage: undefined, notes, notesState: 'saved' });
        const failed = r.doc && typeof r.doc === 'object' ? r.doc.error : undefined;
        // the notes are not in the diagrams: those that were behind still are
        noteBehind({ text: typeof r.doc === 'string' ? `Notas gravadas e ${r.doc} regenerado.` : 'Notas gravadas.', ...(failed ? { error: failed } : {}) },
          [...r.behind, ...behindNow(chatRef.current).filter((f) => f.output === 'diagrams')]);
        commit(draftRef.current, chatRef.current);
      },
      (e) => patch(msg.id, { status: undefined, stage: undefined, error: errMsg(e) }),
    );
  };

  const roundRunning = chat.some((m) => m.status === 'running');
  // The screen controls' lock says why they wait: the chat round, or a screen edit being written.
  const ownLock: Lock = roundRunning ? 'chat' : writing ? 'save' : false;
  // A preview being drawn pauses screen editing too (only here: the App is not told, it is no write).
  const lock: Lock = ownLock || (externalLock ? 'save' : false) || (previewLoading ? 'view' : false);
  // What the App is told: our lock (never Navegar's own write), or 'save' while Aplicar (or its Replanejar) runs,
  // since it writes the draft too.
  const busy: Lock = ownLock || (applying ? 'save' : false);
  // A reload that arrives while busy waits for it to end. What was saved is read when it arrives (the round or the
  // apply in flight writes the storage when it ends), and adopted then.
  const reloadSeen = useRef(reload);
  const reloadWaiting = useRef<{ snap: ReturnType<typeof load> } | null>(null);
  useEffect(() => {
    if (reload === reloadSeen.current) return;
    reloadSeen.current = reload;
    const snap = load(base);
    if (writingRef.current || applyingRef.current || chatRef.current.some((m) => m.status === 'running')) reloadWaiting.current = { snap };
    else adopt(snap);
  }, [reload, adopt, base]);
  // The session is back: what it refused (the draft not opened, the preview not drawn) is done again.
  useEffect(() => onSessionBack(() => {
    if (unopened.current === null && !previewFailed) return;
    const { current: gone } = unopened;
    unopened.current = null;
    setChatOnly((c) => c.filter((m) => m.id !== gone));
    const snap = load(base);
    if (writingRef.current || applyingRef.current || run.current) reloadWaiting.current = { snap };
    else adopt(snap);
  }), [adopt, base, previewFailed, setChatOnly]);
  const onBusyRef = useRef(onBusy);
  onBusyRef.current = onBusy;
  useEffect(() => {
    onBusyRef.current?.(busy);
    const waiting = reloadWaiting.current;
    if (!busy && waiting) { reloadWaiting.current = null; adopt(waiting.snap); }
  }, [busy, adopt]);
  // Unmounted (the base changed), it is busy no more.
  useEffect(() => () => { onBusyRef.current?.(false); }, []);
  const onUnsavedRef = useRef(onUnsaved);
  onUnsavedRef.current = onUnsaved;
  const unsaved = stored === 'too-big';
  useEffect(() => { onUnsavedRef.current?.(unsaved); }, [unsaved]);
  useEffect(() => () => { onUnsavedRef.current?.(false); }, []);
  const reason = roundRunning ? ROUND_RUNNING : writing ? WRITING : externalLock ? LOCKED_SAVE : conflicts.length ? CONFLICT : !shown ? (previewFailed ? PREVIEW_FAILED : 'nada planejado para aplicar') : shown.questions.length ? OPEN_QUESTIONS : shown.opsHash ? undefined : 'o plano ainda não está final';
  const savedViews = (shown?.views ?? []).filter((v) => v.kind === 'saved' && !v.error).map((v) => v.title);

  const replan = async () => {
    const current = draftRef.current;
    if (!current || held()) return;
    setApplying(true);
    try {
      const r = await planOpen(base, current);
      setApplyOpen(false);
      commit(r.draft, chatRef.current);
      setConflicts(r.screenConflicts ?? []);
      note({ text: '', warning: r.warning ?? 'o plano foi refeito sobre a base atual; revise e aplique de novo' });
    } catch (e) { setApplyError(errMsg(e)); } finally { setApplying(false); }
  };

  const apply = async () => {
    const current = draftRef.current;
    if (!current || !shown?.opsHash || held()) return;
    setApplying(true);
    setApplyError(null);
    setReplannable(false);
    const run: ApplyRun = { kind: 'apply', phase: 'running', steps: firstSteps(), count: shown.changes.length };
    const show = () => setApplyRun({ ...run });
    show();
    let streamed = false;
    let written = false;
    let refused: string | undefined;
    // The base is written (the result came, or the stream says so): the draft goes and the base is read again.
    const writtenDone = () => {
      setConflicts([]);
      commit(null, chatRef.current); // the draft goes; the conversation stays saved
      setPreviews([]);
      onApplied?.();
    };
    const onEvent = (e: ApplyEvent) => {
      streamed = true;
      if (e.type === 'step' || e.type === 'check') {
        if (e.type === 'step' && e.step === 'write' && e.state === 'done') written = true;
        run.steps = advance(run.steps, e);
      } else if (e.type === 'result') {
        const { type: _, ...r } = e;
        run.result = r;
        if (r.entry) settle(run, r);
      } else if (e.type === 'error') {
        written ||= e.written;
        if (!written && REPLANNABLE.has(e.code ?? '')) refused = e.code;
        run.steps = failStep(run.steps, e.error);
        run.phase = 'failed';
        run.failure = { message: e.error, written };
      }
      show();
    };
    try {
      await planApplyStream(base, current, shown.opsHash, onEvent, new AbortController().signal);
      if (!run.result && run.phase === 'running') onEvent({ type: 'error', error: CUT, written });
    } catch (e) {
      if (streamed) {
        // the stream may break after its last line: an apply that already ended stays as it ended
        if (!run.result && run.phase === 'running') onEvent({ type: 'error', error: errMsg(e), written });
      } else {
        // refused before the stream: as before the checklist
        setApplyRun(null);
        if (e instanceof ApiError && e.code === 'E_GUI_PLAN_CHANGED' && e.extra.draft) {
          setApplyOpen(false);
          commit(e.extra.draft as Draft, chatRef.current);
          setConflicts((e.extra.screenConflicts as ScreenConflict[] | undefined) ?? []);
          note({ text: '', warning: e.message });
        } else { setApplyError(errMsg(e)); setReplannable(e instanceof ApiError && REPLANNABLE.has(e.code ?? '')); }
        return;
      }
    } finally { setApplying(false); }
    const r = run.result;
    if (refused) {
      // a refusal that planning again solves, nothing written: back to the confirmation with Replanejar
      setApplyRun(null);
      setApplyError(run.failure?.message ?? null);
      setReplannable(true);
    } else if (r && !r.entry) {
      setApplyRun(null);
      setApplyOpen(false);
      note({ text: 'O plano não muda nada na base; nada foi gravado.' });
    } else if (r?.entry) {
      const failed = r.doc && typeof r.doc === 'object' ? r.doc.error : undefined;
      noteBehind({ text: typeof r.doc === 'string' ? `Plano aplicado: base gravada e ${r.doc} regenerado.` : 'Plano aplicado: base gravada.', ...(failed ? { error: failed } : {}) }, r.behind);
      for (const path of r.preserved) note({ text: `Texto do nó removido guardado em ${path}.` });
      if (r.build) note({ text: buildText(r.build) });
      writtenDone();
    } else if (written) {
      note({ text: 'Plano aplicado: base gravada.', error: run.failure?.message });
      writtenDone();
    }
  };

  /** Brings the saved files up to date, from the end of Aplicar (whose result stays, for its Fechar) or from the conversation. */
  const refresh = async () => {
    if (held() || applyingRef.current || roundRunning) return;
    setApplying(true);
    const applied = applyRun?.result;
    const run: ApplyRun = { kind: 'refresh', phase: 'running', steps: [], count: 0, ...(applied ? { result: applied } : {}) };
    const show = () => setApplyRun({ ...run });
    show();
    setApplyOpen(true);
    let ended: Extract<RefreshEvent, { type: 'result' }> | undefined;
    const stop = (message: string) => { run.steps = failStep(run.steps, message); run.phase = 'failed'; run.failure = { message, written: true }; };
    const onEvent = (e: RefreshEvent) => {
      if (e.type === 'result') {
        ended = e;
        const { doc, build, behind } = e;
        run.result = { ...(applied ?? { entry: null, preserved: [], notesDraftNeeded: false }), doc, build, behind };
        settle(run, e);
      } else if (e.type === 'error') stop(e.error);
      else run.steps = advance(run.steps, e);
      show();
    };
    try {
      await planRefresh(base, onEvent, new AbortController().signal);
      if (!ended && run.phase === 'running') { stop(CUT_REFRESH); show(); }
    } catch (e) {
      if (!ended && run.phase === 'running') { stop(errMsg(e)); show(); }
    } finally { setApplying(false); }
    if (!ended) return; // nothing is known to have changed: the notice stays
    noteBehind(run.phase === 'failed' ? { text: '', error: run.steps.filter((s) => s.state === 'failed').map((s) => s.detail).join('\n') } : { text: 'Arquivos salvos atualizados.' }, ended.behind);
    if (ended.build && !ended.build.error) note({ text: buildText(ended.build) });
    commit(draftRef.current, chatRef.current);
  };

  /** Fechar, at the end of Aplicar: then the chat proposes the interpretation notes, never before. */
  const closeApply = () => {
    const r = applyRun?.result;
    setApplyRun(null);
    setApplyOpen(false);
    if (r?.entry && r.notesDraftNeeded) turn({ message: NOTES_ASK, applied: roundOf(r.entry) }, NOTES_ASK, { keepDraft: false });
  };

  const upload = async (file: File) => {
    if (held()) return;
    setWriting(true);
    try {
      const r = await planOpen(base, JSON.parse(await readText(file)) as Draft);
      if (draftRef.current && !window.confirm(REPLACE)) return;
      cancel();
      setPreviews([]);
      setConflicts(r.screenConflicts ?? []);
      commit(r.draft, r.warning ? [{ id: ++seq.current, role: 'assistant', text: '', warning: r.warning }] : []);
    } catch (e) {
      note({ text: '', error: e instanceof SyntaxError ? 'o arquivo não é um rascunho do archlens' : errMsg(e) });
    } finally { setWriting(false); }
  };

  const discard = () => {
    if (held() || !window.confirm(DISCARD)) return;
    cancel();
    clear(base);
    commit(null, []);
    setConflicts([]);
    setPreviews([]);
    setApplyOpen(false);
  };

  // Like /clear: a fresh conversation, so the agent starts without history; the draft and its open questions stay.
  const clearChat = () => {
    const pending = chatRef.current.some((m) => (m.item && m.answered === undefined) || (m.notes && !m.notesState));
    if (pending && !window.confirm(CLEAR_PENDING)) return;
    cancel();
    commit(draftRef.current, []);
  };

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
  const screenEdit = async (op: Parameters<typeof planEdit>[2]) => {
    const current = draftRef.current;
    if (!current || held() || roundRunning) return;
    if (!leaveEdit()) return;
    setWriting(true);
    setEditError(undefined);
    try {
      const r = await planEdit(base, current, op);
      commit(r.draft, chatRef.current);
      setConflicts(r.screenConflicts ?? []);
      editDirty.current = false;
      setEpoch((n) => n + 1); // the node editor, whose text was just discarded, starts closed
    } catch (e) { setEditError(errMsg(e)); } finally { setWriting(false); }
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
            onSend={(t, attach) => turn({ message: t, ...(attach ? { attach } : {}) }, attach ? `${t}\n(anexo: ${attach.url}${attach.ref ? `@${attach.ref}` : ''})` : t)}
            repo={(draft?.repo as { url: string; ref?: string; commit?: string } | null | undefined) ?? null}
            onAnswer={onAnswer}
            locked={writingAny}
            lockedText={externalLock ? LOCKED_SAVE : undefined}
            onNotes={onNotes}
            onRefresh={() => void refresh()}
            onClear={clearChat}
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
                <input type="file" accept="application/json,.json" aria-label="Abrir rascunho" disabled={writingAny} onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void upload(f);
                }} />
              </label>
              {saveBtn}
              <button type="button" aria-label="Descartar rascunho" disabled={!draft || writingAny} title={writing ? WRITING : externalLock ? LOCKED_SAVE : undefined} onClick={discard}>Descartar</button>
              <button type="button" disabled={!!reason || applying} title={reason} onClick={() => { setApplyError(null); setReplannable(false); setApplyOpen(true); }}>Aplicar</button>
            </div>
            {firstConflict && (
              <ScreenConflictDialog key={`${firstConflict.id}:${firstConflict.field}`} conflict={firstConflict} nodeName={nameOf(firstConflict.id)} locked={lock}
                onChoose={(choice) => void screenEdit({ op: 'resolve', id: firstConflict.id, field: firstConflict.field, choice })} />
            )}
            {editError && <p className="err" role="alert">{editError}</p>}
            {applyOpen && (applyRun || shown) && (
              <ApplyDialog phase={applyRun?.phase ?? 'confirm'} title={applyRun?.kind === 'refresh' ? REFRESHING : undefined} summary={shown?.summary ?? ''} views={savedViews} steps={applyRun?.steps ?? []}
                count={applyRun?.count ?? shown?.changes.length ?? 0} result={applyRun?.result} failure={applyRun?.failure}
                busy={applying || writingAny} error={applyError} onConfirm={() => void apply()} onCancel={() => setApplyOpen(false)}
                onReplan={replannable ? () => void replan() : undefined}
                behind={behindNow(chat)} onRefresh={() => void refresh()} onClose={closeApply} />
            )}
            <PlanPreview theme={theme} onThemeChange={onThemeChange} base={base} draft={draft} previews={previews} onLoaded={(r, failed) => { setShown(r); if (r) { setListed(r); setConflicts(r.screenConflicts ?? []); } setPreviewFailed(!!failed); }}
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
            <NodePanel key={epoch} locked={lock} onWriting={setWriting} base={base} draft={draft} id={selected} onPick={pick} onDraft={(d, _h, c) => { commit(d, chatRef.current); setConflicts(c ?? []); }} onDirty={(d) => { editDirty.current = d; }} />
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
