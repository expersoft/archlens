// A tela única: o gravado ou o gravado com mudanças em toda a tela, e uma conversa que consulta e muda.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./api', async (orig) => {
  const real = await orig<typeof import('./api')>();
  const fns = ['getBases', 'getCatalog', 'getInfo', 'getView', 'getElement', 'getDoc', 'getActions', 'getFolder', 'getCrossing', 'flip', 'find', 'ask', 'logout', 'planOpen', 'planEdit', 'planTurn', 'planNotes', 'planPreview', 'planCatalog', 'planView', 'planActions', 'planFlip', 'planFind', 'planFolder', 'planCrossing', 'planElement', 'planApplyStream', 'planRefresh'];
  return { ...real, ...Object.fromEntries(fns.map((f) => [f, vi.fn()])) };
});
vi.mock('./bridge', async (orig) => ({ ...(await orig<typeof import('./bridge')>()), send: vi.fn() }));

import * as api from './api';
import { App } from './App';
import { CHANGE } from './changeView';
import { LOCKED_SAVE } from './plan/lock';

type D = api.Draft & { n: number };
/** `n`: which changes it has; 1 creates `Frete` and renames `A`, 2 also removes `B`. */
const DRAFT = (n = 1): D => ({ 'archlens-draft': 1, base: { id: 'b' }, delta: { n }, plan: null, n });
type Entry = api.ElementEntry & api.FindHit;
const el = (id: string, name: string, change?: api.Mark): Entry => ({ score: 1, id, name, type: 'application-component', layer: 'application', kind: 'softwareSystem', ...(change ? { change } : {}) });
const views = [{ key: 'p', title: 'Panorama', spec: { key: 'p', level: 'landscape', notation: 'c4' }, saved: true }];
const saved = (id = 'b'): api.Catalog & { elements: Entry[] } => ({ id, name: `Base ${id}`, views, elements: [el('a', 'Antigo A'), el('b', 'Legado B')] });
const drafted = (d: D): ReturnType<typeof saved> => ({ ...saved(), elements: [el('a', 'Renomeado A', '~'), el('b', 'Legado B', d.n > 1 ? '−' : undefined), el('n', 'Frete', '+')] });
const card = (id: string, name: string): api.Card => ({ element: { id, name, type: 'application-component', layer: 'application' }, parent: null, children: [], outgoing: {}, incoming: {}, properties: { dono: name } });
const drawn = (names: Record<string, string>, spec: api.ViewSpec): api.ViewResult => {
  const title = String(spec.title ?? spec.k ?? 'Panorama');
  return { html: `<p>${title}: ${Object.values(names).join(', ')}</p>`, data: { nodes: Object.fromEntries(Object.entries(names).map(([id, name]) => [id, { name }])), edges: [] }, alerts: [], nodes: Object.keys(names), ms: { resolve: 1, layout: 1, render: 1 }, spec: spec.key === 'delta' ? { ...spec, notation: spec.notation ?? 'c4', focus: ['a', 'n'] } : spec, title, cached: false };
};
const refuse = (m: string) => new api.ApiError(m, 'E_VIEW_SPEC', 400);
const change = (sign: api.Mark, id: string, name: string): api.PreviewChange => ({ sign, kind: 'element', id, name, origin: 'chat', fields: [] });
const preview = (d: D): api.PlanPreviewResult => ({
  views: [], skipped: [], affected: [], summary: '', report: '# Plano', opsHash: `h${d.n}`, questions: [], screenConflicts: [],
  changes: [change('+', 'n', 'Frete'), change('~', 'a', 'Renomeado A'), ...(d.n > 1 ? [change('−', 'b', 'Legado B')] : [])],
});
const m = Object.fromEntries(Object.entries(api).map(([k, v]) => [k, v])) as unknown as { [K in keyof typeof api]: (typeof api)[K] extends (...a: infer A) => infer R ? ReturnType<typeof vi.fn<(...a: A) => R>> : never };
type Turn = { body: api.PlanRequest; say(e: Partial<Extract<api.PlanEvent, { type: 'result' }>> & { reply: api.PlanReply }): Promise<void>; signal: AbortSignal };
let turns: Turn[];
let asked: { body: api.AskRequest; say(result: api.AskResult): Promise<void>; signal: AbortSignal }[];
/** The base as the server has it: an apply changes it. */
let written: boolean;
const cans = { leitor: ['ver'], analista: ['ver', 'perguntar'], editor: ['ver', 'perguntar', 'planejar', 'aplicar'] } as Record<string, api.Capability[]>;
const bases = (can: api.Capability[], plan: api.BaseInfo['plan'] = { ok: true }) => m.getBases.mockResolvedValue([{ id: 'b', name: 'B', ok: true, can, plan }, { id: 'c', name: 'C', ok: true, can, plan }]);
const store = (d: D | null, chat: unknown[] = []) => { if (d) localStorage.setItem('archlens-gui-draft:b', JSON.stringify(d)); localStorage.setItem('archlens-gui-chat:b', JSON.stringify(chat)); };

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  Object.defineProperty(window, 'innerWidth', { value: 1600, configurable: true, writable: true });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { value: 600, configurable: true });
  turns = []; asked = []; written = false;
  bases(cans.editor);
  m.getInfo.mockResolvedValue({ ask: { enabled: true, provider: 'x', model: 'm', mode: 'tools' }, plan: { enabled: true, maxRounds: 9, timeoutMs: 9 } });
  m.getCatalog.mockImplementation(async (id) => (written ? { ...drafted(DRAFT()), elements: drafted(DRAFT()).elements.map(({ change: _, ...e }) => e) } : saved(id)));
  m.getView.mockImplementation(async (_b, spec) => {
    if (!written && (spec.k === 'so-novo' || (spec.focus as string[] | undefined)?.includes('n') || spec.key === 'delta')) throw refuse('"n" não existe na base');
    if (written && spec.k === 'some') throw refuse('"b" não existe na base');
    return drawn(written ? { a: 'Renomeado A', b: 'Legado B', n: 'Frete' } : { a: 'Antigo A', b: 'Legado B' }, spec);
  });
  m.getElement.mockImplementation(async (_b, id) => ({ card: card(id, id === 'a' ? 'Antigo A' : 'Legado B'), actions: [], docs: true }));
  m.getDoc.mockResolvedValue({ text: null });
  m.getActions.mockResolvedValue({ actions: [] });
  m.planActions.mockResolvedValue({ actions: [] });
  m.find.mockImplementation(async (_b, q) => saved().elements.filter((e): e is Entry => e.name.includes(q)));
  m.planFind.mockImplementation(async (_b, d, q) => drafted(d as D).elements.filter((e): e is Entry => e.name.includes(q)));
  m.planOpen.mockImplementation(async (_b, d) => ({ draft: d, screenConflicts: [] }));
  m.planCatalog.mockImplementation(async (_b, d) => drafted(d as D));
  m.planView.mockImplementation(async (_b, d, spec) => {
    if (spec.k === 'some' && (d as D).n > 1) throw refuse('"b" foi removido');
    // the view `x` does not draw what the draft creates
    return drawn({ a: 'Renomeado A', b: 'Legado B', ...(spec.k === 'x' ? {} : { n: 'Frete' }) }, spec);
  });
  m.planPreview.mockImplementation(async (_b, d) => preview(d as D));
  m.planElement.mockImplementation(async (_b, d, id) => ({ card: card(id, d ? drafted(d as D).elements.find((e) => e.id === id)!.name : 'Antigo A'), doc: null, docRaw: null, docs: true, removed: false }));
  m.planEdit.mockImplementation(async (_b, d) => ({ draft: DRAFT(((d as D | null)?.n ?? 0) + 1), opsHash: 'h', screenConflicts: [] }));
  m.planTurn.mockImplementation((_b, body, on, signal) => new Promise<void>((done) => {
    turns.push({ body, signal, say: (e) => act(async () => { on({ type: 'result', draft: (body.draft ?? { 'archlens-draft': 1, delta: null, plan: null }) as api.Draft, previews: [], ...e }); done(); }) });
  }));
  m.ask.mockImplementation((_b, body, on, signal) => new Promise<void>((done) => {
    asked.push({ body, signal, say: (result) => act(async () => { on({ type: 'result', result }); done(); }) });
  }));
  m.planApplyStream.mockImplementation(async (_b, _d, _h, on) => { written = true; on({ type: 'result', entry: { id: 'r', summary: 's' }, doc: null, build: null, preserved: [], behind: [], notesDraftNeeded: false }); });
});
afterEach(() => vi.restoreAllMocks());

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
async function boot() { const r = render(<App />); await screen.findByRole('heading', { name: /Por onde/ }); await settle(); return r; }
const btn = (name: string | RegExp) => screen.queryByRole<HTMLButtonElement>('button', { name });
const click = async (name: string | RegExp) => { fireEvent.click(screen.getByRole('button', { name })); await settle(); };
const picked = () => within(screen.getByRole('group', { name: 'O que mostrar' })).getAllByRole('button').find((b) => b.getAttribute('aria-pressed') === 'true')!.textContent;
const frames = () => [...document.querySelectorAll('iframe')].map((f) => f.getAttribute('srcdoc'));
const treeText = () => screen.getByRole('tree', { hidden: true }).textContent!;
const trail = () => screen.queryByRole('navigation', { name: 'Trilha' })?.textContent ?? null;
const home = () => !!screen.queryByRole('heading', { name: /Por onde/ });
const rail = (name: string | RegExp) => within(screen.getByRole('navigation', { name: 'Painel direito' })).queryByRole<HTMLButtonElement>('button', { name });
const openTab = async (name: string | RegExp) => { if (rail(name)!.getAttribute('aria-expanded') !== 'true') { fireEvent.click(rail(name)!); await settle(); } };
const openAll = async () => { const f = screen.getByRole('tree', { hidden: true }); for (const row of within(f).getAllByRole('treeitem', { hidden: true })) if (row.getAttribute('aria-expanded') === 'false') fireEvent.click(row.querySelector('.at-tog, .at-chev, button') ?? row); await settle(); };
const ask = async (text: string) => { await openTab('Conversa'); const box = screen.getByRole('textbox', { name: 'Mensagem' }); fireEvent.change(box, { target: { value: text } }); fireEvent.keyDown(box, { key: 'Enter' }); await settle(); };
const post = (data: object) => act(async () => { window.dispatchEvent(new MessageEvent('message', { data: { source: 'archlens', ...data }, source: [...document.querySelectorAll('iframe')].at(-1)!.contentWindow, origin: 'null' })); });
const view = (spec: api.ViewSpec, title = 'Resposta'): api.PlanReply => ({ kind: 'view', spec, title, answer: false });
/** Opens a view through an answer of the chat. */
const answered = async (spec: api.ViewSpec, draft?: D) => { await ask('mostre'); await turns.at(-1)!.say({ reply: view(spec, String(spec.k)), ...(draft ? { draft } : {}) }); await settle(); };

