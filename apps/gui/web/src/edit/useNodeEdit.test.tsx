// The edits by the node: what opens, what each card asks the draft for, and what happens when the screen moves meanwhile.
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api', async (orig) => ({ ...(await orig<typeof import('../api')>()), planElement: vi.fn(), planImpact: vi.fn() }));
import * as api from '../api';
import type { DraftSession, DraftState } from '../draft/session';
import type { Lock } from '../plan/lock';
import { useNodeEdit } from './useNodeEdit';

const planElement = vi.mocked(api.planElement), planImpact = vi.mocked(api.planImpact);
const element = (over: object = {}) => ({ card: { element: { id: 'a', name: 'Loja', type: 'application-component', description: 'Vende', status: 'active', ...over } }, removed: false }) as unknown as api.PlanElement;
const impact = (over: Partial<api.Impact> = {}): api.Impact => ({ elements: [{ id: 'a.x', name: 'X', type: 't' }], relationships: [], members: [], views: [], ...over });

function fakeSession(base = 'b') {
  let state = { draft: { n: 1 }, rev: 1, lock: false } as unknown as DraftState;
  const heard = new Set<() => void>();
  const edit = vi.fn<DraftSession['edit']>(async () => ({ ok: true }));
  const sync = vi.fn();
  const s = { base, edit, sync, get: () => state, subscribe: (fn: () => void) => { heard.add(fn); return () => heard.delete(fn); } } as unknown as DraftSession;
  return { s, edit, sync, change: (p: Partial<DraftState>) => { state = { ...state, ...p }; for (const fn of heard) fn(); } };
}
type Props = { session: DraftSession | null; lock: Lock };
function hook(session: DraftSession | null, over: object = {}) {
  const toDraft = vi.fn(async () => {}), onDirty = vi.fn(), say = vi.fn();
  const r = renderHook(({ session: s, lock }: Props) => useNodeEdit({ session: s, lock, toDraft, onDirty, say, isNew: (id) => id === 'novo', ...over }), { initialProps: { session, lock: false } as Props });
  return { ...r, toDraft, onDirty, say, now: () => r.result.current };
}
beforeEach(() => { vi.resetAllMocks(); planElement.mockResolvedValue(element()); planImpact.mockResolvedValue(impact()); });

describe('abrir', () => {
  it('vai para o rascunho e começa do que ele deixa', async () => {
    const f = fakeSession(), h = hook(f.s);
    await act(() => h.now().open('edit', 'a'));
    expect(h.toDraft).toHaveBeenCalledTimes(1);
    expect(planElement).toHaveBeenCalledWith('b', { n: 1 }, 'a');
    expect(h.now().card).toMatchObject({ kind: 'edit', id: 'a', start: { name: 'Loja', description: 'Vende', status: 'active' } });
  });

  it('sem descrição nem ciclo de vida guardados: vazia e Ativo', async () => {
    planElement.mockResolvedValue(element({ description: undefined, status: undefined }));
    const h = hook(fakeSession().s);
    await act(() => h.now().open('life', 'a'));
    expect(h.now().card?.start).toMatchObject({ description: '', status: 'active' });
  });

  it('o que não abre é dito, e nada fica aberto', async () => {
    planElement.mockRejectedValue(new Error('fora do ar'));
    const h = hook(fakeSession().s);
    await act(() => h.now().open('edit', 'a'));
    expect(h.now().card).toBeNull();
    expect(h.now().busy).toBe(false);
    expect(h.say).toHaveBeenCalledWith('fora do ar');
  });

  it('o que o rascunho exclui não se edita', async () => {
    planElement.mockResolvedValue({ ...element(), removed: true });
    const h = hook(fakeSession().s);
    await act(() => h.now().open('edit', 'a'));
    expect(h.now().card).toBeNull();
  });

  it('com o chat rodando nada abre', async () => {
    const h = hook(fakeSession().s);
    h.rerender({ session: fakeSession().s, lock: 'chat' });
    await act(() => h.now().open('edit', 'a'));
    expect(planElement).not.toHaveBeenCalled();
  });

  it('dois pedidos: vale o último', async () => {
    let first!: (e: api.PlanElement) => void;
    planElement.mockImplementationOnce(() => new Promise((r) => { first = r; }));
    planElement.mockResolvedValueOnce(element({ name: 'Outro' }));
    const h = hook(fakeSession().s);
    await act(async () => { void h.now().open('edit', 'a'); await h.now().open('edit', 'b'); });
    await act(async () => first(element()));
    expect(h.now().card).toMatchObject({ id: 'b', start: { name: 'Outro' } });
  });

  it('outra base: fecha, e o que chega depois não abre nada', async () => {
    let late!: (e: api.PlanElement) => void;
    const h = hook(fakeSession().s);
    await act(() => h.now().open('edit', 'a'));
    planElement.mockImplementationOnce(() => new Promise((r) => { late = r; }));
    await act(async () => { void h.now().open('life', 'a'); });
    h.rerender({ session: fakeSession('c').s, lock: false });
    expect(h.now().card).toBeNull();
    await act(async () => late(element()));
    expect(h.now().card).toBeNull();
    expect(h.onDirty).toHaveBeenLastCalledWith(false);
  });
});

