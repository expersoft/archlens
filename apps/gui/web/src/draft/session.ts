// The draft of a base and its conversation, in memory and in the browser's storage: the one owner every screen goes through.
import { isSessionLost, isUnreachable, onSessionBack, planEdit, planOpen, type Draft, type Held, type OtherElement, type ScreenConflict, type ScreenEdit } from '../api';
import { clear, load, save, unreadable, type ChatMsg } from '../plan/draftStore';
import { lockText } from '../plan/lock';

/** Another tab changed the saved draft: what was asked did not go over it. */
export const CHANGED = 'O rascunho mudou enquanto a edição era gravada; tente de novo';
/** The saved draft cannot be read: no edit writes over it. */
export const UNREADABLE = 'O rascunho salvo está ilegível; descarte-o em Mudanças para começar outro';
export const KEPT = 'sua sessão venceu; o rascunho continua guardado neste navegador e abre quando você entrar de novo';
export const AWAY = 'Sem contato com a base; seu rascunho está guardado e abre quando o contato voltar';
const BROKEN = 'o rascunho salvo não abre; descarte-o ("Descartar rascunho") ou suba outro';
const NOT_A_DRAFT = 'o arquivo não é um rascunho do archlens';
const TOO_BIG = 'o rascunho não cabe no navegador';

export interface DraftState {
  draft: Draft | null; chat: ChatMsg[]; conflicts: ScreenConflict[];
  /** Grows when what the draft changes in the base changes (delta, plan, edits); not with the conversation or the token count. Never the same in two sessions. */
  rev: number;
  /** Who is writing: a round of the chat, or a write into the draft (which wins, when both are under way). */
  lock: 'chat' | 'save' | false;
  /** What the last save left out; 'too-big': the draft is only in memory. */
  stored: 'ok' | 'chat-trimmed' | 'too-big';
  /** What is saved cannot be read; it stays there until discarded or replaced by a draft. */
  unreadable: boolean;
}
/** `trimmed`: the oldest saved messages were cut for the draft to fit. `created`, `held`, `also`: as the server answered the edit. An empty `error`: the person gave up. */
export type Done = { ok: true; trimmed?: true; created?: string[]; held?: Held[]; also?: OtherElement[]; /** The relationship made again is the one the draft had excluded. */ restored?: true } | { ok: false; error: string };
export interface DraftSession {
  readonly base: string;
  get(): DraftState;
  subscribe(fn: () => void): () => void;
  /** Validates and plans the saved draft again (the server never trusts the browser); only the first call does. */
  open(): Promise<void>;
  /** The login came back: opens again what was refused. Asked twice, does it once; during a write, waits for it. */
  reopen(): Promise<void>;
  /** Takes what another tab saved, if it did; not during a write. */
  sync(): void;
  edit(op: ScreenEdit | ((d: Draft | null) => ScreenEdit)): Promise<Done>;
  /** The draft of a file takes the place of this one, conversation included. What goes wrong is said in the conversation. */
  upload(text: string, confirmReplace: () => boolean): Promise<Done>;
  /** Plans the draft again over the base as it is; `said`: what the conversation says when the server has no warning. */
  replan(said?: string): Promise<Done>;
  discard(): void;
  /** For the modules beside it: one writer at a time; null when another holds it. What it returns lets go. */
  hold(kind: 'chat' | 'save'): (() => void) | null;
  commit(draft: Draft | null, chat: ChatMsg[], conflicts?: ScreenConflict[]): void;
  /** The conversation changed; saved with the next commit. */
  chat(fn: (c: ChatMsg[]) => ChatMsg[]): void;
  /** Adds a message to the conversation, as `chat` does; returns its id. */
  note(m: Omit<ChatMsg, 'id' | 'role'>): number;
  /** An id no message has. */
  nextId(): number;
  conflicts(list: ScreenConflict[]): void;
  /** The base was left: nobody is told of anything else, and a write under way still lands in this base's storage. */
  close(): void;
  /** `fn` cancels what may be cancelled: the base was left, or the draft discarded or replaced by a file. */
  onCalledOff(fn: () => void): void;
}

type Saved = { draft: Draft | null; chat: ChatMsg[] };
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const lastId = (chat: ChatMsg[]) => chat.reduce((n, m) => Math.max(n, m.id), 0);
/** What of a draft changes the base. */
const changes = (d: Draft | null) => (d ? [d.delta, d.plan, d.edits, d.links] : null);