describe('a base e o rascunho', () => {
  it('abre a base com o rascunho recuperado: Com mudanças, ainda na página inicial', async () => {
    store(DRAFT());
    await boot();
    expect(m.planOpen).toHaveBeenCalledTimes(1);
    expect(picked()).toBe('Com mudanças');
    expect(home()).toBe(true);
    expect(rail('Mudanças (2)')).toBeTruthy();
  });

  it('sem rascunho, ou com um sem mudanças, não há seletor', async () => {
    store({ ...DRAFT(), delta: null });
    await boot();
    expect(screen.queryByRole('group', { name: 'O que mostrar' })).toBeNull();
    expect(m.planCatalog).not.toHaveBeenCalled();
  });

  it('a primeira mudança na página inicial abre O que muda; as seguintes a redesenham no lugar', async () => {
    await boot();
    await ask('crie Frete');
    await turns[0].say({ reply: { kind: 'text', text: 'feito' }, draft: DRAFT() });
    await settle();
    expect([picked(), trail()]).toEqual(['Com mudanças', 'O que muda']);
    expect(m.planView).toHaveBeenLastCalledWith('b', DRAFT(), CHANGE, expect.anything());
    await ask('tire o B');
    await turns[1].say({ reply: { kind: 'text', text: 'feito' }, draft: DRAFT(2) });
    await settle();
    expect(m.planView).toHaveBeenLastCalledWith('b', DRAFT(2), CHANGE, expect.anything());
    expect(trail()).toBe('O que muda');
  });

  it('só uma unidade nova e vazia não tem o que desenhar: O que muda espera o primeiro elemento', async () => {
    const withNew = (more: api.ElementEntry[]) => ({ ...saved(), elements: [...saved().elements, { id: 'u', name: 'Varejo', type: 'grouping', layer: 'other', change: '+' as const }, ...more] });
    m.planCatalog.mockResolvedValueOnce(withNew([]));
    await boot();
    await ask('crie Varejo');
    await turns[0].say({ reply: { kind: 'text', text: 'feito' }, draft: DRAFT() });
    await settle();
    expect(home()).toBe(true);
    expect(m.planView).not.toHaveBeenCalled();
    m.planCatalog.mockResolvedValueOnce(withNew([{ id: 'erp', name: 'ERP', type: 'application-component', layer: 'application', unit: 'u', change: '+' }]));
    await ask('crie ERP nela');
    await turns[1].say({ reply: { kind: 'text', text: 'feito' }, draft: DRAFT(2) });
    await settle();
    expect(trail()).toBe('O que muda');
  });

  it('uma mudança redesenha a visão aberta e diz o que ficou de fora; Ver o que muda a abre e o aviso some', async () => {
    await boot();
    await answered({ k: 'x' });
    expect(frames()[0]).toContain('Antigo A');
    await ask('crie');
    await turns.at(-1)!.say({ reply: { kind: 'text', text: 'ok' }, draft: DRAFT() });
    await settle();
    expect(frames()[0]).toContain('x: Renomeado A');
    expect(screen.getByText('1 mudança não aparece nesta visão.')).toBeTruthy();
    await click('Ver o que muda');
    expect(trail()).toBe('x › O que muda');
    expect(screen.queryByText(/não aparece nesta visão/)).toBeNull();
  });

  it('dois rascunhos seguidos: só o último desenho entra', async () => {
    store(DRAFT());
    await boot();
    await answered({ k: 'x' });
    let slow!: (v: api.ViewResult) => void;
    m.planView.mockImplementationOnce(() => new Promise((r) => { slow = r; }));
    await ask('um'); await turns.at(-1)!.say({ reply: { kind: 'text', text: 'ok' }, draft: DRAFT(2) });
    await ask('dois'); await turns.at(-1)!.say({ reply: { kind: 'text', text: 'ok' }, draft: DRAFT(3) });
    await settle();
    await act(async () => slow(drawn({ z: 'ATRASADO' }, { k: 'x' })));
    expect(frames()[0]).not.toContain('ATRASADO');
    expect(m.planView.mock.calls.at(-1)![1]).toEqual(DRAFT(3));
  });
});

