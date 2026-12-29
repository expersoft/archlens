import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { applyEdit, screenConflicts } from '../../../server/plan/edits.ts';

vi.mock('../api', async (orig) => ({ ...(await orig<typeof import('../api')>()), planElement: vi.fn(), planEdit: vi.fn(), planOpen: vi.fn(), planTurn: vi.fn(), planApplyStream: vi.fn() }));
const FINAL = { views: [], skipped: [], summary: 'resumo', changes: [], questions: [], report: null, opsHash: 'h', screenConflicts: [] };
vi.mock('./PlanPreview', () => ({
  PlanPreview: ({ onSelect, onLoaded, onLoading }: { onSelect?: (id: string | null) => void; onLoaded?: (r: unknown) => void; onLoading?: (on: boolean) => void }) => (
    <div>
      <button type="button" onClick={() => onLoading?.(true)}>prévia carregando</button>
      <button type="button" onClick={() => onLoading?.(false)}>prévia chegou</button>
      <button type="button" onClick={() => onSelect?.('a')}>selecionar a</button>
      <button type="button" onClick={() => onLoaded?.(null)}>recarregar prévia</button>
      <button type="button" onClick={() => onLoaded?.(FINAL)}>prévia final</button>
    </div>
  ),
}));

import * as api from '../api';
import { load, save } from './draftStore';
import { PlanView } from './testHost';
import type { DraftOwner } from '../draft/useStore';

const draft = { 'archlens-draft': 1, base: { id: 'b', version: 'v' }, delta: null, plan: null, note: 'n' };
const card: api.Card = {
  element: { id: 'a', name: 'Cashback', type: 'application-component', layer: 'application' },
  parent: { id: 'p', name: 'Pai' } as api.Card['parent'], children: [], outgoing: {}, incoming: {}, properties: { dono: 'time' },
};

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  save('b', draft, []);
  vi.mocked(api.planOpen).mockResolvedValue({ draft, previews: [] } as never);
  vi.mocked(api.planElement).mockResolvedValue({ card, doc: 'x', docRaw: 'x', docs: true, removed: false });
});
afterEach(() => vi.restoreAllMocks());

const openEditor = async () => {
  render(<PlanView theme="light" base="b" />);
  fireEvent.click(screen.getByText('selecionar a'));
  await screen.findByRole('heading', { name: 'Cashback' });
  fireEvent.click(screen.getByRole('button', { name: /Editar documentação/ }));
  fireEvent.change(screen.getByLabelText('Documentação'), { target: { value: 'novo texto' } });
};

