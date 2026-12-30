import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api', async (orig) => ({ ...(await orig<typeof import('../api')>()), planEdit: vi.fn(), planOpen: vi.fn() }));

import * as api from '../api';
import { load, save } from '../plan/draftStore';
import { LOCKED_CHAT, LOCKED_SAVE } from '../plan/lock';
import { CHANGED, createDraftSession, KEPT, UNREADABLE, type DraftSession } from './session';

type Edited = Awaited<ReturnType<typeof api.planEdit>>;
const planEdit = vi.mocked(api.planEdit);
const planOpen = vi.mocked(api.planOpen);
const DRAFT = 'archlens-gui-draft:b';
const draft: api.Draft = { 'archlens-draft': 1, base: { id: 'b', version: 'v' }, delta: null, plan: null, note: 'n' };
const edited: api.Draft = { ...draft, edits: { a: { properties: { dono: 'outro' } } } };
const edit = { op: 'properties', id: 'a', properties: { dono: 'outro' } } as const;
const answer = (d: api.Draft = edited): Edited => ({ draft: d, opsHash: 'h', screenConflicts: [] });
/** planEdit that waits for the test. */
const waiting = () => {
  let finish!: (r: Edited) => void;
  planEdit.mockImplementation(() => new Promise((r) => { finish = r; }));
  return (r = answer()) => finish(r);
};
const full = (only = '') => {
  const real = Storage.prototype.setItem;
  return vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
    if (k.startsWith(only)) throw new Error('cheio');
    real.call(this, k, v);
  });
};

let open: DraftSession[] = [];
const session = (base = 'b') => { const s = createDraftSession(base); open.push(s); return s; };
beforeEach(() => { vi.resetAllMocks(); localStorage.clear(); open = []; });
afterEach(() => { for (const s of open) s.close(); vi.restoreAllMocks(); });

