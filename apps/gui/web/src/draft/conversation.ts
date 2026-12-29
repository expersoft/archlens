// The rounds of the chat over the draft of a base: what is sent, and what becomes of each answer.
import { ApiError, planNotes, planTurn, quotaIn, type AppliedRound, type Behind, type PlanEvent, type PlanRequest, type Quota, type RepoAttach } from '../api';
import { hasChanges, withoutBehind, type ChatMsg } from '../plan/draftStore';
import { replyText } from '../plan/replyText';
import type { DraftSession } from './session';

const HISTORY_MAX = 40; // the server's limit

export type Result = Extract<PlanEvent, { type: 'result' }>;
export interface TurnRequest { message?: string; answer?: { key: string; resolution: string }; attach?: RepoAttach; applied?: AppliedRound; screen?: PlanRequest['screen']; chosen?: string }
export interface Conversation {
  /** Cancels the round under way. `keepDraft` false: the draft that comes back is left out. `refused`: the server did not take the request. */
  send(req: TurnRequest, userText: string, opts?: { keepDraft?: boolean; refused?: () => void }): void;
  answer(msg: ChatMsg, resolution: string): void;
  /** The notes the chat proposed, approved (with the person's edits) or set aside. */
  notes(msg: ChatMsg, notes: { overview: string; notes: string } | null): void;
  cancel(): void;
  /** A fresh conversation, so the agent starts without history; the draft and its open questions stay. `confirm`: asked when an answer is pending. */
  clear(confirm: () => boolean): void;
  /** `fn` hears the round that ended with an answer, already saved in the conversation. */
  onReply(fn: (e: Result, msgId: number) => void): () => void;
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The saved files behind the base, as the conversation last said. */
export const behindNow = (chat: ChatMsg[]) => chat.filter((m) => m.behind?.length).at(-1)?.behind ?? [];
/** A message with the files now behind: the notice leaves the older ones, since it says all there is to update. */
export function noteBehind(session: DraftSession, m: Omit<ChatMsg, 'id' | 'role' | 'behind'>, behind: Behind[]): void {
  session.chat((c) => c.map(withoutBehind));
  session.note({ ...m, ...(behind.length ? { behind } : {}) });
}

export function createConversation(session: DraftSession, on: { quota?(q: Quota): void } = {}): Conversation {
  let run: { ctl: AbortController; id: number; letGo: () => void } | null = null;
  const heard = new Set<(e: Result, msgId: number) => void>();

  const patched = (id: number, p: Partial<ChatMsg>) => session.get().chat.map((m) => (m.id === id ? { ...m, ...p } : m));
  const patch = (id: number, p: Partial<ChatMsg>) => session.chat(() => patched(id, p));
  /** Saves the conversation, and the draft as it is. */
  const saveChat = (chat = session.get().chat) => session.commit(session.get().draft, chat);
  const ended = (id: number) => { if (run?.id === id) { run.letGo(); run = null; } };

  function cancel(): void {
    const cur = run;
    if (!cur) return;
    run = null;
    cur.ctl.abort();
    cur.letGo();
    patch(cur.id, { status: 'canceled', stage: undefined });
  }

  function send(req: TurnRequest, userText: string, { keepDraft = true, refused }: { keepDraft?: boolean; refused?: () => void } = {}): void {
    if (session.get().lock === 'save') return;
    cancel();
    const { draft, chat } = session.get();
    const history: PlanRequest['history'] = chat
      .filter((m) => m.status !== 'running' && m.status !== 'canceled' && m.text)
      .map((m) => ({ role: m.role, text: m.text })).slice(-HISTORY_MAX);
    const id = session.nextId();
    const ctl = new AbortController();
    const startedAt = Date.now();
    run = { ctl, id, letGo: session.hold('chat')! };
    session.commit(draft, [...chat, { id: session.nextId(), role: 'user', text: userText }, { id, role: 'assistant', text: '', status: 'running' }]);
    const live = () => !ctl.signal.aborted;
    let finished = false;
    const onEvent = (e: PlanEvent) => {
      if (!live()) return;
      if (e.type === 'stage') patch(id, { stage: e.stage });
      else if (e.type === 'done') {
        if (e.quota) on.quota?.(e.quota);
        saveChat(patched(id, { call: { startedAt, endedAt: Date.now(), usage: e.metrics.usage } }));
      } else if (e.type === 'result') {
        finished = true;
        ended(id);
        const { reply } = e;
        const msg: Partial<ChatMsg> = { status: undefined, stage: undefined, warning: reply.warning, text: replyText(reply) };
        if (reply.kind === 'notes') msg.notes = { overview: reply.overview, notes: reply.notes };
        else if (reply.kind === 'decision') msg.item = reply.item;
        if (reply.kind === 'view') msg.pending = e.pending;
        // without changes the preview draws nothing: the table is where the answer shows
        if (reply.kind === 'view' && (reply.answer || !hasChanges(e.draft))) msg.markdown = e.markdown;
        session.commit(keepDraft ? e.draft : null, patched(id, msg), e.screenConflicts ?? []);
        for (const fn of [...heard]) fn(e, id);
      } else if (e.type === 'error') {
        finished = true;
        ended(id);
        session.commit(keepDraft ? e.draft : null, patched(id, { status: undefined, stage: undefined, error: e.error, warning: e.warning }));
      }
    };
    const fail = (error: string) => { ended(id); patch(id, { status: undefined, stage: undefined, error }); };
    planTurn(session.base, { ...(draft ? { draft } : {}), ...req, history }, onEvent, ctl.signal)
      .then(() => { if (live() && !finished) fail('o planejamento terminou sem resposta'); })
      .catch((e) => {
        if (!live()) return;
        const left = quotaIn(e);
        if (left) on.quota?.(left);
        if (e instanceof ApiError) refused?.();
        fail(errMsg(e));
      });
  }

  session.onCalledOff(cancel);
  return {
    send, cancel,
    answer(msg, resolution) {
      if (!msg.item || session.get().lock === 'save') return;
      patch(msg.id, { answered: resolution });
      send({ answer: { key: msg.item.key, resolution } }, `Resposta: ${resolution}`, { refused: () => saveChat(patched(msg.id, { answered: undefined })) });
    },
    notes(msg, notes) {
      if (!notes) { patch(msg.id, { notesState: 'skipped', error: undefined }); return; }
      patch(msg.id, { status: 'running', stage: 'gravando as notas', error: undefined });
      planNotes(session.base, notes).then(
        (r) => {
          patch(msg.id, { status: undefined, stage: undefined, notes, notesState: 'saved' });
          const failed = r.doc && typeof r.doc === 'object' ? r.doc.error : undefined;
          // the notes are not in the diagrams: those that were behind still are
          noteBehind(session, { text: typeof r.doc === 'string' ? `Notas gravadas e ${r.doc} regenerado.` : 'Notas gravadas.', ...(failed ? { error: failed } : {}) },
            [...r.behind, ...behindNow(session.get().chat).filter((f) => f.output === 'diagrams')]);
          saveChat();
        },
        (e) => patch(msg.id, { status: undefined, stage: undefined, error: errMsg(e) }),
      );
    },
    clear(confirm) {
      const pending = session.get().chat.some((m) => (m.item && m.answered === undefined) || (m.notes && !m.notesState));
      if (pending && !confirm()) return;
      cancel();
      saveChat([]);
    },
    onReply(fn) { heard.add(fn); return () => { heard.delete(fn); }; },
  };
}
