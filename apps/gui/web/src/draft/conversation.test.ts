import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api', async (orig) => ({ ...(await orig<typeof import('../api')>()), planEdit: vi.fn(), planTurn: vi.fn(), planNotes: vi.fn() }));

import * as api from '../api';
import { load, save, type ChatMsg } from '../plan/draftStore';
import { createConversation, type Conversation } from './conversation';
import { createDraftSession, type DraftSession } from './session';

const planTurn = vi.mocked(api.planTurn);
const planNotes = vi.mocked(api.planNotes);
const draft = (n = 0): api.Draft => ({ 'archlens-draft': 1, base: { id: 'b', version: 'v' }, delta: { x: n }, plan: null, note: `n${n}` });
const respond = (...events: api.PlanEvent[]) => planTurn.mockImplementation(async (_b, _body, on) => { events.forEach(on); });
const result = (reply: api.PlanReply, d = draft(1)): api.PlanEvent => ({ type: 'result', draft: d, reply, previews: [] });
const decision: api.PlanReply = { kind: 'decision', item: { n: 1, key: 'k1', question: 'Mesmo?', options: ['merge', 'new'], recommendation: 'merge', reason: '' } };
const done: api.PlanEvent = { type: 'done', metrics: { total: 1 } };
/** Rounds the test answers by hand. */
const hanging = () => {
  const rounds: { on: (e: api.PlanEvent) => void; signal: AbortSignal; body: api.PlanRequest }[] = [];
  planTurn.mockImplementation((_b, body, on, signal) => { rounds.push({ on, signal, body }); return new Promise(() => {}); });
  return rounds;
};
const settle = () => new Promise((r) => setTimeout(r, 0));

let session: DraftSession, conversation: Conversation;
const quota = vi.fn();
const start = () => { session = createDraftSession('b'); conversation = createConversation(session, { quota }); };
const chat = () => session.get().chat;
beforeEach(() => { vi.resetAllMocks(); localStorage.clear(); start(); });
afterEach(() => { session.close(); });

