// A edição no nó, na tela inteira: onde a barra aparece, o que abre os cartões, o que segura o texto e o que fica depois.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./api', async (orig) => {
  const real = await orig<typeof import('./api')>();
  const fns = ['getBases', 'getCatalog', 'getInfo', 'getView', 'getElement', 'getDoc', 'getActions', 'flip', 'find', 'planOpen', 'planEdit', 'planTurn', 'planPreview', 'planCatalog', 'planView', 'planActions', 'planFlip', 'planElement', 'planImpact', 'getPalette'];
  return { ...real, ...Object.fromEntries(fns.map((f) => [f, vi.fn()])) };
});
vi.mock('./bridge', async (orig) => ({ ...(await orig<typeof import('./bridge')>()), send: vi.fn() }));
import * as api from './api';
import { App } from './App';
import { send } from './bridge';
import served from './edit/palette.fixture.json';
import { CHANGE } from './changeView';
import { openPanorama } from './openPanorama';

type D = api.Draft & { log: api.ScreenEdit[] };
const m = Object.fromEntries(Object.entries(api).map(([k, v]) => [k, v])) as unknown as { [K in keyof typeof api]: (typeof api)[K] extends (...a: infer A) => infer R ? ReturnType<typeof vi.fn<(...a: A) => R>> : never };
const draftOf = (log: api.ScreenEdit[]): D => ({ 'archlens-draft': 1, base: { id: 'b' }, delta: null, plan: { n: log.length }, edits: { n: log.length }, log });
const el = (id: string, name: string, over: Partial<api.ElementEntry> = {}): api.ElementEntry => ({ id, name, type: 'application-component', layer: 'application', kind: 'softwareSystem', ...over });
const BASE = [el('a', 'Loja'), el('a.x', 'Site', { kind: 'container', parent: 'a' }), el('b', 'Banco'), el('fora', 'Fora')];
/** What the edits leave: enough for the screen to have something new to show. */
function after(log: api.ScreenEdit[]) {
  let list = BASE.map((e) => ({ ...e }));
  for (const op of log) {
    if (op.op === 'create') for (const n of op.names) list.push(el(n.toLowerCase(), n, { change: '+', kind: op.parent ? 'container' : 'softwareSystem', parent: op.parent, unit: op.group ?? null }));
    else if (op.op === 'rename') list = list.map((e) => (e.id === op.id ? { ...e, name: op.name ?? e.name, change: '~' as const } : e));
    else if (op.op === 'remove') list = list.map((e) => (e.id === op.id || e.id.startsWith(`${op.id}.`) ? { ...e, change: '−' as const } : e));
    else if (op.op === 'undo') list = BASE.map((e) => ({ ...e }));
  }
  return list;
}
let hides: string[];
const drawn = (list: api.ElementEntry[], spec: api.ViewSpec): api.ViewResult => {
  const nodes = Object.fromEntries(list.filter((e) => e.id !== 'fora' && !hides.includes(e.id)).map((e) => [e.id, { name: e.name }]));
  return { html: `<p>${JSON.stringify([nodes, spec.notation])}</p>`, data: { nodes, edges: [], frames: {}, boundaries: [] }, alerts: [], nodes: Object.keys(nodes), ms: { resolve: 1, layout: 1, render: 1 }, spec, title: 'Panorama', cached: false };
};
const catalog = (list: api.ElementEntry[], id = 'b'): api.Catalog => ({ id, name: 'Base', views: [{ key: 'v', title: 'Inicial', spec: { key: 'v', level: 'landscape', notation: 'c4' }, saved: true }], elements: list });
const element = (list: api.ElementEntry[], id: string): api.PlanElement => {
  const e = list.find((x) => x.id === id)!;
  return { card: { element: { id, name: e.name, type: e.type, layer: e.layer, status: 'active', description: '' }, parent: null, children: [], outgoing: {}, incoming: {} }, doc: null, docRaw: null, docs: false, removed: e.change === '−' };
};
const logOf = (d: api.Draft | null) => (d as D | null)?.log ?? [];
const changesOf = (log: api.ScreenEdit[]): api.PreviewChange[] => {
  const root = log.find((o) => o.op === 'remove')?.id;
  return after(log).filter((e) => e.change).map((e) => ({ sign: e.change!, kind: 'element', id: e.id, name: e.name, origin: 'tela', fields: [], ...(e.change === '−' ? (e.id === root ? { undo: ['remove'] } : { with: root }) : { undo: ['name'] }) }));
};

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  hides = [];
  Object.defineProperty(window, 'innerWidth', { value: 1600, configurable: true, writable: true });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { value: 600, configurable: true });
  m.getBases.mockResolvedValue([{ id: 'b', name: 'B', ok: true }, { id: 'c', name: 'C', ok: true }]);
  m.getInfo.mockResolvedValue({ ask: { enabled: true, provider: 'x', model: 'm', mode: 'tools' }, plan: { enabled: true, maxRounds: 9, timeoutMs: 9 } });
  m.getCatalog.mockImplementation(async (id) => catalog(BASE, id));
  m.getView.mockImplementation(async (_b, spec) => drawn(BASE, spec));
  m.getElement.mockImplementation(async (_b, id) => ({ ...element(BASE, id), actions: [], docs: false }));
  m.getActions.mockResolvedValue({ actions: [{ label: 'Ver contexto', spec: { level: 'context', k: 'x' } }] });
  m.planActions.mockResolvedValue({ actions: [] });
  m.flip.mockImplementation(async (_b, spec) => ({ spec: { ...spec, notation: spec.notation === 'c4' ? 'archimate' : 'c4' } }));
  m.planFlip.mockImplementation(async (_b, _d, spec) => ({ spec: { ...spec, notation: spec.notation === 'c4' ? 'archimate' : 'c4' } }));
  m.planOpen.mockImplementation(async (_b, d) => ({ draft: d, screenConflicts: [] }));
  m.planCatalog.mockImplementation(async (_b, d) => catalog(after(logOf(d))));
  m.planView.mockImplementation(async (_b, d, spec) => drawn(after(logOf(d)), spec));
  m.planElement.mockImplementation(async (_b, d, id) => element(after(logOf(d)), id));
  m.planPreview.mockImplementation(async (_b, d) => ({ views: [], skipped: [], affected: [], summary: '', report: null, questions: [], changes: changesOf(logOf(d)) }));
  m.planEdit.mockImplementation(async (_b, d, op) => {
    const log = op.op === 'undo' ? [] : [...logOf(d), op];
    return { draft: draftOf(log), opsHash: 'h', screenConflicts: [], ...(op.op === 'create' ? { created: op.names.map((n) => n.toLowerCase()), held: [], also: [] } : {}) };
  });
  m.planImpact.mockResolvedValue({ elements: [{ id: 'a.x', name: 'Site', type: 't' }], relationships: [], members: [], views: [] });
  m.getPalette.mockResolvedValue(served as api.Palette);
  m.planTurn.mockImplementation(() => new Promise(() => {}));
});
afterEach(() => vi.restoreAllMocks());

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const frame = () => [...document.querySelectorAll('iframe')].at(-1)!;
const post = (data: object) => act(async () => { window.dispatchEvent(new MessageEvent('message', { data: { source: 'archlens', ...data }, source: frame().contentWindow, origin: 'null' })); });
const box = (id: string | null, over = {}) => post({ type: 'box', id, x: 100, y: 200, w: 80, h: 40, visible: true, ...over });
/** The page of the diagram is there and says where the chosen node is. */
const place = async (id: string) => { await post({ type: 'ready' }); await box(id); };
async function boot(id: string | null = 'a') {
  const r = render(<App />);
  await openPanorama();
  await settle();
  await post({ type: 'ready' });
  if (id) { await post({ type: 'select', id }); await box(id); }
  return r;
}
const bar = () => screen.queryByRole('toolbar', { name: /^Editar / });
const dialog = (name?: string) => screen.queryByRole('dialog', name ? { name } : undefined);
const icon = (name: string) => within(bar()!).getByRole('button', { name });
const open = async (name: string) => { fireEvent.click(icon(name)); await settle(); };
const key = (k: string) => post({ type: 'key', key: k, code: k });
const nameField = () => within(dialog()!).getByLabelText<HTMLInputElement>('Nome');

