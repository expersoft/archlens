// Editar propriedades e documentação na tela única: o que segura o texto, o que pergunta e o que a gravação trava.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('./api', async (orig) => ({
  ...(await orig<typeof import('./api')>()),
  getBases: vi.fn(), getCatalog: vi.fn(), getView: vi.fn(), getElement: vi.fn(), getInfo: vi.fn(), getDoc: vi.fn(), getActions: vi.fn(), find: vi.fn(),
  planElement: vi.fn(), planEdit: vi.fn(), planOpen: vi.fn(), planTurn: vi.fn(), planPreview: vi.fn(), planCatalog: vi.fn(), planView: vi.fn(), planActions: vi.fn(),
}));

import * as api from './api';
import { load, save } from './plan/draftStore';
import { App } from './App';
import { openPanorama } from './openPanorama';

const draft = { 'archlens-draft': 1, base: { id: 'b', version: 'v' }, delta: null, plan: null, note: 'n' };
const edited = { ...draft, edits: { A: { properties: { dono: 'novo' } } } };
const card = (props: Record<string, unknown> = { dono: 'time' }): api.Card => ({
  element: { id: 'A', name: 'Elem A', type: 'application-component', layer: 'application' }, parent: null, children: [], outgoing: {}, incoming: {}, properties: props,
});
const el = (over: Partial<api.PlanElement> = {}): api.PlanElement => ({ card: card(), doc: null, docRaw: null, docs: true, removed: false, ...over });
const view = (title: string): api.ViewResult => ({ html: `<p>${title}</p>`, data: null, alerts: [], nodes: [], ms: { resolve: 1, layout: 1, render: 1 }, spec: { level: 'landscape' }, title, cached: false });
const planInfo = { ask: { enabled: false }, plan: { enabled: true, maxRounds: 8, timeoutMs: 1000 } } as const;
const CHANGED = 'O rascunho mudou enquanto a edição era gravada; tente de novo';

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  Object.defineProperty(window, 'innerWidth', { value: 1600, configurable: true, writable: true });
  vi.mocked(api.getBases).mockResolvedValue([{ id: 'b', name: 'B', ok: true }, { id: 'c', name: 'C', ok: true }]);
  vi.mocked(api.getCatalog).mockImplementation(async (id) => ({ id, name: id === 'b' ? 'Base' : 'Outra', views: [{ key: 'v', title: 'Inicial', spec: { level: 'landscape' }, saved: true }], elements: [{ id: 'A', name: 'Elem A', type: 't', layer: 'application' }] }));
  vi.mocked(api.getView).mockImplementation(async (b) => view(b === 'b' ? 'Inicial' : 'Nova'));
  vi.mocked(api.getElement).mockResolvedValue({ card: card(), actions: [], docs: true });
  vi.mocked(api.getActions).mockResolvedValue({ actions: [] });
  vi.mocked(api.getDoc).mockResolvedValue({ text: null });
  vi.mocked(api.getInfo).mockResolvedValue(planInfo);
  vi.mocked(api.planElement).mockResolvedValue(el());
  vi.mocked(api.planCatalog).mockImplementation(async (id) => api.getCatalog(id));
  vi.mocked(api.planView).mockResolvedValue(view('Inicial'));
  vi.mocked(api.planActions).mockResolvedValue({ actions: [] });
  vi.mocked(api.planPreview).mockResolvedValue({ views: [], skipped: [], affected: [], summary: '~1', report: null, changes: [], questions: [] });
  vi.mocked(api.planOpen).mockImplementation(async (_b, d) => ({ draft: d }));
});
afterEach(() => vi.restoreAllMocks());

async function boot() {
  const r = render(<App />);
  await openPanorama();
  await new Promise((res) => setTimeout(res, 50)); // deixa o srcDoc do jsdom terminar de carregar
  const frame = r.container.querySelector('iframe')!;
  const post = (data: Record<string, unknown>) => act(() => {
    window.dispatchEvent(new MessageEvent('message', { data: { source: 'archlens', ...data }, source: frame.contentWindow, origin: 'null' }));
  });
  return { post };
}
async function selectA() {
  const { post } = await boot();
  post({ type: 'select', id: 'A' });
  await screen.findByRole('heading', { name: 'Elem A' });
  return { post };
}
const editBtn = (what: 'propriedades' | 'documentação') => screen.findByRole('button', { name: `Editar ${what}` }) as Promise<HTMLButtonElement>;
async function editDono(value: string) {
  fireEvent.click(await editBtn('propriedades'));
  fireEvent.change(await screen.findByLabelText('Valor de dono'), { target: { value } });
}
const confirmBtn = () => screen.getByRole('button', { name: 'Confirmar' });

