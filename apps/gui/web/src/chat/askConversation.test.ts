import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api', async (orig) => ({ ...(await orig<typeof import('../api')>()), ask: vi.fn() }));
import * as api from '../api';
import { createAskConversation } from './askConversation';

const ask = vi.mocked(api.ask);
const settle = () => new Promise((r) => setTimeout(r, 0));
const respond = (...events: api.AskEvent[]) => ask.mockImplementation(async (_b, _body, on) => { events.forEach(on); });
const done: api.AskEvent = { type: 'done', metrics: { total: 1 } };
const spec = { notation: 'c4' };
const answer = { title: 'V', spec, sections: [], edges: [], notes: [] };
const quota = vi.fn();
const start = (max = 4) => createAskConversation('b', { quota }, max);
beforeEach(() => { vi.resetAllMocks(); localStorage.clear(); });

describe('a conversa de quem só consulta', () => {
  it('manda a pergunta com o contexto da tela e as anteriores, como hoje, e não salva nada', async () => {
    const c = start();
    respond({ type: 'result', result: { kind: 'view', spec, title: 'V', answer: true }, answer, markdown: '# V' }, done);
    c.conversation.send({ message: 'o que muda?', screen: { spec, nodes: ['a'], selected: 'a', showing: 'base' } }, 'o que muda?');
    await settle();
    c.conversation.send({ message: 'e agora?' }, 'e agora?');
    expect(ask.mock.calls.map((x) => x[1])).toEqual([
      { question: 'o que muda?', context: { spec, nodes: ['a'], selected: 'a' }, history: [] },
      { question: 'e agora?', history: [{ question: 'o que muda?', title: 'V' }] },
    ]);
    expect(localStorage.length).toBe(0);
  });

  it('a visão fica na mensagem, e quem assina ouve a resposta', async () => {
    const c = start();
    const heard = vi.fn();
    c.conversation.onReply(heard);
    respond({ type: 'stage', stage: 'buscando' }, { type: 'result', result: { kind: 'view', spec, title: 'V', warning: 'cuidado' }, answer, markdown: '# V' }, { ...done, quota: { limit: 10, used: 9, resetAt: 'x' } });
    c.conversation.send({ message: 'oi' }, 'oi');
    await settle();
    const msg = c.get().chat.at(-1)!;
    expect(msg).toMatchObject({ role: 'assistant', text: 'Visão: V', view: { spec, title: 'V' }, answer, markdown: '# V', warning: 'cuidado', status: undefined, call: { usage: undefined } });
    expect(heard).toHaveBeenCalledWith({ view: { spec, title: 'V' } }, msg.id);
    expect(quota).toHaveBeenCalledWith({ limit: 10, used: 9, resetAt: 'x' });
  });

  it('qual deles: a escolha refaz a pergunta', async () => {
    const c = start();
    respond({ type: 'result', result: { kind: 'clarify', options: [{ id: 'a', name: 'A' }] } }, done);
    c.conversation.send({ message: 'o que é A?' }, 'o que é A?');
    await settle();
    const msg = c.get().chat.at(-1)!;
    expect(msg).toMatchObject({ options: [{ id: 'a', name: 'A' }] });
    c.conversation.choose(msg, { id: 'a', name: 'A' });
    expect(ask.mock.calls[1][1]).toMatchObject({ question: 'o que é A?', chosen: 'a' });
    expect(c.get().chat.find((m) => m.id === msg.id)?.chosen).toBe('a');
  });

  it('elemento, nada encontrado e erro', async () => {
    const c = start();
    respond({ type: 'result', result: { kind: 'element', id: 'a' } }, done);
    c.conversation.send({ message: '1' }, '1');
    await settle();
    expect(c.get().chat.at(-1)?.element).toEqual({ id: 'a', name: 'a' });
    respond({ type: 'result', result: { kind: 'none' } }, done);
    c.conversation.send({ message: '2' }, '2');
    await settle();
    expect(c.get().chat.at(-1)?.text).toBe('Nada encontrado.');
    respond({ type: 'error', error: 'fora do ar' }, done);
    c.conversation.send({ message: '3' }, '3');
    await settle();
    expect(c.get().chat.at(-1)?.error).toBe('fora do ar');
    respond();
    c.conversation.send({ message: '4' }, '4');
    await settle();
    expect(c.get().chat.at(-1)?.error).toBe('a busca terminou sem resposta');
    c.conversation.send({ message: '5' }, '5');
    expect((ask.mock.calls[4][1].history ?? []).map((h) => h.question)).toEqual(['1', '2']); // what failed is not history
  });

  it('mensagem nova, limpar e fechar cancelam a rodada', () => {
    ask.mockReturnValue(new Promise(() => {}));
    const c = start(0);
    const signal = (i: number) => ask.mock.calls[i][3].aborted;
    c.conversation.send({ message: '1' }, '1');
    c.conversation.send({ message: '2' }, '2');
    expect([signal(0), c.get().chat[1].status]).toEqual([true, 'canceled']);
    c.conversation.clear(() => true);
    expect([signal(1), c.get().chat]).toEqual([true, []]);
    c.conversation.send({ message: '3' }, '3');
    c.close();
    expect(signal(2)).toBe(true);
  });
});