describe('editar pela tela', () => {
  it('sem rascunho, o servidor começa um com a edição, e ele fica salvo e no estado', async () => {
    planEdit.mockResolvedValue(answer());
    const s = session();
    expect(await s.edit(edit)).toEqual({ ok: true });
    expect(planEdit).toHaveBeenCalledWith('b', null, edit);
    expect(load('b')?.draft).toEqual(edited);
    expect(s.get().draft).toEqual(edited);
  });

  it('com rascunho, a edição entra nele e a conversa continua; ela pode ser montada a partir dele', async () => {
    save('b', draft, [{ id: 1, role: 'user', text: 'oi' }]);
    planEdit.mockResolvedValue(answer());
    const s = session();
    expect(await s.edit((d) => ({ op: 'doc', id: 'a', text: String(d?.note) }))).toEqual({ ok: true });
    expect(planEdit).toHaveBeenCalledWith('b', draft, { op: 'doc', id: 'a', text: 'n' });
    expect(load('b')).toEqual({ draft: edited, chat: [{ id: 1, role: 'user', text: 'oi' }] });
  });

  it('o que foi criado e os nomes que ficaram de fora chegam a quem pediu', async () => {
    const more = { created: ['n'], held: [{ name: 'X', why: 'alike' as const, same: true, of: { id: 'x', name: 'X', type: 't' } }], also: [] };
    planEdit.mockResolvedValue({ ...answer(), ...more });
    expect(await session().edit(edit)).toEqual({ ok: true, ...more });
  });

  it('conversa cortada para caber: grava e avisa', async () => {
    save('b', draft, [{ id: 1, role: 'user', text: 'oi' }]);
    planEdit.mockResolvedValue(answer());
    const s = session();
    full('archlens-gui-chat:');
    expect(await s.edit(edit)).toEqual({ ok: true, trimmed: true });
    expect(s.get().stored).toBe('chat-trimmed');
    expect(load('b')?.draft).toEqual(edited);
  });

  it('a recusa do servidor volta como erro e nada muda', async () => {
    save('b', draft, []);
    planEdit.mockRejectedValue(new Error('rascunho inválido'));
    const s = session();
    const before = s.get();
    expect(await s.edit(edit)).toEqual({ ok: false, error: 'rascunho inválido' });
    expect(load('b')?.draft).toEqual(draft);
    expect(s.get().draft).toBe(before.draft);
    expect(s.get().lock).toBe(false);
  });

  it('uma gravação por vez, e nenhuma durante o chat', async () => {
    save('b', draft, []);
    const finish = waiting();
    const s = session();
    const free = s.hold('chat')!;
    expect(s.get().lock).toBe('chat');
    expect(await s.edit(edit)).toEqual({ ok: false, error: LOCKED_CHAT });
    expect(planEdit).not.toHaveBeenCalled();
    free();
    const first = s.edit(edit);
    expect(s.get().lock).toBe('save');
    expect(await s.edit(edit)).toEqual({ ok: false, error: LOCKED_SAVE });
    expect(s.hold('chat')).toBeNull();
    expect(s.hold('save')).toBeNull();
    finish();
    expect(await first).toEqual({ ok: true });
    expect(planEdit).toHaveBeenCalledTimes(1);
    expect(s.get().lock).toBe(false);
  });

  it('soltar duas vezes não solta quem veio depois', () => {
    const s = session();
    const free = s.hold('chat')!;
    free();
    s.hold('chat');
    free();
    expect(s.get().lock).toBe('chat');
  });

  it('rascunho ilegível: recusa e não toca no que está salvo; descartar libera', async () => {
    localStorage.setItem(DRAFT, '{quebrado');
    planEdit.mockResolvedValue(answer());
    const s = session();
    expect(s.get().unreadable).toBe(true);
    expect(await s.edit(edit)).toEqual({ ok: false, error: UNREADABLE });
    s.commit(null, [{ id: 1, role: 'user', text: 'oi' }]); // the conversation alone does not take its place
    expect(planEdit).not.toHaveBeenCalled();
    expect(localStorage.getItem(DRAFT)).toBe('{quebrado');
    s.discard();
    expect(s.get().unreadable).toBe(false);
    expect(await s.edit(edit)).toEqual({ ok: true });
  });

  it('outra aba mudou o rascunho durante a gravação: recusa, e o estado passa a ser o salvo', async () => {
    save('b', draft, [{ id: 1, role: 'user', text: 'oi' }]);
    const finish = waiting();
    const s = session();
    s.note({ text: '', warning: 'só em memória' });
    const p = s.edit(edit);
    const other = { ...draft, delta: { x: 1 } };
    save('b', other, [{ id: 1, role: 'user', text: 'oi' }, { id: 3, role: 'assistant', text: 'da outra aba' }]);
    finish();
    expect(await p).toEqual({ ok: false, error: CHANGED });
    expect(load('b')?.draft).toEqual(other);
    expect(s.get().draft).toEqual(other);
    expect(s.get().chat.map((m) => m.warning ?? m.text)).toEqual(['oi', 'só em memória', 'da outra aba']);
  });

  it('outra aba já tinha mudado o rascunho: a edição entra no que está salvo', async () => {
    save('b', draft, []);
    planEdit.mockResolvedValue(answer());
    const s = session();
    const other = { ...draft, note: 'da outra aba' };
    save('b', other, [{ id: 1, role: 'user', text: 'da outra aba' }]);
    expect(await s.edit(edit)).toEqual({ ok: true });
    expect(planEdit).toHaveBeenCalledWith('b', other, edit);
    expect(s.get().chat.map((m) => m.text)).toEqual(['da outra aba']);
  });

  it('a conversa que outra aba salvou com o mesmo rascunho não se perde', async () => {
    save('b', draft, [{ id: 1, role: 'user', text: 'oi' }]);
    const finish = waiting();
    const s = session();
    const p = s.edit(edit);
    save('b', draft, [{ id: 1, role: 'user', text: 'oi' }, { id: 2, role: 'assistant', text: 'nota' }]);
    finish();
    expect(await p).toEqual({ ok: true });
    expect(load('b')?.chat.map((m) => m.text)).toEqual(['oi', 'nota']);
  });

  it('só em memória (grande demais): a edição vale, e o aviso continua', async () => {
    planEdit.mockResolvedValue(answer());
    const s = session();
    full();
    s.commit(draft, []);
    expect(s.get().stored).toBe('too-big');
    expect(await s.edit(edit)).toEqual({ ok: true });
    expect(planEdit).toHaveBeenCalledWith('b', draft, edit);
    expect(s.get()).toMatchObject({ draft: edited, stored: 'too-big' });
  });
});