describe('excluído pelo chat', () => {
  it('quem sai junto não oferece um desfazer que não funciona', async () => {
    m.planPreview.mockImplementation(async (_b, d) => ({ views: [], skipped: [], affected: [], summary: '', report: null, questions: [], changes: changesOf(logOf(d)).map((c) => ({ ...c, origin: 'chat' as const, undo: undefined })) }));
    await boot();
    await open('Excluir');
    fireEvent.click(within(dialog()!).getByRole('button', { name: 'Excluir' }));
    await settle();
    await post({ type: 'ready' });
    await post({ type: 'select', id: 'a.x' });
    await box('a.x');
    expect(bar()).toBeNull();
    await post({ type: 'context', id: 'a.x', x: 1, y: 1 });
    await settle();
    expect(screen.queryByRole('button', { name: /^Desfazer/ })).toBeNull();
  });
});

describe('na apresentação', () => {
  it('nada se edita, e nada fica em vermelho', async () => {
    await boot();
    await open('Excluir');
    const marks = () => vi.mocked(send).mock.calls.map(([, x]) => x).filter((x) => x.type === 'mark').at(-1);
    expect(marks()).toEqual({ type: 'mark', ids: ['a', 'a.x'] });
    Object.defineProperty(document, 'fullscreenElement', { value: document.body, configurable: true });
    try {
      await act(async () => { document.dispatchEvent(new Event('fullscreenchange')); });
      expect(marks()).toEqual({ type: 'mark', ids: [] });
      m.planImpact.mockClear();
      m.planElement.mockClear();
      await key('Delete');
      await key('F2');
      await settle();
      expect(m.planElement).not.toHaveBeenCalled();
      await post({ type: 'context', id: 'a', x: 1, y: 1 });
      await settle();
      expect(screen.queryByRole('button', { name: 'Editar nome e descrição' })).toBeNull();
    } finally {
      Object.defineProperty(document, 'fullscreenElement', { value: null, configurable: true });
    }
  });
});

