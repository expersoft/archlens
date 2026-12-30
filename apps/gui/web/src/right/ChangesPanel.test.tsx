import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api', async (orig) => ({ ...(await orig<typeof import('../api')>()), planEdit: vi.fn(), planOpen: vi.fn(), planApplyStream: vi.fn() }));

import * as api from '../api';
import { CHANGE } from '../changeView';
import { createApplying } from '../draft/apply';
import { createConversation } from '../draft/conversation';
import { createDraftSession } from '../draft/session';
import { ChangesPanel, type ChangesPanelProps } from './ChangesPanel';

const DRAFT = { 'archlens-draft': 1, base: { id: 'b', version: 'v' }, delta: { x: 1 }, plan: null };
const RESULT: api.PlanPreviewResult = {
  views: [], skipped: [], summary: '~1', report: '# Plano', opsHash: 'h', questions: [],
  changes: [{ sign: '~', kind: 'element', id: 'a', name: 'Cashback', origin: 'tela', undo: ['name'], fields: [] }],
  affected: [{ key: 'v1', title: 'Panorama', spec: { level: 'landscape' } }, { key: 'v2', title: 'Quebrada', spec: { k: 2 }, error: 'a âncora sumiu' }],
};
const CONFLICT: api.ScreenConflict = { id: 'a', field: 'properties.dono', mine: 'time', theirs: 'squad' };
const planEdit = vi.mocked(api.planEdit), planOpen = vi.mocked(api.planOpen), stream = vi.mocked(api.planApplyStream);
const applied = vi.fn();

function owner(draft: api.Draft | null = DRAFT) {
  const session = createDraftSession('b');
  if (draft) session.commit(draft, []);
  return { session, applying: createApplying(session, createConversation(session, { quota: () => {} }), { applied }) };
}
const props = (p: Partial<ChangesPanelProps> = {}): ChangesPanelProps => ({ base: 'b', ...owner(), result: RESULT, error: null, lock: false, mayApply: true, selected: null, onPick: vi.fn(), onOpenView: vi.fn(), ...p });
const show = (p: Partial<ChangesPanelProps> = {}) => { const all = props(p); return { ...render(<ChangesPanel {...all} />), all }; };
const btn = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const state = (name: string) => [btn(name).disabled, btn(name).title];
beforeEach(() => { vi.resetAllMocks(); localStorage.clear(); });
afterEach(() => vi.restoreAllMocks());

