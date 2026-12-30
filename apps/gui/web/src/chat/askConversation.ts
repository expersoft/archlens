// The conversation of who only asks: the same as the draft's, over the query route, and in memory only.
import { ask, quotaIn, type AskEvent, type AskRequest, type AskResult, type Quota } from '../api';
import { questionOf, type Conversation, type Reply, type TurnRequest } from '../draft/conversation';
import type { ChatMsg } from '../plan/draftStore';
import { replyText } from '../plan/replyText';

export interface AskConversation {
  get(): { chat: ChatMsg[] };
  subscribe(fn: () => void): () => void;
  conversation: Pick<Conversation, 'send' | 'choose' | 'cancel' | 'clear'> & { onReply(fn: (r: Reply, msgId: number) => void): () => void };
  close(): void;
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** `maxHistory`: how many answered questions go along with a new one. */
export function createAskConversation(base: string, on: { quota?(q: Quota): void; nameOf?(id: string): string }, maxHistory: number): AskConversation {
  let state: { chat: ChatMsg[] } = { chat: [] };
  let seq = 0;
  let run: { ctl: AbortController; id: number } | null = null;
  /** The questions asked, by the message that answers: a choice shows the option, but asks the question again. */
  const asked = new Map<number, string>();
  const answered: { question: string; title?: string }[] = [];
  const heard = new Set<() => void>();
  const replies = new Set<(r: Reply, msgId: number) => void>();
  const set = (chat: ChatMsg[]) => { state = { chat }; for (const fn of [...heard]) fn(); };
  const patch = (id: number, p: Partial<ChatMsg>) => set(state.chat.map((m) => (m.id === id ? { ...m, ...p } : m)));
  const name = (id: string) => on.nameOf?.(id) ?? id;

  function cancel(): void {
    const cur = run;
    if (!cur) return;
    run = null;
    cur.ctl.abort();
    patch(cur.id, { status: 'canceled', stage: undefined });
  }

  const said = (r: AskResult): Partial<ChatMsg> => {
    switch (r.kind) {
      case 'view': { const title = r.title ?? String(r.spec.title ?? 'Visão'); return { text: replyText({ ...r, title, answer: !!r.answer }), view: { spec: r.spec, title } }; }
      case 'element': { const element = { id: r.id, name: name(r.id) }; return { text: replyText({ kind: 'element', ...element }), element }; }
      case 'clarify': return { text: replyText({ ...r, question: r.question ?? 'Qual deles?' }), options: r.options };
      default: return { text: r.warning ? '' : 'Nada encontrado.' };
    }
  };

  function send({ message: question = '', screen, chosen }: TurnRequest, userText: string): void {
    cancel();
    const id = ++seq + 1;
    const ctl = new AbortController();
    const startedAt = Date.now();
    run = { ctl, id };
    asked.set(id, question);
    set([...state.chat, { id: seq++, role: 'user', text: userText }, { id, role: 'assistant', text: '', status: 'running' }]);
    let finished = false;
    const end = (p: Partial<ChatMsg>) => { finished = true; run = null; patch(id, { status: undefined, stage: undefined, ...p }); };
    const onEvent = (e: AskEvent) => {
      if (ctl.signal.aborted) return;
      if (e.type === 'stage') patch(id, { stage: e.stage });
      else if (e.type === 'done') { patch(id, { call: { startedAt, endedAt: Date.now(), usage: e.metrics.usage } }); if (e.quota) on.quota?.(e.quota); }
      else if (e.type === 'error') end({ error: e.error });
      else if (e.type === 'result') {
        const msg = said(e.result);
        answered.push({ question, title: msg.view?.title });
        end({ ...msg, warning: e.result.warning, answer: e.answer, markdown: e.markdown });
        const reply: Reply = { ...(msg.view ? { view: msg.view } : {}), ...(msg.element ? { element: msg.element } : {}) };
        for (const fn of [...replies]) fn(reply, id);
      }
    };
    let context: AskRequest['context'];
    if (screen) { const { showing: _, ...seen } = screen; if (Object.keys(seen).length) context = seen; }
    ask(base, { question, ...(context ? { context } : {}), ...(chosen ? { chosen } : {}), history: maxHistory > 0 ? answered.slice(-maxHistory) : [] }, onEvent, ctl.signal)
      .then(() => { if (!finished && !ctl.signal.aborted) end({ error: 'a busca terminou sem resposta' }); })
      .catch((e) => {
        if (ctl.signal.aborted) return;
        const left = quotaIn(e);
        if (left) on.quota?.(left);
        end({ error: errMsg(e) });
      });
  }

  return {
    get: () => state,
    subscribe(fn) { heard.add(fn); return () => { heard.delete(fn); }; },
    close: cancel,
    conversation: {
      send, cancel,
      choose(msg, option, screen) {
        if (msg.chosen) return;
        patch(msg.id, { chosen: option.id });
        send({ message: asked.get(msg.id) ?? questionOf(state.chat, msg.id), chosen: option.id, ...(screen ? { screen } : {}) }, option.name);
      },
      clear() { cancel(); answered.length = 0; set([]); },
      onReply(fn) { replies.add(fn); return () => { replies.delete(fn); }; },
    },
  };
}