describe('onde a barra aparece', () => {
  it('com um nó escolhido, em Gravado e em Com mudanças; sem nó, não', async () => {
    await boot(null);
    expect(bar()).toBeNull();
    await post({ type: 'select', id: 'a' });
    await box('a');
    expect(bar()!.getAttribute('aria-label')).toBe('Editar Loja');
    await open('Editar nome e descrição');
    await userEvent.clear(nameField());
    await userEvent.type(nameField(), 'Loja nova{Enter}');
    await settle();
    expect(bar()).toBeNull(); // the new drawing did not say yet where the node is
    await place('a');
    expect(bar()!.getAttribute('aria-label')).toBe('Editar Loja nova');
  });

  it.each<[string, () => void]>([
    ['sem permissão de planejar', () => m.getBases.mockResolvedValue([{ id: 'b', name: 'B', ok: true, can: ['ver', 'perguntar'] }])],
    ['sem planejamento', () => m.getInfo.mockResolvedValue({ ask: { enabled: false }, plan: { enabled: false } } as Partial<api.Info> as api.Info)],
    ['numa base que não o aceita', () => m.getBases.mockResolvedValue([{ id: 'b', name: 'B', ok: true, plan: { ok: false, reason: 'gbrain' } }])],
  ])('nada %s', async (_n, given) => {
    given();
    await boot();
    expect(bar()).toBeNull();
    await key('Delete');
    await settle();
    expect(dialog()).toBeNull();
    expect(screen.queryByRole('button', { name: /^(Excluir|Ciclo de vida)/ })).toBeNull();
    await post({ type: 'context', id: 'a', x: 1, y: 1 });
    await settle();
    expect(screen.queryByRole('menuitem', { name: 'Excluir' })).toBeNull();
  });

  it('na matriz, não', async () => {
    await boot();
    await post({ type: 'state', matrix: true });
    expect(bar()).toBeNull();
    await post({ type: 'state', matrix: false });
    expect(bar()).toBeTruthy();
  });

  it('na apresentação, não', async () => {
    await boot();
    Object.defineProperty(document, 'fullscreenElement', { value: document.body, configurable: true });
    act(() => { document.dispatchEvent(new Event('fullscreenchange')); });
    expect(bar()).toBeNull();
    Object.defineProperty(document, 'fullscreenElement', { value: null, configurable: true });
    act(() => { document.dispatchEvent(new Event('fullscreenchange')); });
  });

  it('chat rodando: ícones apagados com o motivo; o cartão aberto fica e espera', async () => {
    await boot();
    await open('Editar nome e descrição');
    await userEvent.type(nameField(), ' x');
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Painel direito' })).getByRole('button', { name: /Conversa/ }));
    const msg = screen.getByRole('textbox', { name: 'Mensagem' });
    fireEvent.change(msg, { target: { value: 'oi' } });
    fireEvent.keyDown(msg, { key: 'Enter' });
    await settle();
    expect(icon('Excluir').getAttribute('aria-disabled')).toBe('true');
    expect(icon('Excluir').title).toContain('Aguarde o chat terminar');
    expect(nameField().value).toBe('Loja x');
    expect(within(dialog()!).getByText('Aguarde o chat terminar para editar')).toBeTruthy();
  });
});