describe('Mudanças', () => {
  it('sem mudanças, diz como começar, e nada há para salvar, descartar ou aplicar', () => {
    show({ ...owner(null), result: null });
    expect(screen.getByText('Nada mudou ainda. Peça uma mudança na Conversa ou edite um elemento em Detalhes.')).toBeTruthy();
    expect(['Salvar rascunho', 'Descartar rascunho', 'Aplicar'].map((n) => btn(n).disabled)).toEqual([true, true, true]);
    expect(screen.queryByRole('button', { name: 'O que muda' })).toBeNull();
  });

  it('cada botão tem ícone e texto', () => {
    const { container } = show();
    const icons = [...container.querySelectorAll('.toolbar>*, .changes-body>.acts>*')].map((b) => [b.textContent, b.querySelector('svg')?.dataset.icon]);
    expect(icons).toEqual([['Abrir', 'open'], ['Salvar', 'download'], ['Descartar', 'trash'], ['Aplicar', 'check'], ['O que muda', 'changes'], ['Ver o plano', 'list']]);
  });

  it('Aplicar espera, com o motivo de hoje', () => {
    const o = owner();
    const { rerender } = show(o);
    const again = (p: Partial<ChangesPanelProps>) => rerender(<ChangesPanel {...props({ ...o, ...p })} />);
    expect(state('Aplicar')).toEqual([false, '']);
    again({ lock: 'chat' });
    expect(state('Aplicar')).toEqual([true, 'aguarde a rodada em andamento terminar antes de aplicar']);
    again({ lock: 'save' });
    expect(state('Aplicar')).toEqual([true, 'aguarde a edição da tela ser gravada']);
    expect(btn('Descartar rascunho').disabled).toBe(true);
    again({ result: null });
    expect(state('Aplicar')).toEqual([true, 'nada planejado para aplicar']);
    expect(screen.getByText('Cashback')).toBeTruthy(); // the list stays until the next one comes
    again({ result: null, error: 'não deu' });
    expect(state('Aplicar')).toEqual([true, 'a prévia falhou; tente de novo']);
    expect(screen.getByRole('alert').textContent).toBe('não deu');
    again({ result: { ...RESULT, questions: [{ key: 'q', question: 'Juntar?', options: [], assumed: null }] } });
    expect(state('Aplicar')).toEqual([true, 'responda as perguntas abertas antes de aplicar']);
    again({ result: { ...RESULT, opsHash: null } });
    expect(state('Aplicar')).toEqual([true, 'o plano ainda não está final']);
    again({ mayApply: false });
    expect(screen.queryByRole('button', { name: 'Aplicar' })).toBeNull();
  });

  it('O que muda abre CHANGE, e as visões salvas afetadas são botões; a que tem error mostra o motivo', () => {
    const { all } = show();
    fireEvent.click(btn('O que muda'));
    fireEvent.click(btn('Panorama'));
    expect(vi.mocked(all.onOpenView).mock.calls).toEqual([[CHANGE, 'O que muda'], [{ level: 'landscape' }, 'Panorama']]);
    expect(screen.queryByRole('button', { name: /Quebrada/ })).toBeNull();
    expect(screen.getByText('a âncora sumiu')).toBeTruthy();
  });

  it('Ver o plano abre a janela e devolve o foco; sem relatório, não há botão', async () => {
    const { rerender } = show();
    await userEvent.click(btn('Ver o plano'));
    expect(screen.getByRole('dialog', { name: 'Plano' })).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    expect(document.activeElement).toBe(btn('Ver o plano'));
    rerender(<ChangesPanel {...props({ result: { ...RESULT, report: null } })} />);
    expect(screen.queryByRole('button', { name: 'Ver o plano' })).toBeNull();
  });

  it('conflito com o chat segura o Aplicar; a resposta vai para o rascunho e outra edição pendente continua avisada', async () => {
    const o = owner();
    o.session.commit(DRAFT, [], [CONFLICT]);
    planEdit.mockResolvedValue({ draft: DRAFT, opsHash: 'h', screenConflicts: [] });
    show(o);
    expect(state('Aplicar')).toEqual([true, 'O chat quer mudar algo que você editou; responda o aviso antes de aplicar']);
    expect(screen.getByRole('dialog', { name: /O chat quer mudar/ }).textContent).toContain('Cashback');
    fireEvent.click(screen.getByLabelText('Usar o do chat'));
    fireEvent.click(btn('Confirmar'));
    await waitFor(() => expect(planEdit).toHaveBeenCalledWith('b', DRAFT, { op: 'resolve', id: 'a', field: 'properties.dono', choice: 'theirs' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('desfazer vai para o rascunho; a recusa aparece; durante uma espera fica desligado', async () => {
    const o = owner();
    planEdit.mockRejectedValue(new Error('não dá'));
    const { rerender } = show(o);
    fireEvent.click(btn(/^Desfazer/));
    await waitFor(() => expect(planEdit).toHaveBeenCalledWith('b', DRAFT, { op: 'undo', id: 'a', field: 'name' }));
    expect((await screen.findByRole('alert')).textContent).toBe('não dá');
    rerender(<ChangesPanel {...props({ ...o, lock: 'view' })} />);
    expect(btn(/^Desfazer/).disabled).toBe(true);
  });

  it('desfazer uma ligação manda a que veio do servidor', async () => {
    const link = { id: 'r1', from: 'a', to: 'b', type: 'serving' };
    planEdit.mockResolvedValue({ draft: DRAFT, opsHash: 'h', screenConflicts: [] });
    show({ result: { ...RESULT, changes: [{ sign: '−', kind: 'relationship', id: 'r1', name: 'A → B', origin: 'tela', fields: [], ends: ['a', 'b'], link }] } });
    fireEvent.click(btn('Desfazer a exclusão'));
    await waitFor(() => expect(planEdit).toHaveBeenCalledWith('b', DRAFT, { op: 'undo-link', rel: link }));
  });

  it('responder uma pergunta vai para o rascunho, sem a Conversa; depois da última, Aplicar fica livre', async () => {
    const o = owner();
    const ask: api.PreviewQuestion[] = [{ key: 'q1', question: 'Cashback é o mesmo que Fidelidade?', options: ['same', 'different'], assumed: null }];
    planEdit.mockResolvedValue({ draft: DRAFT, opsHash: 'h', screenConflicts: [] });
    const { rerender } = show({ ...o, result: { ...RESULT, questions: ask } });
    fireEvent.click(btn('É outro'));
    await waitFor(() => expect(planEdit).toHaveBeenCalledWith('b', DRAFT, { op: 'answer', key: 'q1', resolution: 'different' }));
    rerender(<ChangesPanel {...props(o)} />);
    expect(state('Aplicar')).toEqual([false, '']);
  });

  it('o nome tomado: Renomear manda o novo; se ele também existe, a pessoa decide', async () => {
    const o = owner();
    o.session.commit(DRAFT, [], [{ kind: 'taken', id: 'x', field: 'create', name: 'Estorno', by: { id: 'd', name: 'Devolução' }, sameId: false }]);
    planEdit.mockResolvedValueOnce({ draft: DRAFT, opsHash: null, screenConflicts: o.session.get().conflicts, held: [{ name: 'Troca', why: 'alike', same: true, of: { id: 't', name: 'Troca', type: 'x' } }] });
    show(o);
    fireEvent.change(screen.getByLabelText('Outro nome'), { target: { value: 'Troca' } });
    fireEvent.click(btn('Renomear'));
    await waitFor(() => expect(planEdit).toHaveBeenCalledWith('b', DRAFT, { op: 'rename', id: 'x', name: 'Troca' }));
    planEdit.mockResolvedValue({ draft: DRAFT, opsHash: 'h', screenConflicts: [] });
    fireEvent.click(await screen.findByRole('button', { name: /É outro/ }));
    await waitFor(() => expect(planEdit).toHaveBeenLastCalledWith('b', DRAFT, { op: 'rename', id: 'x', name: 'Troca', distinct: true }));
    await waitFor(() => expect(screen.queryByLabelText('Outro nome')).toBeNull());
  });

  it('clicar num item chama onPick', () => {
    const { all } = show();
    fireEvent.click(btn('Cashback'));
    expect(all.onPick).toHaveBeenCalledWith('a');
  });

  it('Descartar pergunta antes', () => {
    const o = owner();
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    show(o);
    fireEvent.click(btn('Descartar rascunho'));
    expect(ask).toHaveBeenCalledWith('Descartar o rascunho atual? Ele se perde se não foi baixado.');
    expect(o.session.get().draft).toEqual(DRAFT);
    ask.mockReturnValue(true);
    fireEvent.click(btn('Descartar rascunho'));
    expect(o.session.get().draft).toBeNull();
  });

  it('Abrir troca o rascunho pelo do arquivo, com a pergunta; Salvar baixa só o rascunho', async () => {
    const o = owner(), next = { ...DRAFT, delta: { x: 2 } };
    planOpen.mockResolvedValue({ draft: next });
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(true);
    let blob: Blob | undefined;
    const names: string[] = [];
    URL.createObjectURL = vi.fn((b: Blob) => { blob = b; return 'blob:x'; });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
    show(o);
    await userEvent.click(btn('Salvar rascunho'));
    expect(names[0]).toMatch(/^archlens-draft-b-\d{4}-\d{2}-\d{2}\.json$/);
    const saved = await new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsText(blob!); });
    expect(JSON.parse(saved)).toEqual(DRAFT);
    await userEvent.upload(screen.getByLabelText('Abrir rascunho'), new File([JSON.stringify(next)], 'd.json', { type: 'application/json' }));
    await waitFor(() => expect(o.session.get().draft).toEqual(next));
    expect(ask).toHaveBeenCalledWith('Substituir o rascunho atual pelo do arquivo? O atual se perde se não foi baixado.');
  });

  it('rascunho ilegível: aviso e Descartar', () => {
    localStorage.setItem('archlens-gui-draft:b', '{torto');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    show({ ...owner(null), result: null });
    expect(screen.getByRole('alert').textContent).toMatch(/ilegível/);
    fireEvent.click(btn('Descartar rascunho'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(localStorage.getItem('archlens-gui-draft:b')).toBeNull();
  });

  it('o rascunho que não coube no navegador é avisado aqui também', () => {
    const o = owner(null);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('cheio', 'QuotaExceededError'); });
    o.session.commit(DRAFT, []);
    show(o);
    expect(screen.getByRole('alert').textContent).toContain('o rascunho não cabe no navegador; baixe-o para não perder o trabalho');
  });

  it('a janela de Aplicar aparece mesmo com a aba escondida e grava o que foi confirmado', async () => {
    stream.mockImplementation(async (_b, _d, _h, on) => on({ type: 'result', entry: { id: 'r1', summary: 's' }, preserved: [], notesDraftNeeded: false, doc: null, build: null, behind: [] }));
    const o = owner();
    render(<div hidden><ChangesPanel {...props(o)} /></div>);
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar', hidden: true }));
    const dialog = screen.getByRole('dialog', { name: 'Confirmar a aplicação' });
    expect(dialog.textContent).toContain('Panorama');
    expect(dialog.textContent).not.toContain('Quebrada');
    fireEvent.click(btn('Confirmar e aplicar'));
    await waitFor(() => expect(applied).toHaveBeenCalledTimes(1));
    expect(stream.mock.calls[0].slice(0, 3)).toEqual(['b', DRAFT, 'h']);
    fireEvent.click(await screen.findByRole('button', { name: 'Fechar' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