let revs = 0;
/** The open session of each base: a closed one whose write lands late tells it. */
const live = new Map<string, { busy(): boolean; adopt(): void }>();

export function createDraftSession(base: string): DraftSession {
  const read = (): Saved => load(base) ?? { draft: null, chat: [] };
  /** What the storage had when this session last read or wrote it: anything else there is of another tab. */
  let saved = read();
  let state: DraftState = { ...saved, conflicts: [], rev: ++revs, lock: false, stored: 'ok', unreadable: unreadable(base) };
  let seq = lastId(saved.chat);
  let closed = false;
  let opened = false;
  let reopening: Promise<void> | null = null;
  let waiting = false; // to reopen, for the write under way
  /** The message of the draft that did not open for want of a session, or of contact with the base. */
  let unopened: number | null = null;
  let chatting: symbol | null = null, saving: symbol | null = null;
  const heard = new Set<() => void>();
  const calledOff = new Set<() => void>();

  function set(p: Partial<Omit<DraftState, 'rev' | 'lock'>>): void {
    const next = { ...state, ...p };
    next.lock = saving ? 'save' : chatting || next.chat.some((m) => m.status === 'running') ? 'chat' : false;
    if (next.draft !== state.draft && !same(changes(next.draft), changes(state.draft))) next.rev = ++revs;
    state = next;
    if (closed) return;
    for (const fn of [...heard]) fn();
    if (waiting && !next.lock) { waiting = false; queueMicrotask(() => { if (!closed) void reopen(); }); } // after what the write commits
  }
  const hold = (kind: 'chat' | 'save', over = false) => {
    if (saving || (kind === 'save' && state.lock && !over)) return null;
    const mine = Symbol(kind);
    if (kind === 'chat') chatting = mine; else saving = mine;
    set({});
    return () => {
      if (chatting !== mine && saving !== mine) return;
      if (chatting === mine) chatting = null; else saving = null;
      set({});
    };
  };
  const callOff = () => { for (const fn of calledOff) fn(); };

  function commit(draft: Draft | null, chat: ChatMsg[], conflicts = state.conflicts): void {
    if (draft !== state.draft) opened = true; // whoever brings a draft got it from the server
    if (!draft && state.unreadable) { set({ draft, chat, conflicts }); return; }
    if (closed && changedOutside()) { // who came back to the base went on: only the conversation is still ours
      const now = read();
      draft = now.draft;
      chat = joined(now.chat, chat);
    }
    const stored = save(base, draft, chat.filter((m) => m.status !== 'running'));
    saved = read();
    set({ draft, chat, conflicts, stored, unreadable: false });
    if (closed) live.get(base)?.adopt();
  }
  /** The saved conversation, with the messages that are only in memory, by id: a trimmed one plus the older ones here keeps its order. */
  const joined = (chat: ChatMsg[], mine = state.chat) => {
    const ids = new Set(chat.map((m) => m.id));
    const all = [...chat, ...mine.filter((m) => !ids.has(m.id))].sort((a, b) => a.id - b.id);
    seq = Math.max(seq, lastId(all));
    return all;
  };
  /** Takes what is saved as it is now. */
  const adopt = () => {
    saved = read();
    set({ draft: saved.draft, chat: joined(saved.chat), conflicts: [], unreadable: unreadable(base) });
  };
  /** Whether another tab changed the saved draft; one that is only in memory has nothing to compare. */
  const changedOutside = () => state.stored !== 'too-big' && (unreadable(base) || !same(read().draft, saved.draft));

  const sync = () => { if (!state.lock && changedOutside()) adopt(); };

  const chat = (fn: (c: ChatMsg[]) => ChatMsg[]) => { set({ chat: fn(state.chat) }); };
  const note = (m: Omit<ChatMsg, 'id' | 'role'>) => { const id = ++seq; chat((c) => [...c, { id, role: 'assistant', ...m }]); return id; };

  async function open(): Promise<void> {
    if (opened) return;
    opened = true;
    sync();
    const asked = state.draft;
    if (!asked) return;
    const stale = () => closed || state.draft !== asked || !!chatting;
    try {
      const r = await planOpen(base, asked);
      if (stale()) return;
      if (changedOutside()) {
        if (state.lock) return; // the write under way sees it too
        opened = false;
        await open();
        return;
      }
      commit(r.draft, state.chat, r.screenConflicts ?? []);
      if (r.warning) note({ text: '', warning: r.warning });
    } catch (e) {
      if (stale()) return;
      const later = isSessionLost(e) ? KEPT : isUnreachable(e) ? AWAY : null;
      const id = note({ text: '', error: later ?? `${errMsg(e)}; ${BROKEN}` });
      if (later) unopened = id;
    }
  }

  async function openAgain(): Promise<void> {
    const gone = unopened;
    unopened = null;
    if (gone !== null) chat((c) => c.filter((m) => m.id !== gone));
    opened = false;
    await open();
  }
  async function reopen(): Promise<void> {
    if (state.lock) { waiting = true; return; }
    reopening ??= openAgain().finally(() => { reopening = null; });
    await reopening;
  }

  async function edit(op: ScreenEdit | ((d: Draft | null) => ScreenEdit)): Promise<Done> {
    if (state.lock) return { ok: false, error: lockText(state.lock) };
    sync(); // the edit goes over what is saved now
    if (state.unreadable) return { ok: false, error: UNREADABLE };
    const letGo = hold('save')!;
    try {
      const asked = state.draft;
      const r = await planEdit(base, asked, typeof op === 'function' ? op(asked) : op);
      if (closed && live.get(base)?.busy()) return { ok: false, error: CHANGED };
      if (changedOutside()) { if (!closed) adopt(); return { ok: false, error: CHANGED }; }
      const now = read().chat;
      commit(r.draft, same(now, saved.chat) ? state.chat : joined(now), r.screenConflicts ?? []);
      if (closed && state.stored === 'too-big') {
        commit(asked, state.chat); // nobody holds it in memory: what was saved goes back
        return { ok: false, error: TOO_BIG };
      }
      const { created, held, also, restored } = r;
      return { ok: true, ...(state.stored === 'chat-trimmed' ? { trimmed: true } : {}), ...(created ? { created } : {}), ...(held ? { held } : {}), ...(also ? { also } : {}), ...(restored ? { restored } : {}) };
    } catch (e) { return { ok: false, error: errMsg(e) }; } finally { letGo(); }
  }

  async function upload(text: string, confirmReplace: () => boolean): Promise<Done> {
    const letGo = hold('save', true); // over a round: it is cancelled once the person confirms
    if (!letGo) return { ok: false, error: lockText('save') };
    try {
      const r = await planOpen(base, JSON.parse(text) as Draft);
      if (closed || (state.draft && !confirmReplace())) return { ok: false, error: '' };
      callOff();
      commit(r.draft, r.warning ? [{ id: ++seq, role: 'assistant', text: '', warning: r.warning }] : [], r.screenConflicts ?? []);
      return { ok: true };
    } catch (e) {
      const error = e instanceof SyntaxError ? NOT_A_DRAFT : errMsg(e);
      note({ text: '', error });
      return { ok: false, error };
    } finally { letGo(); }
  }

  async function replan(said?: string): Promise<Done> {
    const asked = state.draft;
    const letGo = asked && hold('save');
    if (!letGo) return { ok: false, error: state.lock ? lockText(state.lock) : '' };
    try {
      const r = await planOpen(base, asked);
      if (closed) return { ok: false, error: '' };
      commit(r.draft, state.chat, r.screenConflicts ?? []);
      const warning = r.warning ?? said;
      if (warning) note({ text: '', warning });
      return { ok: true };
    } catch (e) { return { ok: false, error: errMsg(e) }; } finally { letGo(); }
  }

  const stopBack = onSessionBack(() => { if (unopened !== null) void reopen(); });
  const me = { busy: () => !!state.lock, adopt: () => { if (!state.lock && state.stored !== 'too-big') adopt(); } };
  live.set(base, me);

  return {
    base, open, reopen, sync, edit, upload, replan, commit, chat, note,
    get: () => state,
    subscribe(fn) { heard.add(fn); return () => { heard.delete(fn); }; },
    hold: (kind) => hold(kind),
    nextId: () => ++seq,
    conflicts: (list) => { if (list.length || state.conflicts.length) set({ conflicts: list }); },
    discard() {
      if (saving) return;
      callOff();
      clear(base);
      saved = { draft: null, chat: [] };
      set({ draft: null, chat: [], conflicts: [], stored: 'ok', unreadable: false });
    },
    close() {
      closed = true;
      stopBack();
      callOff();
      if (live.get(base) === me) live.delete(base);
    },
    onCalledOff(fn) { calledOff.add(fn); },
  };
}