describe('o que cobre o diagrama', () => {
  const rect = (left: number, width: number) => ({ left, top: 0, width, height: 600, right: left + width, bottom: 600, x: left, y: 0 }) as DOMRect;
  const sizes = (panel: number) => vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.matches('iframe') ? rect(0, 1000) : this.matches('[data-mode]') ? rect(panel, 1000 - panel) : rect(0, 1000);
  });
  it('a barra e o cartão ficam fora do cartão de Detalhes solto', async () => {
    sizes(600);
    await boot();
    await box('a', { x: 700 });
    const x = Number.parseFloat(bar()!.style.left);
    expect(x + 150).toBeLessThanOrEqual(600);
  });
  it('com a coluna por cima do diagrama, o cartão abre nela', async () => {
    Object.defineProperty(window, 'innerWidth', { value: 800, configurable: true, writable: true });
    localStorage.setItem('archlens-right-open', 'true');
    await boot();
    fireEvent.click(within(document.querySelector<HTMLElement>('.node-panel')!).getByRole('button', { name: 'Editar nome e descrição' }));
    await settle();
    expect(document.querySelector('.node-panel')!.contains(dialog('Editar Loja'))).toBe(true);
  });
});

describe('o que o rascunho exclui', () => {
  const removed = async () => {
    await boot();
    await open('Excluir');
    expect(vi.mocked(send)).toHaveBeenCalledWith(expect.anything(), { type: 'mark', ids: ['a', 'a.x'] });
    fireEvent.click(within(dialog('Excluir Loja')!).getByRole('button', { name: 'Excluir' }));
    await settle();
    expect(vi.mocked(send)).toHaveBeenLastCalledWith(expect.anything(), { type: 'mark', ids: [] });
  };
  it('só Desfazer; de quem está dentro, o texto diz de quem é a exclusão', async () => {
    await removed();
    await place('a');
    expect(within(bar()!).getAllByRole('button').map((b) => b.textContent!.trim())).toEqual(['Desfazer a exclusão']);
    await post({ type: 'select', id: 'a.x' });
    await box('a.x');
    fireEvent.click(within(bar()!).getByRole('button', { name: 'Desfazer a exclusão de Loja' }));
    await settle();
    expect(m.planEdit).toHaveBeenLastCalledWith('b', expect.anything(), { op: 'undo', id: 'a', field: 'remove' });
  });
  it('excluído pelo chat: sem barra', async () => {
    await removed();
    m.planPreview.mockImplementation(async () => ({ views: [], skipped: [], affected: [], summary: '', report: null, questions: [], changes: [{ sign: '−', kind: 'element', id: 'b', name: 'Banco', origin: 'chat', fields: [] }, { sign: '−', kind: 'element', id: 'a', name: 'Loja', origin: 'tela', fields: [], undo: ['remove'] }] }));
    await place('a');
    fireEvent.click(within(bar()!).getByRole('button', { name: 'Desfazer a exclusão' }));
    await settle();
    await post({ type: 'ready' });
    await post({ type: 'select', id: 'b' });
    await box('b');
    expect(bar()).toBeNull();
  });
});

describe('os atalhos', () => {
  it('no diagrama: F2 abre Editar, Delete abre Excluir', async () => {
    await boot();
    await key('F2');
    await settle();
    expect(dialog('Editar Loja')).toBeTruthy();
    fireEvent.keyDown(nameField(), { key: 'Escape' });
    expect(dialog()).toBeNull();
    await key('Delete');
    await settle();
    expect(dialog('Excluir Loja')).toBeTruthy();
    expect(m.planEdit).not.toHaveBeenCalled();
  });
  it('na árvore e em Detalhes também; num campo de texto ou no cartão, não', async () => {
    await boot();
    fireEvent.keyDown(screen.getByRole('heading', { name: 'Loja' }), { key: 'F2' });
    await settle();
    expect(dialog('Editar Loja')).toBeTruthy();
    fireEvent.keyDown(nameField(), { key: 'Delete' });
    fireEvent.keyDown(within(dialog()!).getByRole('button', { name: 'Salvar' }), { key: 'Delete' });
    await settle();
    expect(dialog('Editar Loja')).toBeTruthy();
    fireEvent.keyDown(nameField(), { key: 'Escape' });
    fireEvent.keyDown(screen.getByLabelText('Buscar'), { key: 'Delete' });
    await settle();
    expect(dialog()).toBeNull();
    const row = screen.getAllByRole('treeitem').find((r) => r.textContent === 'Loja') ?? null;
    if (row) fireEvent.click(row);
    fireEvent.keyDown(screen.getByRole('tree'), { key: 'Delete' });
    await settle();
    if (row) expect(dialog('Excluir Loja')).toBeTruthy();
  });
  it('sem nada escolhido nada abre', async () => {
    await boot(null);
    await key('Delete');
    await settle();
    expect(dialog()).toBeNull();
  });
});