describe('PlanView com o editor do nó', () => {
  it('durante a prévia, Editar do painel Nó fica em pausa com a dica', async () => {
    render(<PlanView theme="light" base="b" />);
    fireEvent.click(screen.getByText('selecionar a'));
    await screen.findByRole('heading', { name: 'Cashback' });
    fireEvent.click(screen.getByText('prévia carregando'));
    const edit = screen.getByRole('button', { name: /Editar documentação/ }) as HTMLButtonElement;
    expect(edit.disabled).toBe(true);
    expect(edit.title).toBe('Disponível quando a visão terminar de carregar');
    fireEvent.click(screen.getByText('prévia chegou'));
    expect((screen.getByRole('button', { name: /Editar documentação/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('o editor continua aberto, com o texto, quando o PlanView renderiza de novo', async () => {
    await openEditor();
    fireEvent.click(screen.getByText('recarregar prévia'));
    expect((screen.getByLabelText('Documentação') as HTMLTextAreaElement).value).toBe('novo texto');
  });

  it('trocar de nó pelo painel com texto não confirmado pergunta uma só vez', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(true);
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: /Na base/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Pai' }));
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenCalledWith('Descartar a edição não confirmada?');
  });

  it('com o Confirmar gravando, enviar, responder, Abrir e Descartar esperam; a rodada só começa depois', async () => {
    let finish!: (r: Awaited<ReturnType<typeof api.planEdit>>) => void;
    vi.mocked(api.planEdit).mockImplementation(() => new Promise((r) => { finish = r; }));
    vi.mocked(api.planTurn).mockResolvedValue(undefined as never);
    const item = { n: 1, key: 'k1', question: 'Mesmo elemento?', options: ['merge', 'new'], recommendation: 'merge', reason: '' };
    save('b', draft, [{ id: 1, role: 'assistant', text: 'Mesmo elemento?', item }]);
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    fireEvent.change(screen.getByLabelText('Mensagem'), { target: { value: 'adicione X' } });
    const send = screen.getByRole('button', { name: 'Enviar' }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.keyDown(screen.getByLabelText('Mensagem'), { key: 'Enter', ctrlKey: true });
    fireEvent.click(screen.getByRole('button', { name: 'new' }));
    expect(api.planTurn).not.toHaveBeenCalled();
    expect((screen.getByRole('button', { name: 'new' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText('Abrir rascunho') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Descartar rascunho' }) as HTMLButtonElement).disabled).toBe(true);
    const edited = { ...draft, edits: { a: { doc: 'novo texto' } } };
    finish({ draft: edited, opsHash: 'h', screenConflicts: [] } as never);
    await waitFor(() => expect((screen.getByRole('button', { name: 'Enviar' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(api.planTurn).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.planTurn).mock.calls[0][1].draft).toEqual(edited);
  });

  it('editar a documentação que o chat escreveu não abre o aviso de conflito', async () => {
    const chatDraft = { ...draft, delta: { 'archlens-delta': '1.0', model: { elements: [] }, docs: [{ id: 'a', text: 'x' }] }, edits: {}, kept: [] };
    save('b', chatDraft, []);
    vi.mocked(api.planOpen).mockResolvedValue({ draft: chatDraft, previews: [] } as never);
    // o servidor de verdade: a camada da tela e o cálculo dos conflitos
    vi.mocked(api.planEdit).mockImplementation(async (_b, d, e) => {
      const next = applyEdit(d!, e, {});
      return { draft: next, opsHash: 'h', screenConflicts: screenConflicts(next.delta, next.edits, next.kept) } as never;
    });
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(api.planEdit).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByLabelText('Documentação')).toBeNull());
    expect(screen.queryByRole('dialog', { name: /O chat quer mudar/ })).toBeNull();
  });

  it('editar outra propriedade do nó com aviso pendente não fecha o aviso nem libera o Aplicar', async () => {
    const pending = {
      ...draft,
      delta: { 'archlens-delta': '1.0', model: { elements: [{ id: 'a', properties: { dono: 'squad' } }] } },
      edits: { a: { properties: { dono: 'time' } } },
      kept: [{ id: 'a', field: 'properties.dono', value: 'tribo' }],
    };
    save('b', pending, []);
    vi.mocked(api.planOpen).mockResolvedValue({ draft: pending, screenConflicts: screenConflicts(pending.delta, pending.edits, pending.kept) } as never);
    // o servidor de verdade: a camada da tela e o cálculo dos conflitos
    vi.mocked(api.planEdit).mockImplementation(async (_b, d, e) => {
      const next = applyEdit(d!, e, {});
      return { draft: next, opsHash: 'h', screenConflicts: screenConflicts(next.delta, next.edits, next.kept) } as never;
    });
    render(<PlanView theme="light" base="b" />);
    await screen.findByRole('dialog', { name: /O chat quer mudar/ });
    fireEvent.click(screen.getByText('selecionar a'));
    await screen.findByRole('heading', { name: 'Cashback' });
    fireEvent.click(screen.getByRole('button', { name: /Editar propriedades/ }));
    fireEvent.click(screen.getByRole('button', { name: '+ Adicionar propriedade' }));
    fireEvent.change(screen.getByLabelText('Nova chave'), { target: { value: 'canal' } });
    fireEvent.change(screen.getByLabelText('Valor de canal'), { target: { value: 'app' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Confirmar' }).find((b) => !b.closest('[role="dialog"]'))!);
    await waitFor(() => expect(api.planEdit).toHaveBeenCalledWith('b', pending, { op: 'properties', id: 'a', properties: { dono: 'time', canal: 'app' } }));
    await waitFor(() => expect(screen.queryByLabelText('Nova chave')).toBeNull());
    expect(screen.getByRole('dialog', { name: /O chat quer mudar/ })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Aplicar' }) as HTMLButtonElement).title).toBe('O chat quer mudar algo que você editou; responda o aviso antes de aplicar');
  });

  it('com o Confirmar gravando, as dicas pedem para esperar a gravação, não o chat', async () => {
    vi.mocked(api.planEdit).mockImplementation(() => new Promise(() => {}));
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect((screen.getByRole('button', { name: /Editar propriedades/ }) as HTMLButtonElement).disabled).toBe(true));
    expect((screen.getByRole('button', { name: /Editar propriedades/ }) as HTMLButtonElement).title).toBe('Aguarde a gravação terminar');
  });
});

describe('PlanView falando com o App', () => {
  /** O Planejar na tela e o dono do rascunho, por onde o Navegar passa. */
  const withOwner = async () => {
    let owner!: DraftOwner;
    render(<PlanView theme="light" base="b" onOwner={(o) => { owner = o; }} />);
    await waitFor(() => expect(api.planOpen).toHaveBeenCalledTimes(1));
    return owner.session;
  };
  const typeAndSend = (text: string) => {
    fireEvent.change(screen.getByLabelText('Mensagem'), { target: { value: text } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
  };

  it('a trava do rascunho diz quem escreve: chat ou gravação', async () => {
    let finish!: (r: Awaited<ReturnType<typeof api.planEdit>>) => void;
    vi.mocked(api.planEdit).mockImplementation(() => new Promise((r) => { finish = r; }));
    let events!: (e: api.PlanEvent) => void;
    let ended!: () => void;
    vi.mocked(api.planTurn).mockImplementation((_b, _r, onEvent) => { events = onEvent; return new Promise((r) => { ended = () => r(undefined as never); }); });
    const session = await withOwner();
    expect(session.get().lock).toBe(false);
    fireEvent.click(screen.getByText('selecionar a'));
    await screen.findByRole('heading', { name: 'Cashback' });
    fireEvent.click(screen.getByRole('button', { name: /Editar documentação/ }));
    fireEvent.change(screen.getByLabelText('Documentação'), { target: { value: 'novo texto' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(session.get().lock).toBe('save'));
    finish({ draft, opsHash: 'h', screenConflicts: [] } as never);
    await waitFor(() => expect((screen.getByRole('button', { name: /Editar documentação/ }) as HTMLButtonElement).disabled).toBe(false));
    expect(session.get().lock).toBe(false);
    typeAndSend('adicione X');
    await waitFor(() => expect(session.get().lock).toBe('chat'));
    events({ type: 'result', draft, reply: { kind: 'text', text: 'feito' }, previews: [] } as never);
    ended();
    await waitFor(() => expect(session.get().lock).toBe(false));
  });

  it('a edição do Navegar aparece aqui sem reabrir o rascunho, com a conversa, e a próxima rodada parte dela', async () => {
    vi.mocked(api.planOpen).mockResolvedValue({ draft, warning: 'aviso só em memória' } as never);
    const session = await withOwner();
    await screen.findByText('aviso só em memória');
    const outside = { ...draft, edits: { a: { properties: { dono: 'outro' } } } };
    vi.mocked(api.planEdit).mockResolvedValue({ draft: outside, opsHash: 'h', screenConflicts: [] });
    await act(async () => { await session.edit({ op: 'properties', id: 'a', properties: { dono: 'outro' } }); });
    expect(api.planOpen).toHaveBeenCalledTimes(1);
    expect(load('b')?.draft).toEqual(outside);
    expect(screen.getByText('aviso só em memória')).toBeTruthy();
    vi.mocked(api.planTurn).mockResolvedValue(undefined as never);
    typeAndSend('continue');
    await waitFor(() => expect(api.planTurn).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.planTurn).mock.calls[0][1].draft).toEqual(outside);
  });

  it('focusNode abre a aba Nó no nó', async () => {
    const { rerender } = render(<PlanView theme="light" base="b" />);
    await waitFor(() => expect(api.planOpen).toHaveBeenCalled());
    rerender(<PlanView theme="light" base="b" focusNode={{ id: 'a', n: 1 }} />);
    await screen.findByRole('heading', { name: 'Cashback' });
    expect(screen.getByRole('tab', { name: /Nó/ }).getAttribute('aria-selected')).toBe('true');
    expect(vi.mocked(api.planElement).mock.calls.at(-1)?.[2]).toBe('a');
  });

  it('focusNode com a edição não confirmada pergunta antes de trocar', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { rerender } = render(<PlanView theme="light" base="b" />);
    fireEvent.click(screen.getByText('selecionar a'));
    await screen.findByRole('heading', { name: 'Cashback' });
    fireEvent.click(screen.getByRole('button', { name: /Editar documentação/ }));
    fireEvent.change(screen.getByLabelText('Documentação'), { target: { value: 'novo texto' } });
    rerender(<PlanView theme="light" base="b" focusNode={{ id: 'p', n: 1 }} />);
    expect(ask).toHaveBeenCalledWith('Descartar a edição não confirmada?');
    expect((screen.getByLabelText('Documentação') as HTMLTextAreaElement).value).toBe('novo texto');
  });
});

describe('PlanView falando com o App: aplicar e rascunho só em memória', () => {
  it('durante o Aplicar o rascunho está travado; no fim ele vai', async () => {
    let owner!: DraftOwner;
    let finish!: (r: api.PlanApplyResult) => void;
    vi.mocked(api.planApplyStream).mockImplementation((_b, _d, _c, on) => new Promise((done) => { finish = (r) => { on({ type: 'result', ...r }); done(); }; }));
    render(<PlanView theme="light" base="b" onOwner={(o) => { owner = o; }} />);
    await waitFor(() => expect(api.planOpen).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByText('prévia final'));
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar e aplicar' }));
    await waitFor(() => expect(api.planApplyStream).toHaveBeenCalled());
    expect(await owner.session.edit({ op: 'undo', id: 'a' })).toEqual({ ok: false, error: 'Aguarde a gravação terminar' });
    finish({ entry: { summary: 's', added: [], changed: [], removed: [] }, doc: 'ARCHITECTURE.md', build: null, behind: [], preserved: [], notesDraftNeeded: false } as never);
    await waitFor(() => expect(owner.session.get()).toMatchObject({ draft: null, lock: false }));
    expect(load('b')?.draft).toBeNull();
  });

  it('com o rascunho só em memória (grande demais), outra coisa salva não o troca', async () => {
    let owner!: DraftOwner;
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('cheio'); });
    const kept = { ...draft, note: 'só em memória' };
    vi.mocked(api.planOpen).mockResolvedValue({ draft: kept } as never);
    render(<PlanView theme="light" base="b" onOwner={(o) => { owner = o; }} />);
    await screen.findByText('o rascunho não cabe no navegador; baixe-o para não perder o trabalho');
    expect(owner.session.get().stored).toBe('too-big');
    setItem.mockRestore();
    save('b', { ...draft, note: 'de fora' }, []);
    vi.mocked(api.planTurn).mockResolvedValue(undefined as never);
    fireEvent.change(screen.getByLabelText('Mensagem'), { target: { value: 'continue' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(api.planTurn).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.planTurn).mock.calls[0][1].draft).toEqual(kept);
  });
});

describe('PlanView com uma gravação do Navegar em andamento', () => {
  it('nenhuma rodada, Aplicar, Abrir, Descartar ou edição do nó começa', async () => {
    let owner!: DraftOwner;
    vi.mocked(api.planTurn).mockResolvedValue(undefined as never);
    const item = { n: 1, key: 'k1', question: 'Mesmo elemento?', options: ['merge', 'new'], recommendation: 'merge', reason: '' };
    save('b', draft, [{ id: 1, role: 'assistant', text: 'Mesmo elemento?', item }]);
    render(<PlanView theme="light" base="b" onOwner={(o) => { owner = o; }} />);
    await waitFor(() => expect(api.planOpen).toHaveBeenCalled());
    let free!: () => void;
    act(() => { free = owner.session.hold('save')!; });
    fireEvent.click(screen.getByText('prévia final'));
    fireEvent.change(screen.getByLabelText('Mensagem'), { target: { value: 'adicione X' } });
    expect((screen.getByRole('button', { name: 'Enviar' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(screen.getByLabelText('Mensagem'), { key: 'Enter', ctrlKey: true });
    fireEvent.click(screen.getByRole('button', { name: 'new' }));
    expect(api.planTurn).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Abrir rascunho') as HTMLInputElement).disabled).toBe(true);
    const discard = screen.getByRole('button', { name: 'Descartar rascunho' }) as HTMLButtonElement;
    expect(discard.disabled).toBe(true);
    const applyBtn = screen.getByRole('button', { name: 'Aplicar' }) as HTMLButtonElement;
    expect(applyBtn.disabled).toBe(true);
    expect(applyBtn.title).toBe('aguarde a edição da tela ser gravada');
    fireEvent.click(screen.getByText('selecionar a'));
    await screen.findByRole('heading', { name: 'Cashback' });
    const edit = screen.getByRole('button', { name: /Editar documentação/ }) as HTMLButtonElement;
    expect(edit.disabled).toBe(true);
    expect(edit.title).toBe('Aguarde a gravação terminar');
    act(() => free());
    await waitFor(() => expect((screen.getByRole('button', { name: 'Enviar' }) as HTMLButtonElement).disabled).toBe(false));
    expect((screen.getByRole('button', { name: /Editar documentação/ }) as HTMLButtonElement).disabled).toBe(false);
  });
});
