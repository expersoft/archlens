import { useMemo, useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api', async (orig) => ({ ...(await orig<typeof import('../api')>()), getElement: vi.fn(), getDoc: vi.fn(), planElement: vi.fn(), planEdit: vi.fn() }));

import * as api from '../api';
import { createDraftSession, type DraftSession } from '../draft/session';
import { useStore } from '../draft/useStore';
import { draftSource, savedSource } from '../source';
import { DetailsPane, type DetailsPaneProps } from './DetailsPane';

const DRAFT = { 'archlens-draft': 1, delta: null, plan: null, edits: { a: { properties: { velho: 'v' } } } };
const card = (id: string, name: string, properties: Record<string, api.PropValue> = { dono: 'time' }): api.Card => ({
  element: { id, name, type: 'application-component', layer: 'application', typeLabel: 'Application Component' },
  parent: null, children: [], outgoing: {}, incoming: {}, properties,
});
const el = (id: string, name: string, over: Partial<api.PlanElement> = {}): api.PlanElement => ({ card: card(id, name), doc: null, docRaw: null, docs: true, removed: false, ...over });
const planElement = vi.mocked(api.planElement), planEdit = vi.mocked(api.planEdit), getElement = vi.mocked(api.getElement);
const onDirty = vi.fn();

type Over = Partial<Omit<DetailsPaneProps, 'source'>> & { showing?: 'base' | 'draft'; plan?: boolean; rev?: number };
let session!: DraftSession;
let toDraft = vi.fn(async () => {});
/** As the screen does: `toDraft` moves it to the draft. */
function Host({ showing: first = 'draft', plan = true, rev = 0, id = 'a', ...p }: Over) {
  const [showing, setShowing] = useState(first);
  const now = useStore(session);
  toDraft = useMemo(() => vi.fn(async () => { setShowing('draft'); }), []);
  const source = useMemo(() => (showing === 'draft' && now.draft ? draftSource('b', now.draft, rev, now.rev) : savedSource('b', rev)), [showing, now.draft, now.rev, rev]);
  return <DetailsPane source={source} id={id} session={plan ? session : null} lock={false} toDraft={toDraft} onDirty={onDirty} details={{ viewNode: null, viewEdges: [], onPick: vi.fn(), onSelectInView: vi.fn(), onGlossary: vi.fn() }} {...p} />;
}
const show = (p: Over = {}) => render(<Host {...p} />);
const heading = (name: string) => screen.findByRole('heading', { name });
const editBtn = (what: 'propriedades' | 'documentação') => screen.findByRole<HTMLButtonElement>('button', { name: `Editar ${what}` });
const owner = () => screen.getByLabelText<HTMLInputElement>('Valor de dono');
const text = () => screen.getByLabelText<HTMLTextAreaElement>('Documentação');
const confirm = () => fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  session = createDraftSession('b');
  session.commit(DRAFT, []);
  getElement.mockResolvedValue({ card: card('a', 'Loja'), actions: [], docs: true });
  vi.mocked(api.getDoc).mockResolvedValue({ text: 'gravado' });
  planElement.mockResolvedValue(el('a', 'Loja nova', { doc: 'Veja Pix', docRaw: 'Veja [[pix]]' }));
  planEdit.mockResolvedValue({ draft: DRAFT, opsHash: 'h', screenConflicts: [] });
});