describe('o texto por salvar', () => {
  const dirty = async () => { await boot(); await open('Editar nome e descrição'); await userEvent.type(nameField(), ' x'); return vi.spyOn(window, 'confirm').mockReturnValue(false); };
  it('outro nó pergunta: Não fica, Sim troca', async () => {
    const confirm = await dirty();
    await post({ type: 'select', id: 'b' });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(nameField().value).toBe('Loja x');
    confirm.mockReturnValue(true);
    await post({ type: 'select', id: 'b' });
    expect(dialog()).toBeNull();
    await settle();
    expect(screen.getByRole('heading', { name: 'Banco' })).toBeTruthy();
  });
  it('outra base pergunta, e nada é gravado nela', async () => {
    const confirm = await dirty();
    fireEvent.change(screen.getByLabelText('Base'), { target: { value: 'c' } });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(nameField().value).toBe('Loja x');
    confirm.mockReturnValue(true);
    fireEvent.change(screen.getByLabelText('Base'), { target: { value: 'c' } });
    await settle();
    expect(dialog()).toBeNull();
    expect(m.planEdit).not.toHaveBeenCalled();
  });
  it('trocar a notação não perde o texto nem pergunta', async () => {
    const confirm = await dirty();
    fireEvent.click(within(screen.getByRole('group', { name: /Notação/ })).getByRole('button', { name: 'ArchiMate' }));
    await settle();
    expect(m.flip).toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(nameField().value).toBe('Loja x');
    await place('a');
    expect(bar()).toBeTruthy();
    expect(nameField().value).toBe('Loja x');
  });
  it('abrir outro cartão pergunta; sem texto por salvar, só troca', async () => {
    const confirm = await dirty();
    await open('Ciclo de vida');
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(dialog('Editar Loja')).toBeTruthy();
    confirm.mockReturnValue(true);
    await open('Ciclo de vida');
    expect(dialog('Ciclo de vida de Loja')).toBeTruthy();
    confirm.mockClear();
    await open('Excluir');
    expect(confirm).not.toHaveBeenCalled();
    expect(dialog('Excluir Loja')).toBeTruthy();
  });
  it('a gravação que falha deixa o texto', async () => {
    await dirty();
    m.planEdit.mockRejectedValueOnce(new Error('não deu'));
    await userEvent.type(nameField(), '{Enter}');
    await settle();
    expect(nameField().value).toBe('Loja x');
    expect(within(dialog()!).getByRole('alert').textContent).toBe('não deu');
  });
});

describe('menu do nó e Detalhes', () => {
  it('o menu tem as mesmas ações, depois das de navegar', async () => {
    await boot();
    await post({ type: 'context', id: 'b', x: 5, y: 5 });
    await settle();
    const items = screen.getAllByRole('menuitem').map((x) => x.textContent);
    expect(items).toEqual(['Ver contexto', 'Editar nome e descrição', 'Ciclo de vida', 'Novo a partir daqui', 'Excluir']);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Excluir' }));
    await settle();
    expect(dialog('Excluir Banco')).toBeTruthy();
    expect(m.planImpact).toHaveBeenCalledWith('b', null, 'b', 'remove');
  });
  it('em Detalhes, o elemento que a visão não mostra se edita ali mesmo', async () => {
    await boot(null);
    m.find.mockResolvedValue([]);
    // chosen from the tree
    const all = () => screen.getAllByRole('treeitem');
    for (const r of all()) if (r.getAttribute('aria-expanded') === 'false') fireEvent.click(r.querySelector('.at-tg')!);
    fireEvent.click(all().find((r) => r.textContent!.startsWith('Fora'))!);
    await settle();
    const pane = screen.getByRole('heading', { name: 'Fora' }).closest<HTMLElement>('.node-panel')!;
    expect(within(pane).getByRole('button', { name: 'Ciclo de vida: Ativo' })).toBeTruthy();
    fireEvent.click(within(pane).getByRole('button', { name: 'Editar nome e descrição' }));
    await settle();
    expect(pane.contains(dialog('Editar Fora'))).toBe(true);
    await userEvent.type(nameField(), 's{Enter}');
    await settle();
    expect(m.planEdit).toHaveBeenCalledWith('b', null, { op: 'rename', id: 'fora', name: 'Foras' });
  });
});