describe('nome e descrição', () => {
  const opened = async () => {
    const f = fakeSession(), h = hook(f.s);
    await act(() => h.now().open('edit', 'a'));
    return { f, h };
  };
  it('pede só o que mudou e fecha', async () => {
    const { f, h } = await opened();
    await act(() => h.now().rename(' Loja nova ', 'Vende'));
    expect(f.edit).toHaveBeenCalledWith({ op: 'rename', id: 'a', name: 'Loja nova' });
    expect(h.now().card).toBeNull();
    expect(h.onDirty).toHaveBeenLastCalledWith(false);
  });
  it('sem mudança só fecha', async () => {
    const { f, h } = await opened();
    await act(() => h.now().rename('Loja', 'Vende'));
    expect(f.edit).not.toHaveBeenCalled();
    expect(h.now().card).toBeNull();
  });
  it('nome que ficou de fora: o cartão fica com o motivo; "É outro" manda distinct', async () => {
    const { f, h } = await opened();
    const held: api.Held[] = [{ name: 'Pedidos', why: 'alike', same: true, of: { id: 'p', name: 'Pedidos', type: 't' } }];
    f.edit.mockResolvedValueOnce({ ok: true, held });
    await act(() => h.now().rename('Pedidos', 'Vende'));
    expect(h.now()).toMatchObject({ held, busy: false, card: { kind: 'edit' } });
    await act(() => h.now().rename('Pedidos', 'Vende', true));
    expect(f.edit).toHaveBeenLastCalledWith({ op: 'rename', id: 'a', name: 'Pedidos', distinct: true });
    expect(h.now().held).toEqual([]);
  });
  it('erro do servidor fica no cartão', async () => {
    const { f, h } = await opened();
    f.edit.mockResolvedValueOnce({ ok: false, error: 'não deu' });
    await act(() => h.now().rename('X', ''));
    expect(h.now()).toMatchObject({ error: 'não deu', busy: false, card: { id: 'a' } });
  });
  it('o desenho novo, com outra revisão do rascunho, não mexe no cartão', async () => {
    const { f, h } = await opened();
    const before = h.now().card;
    act(() => f.change({ rev: 2 }));
    expect(h.now().card).toBe(before);
  });
  it('fechado enquanto gravava: a resposta não reabre nem fecha o cartão seguinte', async () => {
    const { f, h } = await opened();
    let done!: (d: { ok: true }) => void;
    f.edit.mockImplementationOnce(() => new Promise((r) => { done = r; }));
    act(() => { void h.now().rename('X', ''); });
    expect(h.now().busy).toBe(true);
    act(() => h.now().close());
    await act(() => h.now().open('life', 'a'));
    await act(async () => done({ ok: true }));
    expect(h.now().card?.kind).toBe('life');
  });
});

describe('ciclo de vida', () => {
  const opened = async () => { const f = fakeSession(), h = hook(f.s); await act(() => h.now().open('life', 'a')); return { f, h }; };
  it('um clique guarda e fecha', async () => {
    const { f, h } = await opened();
    await act(() => h.now().status('deprecated'));
    expect(f.edit).toHaveBeenCalledWith({ op: 'status', id: 'a', status: 'deprecated' });
    expect(h.now().card).toBeNull();
  });
  it('o mesmo só fecha', async () => {
    const { f, h } = await opened();
    await act(() => h.now().status('active'));
    expect(f.edit).not.toHaveBeenCalled();
    expect(h.now().card).toBeNull();
  });
  it('Aposentado confirma antes, com o impacto', async () => {
    const { f, h } = await opened();
    await act(() => h.now().status('retired'));
    expect(f.edit).not.toHaveBeenCalled();
    expect(h.now().card).toMatchObject({ kind: 'remove', action: 'retired' });
    expect(planImpact).toHaveBeenCalledWith('b', { n: 1 }, 'a', 'retired');
    await act(() => h.now().remove());
    expect(f.edit).toHaveBeenCalledWith({ op: 'status', id: 'a', status: 'retired' });
  });
});