describe('o que mostra', () => {
  it('sem nó, o convite', () => {
    show({ id: null });
    expect(screen.getByText(/Clique num elemento/)).toBeTruthy();
    expect(planElement).not.toHaveBeenCalled();
  });
  it('em Com mudanças, o nó e a documentação do rascunho, sem ler a da base', async () => {
    show();
    await heading('Loja nova');
    expect(screen.getByText('Veja Pix')).toBeTruthy();
    expect(planElement).toHaveBeenCalledWith('b', DRAFT, 'a');
    expect([getElement.mock.calls.length, vi.mocked(api.getDoc).mock.calls.length]).toEqual([0, 0]);
  });
  it('em Gravado, o nó e a documentação da base', async () => {
    show({ showing: 'base' });
    await heading('Loja');
    expect(await screen.findByText('gravado')).toBeTruthy();
    expect(planElement).not.toHaveBeenCalled();
  });
  it('em Gravado, nó alterado diz "O rascunho altera este elemento."', async () => {
    const { rerender } = show({ showing: 'base', change: '~' });
    expect(await screen.findByText('O rascunho altera este elemento.')).toBeTruthy();
    rerender(<Host showing="base" change="−" />);
    expect(screen.getByText('O rascunho remove ou aposenta este elemento.')).toBeTruthy();
    rerender(<Host showing="base" />);
    expect(screen.queryByText(/O rascunho/)).toBeNull();
  });
  it('removido não oferece Editar', async () => {
    planElement.mockResolvedValue(el('a', 'Legado', { removed: true }));
    show();
    await heading('Legado');
    expect(screen.getByText('Este nó é removido pelo rascunho.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Editar|Escrever/ })).toBeNull();
  });
  it('sem session, nenhum Editar', async () => {
    vi.mocked(api.getDoc).mockResolvedValue({ text: null });
    show({ showing: 'base', plan: false });
    await heading('Loja');
    await screen.findByText(/ainda não tem documentação/);
    expect(screen.queryByRole('button', { name: /Editar|Escrever/ })).toBeNull();
  });
  it('o erro do rascunho aparece; a resposta atrasada de outro nó, não', async () => {
    let slow!: (e: api.PlanElement) => void;
    planElement.mockImplementationOnce(() => new Promise((r) => { slow = r; })).mockRejectedValueOnce(new Error('nó não existe'));
    const { rerender } = show();
    rerender(<Host id="zzz" />);
    expect((await screen.findByRole('alert')).textContent).toBe('nó não existe');
    await act(async () => slow(el('a', 'Atrasado')));
    expect(screen.queryByText('Atrasado')).toBeNull();
  });
  it('ao trocar entre Gravado e Com mudanças, o que era do outro sai já', async () => {
    const { rerender } = show({ showing: 'base' });
    await heading('Loja');
    getElement.mockReturnValue(new Promise(() => {}));
    planElement.mockReturnValue(new Promise(() => {}));
    rerender(<Host showing="base" rev={1} />); // read again after a write: what was there stays until the answer
    expect(screen.getByRole('heading', { name: 'Loja' })).toBeTruthy();
    fireEvent.click(await editBtn('propriedades'));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Loja' })).toBeNull());
  });
});

describe('editar', () => {
  it('em Gravado, Editar chama toDraft e o campo começa com o valor do rascunho', async () => {
    planElement.mockResolvedValue(el('a', 'Loja nova', { card: card('a', 'Loja nova', { dono: 'do rascunho' }) }));
    show({ showing: 'base' });
    await heading('Loja');
    fireEvent.click(await editBtn('propriedades'));
    await screen.findByLabelText('Valor de dono');
    expect(toDraft).toHaveBeenCalledTimes(1);
    expect(owner().value).toBe('do rascunho');
    expect(screen.getByRole('heading', { name: 'Loja nova' })).toBeTruthy();
  });
  it('sem rascunho, a edição parte do nó da base', async () => {
    session.discard();
    vi.mocked(api.getDoc).mockResolvedValue({ text: null });
    planElement.mockResolvedValue(el('a', 'Loja'));
    show({ showing: 'base' });
    fireEvent.click(await screen.findByRole('button', { name: 'Escrever' }));
    await screen.findByRole('textbox', { name: 'Documentação' });
    expect(planElement).toHaveBeenCalledWith('b', null, 'a');
    fireEvent.change(text(), { target: { value: 'novo' } });
    confirm();
    await waitFor(() => expect(planEdit).toHaveBeenCalledWith('b', null, { op: 'doc', id: 'a', text: 'novo' }));
  });
  it('quando a tela não chega ao rascunho, diz por quê e não abre o editor', async () => {
    show({ showing: 'base', toDraft: () => Promise.reject(new Error('a prévia falhou')) });
    fireEvent.click(await editBtn('propriedades'));
    expect((await screen.findByRole('alert')).textContent).toBe('a prévia falhou');
    expect(screen.queryByLabelText('Valor de dono')).toBeNull();
  });
  it('propriedades: manda o que mudou com o que a tela já tinha mudado, e fecha', async () => {
    show();
    fireEvent.click(await editBtn('propriedades'));
    fireEvent.change(owner(), { target: { value: 'outro' } });
    expect(onDirty).toHaveBeenLastCalledWith(true);
    confirm();
    await waitFor(() => expect(screen.queryByLabelText('Valor de dono')).toBeNull());
    expect(planEdit.mock.calls[0][2]).toEqual({ op: 'properties', id: 'a', properties: { velho: 'v', dono: 'outro' } });
    expect(onDirty).toHaveBeenLastCalledWith(false);
  });
  it('documentação: parte do texto como escrito; a recusa aparece e o texto fica', async () => {
    planEdit.mockRejectedValue(new Error('marcador do archlens na documentação'));
    show();
    fireEvent.click(await editBtn('documentação'));
    expect(text().value).toBe('Veja [[pix]]');
    fireEvent.change(text(), { target: { value: 'y' } });
    confirm();
    expect((await screen.findByRole('alert')).textContent).toContain('marcador do archlens');
    expect(text().value).toBe('y');
    await waitFor(() => expect(session.get().lock).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Tela cheia' })); // in the wide window it is told in its foot
    expect(screen.getByRole('dialog').querySelector('.doc-win-f [role="alert"]')?.textContent).toContain('marcador do archlens');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });
  it('sem documentação oferece Escrever', async () => {
    planElement.mockResolvedValue(el('a', 'Loja'));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Escrever' }));
    expect(text().value).toBe('');
  });
  it('o texto em edição sobrevive a outro desenho, a outra leitura e a uma leitura que falha; a outro nó, não', async () => {
    const { rerender } = show();
    fireEvent.click(await editBtn('documentação'));
    fireEvent.change(text(), { target: { value: 'meu texto' } });
    rerender(<Host rev={1} />);
    planElement.mockRejectedValue(new Error('falhou'));
    rerender(<Host rev={2} />);
    await screen.findByText('falhou');
    expect(text().value).toBe('meu texto');
    rerender(<Host id="outro" />);
    expect(screen.queryByRole('textbox', { name: 'Documentação' })).toBeNull();
    expect(onDirty).toHaveBeenLastCalledWith(false);
  });
  it('durante uma espera, Editar, Escrever e Confirmar aguardam, com o motivo', async () => {
    const { rerender } = show();
    fireEvent.click(await editBtn('documentação'));
    fireEvent.change(text(), { target: { value: 'novo' } });
    rerender(<Host lock="chat" />);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Confirmar' }).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    for (const [lock, why] of [['chat', 'Aguarde o chat terminar para editar'], ['save', 'Aguarde a gravação terminar'], ['view', 'Disponível quando a visão terminar de carregar']] as const) {
      rerender(<Host lock={lock} />);
      for (const what of ['propriedades', 'documentação'] as const) {
        const b = await editBtn(what);
        expect([b.disabled, b.title]).toEqual([true, why]);
      }
    }
  });
  it('Editar num cartão recolhido o abre, e ele não recolhe com o editor aberto', async () => {
    localStorage.setItem('archlens-node-card:properties', 'false');
    show();
    fireEvent.click(await editBtn('propriedades'));
    fireEvent.change(owner(), { target: { value: 'outro' } });
    fireEvent.click(screen.getByRole('button', { name: /Propriedades/ }));
    expect(owner().value).toBe('outro');
  });
});
