// Ligar dois elementos, na tela inteira: por onde começa, como se escolhe o destino, o que o cartão pede e o que fica depois.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./api', async (orig) => {
  const real = await orig<typeof import('./api')>();
  const fns = ['getBases', 'getCatalog', 'getInfo', 'getView', 'getElement', 'getDoc', 'getActions', 'flip', 'find', 'planFind', 'planOpen', 'planEdit', 'planTurn', 'planPreview', 'planCatalog', 'planView', 'planActions', 'planFlip', 'planElement', 'planImpact', 'planLink', 'planLine', 'getPalette'];
  return { ...real, ...Object.fromEntries(fns.map((f) => [f, vi.fn()])) };
});
vi.mock('./bridge', async (orig) => ({ ...(await orig<typeof import('./bridge')>()), send: vi.fn() }));
import * as api from './api';
import { App } from './App';
import { send, type HostMessage } from './bridge';
import served from './edit/palette.fixture.json';
import { openPanorama } from './openPanorama';

type D = api.Draft & { log: api.ScreenEdit[] };
const m = api as unknown as { [K in keyof typeof api]: (typeof api)[K] extends (...a: infer A) => infer R ? ReturnType<typeof vi.fn<(...a: A) => R>> : never };
const draftOf = (log: api.ScreenEdit[]): D => ({ 'archlens-draft': 1, base: { id: 'b' }, delta: null, plan: { n: log.length }, links: log.length ? { add: [log.length], remove: [] } : undefined, log } as unknown as D);
const logOf = (d: api.Draft | null) => (d as D | null)?.log ?? [];
const el = (id: string, name: string, over: Partial<api.ElementEntry> = {}): api.ElementEntry => ({ id, name, type: 'application-component', layer: 'application', kind: 'softwareSystem', c4Label: 'Sistema', ...over });
const BASE = [el('u', 'Vendas', { type: 'grouping', kind: null }), el('a', 'Loja'), el('a.x', 'Site', { kind: 'container', parent: 'a', c4Label: 'Container' }), el('b', 'Banco'), el('fora', 'Fora'), el('fora2', 'Fora', { unit: 'u' })];
let elements: api.ElementEntry[];
/** Os que a visão não desenha, e se ela desenha as ligações novas. */
let hides: string[], lines: boolean;
const catalog = (id = 'b'): api.Catalog => ({ id, name: 'Base', views: [{ key: 'v', title: 'Inicial', spec: { key: 'v', level: 'landscape', notation: 'c4' }, saved: true }], elements });
const relId = (l: { from: string; to: string }) => `r:${l.from}:${l.to}`;
const linksOf = (d: api.Draft | null) => logOf(d).filter((o) => o.op === 'link');
const viewOf = (d: api.Draft | null, spec: api.ViewSpec): api.ViewResult => {
  const nodes = Object.fromEntries(elements.filter((e) => !hides.includes(e.id) && e.type !== 'grouping').map((e) => [e.id, { name: e.name }]));
  const edges = lines ? linksOf(d).map((l, i) => ({ id: `e${i}`, from: l.from, to: l.to, type: l.type })) : [];
  return { html: `<p>${JSON.stringify([spec, edges])}</p>`, data: { nodes, edges, frames: { u: {} }, boundaries: [], stands: Object.fromEntries(linksOf(d).map((l, i) => [`e${i}`, { rels: [relId(l)], via: [] }])) } as unknown as api.ViewData, alerts: [], nodes: Object.keys(nodes), ms: { resolve: 1, layout: 1, render: 1 }, spec, title: 'Panorama', cached: false };
};
const element = (id: string): api.PlanElement => {
  const e = elements.find((x) => x.id === id)!;
  return { card: { element: { id, name: e.name, type: e.type, layer: e.layer, status: 'active', description: '' }, parent: null, children: [], outgoing: {}, incoming: {} }, doc: null, docRaw: null, docs: false, removed: false };
};
const options = (from: string, to: string): api.LinkOptions => {
  const end = (id: string) => ({ id, name: elements.find((e) => e.id === id)!.name, type: 'application-component' });
  const c = (phrase: string, type: string, a: string, b: string): api.LinkChoice => ({ phrase, type, from: a, to: b, sentence: `${a} ${type} ${b}.`, impact: '' });
  const phrases = [c('usa', 'serving', to, from), c('envia dados para', 'flow', from, to)];
  return { from: end(from), to: end(to), phrases, more: phrases, now: [], inside: null };
};
const changesOf = (d: api.Draft | null): api.PreviewChange[] => linksOf(d).map((l) => ({ sign: '+', kind: 'relationship', id: relId(l), name: relId(l), type: l.type, origin: 'tela', fields: [], ends: [l.from, l.to], link: { from: l.from, to: l.to, type: l.type } }));
const noEdits = { views: [], skipped: [], affected: [], summary: '', report: null, questions: [] };

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  elements = BASE; hides = ['fora', 'fora2']; lines = true;
  Object.defineProperty(window, 'innerWidth', { value: 1600, configurable: true, writable: true });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { value: 600, configurable: true });
  m.getBases.mockResolvedValue([{ id: 'b', name: 'B', ok: true }, { id: 'c', name: 'C', ok: true }]);
  m.getInfo.mockResolvedValue({ ask: { enabled: false }, plan: { enabled: true, chat: false, maxRounds: 9, timeoutMs: 9 } } as unknown as api.Info);
  m.getCatalog.mockImplementation(async (id) => catalog(id));
  m.getView.mockImplementation(async (_b, spec) => viewOf(null, spec));
  m.getElement.mockImplementation(async (_b, id) => ({ ...element(id), actions: [], docs: false }));
  m.getActions.mockResolvedValue({ actions: [{ label: 'Ver contexto', spec: { level: 'context', k: 'x' } }] });
  m.planActions.mockResolvedValue({ actions: [{ label: 'Ver contexto', spec: { level: 'context', k: 'x' } }] });
  m.planOpen.mockImplementation(async (_b, d) => ({ draft: d, screenConflicts: [] }));
  m.planCatalog.mockImplementation(async () => catalog());
  m.planView.mockImplementation(async (_b, d, spec) => viewOf(d, spec));
  m.flip.mockImplementation(async (_b, spec) => ({ spec: { ...spec, notation: 'archimate' } }));
  m.planElement.mockImplementation(async (_b, _d, id) => element(id));
  m.planPreview.mockImplementation(async (_b, d) => ({ ...noEdits, changes: changesOf(d) }));
  m.planEdit.mockImplementation(async (_b, d, op) => ({ draft: draftOf([...logOf(d), op]), opsHash: 'h', screenConflicts: [] }));
  m.planImpact.mockResolvedValue({ elements: [], relationships: [], members: [], views: [] });
  m.planLink.mockImplementation(async (_b, _d, from, to) => options(from, to));
  m.find.mockImplementation(async (_b, q) => elements.filter((e) => e.name.toLowerCase().includes(q.toLowerCase())).map((e) => ({ ...e, score: 1 })));
  m.planFind.mockImplementation(async (_b, _d, q) => m.find('b', q));
  m.getPalette.mockResolvedValue(served as api.Palette);
});
afterEach(() => vi.restoreAllMocks());

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const frame = () => [...document.querySelectorAll('iframe')].at(-1)!;
const post = (data: object) => act(async () => { window.dispatchEvent(new MessageEvent('message', { data: { source: 'archlens', ...data }, source: frame().contentWindow, origin: 'null' })); });
const box = (id: string | null) => post({ type: 'box', id, x: 100, y: 200, w: 80, h: 40, visible: true });
async function boot(id: string | null = 'a') {
  render(<App />);
  await openPanorama();
  await settle();
  await post({ type: 'ready' });
  if (id) { await post({ type: 'select', id }); await box(id); await settle(); }
}
const bar = () => screen.queryByRole('toolbar', { name: /^Editar / });
const strip = () => screen.queryByRole('region', { name: 'Ligar' });
const field = () => screen.getByRole('combobox', { name: /^Escolha a quem/ });
const dialog = () => screen.queryByRole('dialog', { name: /^Ligar / });
const picks = () => vi.mocked(send).mock.calls.map(([, x]) => x as HostMessage).filter((x): x is Extract<HostMessage, { type: 'pick' }> => x.type === 'pick');
const key = (k: string) => post({ type: 'key', key: k, code: k });
const begin = async () => { await key('c'); await settle(); };
const to = async (id: string) => { await post({ type: 'picked', id }); await settle(); };
const row = (name: string) => screen.getByRole('treeitem', { name });
const openFolder = async (name: RegExp) => { fireEvent.click(screen.getByRole('treeitem', { name })); await settle(); };