describe('criar', () => {
  const create = async (name: string) => { await open('Novo'); await userEvent.type(nameField(), `${name}{Enter}`); await settle(); };
  it('na visão aberta, o novo fica escolhido, com a barra', async () => {
    await boot();
    await create('Busca');
    expect(m.planEdit).toHaveBeenCalledWith('b', null, { op: 'create', names: ['Busca'], type: 'application-component', parent: 'a' });
    expect(dialog()).toBeNull();
    expect(screen.getByRole('heading', { name: 'Busca' })).toBeTruthy();
    await place('busca');
    expect(bar()!.getAttribute('aria-label')).toBe('Editar Busca');
    expect(screen.queryByText(/Não aparece nesta visão:/)).toBeNull();
  });
  const undoCreation = () => fireEvent.click(screen.getByRole('button', { name: 'Desfazer a criação' }));
  const inChanges = () => fireEvent.click(within(screen.getByRole('navigation', { name: 'Painel direito' })).getByRole('button', { name: /Mudanças/ }));
  const madeInChanges = () => m.planPreview.mockImplementation(async (_b, d) => ({
    views: [], skipped: [], affected: [], summary: '', report: null, questions: [], changes: changesOf(logOf(d)).map((c) => (c.id === 'pai' ? { ...c, undo: ['create'] } : { ...c, undo: undefined })),
  }));
  it('desfazer a criação de quem já tem algo dentro mostra antes o que some', async () => {
    madeInChanges();
    await boot();
    await create('Pai');
    await place('pai');
    await create('Filho');
    m.planEdit.mockClear();
    inChanges();
    undoCreation();
    await settle();
    expect(m.planEdit).not.toHaveBeenCalled();
    expect(dialog('Excluir Pai')).toBeTruthy();
    expect(m.planImpact).toHaveBeenLastCalledWith('b', expect.anything(), 'pai', 'remove');
  });
  it('desfazer a criação com texto por salvar num cartão pergunta antes; se a pessoa fica, o texto também', async () => {
    madeInChanges();
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await boot();
    await create('Pai');
    await place('pai');
    await open('Novo');
    await userEvent.type(nameField(), 'Filho');
    m.planEdit.mockClear();
    inChanges();
    undoCreation();
    await settle();
    expect(ask).toHaveBeenCalled();
    expect(m.planEdit).not.toHaveBeenCalled();
    expect(nameField().value).toBe('Filho');
  });
  it('se quem deu origem ao novo sai do rascunho por fora, o cartão e o texto continuam', async () => {
    await boot();
    await create('Pai');
    await place('pai');
    await open('Novo');
    await userEvent.type(nameField(), 'Filho');
    const k = 'archlens-gui-draft:b', text = JSON.stringify(draftOf([{ op: 'rename', id: 'b', name: 'Outro' }, { op: 'status', id: 'b', status: 'planned' }]));
    expect(localStorage.getItem(k)).toBeTruthy();
    localStorage.setItem(k, text);
    m.planEdit.mockRejectedValue(new Error('Pai não existe mais'));
    fireEvent.click(within(dialog()!).getByRole('button', { name: 'Criar' })); // reads what the other tab saved
    await settle();
    await settle();
    expect(m.planCatalog.mock.calls.at(-1)![1]).toEqual(JSON.parse(text));
    expect(nameField().value).toBe('Filho');
    expect(within(dialog()!).getByRole('alert').textContent).toContain('Pai não existe mais');
  });
  it('desfeita a criação, o que não existe mais não é pedido ao servidor', async () => {
    await boot();
    await create('Busca');
    m.planElement.mockClear();
    m.planActions.mockClear();
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Painel direito' })).getByRole('button', { name: /Mudanças/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Desfazer/ }));
    await settle();
    expect(m.planEdit).toHaveBeenLastCalledWith('b', expect.anything(), expect.objectContaining({ op: 'undo', id: 'busca' }));
    const about = [...m.planElement.mock.calls, ...m.planActions.mock.calls].filter(([, d, id]) => id === 'busca' && !logOf(d as api.Draft).length);
    expect(about).toEqual([]);
    expect(screen.queryByRole('heading', { name: 'Busca' })).toBeNull();
  });
  it('fora dela, diz onde está, e a Conversa recebe o pedido escrito, sem enviar', async () => {
    hides = ['busca'];
    await boot();
    await create('Busca');
    const note = screen.getByTestId('made-note');
    expect(note.textContent).toContain('Busca não aparece nesta visão: ainda não tem ligação com o que ela mostra. Está na árvore e em O que muda.');
    expect(screen.queryByText('1 mudança não aparece nesta visão.')).toBeNull();
    fireEvent.click(within(note).getByRole('button', { name: 'Pedir a ligação na Conversa' }));
    await settle();
    const msg = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Mensagem' });
    expect(msg.value).toBe('Ligue Busca a ');
    expect(document.activeElement).toBe(msg);
    expect(m.planTurn).not.toHaveBeenCalled();
  });
  it('sem modelo não oferece a Conversa', async () => {
    hides = ['busca'];
    m.getInfo.mockResolvedValue({ ask: { enabled: false }, plan: { enabled: true, chat: false, maxRounds: 9, timeoutMs: 9 } } as unknown as api.Info);
    await boot();
    await create('Busca');
    expect(within(screen.getByTestId('made-note')).queryByRole('button', { name: /Conversa/ })).toBeNull();
    expect(within(screen.getByTestId('made-note')).getByRole('button', { name: 'Ver em O que muda' })).toBeTruthy();
  });
});