describe('excluir', () => {
  const opened = async () => { const f = fakeSession(), h = hook(f.s); await act(() => h.now().open('remove', 'a')); await waitFor(() => expect(h.now().impact).toBeTruthy()); return { f, h }; };
  it('lê o impacto, diz o que sai e exclui', async () => {
    const { f, h } = await opened();
    expect(h.now().gone).toEqual(['a', 'a.x']);
    await act(() => h.now().remove());
    expect(f.edit).toHaveBeenCalledWith({ op: 'remove', id: 'a' });
    expect(h.now().card).toBeNull();
    expect(h.now().gone).toEqual([]);
  });
  it('o rascunho mudou noutra aba depois do impacto: nada é gravado, e lê de novo', async () => {
    const { f, h } = await opened();
    f.sync.mockImplementation(() => f.change({ rev: 2 }));
    planImpact.mockResolvedValue(impact({ elements: [] }));
    await act(() => h.now().remove());
    expect(f.edit).not.toHaveBeenCalled();
    expect(h.now().error).toBe('O rascunho mudou depois deste cálculo. Confira de novo o que some.');
    await waitFor(() => expect(h.now().gone).toEqual(['a']));
    f.sync.mockReset();
    await act(() => h.now().remove());
    expect(f.edit).toHaveBeenCalledTimes(1);
  });
  it('o rascunho mudou com o cartão aberto: o impacto é lido de novo', async () => {
    const { f, h } = await opened();
    planImpact.mockResolvedValue(impact({ elements: [] }));
    act(() => f.change({ rev: 2 }));
    expect(h.now().impact).toBeNull();
    await waitFor(() => expect(h.now().gone).toEqual(['a']));
  });
  it('sem o impacto nada se exclui', async () => {
    planImpact.mockRejectedValue(new Error('caiu'));
    const f = fakeSession(), h = hook(f.s);
    await act(() => h.now().open('remove', 'a'));
    await waitFor(() => expect(h.now().error).toBe('caiu'));
    await act(() => h.now().remove());
    expect(f.edit).not.toHaveBeenCalled();
  });
  it('Aposentar no lugar troca de cartão; de um criado no rascunho não se oferece', async () => {
    const { h } = await opened();
    expect(h.now().card?.fresh).toBe(false);
    await act(() => h.now().retireInstead());
    expect(h.now().card).toMatchObject({ kind: 'remove', action: 'retired' });
    expect(h.now().gone).toEqual([]);
    act(() => h.now().close());
    await act(() => h.now().open('remove', 'novo'));
    expect(h.now().card?.fresh).toBe(true);
  });
});

it('criar devolve os ids, e desfazer diz o que não deu', async () => {
  const f = fakeSession(), h = hook(f.s);
  f.edit.mockResolvedValueOnce({ ok: true, created: ['n'], held: [], also: [] });
  await act(() => h.now().open('new', 'a'));
  let made: string[] = [];
  await act(async () => { made = await h.now().create({ op: 'create', names: ['N'], type: 'node' }); });
  expect(made).toEqual(['n']);
  expect(h.now().card?.kind).toBe('new'); // the card decides whether it goes on
  f.edit.mockResolvedValueOnce({ ok: false, error: 'não deu' });
  await act(() => h.now().undo('a', 'name'));
  expect(f.edit).toHaveBeenLastCalledWith({ op: 'undo', id: 'a', field: 'name' });
  expect(h.say).toHaveBeenCalledWith('não deu');
});

it('o rascunho que a própria exclusão mudou não é perguntado de novo', async () => {
  const f = fakeSession(), h = hook(f.s);
  await act(() => h.now().open('remove', 'a'));
  expect(planImpact).toHaveBeenCalledTimes(1);
  let done!: (r: { ok: true }) => void;
  f.edit.mockImplementation(() => new Promise((r) => { done = r; }));
  let doing!: Promise<void>;
  await act(async () => { doing = h.now().remove(); });
  await act(async () => { f.change({ rev: 2 }); });
  expect(planImpact).toHaveBeenCalledTimes(1);
  await act(async () => { done({ ok: true }); await doing; });
  expect(h.now().card).toBeNull();
  expect(planImpact).toHaveBeenCalledTimes(1);
});