describe('clareza: nunca há item do rascunho em Gravado, nem o contrário', () => {
  const NEW = /Frete|Renomeado/, OLD = /Antigo A/;
  const everywhere = () => { const c = document.body.cloneNode(true) as HTMLElement; for (const x of c.querySelectorAll('.changes, .turns')) x.remove(); return `${c.textContent} ${frames().join(' ')}`; };
  it('em cada um, árvore, busca, detalhes, página inicial e diagrama dizem uma coisa só, também durante a troca', async () => {
    store(DRAFT());
    await boot();
    await openAll();
    expect([NEW.test(treeText()), OLD.test(treeText())]).toEqual([true, false]);
    fireEvent.click(screen.getByRole('button', { name: 'Panorama da empresa' })); await settle();
    await post({ type: 'select', id: 'a' }); await settle();
    expect(screen.getByRole('heading', { name: 'Renomeado A' })).toBeTruthy();
    expect(OLD.test(everywhere())).toBe(false);
    for (const [slow, fast] of [['getView', 'getElement'], ['getElement', 'getView']] as const) {
      let go!: () => void;
      const real = m[slow].getMockImplementation()! as (...a: unknown[]) => Promise<unknown>;
      m[slow].mockImplementation(((...a: unknown[]) => new Promise((r) => { go = () => r(real(...a)); })) as never);
      void fast;
      await click('Gravado');
      const mid = everywhere();
      expect(NEW.test(mid) && OLD.test(mid)).toBe(false);
      await act(async () => go()); await settle();
      m[slow].mockImplementation(real as never);
      expect([NEW.test(everywhere()), OLD.test(everywhere()), picked()]).toEqual([false, true, 'Gravado']);
      await click('Com mudanças');
      expect([NEW.test(everywhere()), OLD.test(everywhere())]).toEqual([true, false]);
    }
    const box = screen.getByLabelText('Buscar');
    await userEvent.type(box, 'Frete{Enter}'); await settle();
    expect(screen.getByRole('heading', { name: 'Frete' })).toBeTruthy();
    await click('Gravado');
    m.planFind.mockClear();
    await userEvent.clear(box); await userEvent.type(box, 'Legado{Enter}'); await settle();
    expect(m.planFind).not.toHaveBeenCalled();
    await click('Início');
    expect(NEW.test(everywhere())).toBe(false);
  });

  it('lado a lado: os dois desenhos; árvore e detalhes seguem Com mudanças', async () => {
    store(DRAFT());
    await boot();
    fireEvent.click(screen.getByRole('button', { name: 'Panorama da empresa' })); await settle();
    await click('Lado a lado');
    expect(frames()[0]).toContain('Antigo A');
    expect(frames()[1]).toContain('Renomeado A');
    await openAll();
    expect(NEW.test(treeText())).toBe(true);
  });

  it('plano bloqueado: o motivo no centro, a árvore no gravado; Ver o gravado, e pedir Com mudanças tenta de novo', async () => {
    store(DRAFT());
    m.planCatalog.mockRejectedValue(refuse('o plano está bloqueado'));
    await boot().catch(() => {}); await settle();
    expect(screen.getByRole('alert').textContent).toContain('o plano está bloqueado');
    await openAll();
    expect(OLD.test(treeText())).toBe(true);
    expect(picked()).toBe('Gravado');
    m.planCatalog.mockImplementation(async (_b, d) => drafted(d as D));
    await click('Com mudanças');
    expect(picked()).toBe('Com mudanças');
  });

  it('a sessão que volta desbloqueia Com mudanças sozinha', async () => {
    store(DRAFT());
    m.planCatalog.mockRejectedValue(new api.ApiError('sua sessão venceu', 'E_GUI_LOGIN', 401));
    await boot().catch(() => {}); await settle();
    expect(picked()).toBe('Gravado');
    m.planCatalog.mockImplementation(async (_b, d) => drafted(d as D));
    await act(async () => { api.sessionBack(); }); await settle();
    expect(picked()).toBe('Com mudanças');
    expect(screen.queryByText(/sua sessão venceu/)).toBeNull();
  });
});