describe('rodada do chat', () => {
  it('a resposta fica salva com o rascunho, e quem assina é avisado depois', async () => {
    respond(result({ kind: 'text', text: 'montei' }), done);
    const heard = vi.fn((_e: unknown, id: number) => load('b')!.chat.find((m) => m.id === id)?.text);
    conversation.onReply(heard);
    conversation.send({ message: 'adicione' }, 'adicione');
    await settle();
    expect(heard).toHaveReturnedWith('montei');
    expect(load('b')?.draft).toEqual(draft(1));
    expect(session.get().lock).toBe(false);
    conversation.send({ message: 'e agora?' }, 'e agora?');
    expect(planTurn.mock.calls[1][1]).toEqual({ message: 'e agora?', draft: draft(1), history: [{ role: 'user', text: 'adicione' }, { role: 'assistant', text: 'montei' }] });
  });

  it('mensagem nova cancela a anterior e guarda o rascunho dela intacto', async () => {
    save('b', draft(5), []);
    session.close();
    start();
    const rounds = hanging();
    conversation.send({ message: 'primeira' }, 'primeira');
    conversation.send({ message: 'segunda' }, 'segunda');
    expect(rounds.map((r) => r.signal.aborted)).toEqual([true, false]);
    rounds[0].on(result({ kind: 'text', text: 'tarde' }, draft(9)));
    expect(session.get().draft).toEqual(draft(5));
    expect(rounds[1].body).toMatchObject({ draft: draft(5), history: [{ role: 'user', text: 'primeira' }] });
    expect(chat().map((m) => m.status)).toEqual([undefined, 'canceled', undefined, 'running']);
    expect(session.get().lock).toBe('chat');
  });

  it('fechar a sessão no meio da rodada aborta o pedido e não grava nada depois', () => {
    const rounds = hanging();
    conversation.send({ message: 'oi' }, 'oi');
    const before = JSON.stringify(load('b'));
    session.close();
    expect(rounds[0].signal.aborted).toBe(true);
    rounds[0].on(result({ kind: 'text', text: 'tarde' }));
    expect(JSON.stringify(load('b'))).toBe(before);
  });

  it('durante uma gravação da tela nada é enviado', () => {
    session.hold('save');
    conversation.send({ message: 'oi' }, 'oi');
    expect(planTurn).not.toHaveBeenCalled();
    expect(chat()).toEqual([]);
  });

  it('o erro mantém o rascunho devolvido; sem resposta nenhuma, diz isso', async () => {
    respond({ type: 'error', error: 'LLM fora do ar', draft: draft(4), previews: [] }, done);
    conversation.send({ message: 'oi' }, 'oi');
    await settle();
    expect(chat().at(-1)).toMatchObject({ error: 'LLM fora do ar', status: undefined });
    expect(load('b')?.draft).toEqual(draft(4));
    respond();
    conversation.send({ message: 'oi' }, 'oi');
    await settle();
    expect(chat().at(-1)?.error).toBe('o planejamento terminou sem resposta');
    expect(session.get().lock).toBe(false);
  });

  it('limite do dia: diz quanto falta, e a decisão recusada volta a ficar sem resposta', async () => {
    const left = { limit: 100, used: 120, resetAt: '2999-01-01T00:00:00.000Z' };
    respond(result(decision), { ...done, quota: { ...left, used: 85 } });
    conversation.send({ message: 'oi' }, 'oi');
    await settle();
    expect(quota).toHaveBeenLastCalledWith({ ...left, used: 85 });
    planTurn.mockRejectedValue(new api.ApiError('limite de hoje', 'E_GUI_QUOTA', 429, { quota: left }));
    const asked = chat().at(-1)!;
    conversation.answer(asked, 'new');
    expect(planTurn.mock.calls[1][1]).toMatchObject({ answer: { key: 'k1', resolution: 'new' } });
    expect(chat().find((m) => m.id === asked.id)?.answered).toBe('new');
    await settle();
    expect(quota).toHaveBeenLastCalledWith(left);
    expect(load('b')?.chat.find((m) => m.id === asked.id)).not.toHaveProperty('answered');
    expect(chat().at(-1)?.error).toBe('limite de hoje');
  });

  it('limpar pergunta quando há decisão sem resposta, e o rascunho fica', async () => {
    respond(result(decision), done);
    conversation.send({ message: 'oi' }, 'oi');
    await settle();
    const ask = vi.fn(() => false);
    conversation.clear(ask);
    expect(chat()).toHaveLength(2);
    ask.mockReturnValue(true);
    conversation.clear(ask);
    expect(load('b')).toEqual({ draft: draft(1), chat: [] });
    conversation.clear(ask);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('descartar o rascunho cancela a rodada', () => {
    const rounds = hanging();
    conversation.send({ message: 'oi' }, 'oi');
    session.discard();
    expect(rounds[0].signal.aborted).toBe(true);
    expect(session.get()).toMatchObject({ draft: null, chat: [], lock: false });
  });
});

describe('notas da rodada', () => {
  const NOTES = { overview: 'ov', notes: 'nt' };
  const asked = (): ChatMsg => { const id = session.note({ text: '', notes: NOTES }); return chat().find((m) => m.id === id)!; };

  it('aprovadas, são gravadas, e o aviso junta os diagramas que já estavam atrasados', async () => {
    const diagrams = { output: 'diagrams', name: 'd.html', revision: 1 } as api.Behind;
    const doc = { output: 'document', name: 'ARCHITECTURE.md', revision: 1 } as api.Behind;
    session.note({ text: 'aplicado', behind: [diagrams, doc] });
    const msg = asked();
    planNotes.mockResolvedValue({ doc: 'ARCHITECTURE.md', behind: [] } as never);
    conversation.notes(msg, NOTES);
    expect(session.get().lock).toBe('chat');
    await settle();
    expect(planNotes).toHaveBeenCalledWith('b', NOTES);
    expect(chat().find((m) => m.id === msg.id)?.notesState).toBe('saved');
    expect(chat().filter((m) => m.behind).map((m) => [m.text, m.behind])).toEqual([['Notas gravadas e ARCHITECTURE.md regenerado.', [diagrams]]]);
    expect(load('b')?.chat).toHaveLength(3);
  });

  it('Agora não não grava; a falha fica na mensagem', async () => {
    const msg = asked();
    planNotes.mockRejectedValue(new Error('disco cheio'));
    conversation.notes(msg, NOTES);
    await settle();
    expect(chat().at(-1)).toMatchObject({ error: 'disco cheio', status: undefined });
    conversation.notes(msg, null);
    expect(chat().at(-1)).toMatchObject({ notesState: 'skipped', error: undefined });
    expect(planNotes).toHaveBeenCalledTimes(1);
  });
});
