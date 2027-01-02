// Aplicar: writes the draft into the base, step by step, and brings the saved files up to date.
import { ApiError, isUnreachable, planApplyStream, planRefresh, type AppliedRound, type ApplyEvent, type ApplyStepId, type Draft, type PlanApplyResult, type RefreshEvent, type ScreenConflict } from '../api';
import { noteBehind, type Conversation } from './conversation';
import type { ApplyDialogProps, ApplyStepView } from '../plan/ApplyDialog';
import { lostWrite } from '../lost';
import type { DraftSession } from './session';

const NOTES_ASK = 'rascunhe as notas de interpretação desta rodada';
const REPLANNED = 'o plano foi refeito sobre a base atual; revise e aplique de novo';
const REPLANNABLE = new Set(['E_STORE_CONFLICT', 'E_PLAN_STALE']);
/** Of a base in a database: who waited gave up, or nobody knows whether it was written. The message says what to do, and then it is to apply again. */
const AGAIN = new Set(['E_STORE_BUSY', 'E_STORE_UNCERTAIN']);
const NO_VISUAL_CHECK = 'checagem visual indisponível';
const CUT = 'a conexão com o servidor terminou antes do fim do Aplicar; recarregue a base para ver o que foi gravado';
const CUT_REFRESH = 'a conexão com o servidor terminou antes do fim da atualização; tente de novo';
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
export type ApplyRun = Pick<ApplyDialogProps, 'steps' | 'count' | 'result' | 'failure'> & { kind: 'apply' | 'refresh'; phase: 'running' | 'done' | 'failed' };
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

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

/** The window of Aplicar. `error`: the write was refused, back at the confirmation; `replannable`: planning again solves it. */
export interface ApplyState { open: boolean; busy: boolean; run: ApplyRun | null; error: string | null; replannable: boolean }
export interface Applying {
  get(): ApplyState;
  subscribe(fn: () => void): () => void;
  /** Opens the confirmation. */
  start(): void;
  cancel(): void;
  /** Writes the plan confirmed, and nothing else (`opsHash`). */
  apply(confirm: { opsHash: string; count: number }): Promise<void>;
  /** Brings the saved files up to date, from the end of Aplicar (whose result stays, for its Fechar) or from the conversation. */
  refresh(): Promise<void>;
  /** Plans again a draft whose write was refused, for the person to review it. */
  replan(): Promise<void>;
  /** Closes the end of Aplicar; then the chat proposes the notes, if the round asks for them. */
  close(): void;
}

const CLOSED: ApplyState = { open: false, busy: false, run: null, error: null, replannable: false };