it('depois de guardar: mesma visão, mesmo nó, mesma notação', async () => {
  await boot();
  await open('Editar nome e descrição');
  await userEvent.type(nameField(), ' nova{Enter}');
  await settle();
  expect(m.planView).toHaveBeenLastCalledWith('b', expect.anything(), expect.objectContaining({ level: 'landscape', notation: 'c4' }), expect.anything());
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Loja nova' })).toBeTruthy());
});

describe('Novo, na barra de cima', () => {
  const button = () => within(screen.getByTestId('topbar')).queryByRole<HTMLButtonElement>('button', { name: 'Novo' });
  const start = async () => { fireEvent.click(button()!); await settle(); };
  it('cria sem nada escolhido, e o novo fica escolhido', async () => {
    await boot(null);
    await start();
    expect(dialog('Novo elemento')).toBeTruthy();
    expect(m.planElement).not.toHaveBeenCalled();
    fireEvent.click(within(dialog()!).getByLabelText('Sistema'));
    await userEvent.type(nameField(), 'Frete{Enter}');
    await settle();
    expect(m.planEdit).toHaveBeenCalledWith('b', null, { op: 'create', names: ['Frete'], type: 'application-component' });
    expect(dialog()).toBeNull();
    expect(screen.getByRole('heading', { name: 'Frete' })).toBeTruthy();
  });
  it('na visão de um sistema, começa dentro dele', async () => {
    const at = catalog(BASE);
    at.views[0].spec = { level: 'container', notation: 'c4', scope: 'a' };
    m.getCatalog.mockResolvedValue(at);
    m.planCatalog.mockResolvedValue(at);
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Visões' }));
    fireEvent.click((await screen.findAllByRole('button', { name: /^Inicial/ }))[0]);
    await settle();
    await start();
    expect(within(dialog()!).getByLabelText<HTMLSelectElement>('Dentro de').value).toBe('a');
  });
  it('na página inicial e com a base vazia também', async () => {
    m.getCatalog.mockResolvedValue({ ...catalog([]), views: [] });
    m.planCatalog.mockImplementation(async (_b, d) => ({ ...catalog(logOf(d).length ? [el('frete', 'Frete', { change: '+' })] : []), views: [] }));
    render(<App />);
    await settle();
    await start();
    fireEvent.click(within(dialog('Novo elemento')!).getByLabelText('Processo de negócio'));
    await userEvent.type(nameField(), 'Frete{Enter}');
    await settle();
    expect(m.planEdit).toHaveBeenCalledWith('b', null, { op: 'create', names: ['Frete'], type: 'business-process' });
    expect(dialog()).toBeNull();
    expect(screen.queryByText(/não aparece nesta visão/)).toBeNull();
    expect(screen.getByRole('heading', { name: 'Frete' })).toBeTruthy();
  });
  it('clicar num nó não fecha o cartão nem perde o texto', async () => {
    await boot(null);
    await start();
    await userEvent.type(nameField(), 'Fre');
    await post({ type: 'select', id: 'a' });
    await box('a');
    expect(nameField().value).toBe('Fre');
  });
  it('sem poder planejar, não aparece', async () => {
    m.getInfo.mockResolvedValue({ ask: { enabled: false } });
    await boot(null);
    expect(button()).toBeNull();
  });
});