describe('rev', () => {
  it('cresce com delta, plano ou edição, e não com a conversa nem com o uso', () => {
    save('b', draft, []);
    const s = session();
    const grew = (d: api.Draft, chat = s.get().chat) => { const was = s.get().rev; s.commit(d, chat); return s.get().rev > was; };
    expect(grew({ ...draft, note: 'outra', usage: { tokens: 9 } }, [{ id: 1, role: 'user', text: 'oi' }])).toBe(false);
    expect(grew({ ...draft, delta: { x: 1 } })).toBe(true);
    expect(grew({ ...draft, delta: { x: 1 }, plan: { items: [] } })).toBe(true);
    expect(grew({ ...edited, delta: { x: 1 }, plan: { items: [] } })).toBe(true);
    const was = s.get().rev;
    s.note({ text: 'oi' });
    expect(s.get().rev).toBe(was);
    expect(session('c').get().rev).not.toBe(was); // nunca o de outra base
  });

  it('get devolve o mesmo objeto até algo mudar, e quem assina é avisado', () => {
    const s = session();
    const heard = vi.fn();
    const stop = s.subscribe(heard);
    expect(s.get()).toBe(s.get());
    s.note({ text: 'oi' });
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    s.note({ text: 'de novo' });
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

describe('abrir o rascunho salvo', () => {
  it('valida e replaneja uma vez, com o aviso na conversa', async () => {
    save('b', draft, [{ id: 4, role: 'user', text: 'antes' }]);
    planOpen.mockResolvedValue({ draft: edited, warning: 'a base mudou', screenConflicts: [] });
    const s = session();
    await Promise.all([s.open(), s.open()]);
    await s.open();
    expect(planOpen).toHaveBeenCalledTimes(1);
    expect(planOpen).toHaveBeenCalledWith('b', draft);
    expect(load('b')?.draft).toEqual(edited);
    expect(s.get().chat.map((m) => [m.id, m.warning ?? m.text])).toEqual([[4, 'antes'], [5, 'a base mudou']]);
  });

  it('sem rascunho, ou depois de uma edição, não vai ao servidor', async () => {
    const s = session();
    planEdit.mockResolvedValue(answer());
    await s.edit(edit);
    await s.open();
    await session('c').open();
    expect(planOpen).not.toHaveBeenCalled();
  });

  it('a resposta que chega depois de o rascunho mudar não o troca', async () => {
    save('b', draft, []);
    let opened!: (r: { draft: api.Draft }) => void;
    planOpen.mockImplementation(() => new Promise((r) => { opened = r; }));
    planEdit.mockResolvedValue(answer());
    const s = session();
    const p = s.open();
    await s.edit(edit);
    opened({ draft });
    await p;
    expect(s.get().draft).toEqual(edited);
  });

  it('o que não abre diz como resolver, e continua salvo', async () => {
    save('b', draft, []);
    planOpen.mockRejectedValue(new Error('delta inválido'));
    const s = session();
    await s.open();
    expect(s.get().chat.at(-1)?.error).toMatch(/delta inválido; .*Descartar rascunho/);
    expect(load('b')?.draft).toEqual(draft);
  });

  it('sessão vencida: o rascunho fica guardado e abre quando a pessoa volta', async () => {
    save('b', draft, []);
    planOpen.mockRejectedValueOnce(new api.ApiError('entre de novo', 'E_GUI_LOGIN', 401));
    const s = session();
    await s.open();
    expect(s.get().chat.map((m) => m.error)).toEqual([KEPT]);
    expect(load('b')?.draft).toEqual(draft);
    planOpen.mockResolvedValue({ draft: edited });
    api.sessionBack();
    await vi.waitFor(() => expect(s.get().draft).toEqual(edited));
    expect(s.get().chat).toEqual([]);
    api.sessionBack();
    expect(planOpen).toHaveBeenCalledTimes(2);
  });
});

describe('a sessão volta', () => {
  it('quem mais pedir para abrir de novo divide o pedido e o aviso', async () => {
    save('b', draft, []);
    planOpen.mockRejectedValueOnce(new api.ApiError('entre de novo', 'E_GUI_LOGIN', 401));
    const s = session();
    await s.open();
    planOpen.mockResolvedValue({ draft: edited, warning: 'a base mudou' });
    api.sessionBack();
    await s.reopen();
    expect(planOpen).toHaveBeenCalledTimes(2);
    expect(s.get().chat.map((m) => m.warning)).toEqual(['a base mudou']);
  });

  it('com uma escrita em andamento, espera ela terminar', async () => {
    save('b', draft, []);
    planOpen.mockResolvedValue({ draft: edited });
    const s = session();
    const free = s.hold('chat')!;
    await s.reopen();
    expect(planOpen).not.toHaveBeenCalled();
    free();
    await vi.waitFor(() => expect(s.get().draft).toEqual(edited));
    expect(planOpen).toHaveBeenCalledTimes(1);
  });
});

describe('outra aba mudou o rascunho antes de este abrir aqui', () => {
  const other: api.Draft = { ...draft, note: 'da outra aba' };
  it('abre o que está salvo, e não a cópia de quando a base carregou', async () => {
    save('b', draft, []);
    const s = session();
    save('b', other, []);
    planOpen.mockImplementation(async (_b, d) => ({ draft: d }));
    await s.open();
    expect(planOpen).toHaveBeenCalledWith('b', other);
    expect(load('b')?.draft).toEqual(other);
  });

  it('o rascunho que nasceu na outra aba aparece, e a conversa daqui não o apaga', async () => {
    const s = session();
    save('b', other, []);
    planOpen.mockImplementation(async (_b, d) => ({ draft: d }));
    await s.open();
    s.commit(s.get().draft, [{ id: 1, role: 'user', text: 'oi' }]);
    expect(load('b')?.draft).toEqual(other);
  });

  it('muda enquanto abre: abre de novo, com o salvo', async () => {
    save('b', draft, []);
    const s = session();
    planOpen.mockImplementationOnce(async (_b, d) => { save('b', other, []); return { draft: d }; }).mockImplementation(async (_b, d) => ({ draft: d }));
    await s.open();
    expect(planOpen).toHaveBeenLastCalledWith('b', other);
    expect(s.get().draft).toEqual(other);
    expect(load('b')?.draft).toEqual(other);
  });

  it('muda enquanto abre, com uma edição em andamento: não insiste, e a edição é recusada', async () => {
    save('b', draft, []);
    const s = session();
    let opened!: (r: { draft: api.Draft }) => void;
    planOpen.mockImplementation(() => new Promise((r) => { opened = r; }));
    const finish = waiting();
    const p = s.open();
    const e = s.edit(edit);
    save('b', other, []);
    opened({ draft });
    await p;
    finish();
    expect(await e).toEqual({ ok: false, error: CHANGED });
    expect(planOpen).toHaveBeenCalledTimes(1);
    expect(s.get().draft).toEqual(other);
  });

  it('sync traz o salvo, menos durante uma escrita', () => {
    const s = session();
    const free = s.hold('chat')!;
    save('b', other, []);
    s.sync();
    expect(s.get().draft).toBeNull();
    free();
    s.sync();
    expect(s.get().draft).toEqual(other);
  });
});

describe('arquivo, replanejar e descartar', () => {
  const file = JSON.stringify(edited);
  it('o rascunho de um arquivo troca o atual e a conversa, e cancela o que está em andamento', async () => {
    save('b', draft, [{ id: 1, role: 'user', text: 'oi' }]);
    planOpen.mockResolvedValue({ draft: edited, warning: 'a base mudou' });
    const s = session();
    const off = vi.fn();
    s.onCalledOff(off);
    s.hold('chat'); // a round does not stop it
    expect(await s.upload(file, () => false)).toEqual({ ok: false, error: '' });
    expect(off).not.toHaveBeenCalled();
    expect(s.get().draft).toEqual(draft);
    expect(await s.upload(file, () => true)).toEqual({ ok: true });
    expect(off).toHaveBeenCalledTimes(1);
    expect(load('b')?.draft).toEqual(edited);
    expect(s.get().chat.map((m) => m.warning)).toEqual(['a base mudou']);
  });

  it('arquivo que não é rascunho, ou que o servidor recusa: o erro vai para a conversa e nada troca', async () => {
    save('b', draft, []);
    const s = session();
    const ask = vi.fn(() => true);
    await s.upload('não é json', ask);
    planOpen.mockRejectedValue(new Error('este rascunho é da base "outra"'));
    await s.upload(file, ask);
    expect(s.get().chat.map((m) => m.error)).toEqual(['o arquivo não é um rascunho do archlens', 'este rascunho é da base "outra"']);
    expect(ask).not.toHaveBeenCalled();
    expect(s.get()).toMatchObject({ draft, lock: false });
  });

  it('replanejar troca o rascunho e diz o que mudou', async () => {
    save('b', draft, []);
    planOpen.mockResolvedValue({ draft: edited });
    const s = session();
    expect(await s.replan('o plano foi refeito')).toEqual({ ok: true });
    expect(s.get().draft).toEqual(edited);
    expect(s.get().chat.map((m) => m.warning)).toEqual(['o plano foi refeito']);
    planOpen.mockRejectedValue(new Error('caiu'));
    expect(await s.replan()).toEqual({ ok: false, error: 'caiu' });
  });

  it('descartar limpa tudo, menos durante uma gravação', async () => {
    save('b', draft, [{ id: 1, role: 'user', text: 'oi' }]);
    const finish = waiting();
    const s = session();
    const off = vi.fn();
    s.onCalledOff(off);
    const p = s.edit(edit);
    s.discard();
    expect(s.get().draft).toEqual(draft);
    finish();
    await p;
    s.discard();
    expect(off).toHaveBeenCalledTimes(1);
    expect(load('b')).toBeNull();
    expect(s.get()).toMatchObject({ draft: null, chat: [], conflicts: [] });
  });
});

describe('sair da base', () => {
  it('durante uma edição: ela fica salva nesta base, e ninguém é avisado', async () => {
    save('b', draft, []);
    const finish = waiting();
    const s = session();
    const p = s.edit(edit);
    const heard = vi.fn(), off = vi.fn();
    s.subscribe(heard);
    s.onCalledOff(off);
    s.close();
    finish();
    expect(await p).toEqual({ ok: true });
    expect(load('b')?.draft).toEqual(edited);
    expect(heard).not.toHaveBeenCalled();
    expect(off).toHaveBeenCalledTimes(1);
  });

  it('a edição que não cabe depois de sair não apaga o rascunho salvo', async () => {
    save('b', draft, []);
    const finish = waiting();
    const s = session();
    const p = s.edit(edit);
    s.close();
    const real = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (v.includes('outro')) throw new Error('cheio');
      real.call(this, k, v);
    });
    finish();
    expect(await p).toMatchObject({ ok: false });
    expect(load('b')?.draft).toEqual(draft);
  });

  it('quem já voltou à base passa a ver a edição que terminou depois', async () => {
    save('b', draft, []);
    const finish = waiting();
    const s = session();
    const p = s.edit(edit);
    s.close();
    const back = session();
    finish();
    await p;
    expect(back.get().draft).toEqual(edited);
  });

  it('se quem voltou está no meio de uma rodada, a edição atrasada é recusada', async () => {
    save('b', draft, []);
    const finish = waiting();
    const s = session();
    const p = s.edit(edit);
    s.close();
    const back = session();
    back.hold('chat');
    finish();
    expect(await p).toEqual({ ok: false, error: CHANGED });
    expect(load('b')?.draft).toEqual(draft);
  });

  it('a conversa que termina depois não apaga a edição de quem já voltou', async () => {
    save('b', draft, [{ id: 1, role: 'user', text: 'oi' }]);
    const s = session();
    s.close();
    const back = session();
    planEdit.mockResolvedValue(answer());
    await back.edit(edit);
    s.commit(s.get().draft, [...s.get().chat, { id: 2, role: 'assistant', text: 'Notas gravadas.' }]);
    expect(load('b')?.draft).toEqual(edited);
    expect(back.get().draft).toEqual(edited);
    expect(back.get().chat.map((m) => m.text)).toEqual(['oi', 'Notas gravadas.']);
  });

  it('a resposta de abrir que chega depois não grava', async () => {
    save('b', draft, []);
    let opened!: (r: { draft: api.Draft }) => void;
    planOpen.mockImplementation(() => new Promise((r) => { opened = r; }));
    const s = session();
    const p = s.open();
    s.close();
    opened({ draft: edited });
    await p;
    expect(load('b')?.draft).toEqual(draft);
  });
});