/** `applied`: the base was written, and the draft is already gone. */
export function createApplying(session: DraftSession, conversation: Conversation, on: { applied(): void }): Applying {
  let state = CLOSED;
  const heard = new Set<() => void>();
  const set = (p: Partial<ApplyState>) => { state = { ...state, ...p }; for (const fn of [...heard]) fn(); };
  /** One write at a time, with the session's lock; null when it is taken. */
  const begin = () => {
    const letGo = session.hold('save');
    return letGo && (() => { letGo(); set({ busy: false }); });
  };
  session.onCalledOff(() => { if (!state.busy) set(CLOSED); });

  async function apply({ opsHash, count }: { opsHash: string; count: number }): Promise<void> {
    const current = session.get().draft;
    const end = current && begin();
    if (!end) return;
    const run: ApplyRun = { kind: 'apply', phase: 'running', steps: firstSteps(), count };
    const show = () => set({ run: { ...run } });
    set({ busy: true, error: null, replannable: false, run: { ...run } });
    let streamed = false;
    let written = false;
    let refused = false;
    let again = false;
    /** Since when there is no contact with the base, when that is why nothing was written. */
    let since: string | undefined;
    // The base is written (the result came, or the stream says so): the draft goes and the base is read again.
    const writtenDone = () => {
      session.commit(null, session.get().chat, []); // the draft goes; the conversation stays saved
      on.applied();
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
        if (!written && e.code === 'E_GUI_UNREACHABLE') since = e.since;
        if (!written && REPLANNABLE.has(e.code ?? '')) refused = true;
        if (!written && AGAIN.has(e.code ?? '')) again = true;
        run.steps = failStep(run.steps, e.error);
        run.phase = 'failed';
        run.failure = { message: e.error, written };
      }
      show();
    };
    try {
      await planApplyStream(session.base, current, opsHash, onEvent, new AbortController().signal);
      if (!run.result && run.phase === 'running') onEvent({ type: 'error', error: CUT, written });
    } catch (e) {
      if (streamed) {
        // the stream may break after its last line: an apply that already ended stays as it ended
        if (!run.result && run.phase === 'running') onEvent({ type: 'error', error: errMsg(e), written });
      } else {
        // refused before the stream: as before the checklist
        if (e instanceof ApiError && e.code === 'E_GUI_PLAN_CHANGED' && e.extra.draft) {
          set({ run: null, open: false });
          session.commit(e.extra.draft as Draft, session.get().chat, (e.extra.screenConflicts as ScreenConflict[] | undefined) ?? []);
          session.note({ text: '', warning: e.message });
        } else if (isUnreachable(e)) set({ run: null, error: lostWrite((e as ApiError).extra.since as string, true) });
        else set({ run: null, error: errMsg(e), replannable: e instanceof ApiError && REPLANNABLE.has(e.code ?? '') });
        return;
      }
    } finally { end(); }
    const r = run.result;
    if (since) set({ run: null, error: lostWrite(since, true) }); // back to the confirmation, which waits for the contact
    else if (refused) {
      // a refusal that planning again solves, nothing written: back to the confirmation with Replanejar
      set({ run: null, error: run.failure?.message ?? null, replannable: true });
    } else if (again) set({ run: null, error: run.failure?.message ?? null });
    else if (r && !r.entry) {
      set({ run: null, open: false });
      session.note({ text: 'O plano não muda nada na base; nada foi gravado.' });
    } else if (r?.entry) {
      const failed = r.doc && typeof r.doc === 'object' ? r.doc.error : undefined;
      noteBehind(session, { text: typeof r.doc === 'string' ? `Plano aplicado: base gravada e ${r.doc} regenerado.` : 'Plano aplicado: base gravada.', ...(failed ? { error: failed } : {}) }, r.behind);
      for (const path of r.preserved) session.note({ text: `Texto do nó removido guardado em ${path}.` });
      if (r.build) session.note({ text: buildText(r.build) });
      writtenDone();
    } else if (written) {
      session.note({ text: 'Plano aplicado: base gravada.', error: run.failure?.message });
      writtenDone();
    }
  }

  async function refresh(): Promise<void> {
    const end = begin();
    if (!end) return;
    const applied = state.run?.result;
    const run: ApplyRun = { kind: 'refresh', phase: 'running', steps: [], count: 0, ...(applied ? { result: applied } : {}) };
    const show = () => set({ run: { ...run } });
    set({ busy: true, open: true, run: { ...run } });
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
      await planRefresh(session.base, onEvent, new AbortController().signal);
      if (!ended && run.phase === 'running') { stop(CUT_REFRESH); show(); }
    } catch (e) {
      if (!ended && run.phase === 'running') { stop(errMsg(e)); show(); }
    } finally { end(); }
    if (!ended) return; // nothing is known to have changed: the notice stays
    noteBehind(session, run.phase === 'failed' ? { text: '', error: run.steps.filter((s) => s.state === 'failed').map((s) => s.detail).join('\n') } : { text: 'Arquivos salvos atualizados.' }, ended.behind);
    if (ended.build && !ended.build.error) session.note({ text: buildText(ended.build) });
    session.commit(session.get().draft, session.get().chat);
  }

  return {
    apply, refresh,
    get: () => state,
    subscribe(fn) { heard.add(fn); return () => { heard.delete(fn); }; },
    start: () => set({ open: true, error: null, replannable: false }),
    cancel: () => set({ open: false }),
    async replan() {
      if (session.get().lock) return;
      set({ busy: true });
      const r = await session.replan(REPLANNED);
      set({ busy: false, ...(r.ok ? { open: false } : { error: r.error }) });
    },
    close() {
      const r = state.run?.result;
      set({ run: null, open: false });
      if (r?.entry && r.notesDraftNeeded) conversation.send({ message: NOTES_ASK, applied: roundOf(r.entry) }, NOTES_ASK, { keepDraft: false });
    },
  };
}