describe('criar pela árvore', () => {
  const tree = () => screen.getByRole('tree', { name: 'Árvore da arquitetura' });
  const plus = (where: string) => fireEvent.click(screen.getByRole('button', { name: `Novo em ${where}` }));
  const type = async (text: string) => { await userEvent.type(within(tree()).getByLabelText('Nome'), `${text}{Enter}`); await settle(); };
  const treeText = () => [...tree().querySelectorAll('.at-row .at-label')].map((x) => x.textContent);
  it('em Gravado: cria no rascunho, sem trocar a visão, e o último fica escolhido com o campo pronto', async () => {
    await boot(null);
    plus('Sistemas');
    await type('Frete');
    expect(m.planEdit).toHaveBeenCalledWith('b', null, { op: 'create', names: ['Frete'], type: 'application-component' });
    await type('Estoque');
    expect(m.planEdit.mock.calls.at(-1)![2]).toMatchObject({ names: ['Estoque'] });
    expect(treeText()).toEqual(expect.arrayContaining(['Frete', 'Estoque']));
    expect(screen.getByRole('navigation', { name: 'Trilha' }).textContent).toBe('Panorama');
    expect(m.planView.mock.calls.every(([, , spec]) => spec.level === 'landscape')).toBe(true);
    expect(screen.getByRole('heading', { name: 'Estoque' })).toBeTruthy();
    expect(document.activeElement).toBe(within(tree()).getByLabelText('Nome'));
  });
  it('na página inicial, abre "O que muda"', async () => {
    render(<App />);
    await settle();
    plus('Sistemas');
    await type('Frete');
    expect(m.planView.mock.calls.map(([, , spec]) => spec)).toContainEqual(CHANGE);
  });
  it('⋯ Editar de quem não está na visão abre o cartão; Excluir pinta de vermelho o que ela mostra', async () => {
    await boot(null);
    fireEvent.click([...tree().querySelectorAll('.at-row')].find((r) => r.querySelector('.at-label')!.textContent === 'Sistemas')!);
    fireEvent.click(screen.getByRole('button', { name: 'Mais ações de Fora' }));
    expect(screen.queryByRole('menuitem', { name: 'Novo a partir daqui' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Editar nome e descrição' }));
    await settle();
    expect(dialog('Editar Fora')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Mais ações de Loja' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Excluir' }));
    await settle();
    expect(vi.mocked(send).mock.calls.map(([, x]) => x).filter((x) => x.type === 'mark').at(-1)).toEqual({ type: 'mark', ids: ['a', 'a.x'] });
  });
  it('base vazia: quatro lugares para começar; sem poder planejar, a frase de hoje', async () => {
    m.getCatalog.mockResolvedValue({ ...catalog([]), views: [] });
    const r = render(<App />);
    await settle();
    expect(treeText()).toEqual(['Unidades de negócio', 'Negócio', 'Aplicação', 'Tecnologia e física']);
    const said = () => document.querySelector('.arch-tree .at-note')!.textContent;
    expect(said()).toBe('');
    r.unmount();
    m.getInfo.mockResolvedValue({ ask: { enabled: false } });
    render(<App />);
    await settle();
    expect(said()).toBe('Esta base ainda não tem elementos.');
  });
  it('trocar de base com nomes na fila pergunta antes', async () => {
    await boot(null);
    plus('Sistemas');
    m.planEdit.mockImplementation(() => new Promise(() => {}));
    await type('Frete');
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.change(screen.getByLabelText('Base'), { target: { value: 'c' } });
    expect(ask).toHaveBeenCalledWith('1 nome ainda não entrou no rascunho. Sair mesmo assim?');
    expect(screen.getByLabelText<HTMLSelectElement>('Base').value).toBe('b');
  });
  it('trocar de base com um nome escrito, ou um que falhou, também pergunta; depois de trocar, não', async () => {
    await boot(null);
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const go = () => fireEvent.change(screen.getByLabelText('Base'), { target: { value: 'c' } });
    plus('Sistemas');
    await userEvent.type(within(tree()).getByLabelText('Nome'), 'Frete');
    go();
    expect(ask).toHaveBeenCalledTimes(1);
    m.planEdit.mockRejectedValueOnce(new Error('fora do ar'));
    await type('');
    expect(screen.getByText('Frete: fora do ar')).toBeTruthy();
    go();
    expect(ask).toHaveBeenCalledTimes(2);
    ask.mockReturnValue(true);
    await act(async () => go());
    await settle();
    expect(ask).toHaveBeenCalledTimes(3);
    fireEvent.change(screen.getByLabelText('Base'), { target: { value: 'b' } });
    expect(ask).toHaveBeenCalledTimes(3);
  });
});