describe('a busca, com muitos do mesmo nome', () => {
  it('pede só quem pode ser ligado, e diz quando há mais', async () => {
    elements = [...BASE, ...Array.from({ length: 51 }, (_, i) => el(`api${i}`, 'API'))];
    await boot();
    await begin();
    await userEvent.type(field(), 'API');
    await screen.findAllByRole('option', { name: /^API/ });
    expect(m.find).toHaveBeenLastCalledWith('b', 'API', true);
    expect(within(strip()!).getAllByRole('option')).toHaveLength(50);
    expect(strip()!.textContent).toContain('Mostrando 50.');
  });
});

describe('por onde começa', () => {
  it('pela barra, pela tecla C, pelo menu e por Detalhes: a mesma faixa', async () => {
    await boot();
    const ways: (() => void | Promise<void>)[] = [
      () => { fireEvent.click(within(bar()!).getByRole('button', { name: 'Ligar' })); },
      () => key('c'),
      async () => { await post({ type: 'context', id: 'a', x: 1, y: 1 }); await settle(); fireEvent.click(screen.getByRole('menuitem', { name: 'Ligar a…' })); },
      () => { fireEvent.click(screen.getAllByRole('button', { name: 'Ligar' }).at(-1)!); },
      () => { fireEvent.keyDown(screen.getByRole('heading', { name: 'Loja' }), { key: 'c' }); },
    ];
    for (const way of ways) {
      await way();
      await settle();
      expect(strip()!.textContent).toContain('Escolha a quem Loja se liga');
      expect(document.activeElement).toBe(field());
      expect(bar()).toBeNull();
      expect(picks().at(-1)).toEqual({ type: 'pick', from: 'a', not: ['u'] });
      fireEvent.click(within(strip()!).getByRole('button', { name: 'Cancelar' }));
      await settle();
      expect(strip()).toBeNull();
      expect(picks().at(-1)).toEqual({ type: 'pick', from: null, not: [] });
    }
  });

  it('uma unidade não se liga: sem o ícone, e a tecla diz por quê', async () => {
    await boot('u');
    expect(within(bar()!).queryByRole('button', { name: 'Ligar' })).toBeNull();
    await begin();
    expect(strip()).toBeNull();
    expect(screen.getByText(/Uma unidade não recebe ligações/)).toBeTruthy();
  });

  it('na árvore, sem diagrama aberto: "Ligar a…", busca, frase e Enter', async () => {
    render(<App />);
    await settle();
    await openFolder(/^Sistemas/);
    fireEvent.click(within(row('Loja')).getByRole('button', { name: 'Mais ações de Loja' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Ligar a…' }));
    await settle();
    expect(document.activeElement).toBe(field());
    await userEvent.type(field(), 'banco');
    await act(async () => { await new Promise((r) => setTimeout(r, 250)); });
    fireEvent.keyDown(field(), { key: 'Enter' });
    await settle();
    expect(dialog()!.getAttribute('aria-label')).toBe('Ligar Loja a Banco');
    expect(document.activeElement).toBe(within(dialog()!).getByRole('radio', { name: /^usa/ }));
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    await settle();
    expect(m.planEdit).toHaveBeenCalledWith('b', null, { op: 'link', from: 'b', to: 'a', type: 'serving' });
    expect(dialog()).toBeNull();
  });
});

describe('quem é o destino', () => {
  it('no diagrama: o cartão abre junto dele, com a origem ainda escolhida; clicar noutro troca', async () => {
    await boot();
    await begin();
    await to('b');
    expect(strip()).toBeNull();
    expect(dialog()!.getAttribute('aria-label')).toBe('Ligar Loja a Banco');
    expect(picks().at(-1)).toEqual({ type: 'pick', from: 'a', not: ['u'], at: 'b' });
    expect(screen.getByRole('heading', { name: 'Loja' })).toBeTruthy();
    await to('a.x');
    expect(dialog()!.getAttribute('aria-label')).toBe('Ligar Loja a Site');
  });

  it('a origem e uma unidade dizem por que não, e a escolha continua', async () => {
    await boot();
    await begin();
    await to('a');
    expect(within(strip()!).getByRole('alert').textContent).toBe('Escolha outro elemento: este é a origem.');
    await to('u');
    expect(within(strip()!).getByRole('alert').textContent).toContain('Uma unidade não recebe ligações');
    expect(m.planLink).not.toHaveBeenCalled();
  });

  it('na árvore, o clique e o Enter escolhem, sem selecionar nem abrir', async () => {
    await boot();
    await openFolder(/^Sistemas/);
    await begin();
    fireEvent.click(row('Banco'));
    await settle();
    expect(dialog()!.getAttribute('aria-label')).toBe('Ligar Loja a Banco');
    expect(screen.getByRole('heading', { name: 'Loja' })).toBeTruthy();
    fireEvent.click(within(dialog()!).getByRole('button', { name: 'Cancelar' }));
    await begin();
    fireEvent.keyDown(screen.getByRole('tree'), { key: 'Enter' });
    await settle();
    expect(dialog()!.getAttribute('aria-label')).toBe('Ligar Loja a Banco');
    expect(m.getView).toHaveBeenCalledTimes(1);
  });

  it('a busca: homônimos com tipo e lugar, quem está fora da visão, sem a origem nem unidades', async () => {
    await boot();
    await begin();
    await userEvent.type(field(), 'o');
    await act(async () => { await new Promise((r) => setTimeout(r, 250)); });
    const texts = within(strip()!).getAllByRole('option').map((o) => o.textContent);
    expect(texts).toEqual(['Banco Sistema', 'Fora Sistema, fora desta visão', 'Fora Sistema, em Vendas, fora desta visão']);
    fireEvent.keyDown(field(), { key: 'ArrowDown' });
    fireEvent.keyDown(field(), { key: 'ArrowDown' });
    fireEvent.keyDown(field(), { key: 'Enter' });
    await settle();
    expect(m.planLink).toHaveBeenCalledWith('b', null, 'a', 'fora2');
    expect(picks().at(-1)!.at).toBe('a'); // the origin is what the view shows
  });
});

describe('sair, e o que segura', () => {
  it('Esc no diagrama ou na tela encerra, e o foco volta', async () => {
    await boot();
    fireEvent.keyDown(screen.getByRole('heading', { name: 'Loja' }), { key: 'c' });
    screen.getByRole('heading', { name: 'Loja' }).focus();
    await settle();
    await key('Escape');
    await settle();
    expect(strip()).toBeNull();
    await begin();
    fireEvent.keyDown(field(), { key: 'Escape' });
    await settle();
    expect(strip()).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
  });

  it('trocar de visão mantém o modo, e a página nova é avisada', async () => {
    await boot();
    await begin();
    fireEvent.click(screen.getByRole('button', { name: 'ArchiMate' }));
    await settle();
    expect(m.getView.mock.calls.at(-1)![1]).toMatchObject({ notation: 'archimate' });
    const before = picks().length;
    await post({ type: 'ready' });
    expect(picks().length).toBe(before + 1);
    expect(picks().at(-1)!.from).toBe('a');
    expect(strip()).toBeTruthy();
  });

  it('outra base encerra', async () => {
    await boot();
    await begin();
    fireEvent.change(screen.getByRole('combobox', { name: 'Base' }), { target: { value: 'c' } });
    await settle();
    expect(strip()).toBeNull();
  });

  it('texto em Detalhes do cartão pergunta antes: Não fica, Sim troca o destino', async () => {
    await boot();
    await begin();
    await to('b');
    fireEvent.click(within(dialog()!).getByRole('button', { name: 'Detalhes (opcional)' }));
    await userEvent.type(within(dialog()!).getByLabelText('Descrição'), 'cobra');
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await to('a.x');
    expect(dialog()!.getAttribute('aria-label')).toBe('Ligar Loja a Banco');
    expect(within(dialog()!).getByLabelText<HTMLInputElement>('Descrição').value).toBe('cobra');
    ask.mockReturnValue(true);
    await to('a.x');
    expect(ask).toHaveBeenCalledTimes(2);
    expect(dialog()!.getAttribute('aria-label')).toBe('Ligar Loja a Site');
    expect(within(dialog()!).queryByLabelText('Descrição')).toBeNull();
  });

  it('a recusa do servidor fica no cartão, e dá para tentar de novo', async () => {
    await boot();
    await begin();
    await to('b');
    m.planEdit.mockRejectedValueOnce(new Error('Loja já usa Banco'));
    fireEvent.click(within(dialog()!).getByRole('button', { name: 'Ligar' }));
    await settle();
    expect(within(dialog()!).getByRole('alert').textContent).toBe('Loja já usa Banco');
    fireEvent.click(within(dialog()!).getByRole('button', { name: 'Ligar' }));
    await settle();
    expect(dialog()).toBeNull();
  });
});

describe('depois de ligar', () => {
  const linkTo = async (id: string) => { await begin(); await to(id); fireEvent.click(within(dialog()!).getByRole('button', { name: 'Ligar' })); await settle(); await settle(); };

  it('a visão mostra a linha: nada a dizer, e a origem segue escolhida', async () => {
    await boot();
    await linkTo('b');
    expect(screen.queryByTestId('made-note')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Loja' })).toBeTruthy();
    expect(picks().at(-1)!.from).toBeNull();
  });

  it('não mostra: diz, e leva a O que muda', async () => {
    lines = false;
    await boot();
    await linkTo('b');
    const note = screen.getByTestId('made-note');
    expect(note.textContent).toContain('A ligação foi criada, mas não aparece nesta visão.');
    fireEvent.click(within(note).getByRole('button', { name: 'Ver em O que muda' }));
    await settle();
    expect(m.planView.mock.calls.at(-1)![2]).toMatchObject({ key: 'delta' });
  });

  it('ligar de novo a que tinha excluído: diz que voltou', async () => {
    m.planEdit.mockImplementation(async () => ({ draft: { ...draftOf([]), delta: { x: 1 } }, opsHash: 'h', screenConflicts: [], restored: true }));
    await boot();
    await linkTo('b');
    expect(screen.getByTestId('made-note').textContent).toContain('A ligação que você tinha excluído voltou como estava.');
  });
});

describe('arrastando', () => {
  const at = (x: number, y: number, more = {}) => ({ clientX: x, clientY: y, pointerId: 1, isPrimary: true, pointerType: 'mouse', button: 0, buttons: 1, ...more });
  let under: Element | null;
  const points = () => [...document.querySelectorAll('.link-point')];
  const asked = () => vi.mocked(send).mock.calls.map(([, x]) => x as HostMessage).filter((x): x is Extract<HostMessage, { type: 'over'; x: number }> => x.type === 'over' && x.x !== null);
  const big = () => post({ type: 'box', id: 'a', x: 100, y: 200, w: 120, h: 60, visible: true });
  const pull = async (el: Element, over: Element | null) => {
    fireEvent.pointerDown(el, at(100, 100));
    under = over;
    fireEvent.pointerMove(document.body, at(130, 100));
    await settle();
  };
  const drop = async () => { fireEvent.pointerUp(document.body, at(130, 100, { buttons: 0 })); await settle(); };
  beforeEach(() => {
    document.elementFromPoint = () => under;
    const real = Element.prototype.getBoundingClientRect;
    vi.spyOn(HTMLIFrameElement.prototype, 'getBoundingClientRect').mockImplementation(function rect(this: Element) { return this.isConnected ? new DOMRect(0, 0, 1000, 800) : real.call(this); });
  });

  it('de um ponto a um nó: o cartão do par, sem a faixa; nada foi gravado', async () => {
    await boot(); await big();
    expect(points()).toHaveLength(4);
    await pull(points()[0], frame());
    expect(picks().at(-1)).toMatchObject({ from: 'a', not: ['u'] });
    await drop();
    await post({ type: 'over', n: asked().at(-1)!.n, id: 'b' });
    await settle();
    expect(dialog()!.getAttribute('aria-label')).toBe('Ligar Loja a Banco');
    expect(strip()).toBeNull();
    expect(m.planEdit).not.toHaveBeenCalled();
    expect(points()).toHaveLength(0);
  });

  it('clicar num ponto entra no modo de ligar; o botão puxado arrasta', async () => {
    await boot(); await big();
    await openFolder(/^Sistemas/);
    fireEvent.pointerDown(points()[1], at(1, 1)); fireEvent.pointerUp(document.body, at(1, 1)); fireEvent.click(document.body, { detail: 1 }); await settle();
    expect(strip()).toBeTruthy();
    fireEvent.click(within(strip()!).getByRole('button', { name: 'Cancelar' })); await settle();
    await pull(within(bar()!).getByRole('button', { name: 'Ligar' }), row('Banco'));
    await drop();
    expect(dialog()!.getAttribute('aria-label')).toBe('Ligar Loja a Banco');
  });

  it('sem pontos: unidade, quem sai, na apresentação, com o chat respondendo e no nó pequeno', async () => {
    await boot(); await box('a');
    expect([!!bar(), points().length]).toEqual([true, 4]);
    await post({ type: 'box', id: 'a', x: 100, y: 200, w: 60, h: 30, visible: true });
    expect([!!bar(), points().length]).toEqual([true, 0]);
    await post({ type: 'select', id: 'u' }); await post({ type: 'box', id: 'u', x: 0, y: 9, w: 300, h: 300, visible: true }); await settle();
    expect([!!bar(), points().length]).toEqual([true, 0]);
  });

  it('um texto não confirmado: pergunta ao soltar, e ficar nele não liga', async () => {
    await boot(); await big();
    await openFolder(/^Sistemas/);
    await key('F2'); await settle();
    fireEvent.change(screen.getByRole('textbox', { name: 'Nome' }), { target: { value: 'Outro' } });
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await pull(points()[0], row('Banco')); await drop();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
    expect((screen.getByRole('textbox', { name: 'Nome' }) as HTMLInputElement).value).toBe('Outro');
  });

  it('da árvore a outra linha: liga, e não seleciona nem abre', async () => {
    await boot(null);
    await openFolder(/^Sistemas/);
    await pull(row('Loja'), row('Banco'));
    expect(row('Banco').hasAttribute('data-over')).toBe(true);
    await drop();
    fireEvent.click(document.body);
    expect(dialog()!.getAttribute('aria-label')).toBe('Ligar Loja a Banco');
    expect(screen.queryByRole('heading', { name: 'Loja' })).toBeNull();
    expect(m.getView).toHaveBeenCalledTimes(1);
  });

  it('com a faixa aberta, puxar uma linha não começa outra', async () => {
    await boot();
    await openFolder(/^Sistemas/);
    await begin();
    await pull(row('Banco'), row('Loja')); await drop();
    expect(strip()!.textContent).toContain('Escolha a quem Loja se liga');
  });
});