describe('editar o elemento pelos Detalhes', () => {
  it('sem o plano ligado, nenhum Editar', async () => {
    vi.mocked(api.getInfo).mockResolvedValue({ ask: { enabled: false } });
    await selectA();
    await screen.findByText('dono');
    expect(screen.queryByRole('button', { name: /Editar/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Escrever' })).toBeNull();
    expect(api.planElement).not.toHaveBeenCalled();
  });

  it('durante a espera, Editar fica desabilitado com a dica', async () => {
    const { post } = await selectA();
    expect((await editBtn('propriedades')).disabled).toBe(false);
    vi.mocked(api.getActions).mockResolvedValue({ actions: [{ label: 'Ver B', spec: { level: 'context', k: 'B' } }] });
    vi.mocked(api.getView).mockImplementation(() => new Promise(() => {}));
    post({ type: 'context', id: 'A', x: 5, y: 5 });
    fireEvent.click(await screen.findByText('Ver B'));
    const b = await editBtn('propriedades');
    expect(b.disabled).toBe(true);
    expect(b.title).toBe('Disponível quando a visão terminar de carregar');
  });

  it('documentação em edição: a visão nova chega e o texto continua', async () => {
    vi.mocked(api.planElement).mockResolvedValue(el({ doc: 'antigo', docRaw: 'antigo' }));
    const { post } = await selectA();
    fireEvent.click(await editBtn('documentação'));
    await screen.findByLabelText('Documentação');
    fireEvent.change(screen.getByLabelText('Documentação'), { target: { value: 'rascunho' } });
    let finish!: (v: api.ViewResult) => void;
    vi.mocked(api.getActions).mockResolvedValue({ actions: [{ label: 'Ver B', spec: { level: 'context', k: 'B' } }] });
    vi.mocked(api.getView).mockImplementation(() => new Promise((r) => { finish = r; }));
    post({ type: 'context', id: 'A', x: 5, y: 5 });
    fireEvent.click(await screen.findByText('Ver B'));
    const ta = () => screen.getByLabelText('Documentação') as HTMLTextAreaElement;
    await waitFor(() => expect(ta().readOnly).toBe(true));
    expect(ta().value).toBe('rascunho');
    expect(confirmBtn().hasAttribute('disabled')).toBe(true);
    await act(async () => { finish({ ...view('B'), data: { nodes: { A: { name: 'Elem A' } }, edges: [] } }); });
    await waitFor(() => expect(screen.getByRole('navigation', { name: 'Trilha' }).textContent).toBe('Inicial › B'));
    post({ type: 'ready' }); // a página nova só avisa ready ao carregar (server/embed.test.mjs)
    await waitFor(() => expect(ta().readOnly).toBe(false));
    expect(ta().value).toBe('rascunho');
    expect(confirmBtn().hasAttribute('disabled')).toBe(false);
  });

  it('propriedades em edição: a visão nova chega e o texto continua', async () => {
    const { post } = await selectA();
    await editDono('rascunho');
    let finish!: (v: api.ViewResult) => void;
    vi.mocked(api.getActions).mockResolvedValue({ actions: [{ label: 'Ver B', spec: { level: 'context', k: 'B' } }] });
    vi.mocked(api.getView).mockImplementation(() => new Promise((r) => { finish = r; }));
    post({ type: 'context', id: 'A', x: 5, y: 5 });
    fireEvent.click(await screen.findByText('Ver B'));
    const inp = () => screen.getByLabelText('Valor de dono') as HTMLInputElement;
    await waitFor(() => expect(inp().readOnly).toBe(true));
    expect(inp().value).toBe('rascunho');
    expect((screen.getByRole('button', { name: 'Remover dono' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '+ Adicionar propriedade' }) as HTMLButtonElement).disabled).toBe(true);
    expect(confirmBtn().hasAttribute('disabled')).toBe(true);
    await act(async () => { finish({ ...view('B'), data: { nodes: { A: { name: 'Elem A' } }, edges: [] } }); });
    await waitFor(() => expect(screen.getByRole('navigation', { name: 'Trilha' }).textContent).toBe('Inicial › B'));
    post({ type: 'ready' }); // a página nova só avisa ready ao carregar (server/embed.test.mjs)
    await waitFor(() => expect(inp().readOnly).toBe(false));
    expect(inp().value).toBe('rascunho');
    expect(confirmBtn().hasAttribute('disabled')).toBe(false);
  });

  it('nó fora da visão nova: os detalhes continuam no nó', async () => {
    vi.mocked(api.planElement).mockResolvedValue(el({ doc: 'antigo', docRaw: 'antigo' }));
    const { post } = await selectA();
    fireEvent.click(await editBtn('documentação'));
    await screen.findByLabelText('Documentação');
    fireEvent.change(screen.getByLabelText('Documentação'), { target: { value: 'rascunho' } });
    let finish!: (v: api.ViewResult) => void;
    vi.mocked(api.getActions).mockResolvedValue({ actions: [{ label: 'Ver B', spec: { level: 'context', k: 'B' } }] });
    vi.mocked(api.getView).mockImplementation(() => new Promise((r) => { finish = r; }));
    post({ type: 'context', id: 'A', x: 5, y: 5 });
    fireEvent.click(await screen.findByText('Ver B'));
    await act(async () => { finish({ ...view('B'), data: { nodes: { B: { name: 'Elem B' } }, edges: [] } }); });
    await waitFor(() => expect(screen.getByRole('navigation', { name: 'Trilha' }).textContent).toBe('Inicial › B'));
    post({ type: 'ready' }); // a página nova só avisa ready ao carregar (server/embed.test.mjs)
    await act(async () => {}); // o ready não dispara nada assíncrono que tire o painel do nó
    expect(screen.getByRole('heading', { name: 'Elem A' })).toBeTruthy();
    expect((screen.getByLabelText('Documentação') as HTMLTextAreaElement).value).toBe('rascunho');
  });

  it('busca por um nó fora da visão: select:null durante a espera não reenvia a seleção nem fecha o editor', async () => {
    vi.mocked(api.planElement).mockResolvedValue(el({ doc: 'antigo', docRaw: 'antigo' }));
    await selectA(); // a visão inicial não desenha A
    fireEvent.click(await editBtn('documentação'));
    await screen.findByLabelText('Documentação');
    fireEvent.change(screen.getByLabelText('Documentação'), { target: { value: 'rascunho' } });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    let finish!: (v: api.ViewResult) => void;
    vi.mocked(api.getActions).mockResolvedValue({ actions: [{ label: 'Contexto (C4)', spec: { level: 'context', k: 'A' } }] });
    vi.mocked(api.getView).mockImplementation(() => new Promise((r) => { finish = r; }));
    vi.mocked(api.find).mockResolvedValue([{ id: 'A', name: 'Elem A', type: 't', score: 1 }]);
    const box = screen.getByLabelText('Buscar');
    fireEvent.change(box, { target: { value: 'elem a' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(vi.mocked(api.getView)).toHaveBeenCalled());
    const frame = document.querySelector('iframe')!;
    const sent = vi.spyOn(frame.contentWindow!, 'postMessage');
    const page = (data: Record<string, unknown>) => act(() => {
      window.dispatchEvent(new MessageEvent('message', { data: { source: 'archlens', ...data }, source: frame.contentWindow, origin: 'null' }));
    });
    page({ type: 'select', id: null }); // Esc no diagrama durante a espera
    page({ type: 'select', id: null });
    const selects = () => sent.mock.calls.map(([m]) => m as { type?: string; id?: string | null }).filter((m) => m.type === 'select');
    expect(selects()).toEqual([]);
    page({ type: 'select', id: 'B' }); // a página destacou outro nó: só o destaque é limpo
    expect(selects().map((m) => m.id)).toEqual([null]);
    page({ type: 'select', id: null }); // a resposta da página ao select(null)
    expect(selects().map((m) => m.id)).toEqual([null]);
    await act(async () => { finish({ ...view('Ctx A'), data: { nodes: { A: { name: 'Elem A' } }, edges: [] } }); });
    await waitFor(() => expect(screen.getByRole('navigation', { name: 'Trilha' }).textContent).toBe('Inicial › Ctx A'));
    expect(screen.getByRole('heading', { name: 'Elem A' })).toBeTruthy();
    expect((screen.getByLabelText('Documentação') as HTMLTextAreaElement).value).toBe('rascunho');
    expect(confirm).not.toHaveBeenCalled();
  });

  it('Cancelar mantém a visão atual e a resposta tardia não entra', async () => {
    const { post } = await selectA();
    let finish!: (v: api.ViewResult) => void;
    vi.mocked(api.getActions).mockResolvedValue({ actions: [{ label: 'Ver B', spec: { level: 'context', k: 'B' } }] });
    vi.mocked(api.getView).mockImplementation(() => new Promise((r) => { finish = r; }));
    post({ type: 'context', id: 'A', x: 5, y: 5 });
    fireEvent.click(await screen.findByText('Ver B'));
    expect((await editBtn('propriedades')).disabled).toBe(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('progressbar')).toBeNull();
    await waitFor(async () => expect((await editBtn('propriedades')).disabled).toBe(false));
    await act(async () => { finish(view('B')); });
    expect(screen.getByRole('navigation', { name: 'Trilha' }).textContent).toBe('Inicial');
    expect((await editBtn('propriedades')).disabled).toBe(false);
  });

  it('trocar de base com editor sujo pergunta e não grava na outra base', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await selectA();
    await editDono('novo');
    const sel = screen.getByLabelText('Base') as HTMLSelectElement;
    fireEvent.change(sel, { target: { value: 'c' } });
    expect(ask).toHaveBeenCalledWith('Descartar a edição não confirmada?');
    expect((screen.getByLabelText('Valor de dono') as HTMLInputElement).value).toBe('novo');
    ask.mockReturnValue(true);
    fireEvent.change(screen.getByLabelText('Base'), { target: { value: 'c' } });
    await openPanorama();
    expect(screen.getByRole('navigation', { name: 'Trilha' }).textContent).toBe('Nova');
    expect(screen.queryByLabelText('Valor de dono')).toBeNull();
    expect(api.planEdit).not.toHaveBeenCalled();
    expect(load('b')).toBeNull();
    expect(load('c')).toBeNull();
  });

  it('× limpa a seleção', async () => {
    await selectA();
    const frame = document.querySelector('iframe')!;
    const sent = vi.spyOn(frame.contentWindow!, 'postMessage');
    fireEvent.click(screen.getByRole('button', { name: 'Fechar o cartão' }));
    expect(screen.queryByTestId('side-right')).toBeNull();
    expect(sent.mock.calls.map(([m]) => m)).toContainEqual(expect.objectContaining({ type: 'select', id: null }));
    expect(document.activeElement).toBe(document.querySelector('iframe[title="Diagrama"]'));
  });

  it('fixar com o editor sujo não perde o texto nem o foco', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await selectA();
    await editDono('novo');
    const pin = screen.getByRole('button', { name: 'Fixar o cartão ao lado' });
    pin.focus();
    fireEvent.click(pin);
    expect(screen.getByTestId('side-right').dataset.mode).toBe('column');
    expect((screen.getByLabelText('Valor de dono') as HTMLInputElement).value).toBe('novo');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Soltar o cartão' }));
    fireEvent.click(screen.getByRole('button', { name: 'Soltar o cartão' }));
    expect((screen.getByLabelText('Valor de dono') as HTMLInputElement).value).toBe('novo');
    expect(ask).not.toHaveBeenCalled();
  });

  it('alfinete lembra', async () => {
    const r = render(<App />);
    await openPanorama();
    await new Promise((res) => setTimeout(res, 50));
    const frame = r.container.querySelector('iframe')!;
    act(() => { window.dispatchEvent(new MessageEvent('message', { data: { source: 'archlens', type: 'select', id: 'A' }, source: frame.contentWindow, origin: 'null' })); });
    await screen.findByRole('heading', { name: 'Elem A' });
    expect(screen.getByTestId('side-right').dataset.mode).toBe('floating');
    const pin = screen.getByRole('button', { name: 'Fixar o cartão ao lado' });
    expect(pin.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(pin);
    expect(screen.getByTestId('side-right').dataset.mode).toBe('column');
    expect(screen.getByRole('button', { name: 'Soltar o cartão' }).getAttribute('aria-pressed')).toBe('true');
    r.unmount();
    render(<App />);
    await openPanorama();
    expect(screen.getByTestId('side-right').dataset.mode).toBe('column');
    expect(screen.getByText('Clique num elemento do diagrama para ver o que ele é e com quem se relaciona.')).toBeTruthy();
  });

  it('editor sujo segura o ×', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await selectA();
    await editDono('novo');
    const frame = document.querySelector('iframe')!;
    const sent = vi.spyOn(frame.contentWindow!, 'postMessage');
    fireEvent.click(screen.getByRole('button', { name: 'Fechar o cartão' }));
    expect(ask).toHaveBeenCalledWith('Descartar a edição não confirmada?');
    expect(screen.getByTestId('side-right')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Elem A' })).toBeTruthy();
    expect((screen.getByLabelText('Valor de dono') as HTMLInputElement).value).toBe('novo');
    expect(sent.mock.calls.map(([m]) => m)).not.toContainEqual(expect.objectContaining({ type: 'select' }));
  });

  it('falha ao confirmar no editor ampliado: o erro aparece na janela', async () => {
    vi.mocked(api.planElement).mockResolvedValue(el({ doc: 'antigo', docRaw: 'antigo' }));
    vi.mocked(api.planEdit).mockRejectedValue(new Error('marcador do archlens'));
    await selectA();
    fireEvent.click(await editBtn('documentação'));
    await screen.findByLabelText('Documentação');
    fireEvent.click(screen.getByRole('button', { name: 'Tela cheia' }));
    const dlg = screen.getByRole('dialog');
    fireEvent.change(dlg.querySelector('textarea')!, { target: { value: 'novo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(dlg.querySelector('.doc-win-f [role="alert"]')?.textContent).toBe('marcador do archlens'));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect((dlg.querySelector('textarea') as HTMLTextAreaElement).value).toBe('novo');
  });

  it('a conversa salva cortada ao guardar a edição de outra base é avisada', async () => {
    let finish!: (r: Awaited<ReturnType<typeof api.planEdit>>) => void;
    vi.mocked(api.planEdit).mockImplementation(() => new Promise((r) => { finish = r; }));
    save('b', draft, [{ id: 1, role: 'user', text: 'oi' }]);
    await selectA();
    await editDono('novo');
    fireEvent.click(confirmBtn());
    await waitFor(() => expect(api.planEdit).toHaveBeenCalled());
    fireEvent.change(screen.getByLabelText('Base'), { target: { value: 'c' } });
    await openPanorama();
    expect(screen.getByRole('navigation', { name: 'Trilha' }).textContent).toBe('Nova');
    const real = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (k.startsWith('archlens-gui-chat:')) throw new Error('cheio');
      real.call(this, k, v);
    });
    await act(async () => { finish({ draft: edited, opsHash: 'h', screenConflicts: [] }); });
    expect(await screen.findByText(/A edição foi guardada no rascunho de B; a conversa antiga foi cortada para caber no navegador/)).toBeTruthy();
    expect(load('b')?.draft).toEqual(edited);
  });

  it('o rascunho mudou enquanto a edição era gravada: erro e nada gravado', async () => {
    let finish!: (r: Awaited<ReturnType<typeof api.planEdit>>) => void;
    vi.mocked(api.planEdit).mockImplementation(() => new Promise((r) => { finish = r; }));
    save('b', draft, []);
    await selectA();
    await editDono('novo');
    fireEvent.click(confirmBtn());
    await waitFor(() => expect(api.planEdit).toHaveBeenCalled());
    const other = { ...draft, note: 'de outra aba' };
    save('b', other, []);
    await act(async () => { finish({ draft: edited, opsHash: 'h', screenConflicts: [] }); });
    expect(await screen.findByText(CHANGED)).toBeTruthy();
    expect(load('b')?.draft).toEqual(other);
    expect(screen.getByRole('navigation', { name: 'Trilha' })).toBeTruthy();
  });

  it('base trocada durante a gravação, e o nome não entrou: não diz que guardou', async () => {
    let finish!: (r: Awaited<ReturnType<typeof api.planEdit>>) => void;
    vi.mocked(api.planEdit).mockImplementation(() => new Promise((r) => { finish = r; }));
    await selectA();
    await editDono('novo');
    fireEvent.click(confirmBtn());
    await waitFor(() => expect(api.planEdit).toHaveBeenCalled());
    fireEvent.change(screen.getByLabelText('Base'), { target: { value: 'c' } });
    await openPanorama();
    await act(async () => { finish({ draft: edited, opsHash: 'h', screenConflicts: [], held: [{ name: 'Catálogo', why: 'alike', same: true, of: { id: 'k', name: 'Catálogo', type: 'x' } }] }); });
    expect(await screen.findByText('A edição em B não foi guardada: já existe Catálogo')).toBeTruthy();
  });

  it('base trocada durante a gravação: a edição vai para o rascunho da base de origem e a nova base avisa', async () => {
    let finish!: (r: Awaited<ReturnType<typeof api.planEdit>>) => void;
    vi.mocked(api.planEdit).mockImplementation(() => new Promise((r) => { finish = r; }));
    await selectA();
    await editDono('novo');
    fireEvent.click(confirmBtn());
    await waitFor(() => expect(api.planEdit).toHaveBeenCalled());
    fireEvent.change(screen.getByLabelText('Base'), { target: { value: 'c' } });
    await openPanorama();
    expect(screen.getByRole('navigation', { name: 'Trilha' }).textContent).toBe('Nova');
    await act(async () => { finish({ draft: edited, opsHash: 'h', screenConflicts: [] }); });
    expect(await screen.findByText('A edição foi guardada no rascunho de B')).toBeTruthy();
    expect(load('b')?.draft).toEqual(edited);
    expect(load('c')).toBeNull();
    expect(screen.getByRole('navigation', { name: 'Trilha' })).toBeTruthy();
  });

  it('com o texto sendo gravado, nada sai do elemento nem a conversa começa outra rodada; a falha mostra o erro e o texto fica', async () => {
    let fail!: (e: unknown) => void;
    vi.mocked(api.planEdit).mockImplementation(() => new Promise((_r, j) => { fail = j; }));
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { post } = await selectA();
    await editDono('novo');
    fireEvent.click(confirmBtn());
    await waitFor(() => expect(api.planEdit).toHaveBeenCalled());
    post({ type: 'select', id: 'B' });
    fireEvent.click(screen.getByRole('button', { name: 'Fechar o cartão' }));
    expect(ask).not.toHaveBeenCalled();
    expect(screen.getByText('Aguarde a gravação terminar')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Elem A' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Conversa' }));
    fireEvent.change(screen.getByLabelText('Mensagem'), { target: { value: 'adicione X' } });
    fireEvent.keyDown(screen.getByLabelText('Mensagem'), { key: 'Enter' });
    expect(api.planTurn).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: 'Detalhes' }));
    await act(async () => { fail(new Error('recusada')); });
    expect((await screen.findByRole('alert')).textContent).toBe('recusada');
    expect((screen.getByLabelText('Valor de dono') as HTMLInputElement).value).toBe('novo');
    expect(screen.queryByText('Aguarde a gravação terminar')).toBeNull();
    expect(load('b')).toBeNull();
  });

  it('esconder a coluna ou apresentar não pergunta, e o texto continua ao voltar', async () => {
    Object.defineProperty(HTMLIFrameElement.prototype, 'requestFullscreen', { value: vi.fn(() => Promise.resolve()), configurable: true, writable: true });
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await selectA();
    fireEvent.click(screen.getByRole('button', { name: 'Fixar o cartão ao lado' }));
    await editDono('novo');
    const toggle = () => fireEvent.keyDown(window, { key: 'b', code: 'KeyB', ctrlKey: true, altKey: true });
    toggle(); toggle();
    fireEvent.click(screen.getByRole('button', { name: 'Apresentar' }));
    expect(ask).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Valor de dono') as HTMLInputElement).value).toBe('novo');
  });

  it('depois de Descartar, a edição parte do que está gravado, e só quando ele chega', async () => {
    save('b', edited, []);
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    vi.mocked(api.planElement).mockImplementation(async (_b, d) => { if (!d) await gate; return el({ doc: d ? 'rascunho' : 'base', docRaw: d ? 'rascunho' : 'base' }); });
    vi.mocked(api.getDoc).mockResolvedValue({ text: 'base' });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await selectA();
    fireEvent.click(await editBtn('documentação'));
    expect((await screen.findByLabelText('Documentação') as HTMLTextAreaElement).value).toBe('rascunho');
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mudanças' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Descartar/ }));
    await waitFor(() => expect(load('b')).toBeNull());
    fireEvent.click(screen.getByRole('tab', { name: 'Detalhes' }));
    fireEvent.click(await editBtn('documentação'));
    expect(screen.queryByLabelText('Documentação')?.tagName).not.toBe('TEXTAREA');
    await act(async () => { release(); });
    expect((await screen.findByLabelText('Documentação') as HTMLTextAreaElement).value).toBe('base');
  });
});