describe('a conversa', () => {
  it('a visão da resposta abre, na fonte do seletor; se a rodada mudou o rascunho, depois da troca', async () => {
    await boot();
    await answered({ k: 'x' });
    expect(m.getView).toHaveBeenLastCalledWith('b', { k: 'x' }, expect.anything());
    await answered({ k: 'y' }, DRAFT());
    expect(m.planView).toHaveBeenLastCalledWith('b', DRAFT(), { k: 'y' }, expect.anything());
    expect(trail()).toBe('x › y');
  });

  it('mudou e trouxe visão, na página inicial: abre a visão, não O que muda', async () => {
    await boot();
    await answered({ k: 'y' }, DRAFT());
    expect(trail()).toBe('y');
  });

  it('navegar não cancela a pergunta, e a visão que chega depois fica no botão; mensagem nova cancela', async () => {
    await boot();
    await ask('mostre');
    fireEvent.click(screen.getByRole('button', { name: 'Panorama da empresa' })); await settle();
    expect(turns[0].signal.aborted).toBe(false);
    await turns[0].say({ reply: view({ k: 'x' }) }); await settle();
    expect(trail()).toBe('Panorama');
    await click(/Abrir visão/);
    expect(trail()).toBe('Panorama › x');
    await ask('um'); await ask('dois');
    expect(turns.map((t) => t.signal.aborted)).toEqual([false, true, false]);
  });

  it('resposta com elemento o escolhe e abre Detalhes', async () => {
    await boot();
    await ask('quem é o A');
    await turns[0].say({ reply: { kind: 'element', id: 'a', name: 'Antigo A' } }); await settle();
    expect(screen.getByRole('tab', { name: 'Detalhes' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('heading', { name: 'Antigo A' })).toBeTruthy();
  });

  it('manda o que está na tela: a versão, a visão, os nós e o escolhido', async () => {
    store(DRAFT());
    await boot();
    fireEvent.click(screen.getByRole('button', { name: 'Panorama da empresa' })); await settle();
    await post({ type: 'select', id: 'a' });
    await ask('e isto?');
    expect(turns[0].body.screen).toEqual({ showing: 'draft', spec: views[0].spec, nodes: ['a', 'b', 'n'], selected: 'a' });
    await openTab(/Mudanças/);
    await click('O que muda');
    await ask('e agora?');
    expect(turns[1].body.screen).toMatchObject({ showing: 'draft', spec: { ...CHANGE, notation: 'c4' } });
    expect(turns[1].body.screen!.spec).not.toHaveProperty('focus');
    await click('Gravado');
    await ask('gravado?');
    expect(turns[2].body.screen!.showing).toBe('base');
  });

  it('uma visão enorme vai sem a spec, e no máximo 5.000 nós', async () => {
    const many = Object.fromEntries(Array.from({ length: 6000 }, (_, i) => [`n${i}`, 'N']));
    m.getView.mockImplementation(async (_b, spec) => drawn(many, spec));
    await boot();
    await answered({ k: 'x', include: ['i'.repeat(21_000)] });
    await ask('e isto?');
    expect(turns[1].body.screen!.spec).toBeUndefined();
    expect(turns[1].body.screen!.nodes).toHaveLength(5000);
  });

  it('a base gbrain no modo MCP só consulta, e diz por que não planeja', async () => {
    bases(cans.editor, { ok: false, reason: 'a base gbrain no modo MCP não aceita planejamento' });
    store(DRAFT());
    await boot();
    await ask('o que há?');
    expect(asked).toHaveLength(1);
    expect(screen.getByText(/não aceita planejamento/)).toBeTruthy();
    expect(rail(/Mudanças/)).toBeNull();
    await asked[0].say({ kind: 'view', spec: { k: 'x' }, title: 'x' }); await settle();
    expect(trail()).toBe('x');
  });

  it('sem modelo: não há onde escrever, e a busca acha pelo nome', async () => {
    m.getInfo.mockResolvedValue({ ask: { enabled: false, reason: 'sem chave' }, plan: { enabled: false, reason: 'sem modelo' } });
    await boot();
    await openTab('Conversa');
    expect(within(screen.getByTestId('side-right')).queryByRole('textbox')).toBeNull();
    expect(screen.getByText(/sem chave/)).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Buscar'), 'quem usa o Zebra?{Enter}'); await settle();
    expect(document.querySelector('.status')!.textContent).toContain('nada encontrado');
  });
});

describe('planejar sem quem converse', () => {
  const plan = { enabled: true, chat: false, reason: 'sem chave', maxRounds: 9, timeoutMs: 9 } as const;
  it('sem modelo: Mudanças continua, e a Conversa explica', async () => {
    m.getInfo.mockResolvedValue({ ask: { enabled: false, reason: 'sem chave' }, plan });
    store(DRAFT());
    await boot();
    expect(rail(/Mudanças/)).toBeTruthy();
    await openTab('Conversa');
    expect(within(screen.getByTestId('side-right')).queryByRole('textbox')).toBeNull();
    expect(screen.getByText(/sem chave.*feitas pela tela continuam/)).toBeTruthy();
  });

  it('modelo sem ferramentas: pergunta, mesmo com um rascunho, e diz por que não muda', async () => {
    m.getInfo.mockResolvedValue({ ask: { enabled: true, provider: 'x', model: 'm', mode: 'json' }, plan: { ...plan, reason: 'exige ferramentas' } });
    store(DRAFT());
    await boot();
    await ask('o que há?');
    expect([asked.length, turns.length]).toEqual([1, 0]);
    expect(screen.getByText(/só dá para perguntar: exige ferramentas/)).toBeTruthy();
    expect(rail(/Mudanças/)).toBeTruthy();
  });
});

describe('a busca', () => {
  const search = async (q: string) => { const box = screen.getByLabelText('Buscar'); await userEvent.clear(box); await userEvent.type(box, `${q}{Enter}`); await settle(); };
  it('um achado abre; vários aparecem na Árvore; nenhum, ou uma pergunta, vai para a Conversa', async () => {
    await boot();
    m.getActions.mockResolvedValue({ actions: [{ label: 'Contexto', spec: { k: 'x' } }] });
    await search('Legado');
    expect(trail()).toBe('x');
    m.find.mockResolvedValueOnce(saved().elements);
    localStorage.setItem('archlens-left', 'null');
    await search('o');
    const hits = screen.getByRole('list', { name: 'Resultados da busca' });
    fireEvent.click(within(hits).getAllByRole('button')[0]); await settle();
    expect(screen.queryByRole('list', { name: 'Resultados da busca' })).toBeNull();
    await search('zebra');
    expect(turns.map((t) => t.body.message)).toEqual(['zebra']);
    expect(screen.getByRole('tab', { name: 'Conversa' }).getAttribute('aria-selected')).toBe('true');
    await search('o que usa o A?');
    expect(turns[1].body.message).toBe('o que usa o A?');
  });
});

describe('selecionar e editar', () => {
  it('com a coluna fechada, o cartão solto; fixá-lo abre em Detalhes; com a Conversa aberta, a aba fica', async () => {
    await boot();
    fireEvent.click(screen.getByRole('button', { name: 'Panorama da empresa' })); await settle();
    await post({ type: 'select', id: 'a' }); await settle();
    expect(screen.getByTestId('side-right').dataset.mode).toBe('floating');
    await click('Fixar o cartão ao lado');
    expect(screen.getByTestId('side-right').dataset.mode).toBe('column');
    await click('Soltar o cartão');
    expect(screen.getByTestId('side-right').dataset.mode).toBe('floating');
    await click('Fechar o cartão');
    expect(screen.queryByTestId('side-right')).toBeNull();
    await openTab('Conversa');
    await post({ type: 'select', id: 'b' }); await settle();
    expect(screen.getByRole('tab', { name: 'Conversa' }).getAttribute('aria-selected')).toBe('true');
    expect(within(screen.getByTestId('side-right')).getByText(/Selecionado:/).textContent).toContain('Legado B');
    await click('Ver detalhes');
    expect(screen.getByRole('heading', { name: 'Legado B' })).toBeTruthy();
  });

  it('em Gravado, Editar passa antes para Com mudanças; confirmar muda o rascunho ali mesmo', async () => {
    store(DRAFT());
    await boot();
    fireEvent.click(screen.getByRole('button', { name: 'Panorama da empresa' })); await settle();
    await click('Gravado');
    await post({ type: 'select', id: 'a' }); await settle();
    expect(screen.getByText('O rascunho altera este elemento.')).toBeTruthy();
    await click('Editar propriedades');
    expect(picked()).toBe('Com mudanças');
    expect(screen.getByLabelText<HTMLInputElement>('Valor de dono').value).toBe('Renomeado A');
    fireEvent.change(screen.getByLabelText('Valor de dono'), { target: { value: 'time' } });
    await click('Confirmar');
    expect(m.planEdit).toHaveBeenCalledWith('b', DRAFT(), expect.objectContaining({ op: 'properties', id: 'a' }));
    expect(trail()).toBe('Panorama');
  });

  it('sem rascunho, a primeira edição o cria e a tela passa a Com mudanças', async () => {
    await boot();
    fireEvent.click(screen.getByRole('button', { name: 'Panorama da empresa' })); await settle();
    await post({ type: 'select', id: 'a' }); await settle();
    await click('Editar propriedades');
    fireEvent.change(screen.getByLabelText('Valor de dono'), { target: { value: 'time' } });
    await click('Confirmar');
    expect(picked()).toBe('Com mudanças');
  });

  it('trocar o seletor, de nó ou de base com texto em edição pergunta antes; de aba, não', async () => {
    store(DRAFT());
    await boot();
    fireEvent.click(screen.getByRole('button', { name: 'Panorama da empresa' })); await settle();
    await openTab('Detalhes');
    await post({ type: 'select', id: 'a' }); await settle();
    await click('Editar propriedades');
    fireEvent.change(screen.getByLabelText('Valor de dono'), { target: { value: 'meu texto' } });
    const said = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await openTab('Conversa'); await openTab('Detalhes');
    expect(said).not.toHaveBeenCalled();
    await click('Gravado');
    await post({ type: 'select', id: 'b' });
    fireEvent.change(screen.getByLabelText('Base'), { target: { value: 'c' } }); await settle();
    expect(said.mock.calls.map(([t]) => t)).toEqual(Array(3).fill('Descartar a edição não confirmada?'));
    expect([picked(), screen.getByLabelText<HTMLInputElement>('Valor de dono').value]).toEqual(['Com mudanças', 'meu texto']);
    said.mockReturnValue(true);
    await click('Gravado');
    expect([picked(), screen.queryByLabelText('Valor de dono')]).toEqual(['Gravado', null]);
  });

  it('clicar num item de Mudanças em Gravado passa para Com mudanças e abre Detalhes', async () => {
    store(DRAFT());
    await boot();
    await click('Gravado');
    await openTab(/Mudanças/);
    await click('Frete');
    expect(picked()).toBe('Com mudanças');
    expect(screen.getByRole('heading', { name: 'Frete' })).toBeTruthy();
  });
});

describe('o fim do rascunho', () => {
  const start = async (...specs: api.ViewSpec[]) => { store(DRAFT()); await boot(); for (const s of specs) await answered(s); };
  const apply = async () => { await openTab(/Mudanças/); await click('Aplicar'); await click('Confirmar e aplicar'); await click('Fechar'); };
  const discard = async () => { vi.spyOn(window, 'confirm').mockReturnValue(true); await openTab(/Mudanças/); await click('Descartar rascunho'); };
  const see = async () => { await openTab(/Mudanças/); await click('O que muda'); };

  it('aplicou: base relida, em Gravado, e O que muda vira uma visão comum', async () => {
    await start({ k: 'y' });
    await see();
    await apply();
    expect(screen.queryByRole('group', { name: 'O que mostrar' })).toBeNull();
    expect(trail()).toBe('y › O que muda');
    const spec = m.getView.mock.calls.at(-1)![1];
    expect(spec).toMatchObject({ focus: ['a', 'n'], title: 'O que muda' });
    expect(spec).not.toHaveProperty('key');
    expect(frames()[0]).toContain('Frete');
    await openAll();
    expect(treeText()).toContain('Frete');
  });

  it('aplicou e a visão aberta perdeu o assunto: a anterior que ainda abre', async () => {
    await start({ k: 'y' }, { k: 'some' });
    await apply();
    expect(trail()).toBe('y');
  });

  it('descartou: a visão que só existia no rascunho dá lugar à anterior; sem nenhuma, à página inicial', async () => {
    await start({ k: 'y' }, { k: 'so-novo' });
    await discard();
    expect(trail()).toBe('y');
    expect(frames()[0]).toContain('Antigo A');
  });

  it('descartou só com O que muda aberta: página inicial, sem erro preso', async () => {
    await start();
    await see();
    await discard();
    expect(home()).toBe(true);
    expect(document.querySelector('.status')!.textContent).toBe('');
    expect(m.getView).not.toHaveBeenCalled();
  });

  it('visão que só existe com mudanças, em Gravado, dá lugar ao aviso, e volta com o botão', async () => {
    await start({ k: 'so-novo' });
    await click('Gravado');
    expect(screen.getByText('Esta visão só existe com as mudanças do rascunho.')).toBeTruthy();
    expect(frames()).toEqual([]);
    await click('Ver com mudanças');
    expect(frames()[0]).toContain('Frete');
  });
});

describe('quem não pode, e a troca de base', () => {
  it.each(['leitor', 'analista'])('%s, com rascunho salvo no navegador: nenhum pedido a /plan, sem Mudanças, sem seletor', async (who) => {
    bases(cans[who]);
    store(DRAFT(), [{ id: 1, role: 'user', text: 'segredo do rascunho' }]);
    await boot();
    fireEvent.click(screen.getByRole('button', { name: 'Panorama da empresa' })); await settle();
    await post({ type: 'select', id: 'a' }); await settle();
    expect(btn(/Editar|Escrever/)).toBeNull();
    expect(rail(/Mudanças/)).toBeNull();
    expect(!!rail('Conversa')).toBe(who === 'analista');
    expect(screen.queryByRole('group', { name: 'O que mostrar' })).toBeNull();
    expect(document.body.textContent).not.toContain('segredo do rascunho');
    for (const [name, fn] of Object.entries(m)) if (/^plan[A-Z]/.test(name) && vi.isMockFunction(fn)) expect(fn, name).not.toHaveBeenCalled();
    expect(localStorage.getItem('archlens-gui-draft:b')).toBeTruthy();
  });

  it('trocar de base volta tudo ao começo e cancela a rodada', async () => {
    store(DRAFT());
    await boot();
    fireEvent.click(screen.getByRole('button', { name: 'Panorama da empresa' })); await settle();
    await post({ type: 'select', id: 'a' });
    await ask('espere');
    fireEvent.change(screen.getByLabelText('Base'), { target: { value: 'c' } }); await settle();
    expect(turns[0].signal.aborted).toBe(true);
    expect(home()).toBe(true);
    expect(screen.getByRole('heading', { name: /Base c/ })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'O que mostrar' })).toBeNull();
    expect(screen.queryByText(/Selecionado:/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Base'), { target: { value: 'b' } }); await settle();
    expect(picked()).toBe('Com mudanças');
  });

  it('uma edição que termina depois da troca de base diz o que aconteceu', async () => {
    await boot();
    fireEvent.click(screen.getByRole('button', { name: 'Panorama da empresa' })); await settle();
    await post({ type: 'select', id: 'a' }); await settle();
    await click('Editar propriedades');
    fireEvent.change(screen.getByLabelText('Valor de dono'), { target: { value: 'time' } });
    let fail!: (e: Error) => void;
    m.planEdit.mockImplementationOnce(() => new Promise((_, r) => { fail = r; }));
    await click('Confirmar');
    fireEvent.change(screen.getByLabelText('Base'), { target: { value: 'c' } }); await settle();
    await act(async () => fail(new Error('o servidor caiu'))); await settle();
    expect(document.querySelector('.status')!.textContent).toBe('A edição em B não foi guardada: o servidor caiu');
  });
});

describe('nada do que a pessoa faz se perde', () => {
  const panorama = async () => { fireEvent.click(screen.getByRole('button', { name: 'Panorama da empresa' })); await settle(); };
  const tab = () => screen.getAllByRole('tab').find((t) => t.getAttribute('aria-selected') === 'true')!.textContent;
  const field = () => screen.queryByLabelText<HTMLInputElement>('Valor de dono');
  const write = async (id: string, value: string) => {
    await post({ type: 'select', id }); await settle();
    await click('Editar propriedades');
    fireEvent.change(field()!, { target: { value } });
  };

  it.each([
    ['navegou', async () => { await click('Início'); await panorama(); }],
    ['escolheu outro elemento', async () => { await post({ type: 'select', id: 'a' }); await settle(); }],
  ])('o elemento da resposta não toma Detalhes de quem %s desde a pergunta: fica o botão', async (_, went) => {
    await boot(); await panorama();
    await ask('quem é o B');
    await went();
    await turns[0].say({ reply: { kind: 'element', id: 'b', name: 'Legado B' } }); await settle();
    expect(tab()).toBe('Conversa');
    await click('Ver detalhes de Legado B');
    expect(screen.getByRole('heading', { name: 'Legado B' })).toBeTruthy();
  });

  it('descartar o rascunho pergunta pelo texto não confirmado e fecha o editor, que mostrava o rascunho', async () => {
    store(DRAFT()); await boot(); await panorama();
    await write('a', 'meu texto');
    await openTab(/Mudanças/);
    const said = vi.spyOn(window, 'confirm').mockImplementation((q) => !/edição não confirmada/.test(q!));
    await click('Descartar rascunho');
    expect(said).toHaveBeenLastCalledWith('Descartar a edição não confirmada?');
    expect([picked(), field()!.value]).toEqual(['Com mudanças', 'meu texto']);
    said.mockReturnValue(true);
    await click('Descartar rascunho');
    expect(field()).toBeNull();
    expect(document.querySelector('.node-panel')!.textContent).toContain('Antigo A');
    expect(screen.queryByRole('group', { name: 'O que mostrar' })).toBeNull();
  });

  it('um arquivo no lugar do rascunho também: recusar deixa tudo como estava', async () => {
    store(DRAFT()); await boot(); await panorama();
    await write('a', 'meu texto');
    await openTab(/Mudanças/);
    const said = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const file = () => new File([JSON.stringify(DRAFT(2))], 'r.json', { type: 'application/json' });
    const input = document.querySelector<HTMLInputElement>('.changes input[type=file]')!;
    await userEvent.upload(input, file()); await settle();
    expect(said).toHaveBeenCalledTimes(1);
    expect(field()!.value).toBe('meu texto');
    said.mockReturnValue(true);
    await userEvent.upload(input, file()); await settle();
    expect(field()).toBeNull();
    expect(rail('Mudanças (3)')).toBeTruthy();
  });

  it('o chat tira o elemento em edição: o texto fica até ser cancelado, e só então a escolha some', async () => {
    store(DRAFT()); await boot(); await panorama(); await openTab('Detalhes');
    await write('n', 'meu texto');
    await ask('tire o novo');
    m.planCatalog.mockImplementation(async () => saved());
    m.planElement.mockRejectedValue(refuse('"n" não existe na base'));
    m.planView.mockImplementation(async (_b, _d, spec) => drawn({ a: 'Antigo A' }, spec));
    await turns[0].say({ reply: { kind: 'text', text: 'feito' }, draft: DRAFT(2) }); await settle();
    await openTab('Detalhes');
    expect(field()!.value).toBe('meu texto');
    await click('Cancelar');
    expect(field()).toBeNull();
    expect(screen.getByText(/Clique num elemento do diagrama/)).toBeTruthy();
  });

  it('em Gravado, o elemento com só a documentação mudada também avisa', async () => {
    store(DRAFT());
    m.planPreview.mockImplementation(async (_b, d) => ({ ...preview(d as D), changes: [{ sign: '−', kind: 'doc', id: 'a', name: 'Antigo A', origin: 'tela' }] }));
    await boot(); await panorama(); await click('Gravado');
    await post({ type: 'select', id: 'a' }); await settle();
    expect(screen.getByText('O rascunho altera este elemento.')).toBeTruthy();
  });

  it('em janela estreita, Esc fecha a coluna logo depois de abrir pela faixa', async () => {
    Object.defineProperty(window, 'innerWidth', { value: 1000, configurable: true, writable: true });
    await boot();
    await userEvent.click(rail('Conversa')!); await settle();
    expect(screen.getByTestId('side-right').dataset.mode).toBe('overlay');
    await userEvent.keyboard('{Escape}'); await settle();
    expect(screen.queryByTestId('side-right')).toBeNull();
    expect(document.activeElement).toBe(rail('Conversa'));
  });

  it('a pergunta feita na busca durante uma gravação não some calada: a tela diz por que não foi', async () => {
    await boot(); await panorama();
    await write('a', 'time');
    m.planEdit.mockImplementationOnce(() => new Promise(() => {}));
    await click('Confirmar');
    await userEvent.type(screen.getByLabelText('Buscar'), 'o que usa o A?{Enter}'); await settle();
    expect(turns).toHaveLength(0);
    expect(document.querySelector('.status')!.textContent).toBe(LOCKED_SAVE);
  });

  it('Cancelar para a resposta em andamento e devolve o foco à mensagem', async () => {
    await boot();
    await ask('mostre');
    await click('Cancelar a resposta');
    expect(turns[0].signal.aborted).toBe(true);
    expect(screen.getByText('cancelada')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Mensagem' }));
  });

  it('a conversa salva abre no fim, na primeira vez que a aba aparece', async () => {
    const scroll = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { value: scroll, configurable: true });
    try {
      store(null, [{ id: 1, role: 'user', text: 'oi' }, { id: 2, role: 'assistant', text: 'olá' }]);
      await boot(); await openTab('Detalhes');
      const ends = () => scroll.mock.contexts.filter((x) => (x as HTMLElement).closest('.turns')).length;
      expect(ends()).toBe(0);
      await openTab('Conversa');
      expect(ends()).toBe(1);
      await openTab('Detalhes'); await openTab('Conversa');
      expect(ends()).toBe(1); // where the person was reading
    } finally { Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView'); }
  });
});

describe('a base sem contato', () => {
  const SINCE = (() => { const d = new Date(); d.setHours(14, 32, 0, 0); return d.toISOString(); })();
  const LOST = 'Sem contato com a base; ela abre sozinha quando o contato voltar';
  const unreachable = (m2 = LOST) => new api.ApiError(m2, 'E_GUI_UNREACHABLE', 503, { since: SINCE });
  const list = (...all: Partial<api.BaseInfo>[]) => m.getBases.mockResolvedValue(all.map((b) => ({ id: 'b', name: 'B', ok: true, can: cans.editor, plan: { ok: true }, ...b })));
  const banner = () => screen.queryByTestId('lost-notice')?.textContent ?? null;
  const FACE = 'Sem contato com a base desde 14:32. Você vê a última leitura; aplicar volta quando o contato voltar.';
  /** An answer about the base said it: the contact is gone, and the list of the server says so too. */
  const fall = async () => { list({ lost: SINCE }, { id: 'c', name: 'C' }); await act(async () => { api.sayStale('b', SINCE); }); await settle(); };
  const tick = async (ms: number) => { await act(async () => { vi.advanceTimersByTime(ms); }); await settle(); };
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('mostra a faixa na primeira resposta depois da queda, e a tira sozinha quando o contato volta', async () => {
    await boot();
    expect(banner()).toBeNull();
    await fall();
    expect(banner()).toBe(FACE);
    expect(home()).toBe(true);
    const before = m.getBases.mock.calls.length;
    await tick(9_000);
    expect(m.getBases.mock.calls.length).toBe(before);
    await tick(1_000);
    expect(m.getBases.mock.calls.length).toBe(before + 1);
    expect(banner()).toBe(FACE);
    bases(cans.editor);
    await tick(10_000);
    expect(banner()).toBeNull();
    const after = m.getBases.mock.calls.length;
    await tick(60_000);
    expect(m.getBases.mock.calls.length).toBe(after);
  });
  it('sem faixa, a tela não pergunta nada', async () => {
    await boot();
    const before = m.getBases.mock.calls.length;
    await tick(60_000);
    expect(m.getBases.mock.calls.length).toBe(before);
  });
  it('fala do rascunho quando há um, e Aplicar espera o contato', async () => {
    store(DRAFT());
    await boot();
    await fall();
    expect(banner()).toBe(`${FACE} Seu rascunho está guardado.`);
    await openTab(/Mudanças/);
    expect(btn('Aplicar')!.disabled).toBe(true);
    expect(btn('Aplicar')!.title).toBe('Sem contato com a base desde 14:32; aplicar volta quando o contato voltar');
    await act(async () => { api.sayStale('b', null); });
    await settle();
    expect(btn('Aplicar')!.disabled).toBe(false);
  });
  it('o contato cai ao aplicar: o erro traz a hora, e o rascunho fica', async () => {
    store(DRAFT());
    await boot();
    await openTab(/Mudanças/);
    for (const how of ['antes do fluxo', 'no fluxo']) {
      m.planApplyStream.mockImplementationOnce(async (_b, _d, _h, on) => {
        if (how === 'antes do fluxo') throw unreachable('Sem contato com a base; nada foi gravado');
        on({ type: 'step', step: 'check', state: 'start' });
        on({ type: 'error', error: 'Sem contato com a base; nada foi gravado', code: 'E_GUI_UNREACHABLE', since: SINCE, written: false });
      });
      await click('Aplicar');
      await click(/Confirmar/);
      expect(screen.getByRole('dialog').textContent, how).toContain('Sem contato com a base desde 14:32; nada foi gravado. Seu rascunho está guardado.');
      await click('Cancelar');
      expect(localStorage.getItem('archlens-gui-draft:b')).toBe(JSON.stringify(DRAFT()));
    }
  });
  it('outra base aberta não mostra a faixa da primeira', async () => {
    await boot();
    await fall();
    fireEvent.change(screen.getByRole('combobox', { name: 'Base' }), { target: { value: 'c' } });
    await settle();
    expect(banner()).toBeNull();
    await act(async () => { api.sayStale('b', SINCE); });
    expect(banner()).toBeNull();
  });
  it('o servidor já não tem a cópia: a faixa fica, porque o que está na tela é antigo', async () => {
    await boot();
    await fall();
    list({ ok: false, lost: SINCE, error: LOST });
    await tick(10_000);
    expect(banner()).toBe('Sem contato com a base desde 14:32. O que está na tela é de antes disso; o resto volta quando o contato voltar.');
    bases(cans.editor);
    await tick(10_000);
    expect(banner()).toBeNull();
  });
  it('sem contato desde o começo: a mensagem no centro, sem faixa, e ela abre quando volta', async () => {
    list({ ok: false, lost: SINCE, error: LOST });
    render(<App />);
    await settle();
    expect(screen.getAllByText(LOST).length).toBeGreaterThan(0);
    expect(banner()).toBeNull();
    bases(cans.editor);
    await tick(10_000);
    expect(home()).toBe(true);
    expect(screen.queryByText(LOST)).toBeNull();
  });
  it('a cópia já não existe: o que o servidor recusou abre quando o contato volta, com o rascunho', async () => {
    store(DRAFT());
    list({ ok: true, lost: undefined });
    m.getCatalog.mockRejectedValue(unreachable());
    m.planCatalog.mockRejectedValue(unreachable());
    m.planPreview.mockRejectedValue(unreachable());
    m.planOpen.mockRejectedValue(unreachable());
    render(<App />);
    await settle();
    await act(async () => { api.sayStale('b', SINCE); }); // what the refusal of the catalog says
    await settle();
    expect(home()).toBe(false);
    expect(document.body.textContent).toContain('Sem contato com a base; seu rascunho está guardado e abre quando o contato voltar');
    m.getCatalog.mockImplementation(async (id) => saved(id));
    m.planCatalog.mockImplementation(async (_b, d) => drafted(d as D));
    m.planPreview.mockImplementation(async (_b, d) => preview(d as D));
    m.planOpen.mockImplementation(async (_b, d) => ({ draft: d, screenConflicts: [] }));
    bases(cans.editor);
    await tick(10_000);
    await settle();
    expect(home()).toBe(true);
    expect(picked()).toBe('Com mudanças');
    expect(document.body.textContent).not.toContain('abre quando o contato voltar');
  });
});
