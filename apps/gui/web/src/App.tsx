import { Fragment, useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { ask as askApi, find, flip, getActions, getBases, getCatalog, getCrossing, getFolder, getElement, getInfo, getView, logout, quotaIn, type Action, type Capability, type Me, type AskEvent, type Info, type Notation, type BaseInfo, type Card, type Catalog, type Draft, type FindHit, type PropValue, type Quota, type ScreenEdit, type ViewData, type ViewResult, type ViewSpec, type ViewSummary } from './api';
import { Diagram } from './Diagram';
import { barFocus, SummaryBar } from './SummaryBar';
import { SystemList } from './SystemList';
import { cutOf, listOf } from './summary';
import { useWholeView } from './wholeView';
import type { AlertAction } from './AlertBadge';
import { alertActions } from './alertActions';
import { Shell } from './Shell';
import { ContextMenu } from './ContextMenu';
import { History } from './History';
import { Home } from './Home';
import { Conversation } from './Conversation';
import { looksLikeQuestion, type Turn } from './question';
import { ViewsTab } from './ViewsTab';
import { ArchTree } from './ArchTree';
import { mainChart } from './mainChart';
import { Details } from './Details';
import { initialHistory, reducer, type Pair, type Step } from './history';
import { folderContents } from './tree';
import { useDiagramTheme, useTheme } from './theme';
import { send, type BridgeEvent } from './bridge';
import { typeHint } from './labels';
import { PlanView } from './plan/PlanView';
import type { PreviewNav } from './plan/PlanPreview';
import { LOCKED_SAVE, LOCKED_VIEW as LOADING_VIEW, lockText, type Lock } from './plan/lock';
import { PropsEditor } from './plan/PropsEditor';
import { DocEditor } from './plan/DocEditor';
import { DocTab } from './DocTab';
import { confirmBrowseEdit, UNSAVED, useBrowseNode } from './browseEdit';
import { TRIMMED } from './plan/draftStore';
import { allLabel, oneLabel, toggleAll, toggleOne } from './nesting';
import { useDelayed } from './useDelayed';
import { CloseIcon, EditIcon, PinIcon } from './icons';
import { useCardPinned } from './card';
import { go } from './login/go';
import { NoAccess } from './login/LoginPage';
import { IncompleteNotice } from './login/SessionNotice';
import { tell as tellTabs } from './login/tabs';

const totalMs = (v: ViewResult) => v.ms.resolve + v.ms.layout + v.ms.render;
/** `items` null: as ações ainda estão chegando (o menu já abre com "Carregando…"). */
type Menu = { id: string; at: { x: number; y: number }; title: string; items: Action[] | null };
const listNames = new Intl.ListFormat('pt-BR', { type: 'conjunction' });
const DISCARD_EDIT = 'Descartar a edição não confirmada?';
/** The properties the screen layer of the draft already sets on the node: a new edit keeps them. */
const screenProps = (d: Draft | null, id: string) =>
  ((d?.edits as Record<string, { properties?: Record<string, PropValue | null> }> | undefined)?.[id]?.properties) ?? {};

/** A pasta "Unidades de negócio": os sistemas nas molduras das unidades, nas duas notações. */
const UNITS_TITLE = 'Unidades de negócio';
const UNITS_PAIR: Pair = {
  archimate: { notation: 'archimate', viewpoint: 'application', granularity: 'container', groups: { frames: true }, title: UNITS_TITLE },
  c4: { notation: 'c4', level: 'landscape', groups: { frames: true }, title: UNITS_TITLE },
};

/** A notação em uso: a da visão ou, sem visão na tela, a que veio no lugar dela. */
const notationOf = (current?: ViewSpec | Notation) => {
  const n = typeof current === 'string' ? current : (current as { notation?: string } | undefined)?.notation;
  return n === 'archimate' || n === 'c4' ? n : undefined;
};
/** O que decide os gráficos de um nó: a visão na tela; na página inicial, só a notação da última visão. */
/** De quanto em quanto tempo a tela pergunta pelas bases que o servidor ainda carrega. */
const LOADING_POLL_MS = 1000;
const currentFor = (step?: Step, last?: Step) => step?.view.spec ?? notationOf(last?.view.spec);

export function App({ user }: { user?: Me }) {
  const [theme, setTheme] = useTheme();
  const [diagramTheme, setDiagramTheme] = useDiagramTheme(theme);
  const [hist, dispatch] = useReducer(reducer, initialHistory);
  const [bases, setBases] = useState<BaseInfo[]>([]);
  /** O servidor respondeu e a lista veio vazia: com login, a conta não tem acesso a nada. */
  const [noBase, setNoBase] = useState(false);
  const [base, setBase] = useState<string | null>(null);
  /** A base que vai abrir sozinha: o seletor a mostra enquanto ela não abre. */
  const [opening, setOpening] = useState<string | null>(null);
  const [card, setCard] = useState<Card | null>(null);
  const [docsEnabled, setDocsEnabled] = useState(false);
  /** As ações do elemento selecionado, para os gráficos do cartão; de quem são, para não valerem para outro. */
  const [charts, setCharts] = useState<{ base: string; id: string; actions: Action[] } | null>(null);
  /** Resposta do último cruzamento sem resultado. */
  const [crossNote, setCrossNote] = useState<string | null>(null);
  const [hits, setHits] = useState<FindHit[]>([]);
  const [chatRequest, setChatRequest] = useState(0);
  const [viewsRequest, setViewsRequest] = useState(0);
  /** A pasta que a aba Árvore deve mostrar; `n` só cresce, também de uma base para outra. */
  const [reveal, setReveal] = useState<{ key: string; n: number } | undefined>(undefined);
  const revealSeq = useRef(0);
  const [rightRequest, setRightRequest] = useState(0);
  const [cardPinned, setCardPinned] = useCardPinned();
  const [info, setInfo] = useState<Info | null>(null);
  const [quota, setQuota] = useState<Quota>();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [status, setStatus] = useState('Carregando…');
  const [presenting, setPresenting] = useState(false);
  const [mode, setMode] = useState<'browse' | 'plan'>('browse');
  const [planOpened, setPlanOpened] = useState(false); // PlanView stays mounted once opened, so a round in flight finishes
  const [planNav, setPlanNav] = useState<PreviewNav | null>(null);
  // What PlanView tells the App (busy: a round or a write in flight) and what the App asks of it (re-read the saved
  // draft, focus a node): the bridge an edit made in Navegar goes through.
  const [planLock, setPlanLock] = useState<Lock>(false);
  const [planReload, setPlanReload] = useState(0);
  // the node to focus carries its base: the PlanView of another base (mounted anew) never takes it
  const [planFocus, setPlanFocus] = useState<{ base: string; id: string; n: number } | undefined>(undefined);
  // the draft lives only in memory (too big to save): a reload would not adopt what Navegar saves
  const [planUnsaved, setPlanUnsaved] = useState(false);
  // a focus is for the base it was asked on: another base (or coming back, A→B→A) never re-selects it
  useEffect(() => { setPlanFocus(undefined); }, [base]);
  // Read again at the moment Navegar writes (compare-and-swap): the state of the last render could be stale.
  const planLockRef = useRef<Lock>(false);
  const planUnsavedRef = useRef(false);
  const onPlanBusy = useCallback((l: Lock) => { planLockRef.current = l; setPlanLock(l); }, []);
  const onPlanUnsaved = useCallback((u: boolean) => { planUnsavedRef.current = u; setPlanUnsaved(u); }, []);
  // Editing the node in Navegar: the editor open (for one node of one base), Navegar's write in flight, its error.
  // The editor keeps what it started from (props, raw doc): a later re-read, failed or not, never swaps or closes it.
  const [browseEdit, setBrowseEdit] = useState<{ base: string; id: string; kind: 'properties' | 'doc'; props: Record<string, PropValue>; docRaw: string } | null>(null);
  // The base Navegar's write in flight goes to (null: none).
  const [browseWriting, setBrowseWritingState] = useState<string | null>(null);
  const browseWritingRef = useRef<string | null>(null);
  const setBrowseWriting = (w: string | null) => { browseWritingRef.current = w; setBrowseWritingState(w); };
  const [browseError, setBrowseError] = useState<{ base: string; id: string; text: string } | null>(null);
  // What became of a write whose base was left meanwhile, shown on the base now on screen.
  const [browseNotice, setBrowseNotice] = useState<{ base: string; text: string; warn: boolean } | null>(null);
  const browseDirty = useRef(false);
  const closeBrowseEdit = () => { setBrowseEdit(null); setBrowseError(null); browseDirty.current = false; };
  // Navegar is writing a confirmed edit into the draft of the base on screen.
  const writingHere = () => !!browseWritingRef.current && browseWritingRef.current === stateRef.current.base;
  /**
   * Before leaving the node or the mode, hiding the right panel or presenting: a dirty editor asks first. While a
   * confirmed edit of the base on screen is being written nothing leaves it: a failure must show its error on the
   * editor that still holds the typed text.
   */
  const leaveBrowseEdit = () => {
    if (writingHere()) { setNotice(LOCKED_SAVE); return false; }
    if (browseDirty.current && !window.confirm(DISCARD_EDIT)) return false;
    closeBrowseEdit();
    return true;
  };
  // Re-reads the node in Navegar on every return from Planejar (Descartar, Limpar, Abrir change the saved draft).
  const [browseRev, setBrowseRev] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  /** A seleção veio da árvore: só ela mostra o cartão com o mapa resumido na tela. */
  const [fromTree, setFromTree] = useState(false);
  const choose = (id: string | null, tree = false) => { setSelected(id); setFromTree(tree); };
  const [menu, setMenu] = useState<Menu | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const ticket = useRef(0);
  const baseGen = useRef(0);
  const menuTicket = useRef(0);
  const askRun = useRef<{ ctl: AbortController; id: number } | null>(null);
  const turnSeq = useRef(0);
  const turnsRef = useRef<Turn[]>([]);
  turnsRef.current = turns;

  const last: Step | undefined = hist.steps[hist.cur];
  const step = hist.home ? undefined : last;
  const view = step?.view ?? null;

  const loading = hist.pending != null;
  const stateRef = useRef({ base, catalog, selected, step, last, loading });
  stateRef.current = { base, catalog, selected, step, last, loading };
  const matrixSent = useRef<Step | null>(null);

  useEffect(() => {
    const on = () => setPresenting(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);

  const [notice, setNotice] = useState<string | null>(null);

  /** Aborta a pergunta em andamento (o servidor para o agente) e marca o turno como cancelado. */
  const cancelAsk = useCallback(() => {
    const cur = askRun.current;
    if (!cur) return;
    askRun.current = null;
    cur.ctl.abort();
    setTurns((ts) => ts.map((x) => (x.id === cur.id && x.status === 'running' ? { ...x, status: 'canceled', stage: undefined } : x)));
  }, []);

  // O pedido da visão que está carregando: abortado quando ninguém mais a espera.
  const nav = useRef<AbortController | null>(null);
  useEffect(() => () => nav.current?.abort(), []);

  /** Reserva o ticket de forma síncrona, antes de qualquer espera; `label` é o que o status mostra enquanto carrega. */
  const reserve = useCallback((label?: string, asking?: boolean) => {
    nav.current?.abort();
    cancelAsk(); // qualquer navegação nova vence a pergunta em andamento
    const t = ++ticket.current;
    dispatch({ type: 'request', ticket: t, label, asking });
    setNotice(null);
    setCrossNote(null);
    return t;
  }, [cancelAsk]);
  const fail = (t: number, e: unknown) =>
    dispatch({ type: 'failed', ticket: t, error: e instanceof Error ? e.message : String(e) });

  const run = useCallback(async (t: number, b: string, spec: ViewSpec, kind: Step['kind'], label: string, matrix?: boolean, pair?: Pair) => {
    const ctl = new AbortController();
    nav.current = ctl;
    try {
      const r = await getView(b, spec, { signal: ctl.signal });
      dispatch({ type: 'loaded', ticket: t, step: { kind, label, view: r, ms: totalMs(r), matrix, pair } });
    } catch (e) {
      dispatch({ type: 'failed', ticket: t, error: e instanceof Error ? e.message : String(e) });
    }
  }, []);

  // Com login, uma base ainda desconhecida não oferece nada; sem login, tudo.
  const may = (c: Capability) => bases.find((x) => x.id === (base ?? opening))?.can?.includes(c) ?? !user;
  const planEnabled = info?.plan?.enabled === true && may('planejar');
  const planning = planEnabled && mode === 'plan';
  const mayAsk = may('perguntar');
  const askEnabled = info?.ask.enabled === true && mayAsk;

  // O resumo de uma visão grande. `listing`: a visão cuja lista de sistemas está aberta. `kept`: a completa que chegou
  // enquanto a pessoa escolhia unidades ou usava a lista, que ficam (com o foco e a seleção) até ela as fechar.
  // `arrived`: a que tomou o lugar do resumo de vez, para ser anunciada.
  const [listing, setListing] = useState<ViewResult | null>(null);
  const [kept, setKept] = useState<{ view: ViewResult; summary: ViewSummary } | null>(null);
  const [arrived, setArrived] = useState<ViewResult | null>(null);
  const pane = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLElement>(null);
  // O foco vai para o título do diagrama depois do próximo desenho da tela (o de agora pode ter outro título).
  const toTitle = useRef(false);
  useEffect(() => {
    if (!toTitle.current) return;
    toTitle.current = false;
    title.current?.focus();
  });
  // Quem abre uma visão pela página inicial, que sai da tela, continua o teclado no título do diagrama.
  const hadView = useRef(false);
  useEffect(() => {
    if (view && !hadView.current && document.activeElement === document.body) title.current?.focus();
    hadView.current = !!view;
  }, [view]);
  const listOpener = useRef<HTMLElement | null>(null);
  const openList = (v: ViewResult, from: HTMLElement | null) => { listOpener.current = from; setListing(v); };
  const closeList = () => {
    setListing(null);
    if (listOpener.current?.isConnected) listOpener.current.focus(); else toTitle.current = true;
  };
  // Uma pergunta não tira a pessoa da visão: o desenho continua enquanto o assistente pensa.
  const leaving = loading && !hist.asking;
  const whole = useWholeView({
    base, view, paused: leaving || planning,
    onWhole: (from, got) => {
      const at = document.activeElement;
      const focus = barFocus(pane.current, at);
      const inList = listing === from || (!!at && !!pane.current?.contains(at) && !!at.closest('.system-list'));
      if (got.summary || !from.summary) {
        if (listing === from) setListing(got);
      } else if (focus !== 'draw' && (inList || focus === 'pick')) {
        if (inList) setListing(got);
        setKept({ view: got, summary: from.summary });
      } else {
        setArrived(got);
        if (focus === 'draw') toTitle.current = true; // o botão some com a barra
      }
      dispatch({ type: 'replace', from, view: got, ms: totalMs(got) });
    },
  });
  // Quem sai dessa visão (ou vai para o Planejar) e volta a encontra como qualquer outra: sem a barra e sem novo anúncio.
  useEffect(() => { setKept((k) => (!planning && k?.view === view ? k : null)); setArrived((v) => (!planning && v === view ? v : null)); }, [view, planning]);
  const closeKept = () => { setKept(null); setListing(null); toTitle.current = true; };
  const summary = view?.summary ?? (kept && kept.view === view ? kept.summary : null);
  const listOpen = !!view && !!summary && (view.html === null || listing === view);
  const openCut = (ids: string[], of: ViewSummary, title: string) => {
    const b = stateRef.current.base;
    const cut = cutOf(title, of.units.filter((u) => ids.includes(u.id)));
    if (!b || !cut) return;
    setFromTree(false);
    const label = String(cut.title ?? title);
    void run(reserve(label), b, cut, 'Visão', label);
  };

  // uma vez por carga do iframe: ao trocar o passo mostrado, o próximo `ready` reenvia a matriz
  useEffect(() => { matrixSent.current = null; }, [step]);

  const loadBase = useCallback(async (id: string, isDead: () => boolean = () => false) => {
    try {
      const cat = await getCatalog(id);
      if (isDead()) return;
      setBase(id);
      setCatalog(cat);
    } catch (e) {
      if (!isDead()) setStatus(e instanceof Error ? e.message : String(e));
    }
  }, []);

  // O último passo de quando um plano foi aplicado: enquanto não for redesenhado, voltar a ele pede a visão de novo.
  const stale = useRef(new WeakSet<ViewResult>());
  /** O plano mudou a base na tela: o catálogo é lido de novo, e a visão aberta, redesenhada no lugar. */
  const refreshBase = async (b: string) => {
    if (b !== stateRef.current.base) return; // o plano terminou de ser aplicado depois da troca de base
    const gen = baseGen.current;
    const left = () => gen !== baseGen.current;
    setCrossNote(null);
    const shown = stateRef.current.last?.view;
    if (shown) stale.current.add(shown);
    let what = 'A lista de elementos e visões';
    try {
      const cat = await getCatalog(b);
      if (left()) return;
      setCatalog(cat);
      const from = stateRef.current.step?.view;
      if (!from) return;
      what = 'A visão aberta';
      const got = await getView(b, from.spec);
      if (!left()) dispatch({ type: 'replace', from, view: got, ms: totalMs(got) });
    } catch (e) {
      if (!left()) setNotice(`${what} não foi atualizada: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  useEffect(() => {
    let dead = false;
    getInfo().then((i) => { if (!dead) { setInfo(i); if (i.quota) setQuota(i.quota); } }).catch(() => { /* sem /api/info: busca em texto desligada */ });
    return () => { dead = true; };
  }, []);

  useEffect(() => {
    let dead = false;
    const gen = ++baseGen.current;
    const stale = () => dead || gen !== baseGen.current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Abre sempre a mesma base, a primeira que não falhou: se ela ainda carrega, espera, em vez de pular para outra. Só
    // quem escolhe outra no seletor (`stale`) encerra a espera; a lista segue atualizada enquanto alguma carregar.
    let waiting = true;
    const look = async (again: boolean) => {
      let more = again; // uma falha só encerra a busca se for a primeira
      try {
        const all = await getBases();
        if (dead) return;
        setBases(all);
        setNoBase(all.length === 0);
        more = all.some((x) => x.loading);
        const bs = all.find((x) => x.ok || x.loading);
        if (waiting && !stale()) {
          setOpening(bs?.id ?? null);
          setStatus(!bs ? 'Nenhuma base disponível' : bs.loading ? 'Carregando a base…' : 'Carregando…');
          if (bs?.ok) { waiting = false; void loadBase(bs.id, stale); }
        }
      } catch (e) {
        if (waiting && !stale()) setStatus(e instanceof Error ? e.message : String(e));
      }
      if (more && !dead) timer = setTimeout(() => { void look(true); }, LOADING_POLL_MS);
    };
    void look(false);
    return () => { dead = true; clearTimeout(timer); };
  }, [loadBase]);

  const onBase = (id: string) => {
    if (id === stateRef.current.base) return;
    // a confirmed edit being written goes on: it lands in its base's draft and the new base says what became of it
    if (!writingHere() && !leaveBrowseEdit()) return;
    setBrowseNotice(null);
    menuTicket.current++;
    setMenu(null);
    cancelAsk();
    setTurns([]);
    nav.current?.abort();
    ticket.current++; // invalida qualquer pedido em voo da base anterior
    dispatch({ type: 'reset' });
    choose(null);
    setCard(null);
    setCrossNote(null);
    setReveal(undefined); // a árvore da outra base não abre a pasta pedida nesta
    setDocsEnabled(false);
    setHits([]);
    setNotice(null);
    setCatalog(null);
    setBase(id);
    setStatus('Carregando…');
    const gen = ++baseGen.current;
    void loadBase(id, () => gen !== baseGen.current);
  };

  // cartão da base para o elemento selecionado
  useEffect(() => {
    if (!base || !selected) { setCard(null); return; }
    let dead = false;
    setCard(null);
    getElement(base, selected).then((d) => { if (!dead) { setCard(d.card); setDocsEnabled(!!d.docs); } }).catch(() => { /* sem cartão: a seleção continua */ });
    return () => { dead = true; };
  }, [base, selected]);

  // os gráficos do elemento selecionado, na notação da visão mostrada; ao trocar só a visão, os de antes ficam até os
  // novos chegarem (o cartão não pisca)
  const shownSpec = currentFor(step, last);
  useEffect(() => {
    if (!base || !selected) { setCharts(null); return; }
    let dead = false;
    getActions(base, selected, shownSpec)
      .then((d) => { if (!dead) setCharts({ base, id: selected, actions: d.actions }); })
      .catch(() => { if (!dead) setCharts(null); }); // sem gráficos: o resto do cartão continua
    return () => { dead = true; };
  }, [base, selected, shownSpec]);

  // foco indo para o iframe (clique, rolagem) fecha o menu
  useEffect(() => {
    const on = () => { menuTicket.current++; setMenu(null); };
    window.addEventListener('blur', on);
    return () => window.removeEventListener('blur', on);
  }, []);

  const elementOf = (id: string) => stateRef.current.catalog?.elements.find((e) => e.id === id);
  const nameOf = (id: string) => elementOf(id)?.name ?? id;
  /** O servidor não ofereceu nenhum gráfico do elemento: por quê. */
  const noChart = (id: string) => {
    const e = elementOf(id);
    if (e?.type !== 'grouping') return `sem visão para ${nameOf(id)}`;
    return e.status === 'retired' ? 'Unidade aposentada: não há gráfico.' : 'Esta unidade ainda não tem elementos.';
  };

  const openAction = (a: Action, id: string, kind: Step['kind']) => {
    const b = stateRef.current.base;
    if (!b || !a.spec) return;
    const label = `${a.label}: ${nameOf(id)}`;
    void run(reserve(label), b, a.spec, kind, label, a.matrix);
  };
  /** O gráfico principal pronto para abrir; "ação: nome" é também o título da visão. */
  const mainOf = (actions: Action[], id: string) => {
    const main = mainChart(actions);
    if (!main?.action.spec) return null;
    const label = `${main.name}: ${nameOf(id)}`;
    return { ...main.action, label, spec: { ...main.action.spec, title: label } };
  };
  /** Um gráfico do cartão: as mesmas ações do menu do nó, menos o título do principal. */
  const openChart = (a: Action, id: string, actions: Action[]) => {
    const b = stateRef.current.base;
    const main = a.main ? mainOf(actions, id) : null;
    if (b && main) void run(reserve(main.label), b, main.spec, 'Menu', main.label, main.matrix);
    else openAction(a, id, 'Menu');
  };

  const inView = (id: string) => !!(stateRef.current.step?.view.data as ViewData | null)?.nodes?.[id];
  // Os selects mandados à página cuja resposta ainda não chegou: ela responde a cada um com o mesmo select (ou null, se
  // não desenha o nó). Essa resposta não é a pessoa escolhendo, nem quando chega depois de outra escolha.
  const echoes = useRef<(string | null)[]>([]);
  const tell = (id: string | null, focus?: true) => {
    if (!frame.current) return;
    echoes.current.push(id);
    send(frame.current, { type: 'select', id, ...(focus ? { focus } : {}) });
  };
  const selectInView = (id: string) => { if (!leaveBrowseEdit()) return; choose(id); tell(id); };
  /** O × do cartão: limpa a seleção (um editor sujo pergunta antes) e tira o destaque no diagrama. */
  const clearSelection = () => {
    if (!leaveBrowseEdit()) return;
    choose(null);
    setBrowseNotice(null);
    tell(null);
    // the × goes away with the card: the keyboard stays on the diagram (or on the title of the list), not on the page
    if (frame.current) frame.current.focus(); else toTitle.current = true;
  };
  const expandTicket = useRef(0);

  /** Escolha na busca ou numa relação do cartão: seleciona se está na visão; senão abre a primeira ação de contexto. */
  const pickElement = (id: string) => {
    const b = stateRef.current.base;
    if (!b) return;
    if (id !== stateRef.current.selected && !leaveBrowseEdit()) return;
    setHits([]);
    const cur = stateRef.current.step?.view;
    if (cur?.summary && inView(id)) { openCut([id], cur.summary, cur.title); return; } // uma caixa do mapa
    choose(id);
    if (inView(id)) { tell(id, true); return; }
    const t = reserve(nameOf(id));
    const shown = currentFor(stateRef.current.step, stateRef.current.last);
    getActions(b, id, shown).then((d) => {
      if (t !== ticket.current) return;
      const withSpec = d.actions.filter((a) => a.spec);
      // Só com a notação em uso 'archimate' a escolha fica em ArchiMate; nas demais abre o Contexto.
      const keep = notationOf(shown) === 'archimate'
        ? withSpec.find((x) => x.label === 'Ver em ArchiMate (camadas)') ?? withSpec.find((x) => (x.spec as { notation?: string }).notation === 'archimate' && !x.matrix)
        : undefined;
      const a = keep ?? withSpec.find((x) => /^(Contexto|Containers do sistema|Componentes do container)/.test(x.label)) ?? withSpec[0];
      if (!a) { dispatch({ type: 'failed', ticket: t, error: noChart(id) }); return; }
      return run(t, b, a.spec!, 'Busca', `${nameOf(id)}: ${a.label}`, a.matrix);
    }).catch((err) => { if (t === ticket.current) fail(t, err); });
  };

  /** Um clique na árvore: mostra o cartão sem trocar o diagrama. False: a pessoa quis ficar no editor aberto. */
  const selectOnly = (id: string) => {
    const { base: b, selected: prev, step: cur } = stateRef.current;
    if (!b || (id !== prev && !leaveBrowseEdit())) return false;
    // no mapa as caixas são unidades que o clique abre: não há destaque a mudar
    if (!cur?.view.summary) {
      if (inView(id)) tell(id);
      else if (prev !== null && prev !== id && inView(prev)) tell(null);
    }
    choose(id, true);
    setRightRequest((n) => n + 1); // também o cartão que o atalho escondeu
    return true;
  };
  /** Dois cliques ou Enter na árvore: seleciona e abre o gráfico principal. */
  const openMain = (id: string, kind: Step['kind'] = 'Árvore') => {
    const b = stateRef.current.base;
    if (!b || !selectOnly(id)) return;
    const t = reserve(nameOf(id));
    getActions(b, id, currentFor(stateRef.current.step, stateRef.current.last)).then((d) => {
      if (t !== ticket.current) return;
      const main = mainOf(d.actions, id);
      if (!main) { dispatch({ type: 'failed', ticket: t, error: noChart(id) }); return; }
      return run(t, b, main.spec, kind, main.label, main.matrix);
    }).catch((err) => { if (t === ticket.current) fail(t, err); });
  };
  /** Dois cliques ou Enter numa pasta da árvore: o diagrama do que há nela, na notação em uso quando ela serve. */
  const openFolderView = (key: string, unit: string | null) => {
    const { base: b, catalog: cat, selected: prev, step: cur, last: before } = stateRef.current;
    const folder = cat && key !== 'units' ? folderContents(cat, key, unit) : null;
    if (!b || !cat || (!folder && key !== 'units') || !leaveBrowseEdit()) return;
    if (prev !== null && !cur?.view.summary && inView(prev)) tell(null);
    choose(null);
    setCrossNote(null);
    const notation = notationOf(currentFor(cur, before));
    if (!folder) {
      const spec = UNITS_PAIR[notation ?? 'c4'] as ViewSpec;
      void run(reserve(UNITS_TITLE), b, spec, 'Árvore', UNITS_TITLE, false, UNITS_PAIR);
      return;
    }
    const t = reserve(folder.title);
    getFolder(b, { ...folder, notation }).then(({ archimate, c4, open }) => {
      if (t !== ticket.current) return;
      const spec = open === 'c4' ? c4 : archimate;
      if (spec) return run(t, b, spec, 'Árvore', folder.title, false, { archimate, c4, noC4: 'Nenhum sistema nem pessoa nesta pasta: não há o que mostrar em C4' });
      dispatch({ type: 'settle', ticket: t });
      setCrossNote('Todos os elementos desta pasta estão aposentados: não há diagrama');
    }).catch((err) => { if (t === ticket.current) fail(t, err); });
  };
  /**
   * O que cruza entre as unidades marcadas; sem nada a mostrar, a visão fica e a árvore diz. A seleção de antes sai já no
   * clique: o cartão dela cobriria o resultado.
   */
  const openCrossing = (units: string[]) => {
    const { base: b, selected: prev, step: cur } = stateRef.current;
    if (!b || !leaveBrowseEdit()) return;
    if (prev !== null && !cur?.view.summary && inView(prev)) tell(null);
    choose(null);
    const t = reserve('O que cruza');
    getCrossing(b, units).then(({ title, archimate, c4 }) => {
      if (t !== ticket.current) return;
      if (archimate) return run(t, b, archimate, 'Árvore', title, false, { archimate, c4 });
      dispatch({ type: 'settle', ticket: t });
      setCrossNote(`Nada cruza entre ${listNames.format(units.map(nameOf))}`);
    }).catch((err) => { if (t === ticket.current) fail(t, err); });
  };

  /** Pergunta ao agente; `chosen` é a opção escolhida num esclarecimento. */
  const askQuestion = (question: string, chosen?: string) => {
    const { base: b, step: cur, selected: sel } = stateRef.current;
    if (!b) return;
    const keep = info?.ask.enabled ? info.ask.maxHistory ?? 4 : 4;
    const history = (keep > 0 ? turnsRef.current.filter((x) => x.status === 'done').slice(-keep) : []).map((x) => ({ question: x.question, title: x.view?.title }));
    // as caixas do mapa são unidades da base, menos "Sem unidade"
    const nodes = Object.keys((cur?.view.data as ViewData | null)?.nodes ?? {}).filter((id) => !cur?.view.summary || cur.view.summary.units.some((u) => u.id === id && u.spec));
    const context = cur || sel ? { ...(cur ? { spec: cur.view.spec } : {}), ...(nodes.length ? { nodes } : {}), ...(sel ? { selected: sel } : {}) } : undefined;
    const t = reserve(question, true); // cancela a anterior e reserva o ticket
    const id = ++turnSeq.current;
    const ctl = new AbortController();
    const startedAt = Date.now();
    askRun.current = { ctl, id };
    setTurns((ts) => [...ts, { id, question, status: 'running' }]);
    const patch = (p: Partial<Turn>) => setTurns((ts) => ts.map((x) => (x.id === id ? { ...x, ...p } : x)));
    const release = () => { if (askRun.current?.id === id) askRun.current = null; };
    let finished = false;
    const onAskEvent = (e: AskEvent) => {
      if (ctl.signal.aborted) return;
      if (e.type === 'stage') patch({ stage: e.stage });
      else if (e.type === 'done') { patch({ call: { startedAt, endedAt: Date.now(), usage: e.metrics.usage } }); if (e.quota) setQuota(e.quota); }
      else if (e.type === 'error') {
        finished = true; release();
        patch({ status: 'error', stage: undefined, error: e.error });
        dispatch({ type: 'failed', ticket: t, error: e.error });
      } else if (e.type === 'result') {
        finished = true; release();
        const { result } = e;
        patch({ status: 'done', stage: undefined, result, answer: e.answer, markdown: e.markdown, warning: result.warning, view: e.view });
        if (result.kind === 'view' && e.view) {
          dispatch({ type: 'loaded', ticket: t, step: { kind: 'Pergunta', label: question, view: e.view, ms: totalMs(e.view) } });
          if (t === ticket.current && result.warning) setNotice(result.warning);
          return;
        }
        dispatch({ type: 'settle', ticket: t });
        if (result.warning && t === ticket.current) setNotice(result.warning);
        if (result.kind === 'element') { pickElement(result.id); setRightRequest((n) => n + 1); }
      }
    };
    askApi(b, { question, ...(context ? { context } : {}), ...(chosen ? { chosen } : {}), history }, onAskEvent, ctl.signal)
      .then(() => {
        if (finished || ctl.signal.aborted) return;
        release();
        const msg = 'a busca terminou sem resposta';
        patch({ status: 'error', stage: undefined, error: msg });
        dispatch({ type: 'failed', ticket: t, error: msg });
      })
      .catch((err) => {
        release();
        if (ctl.signal.aborted) return;
        const left = quotaIn(err);
        if (left) setQuota(left);
        const msg = err instanceof Error ? err.message : String(err);
        patch({ status: 'error', stage: undefined, error: msg });
        dispatch({ type: 'failed', ticket: t, error: msg });
      });
    setChatRequest((n) => n + 1);
  };

  const openTurn = (turn: Turn) => {
    const v = turn.view;
    if (!v) return;
    const t = reserve(turn.question);
    dispatch({ type: 'loaded', ticket: t, step: { kind: 'Pergunta', label: turn.question, view: v, ms: totalMs(v) } });
  };

  // avança o ticket: o que ainda resolve para onde ir (as ações de um clique duplo, a troca de notação) não tira a pessoa do passo
  const goStep = (index: number) => {
    const b = stateRef.current.base;
    const to = hist.steps[index];
    if (b && to && stale.current.has(to.view)) { void reopen(b, index, to); return; }
    ticket.current++;
    nav.current?.abort();
    cancelAsk();
    setCrossNote(null);
    dispatch({ type: 'go', index });
  };
  /** Um passo desenhado antes de um plano: só aparece com a visão nova, no mesmo lugar do histórico. */
  const reopen = async (b: string, at: number, to: Step) => {
    const t = reserve(to.view.title);
    const ctl = new AbortController();
    nav.current = ctl;
    try {
      const view = await getView(b, to.view.spec, { signal: ctl.signal });
      dispatch({ type: 'loaded', ticket: t, step: { ...to, view, ms: totalMs(view) }, at });
    } catch (e) { fail(t, e); }
  };
  /** A página inicial: cancela o que estiver em andamento e limpa a seleção; os passos do histórico ficam. */
  const goHome = () => {
    if (!leaveBrowseEdit()) return;
    menuTicket.current++;
    setMenu(null);
    ticket.current++;
    nav.current?.abort();
    cancelAsk();
    setNotice(null);
    choose(null);
    dispatch({ type: 'home' });
  };
  const openFolder = (key: string) => setReveal({ key, n: ++revealSeq.current });
  /** Desiste da espera: invalida o ticket (a resposta tardia não entra) e fica a visão atual. */
  const cancelLoad = () => {
    const t = ticket.current++; // a espera, se há uma, é a do último ticket
    nav.current?.abort();
    cancelAsk();
    dispatch({ type: 'cancel', ticket: t });
  };

  const onSearch = (q: string) => {
    const b = stateRef.current.base;
    if (!b) return;
    setNotice(null);
    const asking = askEnabled;
    if (asking && looksLikeQuestion(q)) { askQuestion(q); return; }
    // o que a pessoa fez depois (ir ao Início, abrir uma visão, trocar de base) vence a busca
    const t0 = ticket.current;
    find(b, q).then((r) => {
      if (t0 !== ticket.current) return;
      if (r.length === 0 && asking) { askQuestion(q); return; }
      if (r.length === 0) { setHits([]); setNotice(`nada encontrado para "${q}"`); }
      else if (r.length === 1) pickElement(r[0].id);
      else { setNotice(null); setHits(r); setChatRequest((n) => n + 1); }
    }).catch((err) => { if (t0 === ticket.current) setNotice(err instanceof Error ? err.message : String(err)); });
  };

  const onEvent = (e: BridgeEvent) => {
    const { base: b, step: cur } = stateRef.current;
    if (e.type === 'theme') setDiagramTheme(e.theme); // T dentro do diagrama: só o diagrama muda
    else if (stateRef.current.loading && (e.type === 'context' || e.type === 'expand')) return; // a visão está carregando
    else if (cur?.view.summary && e.type !== 'ready') {
      // as caixas do mapa são unidades, não elementos: o clique abre, e não há cartão (o da árvore sai) nem menu
      if (e.type !== 'select' || e.id === null || stateRef.current.loading) return;
      setFromTree(false);
      if (cur.view.summary.units.some((u) => u.id === e.id && !u.spec)) openList(cur.view, null);
      else openCut([e.id], cur.view.summary, cur.view.title);
    }
    else if (e.type === 'select') {
      menuTicket.current++;
      setMenu(null);
      const prev = stateRef.current.selected;
      // null responde ao select mais antigo, tenha ele id ou não: a página (às vezes ainda a da visão anterior) não desenha o nó
      const echo = e.id === null ? 0 : echoes.current.indexOf(e.id);
      if (echo >= 0 && echoes.current.length > 0) { echoes.current.splice(0, echo + 1); return; }
      if (e.id === prev) return;
      const drawn = prev !== null && inView(prev);
      // Puts the previous selection back on the page; a node the view does not draw only clears the highlight.
      const restore = () => tell(drawn ? prev : null);
      // durante a espera o clique no diagrama não muda nada: a seleção anterior volta a ser destacada
      if (stateRef.current.loading) { if (e.id !== null || drawn) restore(); return; }
      // the diagram already highlighted the other node: kept on the edited one, it goes back
      if (!leaveBrowseEdit()) { if (e.id !== null || drawn) restore(); return; }
      choose(e.id);
    } else if (e.type === 'ready') {
      echoes.current = []; // a página é outra: a de antes não responde mais
      const sel = stateRef.current.selected;
      if (sel && !cur?.view.summary && (cur?.view.data as ViewData | null)?.nodes?.[sel]) tell(sel);
      if (cur?.matrix && matrixSent.current !== cur) {
        matrixSent.current = cur;
        send(frame.current, { type: 'act', act: 'matrix' });
      }
    } else if (e.type === 'context' && b) {
      const mt = ++menuTicket.current;
      setNotice(null);
      const rect = frame.current?.getBoundingClientRect();
      const at = { x: (rect?.left ?? 0) + e.x, y: (rect?.top ?? 0) + e.y };
      setMenu({ id: e.id, at, title: nameOf(e.id), items: null });
      getActions(b, e.id, stateRef.current.step?.view.spec).then((d) => {
        if (mt === menuTicket.current) setMenu({ id: e.id, at, title: nameOf(e.id), items: d.actions });
      }).catch((err) => {
        if (mt !== menuTicket.current) return;
        setMenu(null);
        setNotice(err instanceof Error ? err.message : String(err));
      });
    } else if (e.type === 'expand' && b) {
      menuTicket.current++;
      setMenu(null);
      // Só reserva ticket se houver ação primária: numa folha o duplo clique não derruba a carga em andamento.
      const xt = ++expandTicket.current;
      const live = () => xt === expandTicket.current && b === stateRef.current.base;
      const t0 = ticket.current;
      getActions(b, e.id, stateRef.current.step?.view.spec).then((d) => {
        if (!live() || ticket.current !== t0) return; // superado por outro duplo clique ou por outra navegação
        const p = d.actions.find((a) => a.primary && a.spec);
        if (!p) return;
        const label = `${p.label}: ${nameOf(e.id)}`;
        void run(reserve(label), b, p.spec!, 'Clique duplo', label, p.matrix);
      }).catch((err) => { if (live() && ticket.current === t0) setNotice(err instanceof Error ? err.message : String(err)); });
    }
  };

  const notation = (view?.spec as { notation?: string } | undefined)?.notation === 'c4' ? 'c4' : 'archimate';
  const onNotation = (n: 'archimate' | 'c4') => {
    if (!base || !view || n === notation) return;
    const label = n === 'c4' ? 'Ver em C4' : 'Ver em ArchiMate';
    const pair = step?.pair;
    if (pair) {
      const spec = pair[n];
      if (spec) void run(reserve(label), base, spec, 'Notação', label, false, pair);
      return;
    }
    const t = reserve(label);
    flip(base, view.spec)
      .then((r) => { if (t === ticket.current) return run(t, base, r.spec, 'Notação', label); })
      .catch((err) => { if (t === ticket.current) fail(t, err); });
  };

  const noPair = !!step?.pair && !step.pair[notation === 'c4' ? 'archimate' : 'c4'];

  // agrupar é a mesma visão: o par das notações continua, com o agrupamento escolhido
  const runNested = (spec: ViewSpec, label: string) => {
    if (base) void run(reserve(label), base, spec, 'Visão', label, false, step?.pair && { ...step.pair, archimate: spec });
  };
  const nest = view?.summary ? null : view?.nest ?? null; // o mapa não tem o que agrupar
  const onNestAll = () => {
    if (!base || !view || !nest) return;
    runNested(toggleAll(view.spec, nest), allLabel(nest));
  };
  const onNestOne = (id: string) => {
    if (!base || !view || !nest) return;
    runNested(toggleOne(view.spec, nest, id), `${oneLabel(nest, id)}: ${nameOf(id)}`);
  };

  const viewData = (view?.data ?? null) as ViewData | null;
  // uma unidade da visão: a caixa do mapa resumido ou a moldura
  const asUnit = !!selected && !!((view?.summary && viewData?.nodes?.[selected]) || viewData?.frames?.[selected]);
  const layersHere = [...new Set(Object.values(viewData?.nodes ?? {}).map((n) => n.layer).filter((l): l is string => !!l))];
  const alertActs: AlertAction[] = base && view ? alertActions({
    spec: view.spec, nest, selected: view.summary ? null : selected, selectedName: selected ? nameOf(selected) : '', layers: view.summary ? [] : layersHere, notation,
    pair: step?.pair, layerOf: (id) => elementOf(id)?.layer,
    nestAll: onNestAll, runSpec: (sp, label, pair) => void run(reserve(label), base, sp, 'Visão', label, false, pair),
  }) : [];
  const brandName = info?.brand?.name;
  useEffect(() => { document.title = brandName ? `${brandName} · archlens` : 'archlens'; }, [brandName]);

  // Editing the node in Navegar (Planejar on): the node as the saved draft leaves it, read again when Planejar gets
  // free, re-reads the draft or the GUI comes back from Planejar; the edit goes into the draft and the GUI moves to
  // Planejar.
  const bn = useBrowseNode(base, selected, planEnabled && !planning, `${String(planLock)}|${planReload}|${planUnsaved}|${browseRev}`);
  const saveBrowse = async (edit: (d: Draft | null) => ScreenEdit) => {
    const b = base, id = selected;
    if (!b || !id || browseWritingRef.current) return;
    setBrowseWriting(b);
    setBrowseError(null);
    setBrowseNotice(null);
    // Planejar's lock is the one of the base on screen: once the base changed, the original's PlanView is gone (its
    // draft has no other writer) and the edit still goes into that base's draft.
    const r = await confirmBrowseEdit(b, edit, {
      blocked: () => (stateRef.current.base !== b ? null
        : planLockRef.current ? lockText(planLockRef.current) : planUnsavedRef.current ? UNSAVED : null),
    });
    setBrowseWriting(null);
    setNotice((n) => (n === LOCKED_SAVE ? null : n)); // the hint of a blocked click goes with the write
    const now = stateRef.current.base;
    if (now !== b) {
      setBrowseEdit((e) => (e?.base === b ? null : e));
      if (browseEdit?.base === b) browseDirty.current = false;
      const name = bases.find((x) => x.id === b)?.name ?? b;
      const trimmed = r.ok && !!r.trimmed;
      if (now) setBrowseNotice({ base: now, warn: !r.ok || trimmed, text: r.ok ? `A edição foi guardada no rascunho de ${name}${trimmed ? `; ${TRIMMED}` : ''}` : `A edição em ${name} não foi guardada: ${r.error}` });
      return;
    }
    if (!r.ok) { setBrowseError({ base: b, id, text: r.error }); return; }
    if (r.trimmed) setBrowseNotice({ base: b, warn: true, text: `A edição foi guardada; ${TRIMMED}` });
    closeBrowseEdit();
    menuTicket.current++;
    setMenu(null);
    cancelLoad();
    setPlanOpened(true);
    setPlanReload((n) => n + 1);
    setPlanFocus((f) => ({ base: b, id, n: (f?.n ?? 0) + 1 }));
    setMode('plan');
  };
  const browseEditable = planEnabled && !planning && !!base && !!selected;
  const mine = browseEditable && browseEdit?.base === base && browseEdit.id === selected ? browseEdit.kind : null;
  const removed = !!bn.el?.removed;
  const shownCard = bn.el ? bn.el.card : card;
  const shownDocs = bn.node ? bn.node.docs : docsEnabled;
  const editLock = browseWriting ? LOCKED_SAVE : loading ? LOADING_VIEW : planLock ? lockText(planLock) : planUnsaved ? UNSAVED : null;
  // An editor never outlives its dirty flag (closed, or hidden by another node, base or mode).
  useEffect(() => { if (!mine) browseDirty.current = false; }, [mine]);
  const browseErrText = mine && browseError?.base === base && browseError.id === selected ? browseError.text : null;
  const browseErr = browseErrText ? <p className="warn np-edit-err" role="alert">{browseErrText}</p> : null;
  function openBrowse(kind: 'properties' | 'doc') {
    if (!base || !selected) return;
    setBrowseError(null);
    setBrowseEdit({ base, id: selected, kind, props: browseProps, docRaw: bn.node?.docRaw ?? '' });
  }
  const browseProps = (shownCard?.properties ?? {}) as Record<string, PropValue>;
  const editProps = mine === 'properties' ? browseEdit!.props : browseProps;
  const nodeName = shownCard?.element.name ?? selected ?? '';
  const docWin = {
    title: `Documentação · ${nodeName}`,
    layer: shownCard?.element.layer,
    labels: [shownCard?.element.c4Label, shownCard?.element.typeLabel ? `ArchiMate ${shownCard.element.typeLabel}` : undefined].filter((x): x is string => !!x),
  };
  // Doc editing starts from the raw text (wikilinks kept) the server answered; props from the card shown.
  const canProps = !removed && !bn.loading && !!shownCard;
  const canDoc = !removed && !bn.loading && !!bn.node;
  const editBtn = (kind: 'properties' | 'doc', label: string, ok: boolean) => (ok && !mine
    ? <button type="button" className="linkish" aria-label={`Editar ${label}`} disabled={!!editLock} title={editLock ?? undefined} onClick={() => openBrowse(kind)}><EditIcon size={14} /> Editar</button>
    : undefined);
  const setBrowseDirty = useCallback((d: boolean) => { browseDirty.current = d; }, []);
  const browseSlots = !browseEditable ? undefined : {
    properties: mine === 'properties' ? (
      <>
        {browseErr}
        <PropsEditor base={editProps} value={editProps} busy={!!editLock} onDirty={setBrowseDirty} onCancel={closeBrowseEdit}
          onConfirm={(changes) => void saveBrowse((d) => ({ op: 'properties', id: selected!, properties: { ...screenProps(d, selected!), ...changes } }))} />
      </>
    ) : Object.keys(browseProps).length ? (
      <dl>{Object.entries(browseProps).map(([k, v]) => (
        <Fragment key={k}><dt>{k}</dt><dd>{Array.isArray(v) ? v.join(', ') : String(v)}</dd></Fragment>
      ))}</dl>
    ) : shownCard ? <p className="muted">Este nó não tem propriedades.</p> : undefined,
    doc: mine === 'doc' ? (
      <DocEditor {...docWin} text={browseEdit!.docRaw} busy={!!editLock} error={browseErrText} onDirty={setBrowseDirty} onCancel={closeBrowseEdit}
        onConfirm={(text) => void saveBrowse(() => ({ op: 'doc', id: selected!, text }))} />
    ) : !bn.node ? undefined : bn.node.doc || removed
      ? <DocTab {...docWin} base={base!} id={selected!} text={bn.node.doc} max />
      : (
        <>
          <p className="muted">Este nó ainda não tem documentação.</p>
          <button type="button" className="linkish" disabled={!!editLock} title={editLock ?? undefined} onClick={() => openBrowse('doc')}>Escrever</button>
        </>
      ),
  };
  const browseActions = !browseEditable ? undefined : {
    properties: editBtn('properties', 'propriedades', canProps),
    doc: editBtn('doc', 'documentação', canDoc),
  };
  const onMode = (m: 'browse' | 'plan') => {
    menuTicket.current++;
    setMenu(null);
    if (m === 'plan' && !leaveBrowseEdit()) return;
    cancelLoad(); // no Planejar ninguém espera a visão nem a resposta: na volta não sobra "Carregando…"
    if (m === 'plan') setPlanOpened(true);
    else setBrowseRev((n) => n + 1);
    setMode(m);
  };
  const closeMenu = useCallback(() => setMenu(null), []);
  const trail = useMemo(() => hist.steps.slice(0, hist.cur + 1), [hist.steps, hist.cur]);
  // o aviso da espera (barra, status com Cancelar) só aparece depois de ~300 ms; o bloqueio vale desde o início
  const lateLoading = useDelayed(loading);
  // no Planejar, a espera é a da prévia (o pedido em andamento que ela informa)
  const planWait = planning ? planNav?.loading ?? null : null;
  const latePlan = useDelayed(!!planWait);
  const progress = planning ? (latePlan && planWait ? { label: planWait.label, onCancel: planWait.cancel } : null)
    : lateLoading ? { label: hist.pendingLabel ?? 'visão', onCancel: cancelLoad } : null;
  const shownStatus = hist.error ?? notice ?? (catalog ? '' : status);

  const trailNav = (
    <nav className="trail" aria-label="Trilha">
      <span className="trail-in">
        {trail.map((s, i) => (
          <span key={i}>
            {i > 0 && ' › '}
            {i === trail.length - 1
              ? <b ref={title} tabIndex={-1}>{s.view.title}</b>
              : <button type="button" onClick={() => goStep(i)}>{s.view.title}</button>}
          </span>
        ))}
      </span>
    </nav>
  );

  const openView = (spec: ViewSpec, label: string) => { if (base) void run(reserve(label), base, spec, 'Visão', label); };
  const noted = browseNotice?.base === base;
  const onLogout = () => {
    if (!leaveBrowseEdit()) return;
    logout().then((r) => { tellTabs({ user: null }); go(r.url); }, (e: unknown) => setNotice(`Não consegui sair: ${e instanceof Error ? e.message : String(e)}`));
  };
  if (user && noBase) return <NoAccess user={user} problem={notice} onLogout={onLogout} />;

  return (
    <Shell
      home={{ active: hist.home, onHome: goHome }}
      theme={theme}
      brand={info?.brand}
      onThemeChange={setTheme}
      presenting={presenting}
      status={shownStatus}
      progress={progress}
      notation={planning ? planNav?.notation ?? undefined : notation}
      onNotation={planning ? (planNav?.notation && !planWait ? planNav.flip : undefined) : base && view && !loading && !noPair ? onNotation : undefined}
      notationHint={(planning ? planWait : loading) ? LOADING_VIEW : !planning && !view ? 'Abra uma visão para escolher a notação' : !planning && noPair ? step?.pair?.noC4 ?? 'Nenhum sistema nem pessoa cruza: não há o que mostrar em C4' : undefined}
      bases={bases}
      base={base ?? opening}
      onBase={onBase}
      user={user}
      notice={user?.incomplete && <IncompleteNotice />}
      onLogout={onLogout}
      mode={planning ? 'plan' : 'browse'}
      planEnabled={planEnabled}
      onMode={onMode}
      canHideRight={leaveBrowseEdit}
      onSearch={base && !planning ? onSearch : undefined}
      askEnabled={askEnabled}
      chatRequest={chatRequest}
      viewsRequest={viewsRequest}
      treeRequest={reveal?.n}
      rightRequest={rightRequest}
      card={{ pinned: cardPinned, selection: selected, notice: noted, hidden: hist.home ? !selected && !noted : (!!view?.summary || listOpen) && !fromTree && !mine && !noted }}
      leftContent={{
        chat: (
          <>
            {hits.length > 0 && (
              <ul className="hits" aria-label="Resultados da busca">
                {hits.map((h) => (
                  <li key={h.id}><button type="button" onClick={() => pickElement(h.id)}>{h.name}<span className="t">{typeHint(h)}</span></button></li>
                ))}
              </ul>
            )}
            <History steps={hist.steps} cur={hist.home ? -1 : hist.cur} onGo={goStep} />
            {mayAsk && <Conversation
              turns={turns}
              enabled={askEnabled}
              quota={quota}
              model={info?.ask.enabled ? info.ask.model : undefined}
              offReason={info?.ask.enabled === false ? info.ask.reason : undefined}
              onAsk={(q) => askQuestion(q)}
              onChoose={(turn, id) => askQuestion(turn.question, id)}
              onOpen={openTurn}
            />}
          </>
        ),
        views: catalog && (
          <ViewsTab
            catalog={catalog}
            activeTitle={view?.title}
            onOpenView={openView}
          />
        ),
        tree: catalog && (
          <ArchTree catalog={catalog} selected={selected} reveal={reveal} onSelect={selectOnly} onOpen={openMain} onOpenFolder={openFolderView} onCross={openCrossing} onMarks={() => setCrossNote(null)} crossNote={crossNote} />
        ),
      }}
      rightContent={(
        <>
          {noted && <p className={browseNotice.warn ? 'warn' : 'muted'} role="status">{browseNotice.text}</p>}
          {browseEditable && removed && <p className="warn node-removed" role="status">Este nó é removido pelo rascunho.</p>}
          {browseEditable && bn.error && <p className="warn" role="status">Rascunho do Planejar: {bn.error}</p>}
          <Details
            card={browseEditable ? shownCard : card}
            base={base}
            docsEnabled={browseEditable ? shownDocs || mine === 'doc' : docsEnabled}
            slots={browseSlots}
            actions={browseActions}
            editing={mine}
            charts={charts && charts.base === base && charts.id === selected ? { actions: charts.actions, onOpen: (a) => openChart(a, charts.id, charts.actions) } : undefined}
            viewNode={selected ? viewData?.nodes?.[selected] ?? null : null}
            // a unidade está na visão sem ser um nó dela, e no Início não há visão: nem "Nesta visão", nem "Não aparece nesta visão"
            inView={asUnit || !view ? undefined : !!selected && !!viewData?.nodes?.[selected]}
            invite={!noted}
            headerActions={(
              <>
                <button type="button" className="icon" aria-label={cardPinned ? 'Soltar o cartão' : 'Fixar o cartão ao lado'} title={cardPinned ? 'Soltar o cartão' : 'Fixar o cartão ao lado'} aria-pressed={cardPinned} onClick={() => setCardPinned(!cardPinned)}><PinIcon /></button>
                {(selected || noted) && <button type="button" className="icon" aria-label="Fechar o cartão" title="Fechar o cartão (Esc no diagrama)" onClick={clearSelection}><CloseIcon /></button>}
              </>
            )}
            viewEdges={viewData?.edges ?? []}
            nodeId={selected}
            onPick={pickElement}
            onSelectInView={selectInView}
            onGlossary={() => send(frame.current, { type: 'act', act: 'glossary' })}
          />
        </>
      )}
    >
      {planEnabled && base && planOpened && <div className="plan-host" hidden={!planning}><PlanView key={base} quota={quota} onQuota={setQuota} theme={diagramTheme} onThemeChange={setDiagramTheme} base={base} active={planning} onNav={setPlanNav} onBusy={onPlanBusy} reload={planReload} focusNode={planFocus?.base === base ? planFocus : undefined} onUnsaved={onPlanUnsaved} externalLock={browseWriting === base} onApplied={() => { void refreshBase(base); }} /></div>}
      {planning ? null : view ? (
        <div className="browse-pane" ref={pane}>
          {summary && (
            <SummaryBar
              key={`${base}:${hist.cur}`}
              summary={summary}
              pending={whole.pending}
              elapsedMs={whole.elapsedMs}
              drawing={whole.drawing}
              error={whole.error}
              onOpen={(ids) => openCut(ids, summary, view.title)}
              onDrawAll={whole.drawAll}
              onCancel={whole.cancel}
              onList={(from) => openList(view, from)}
              drawLocked={leaving}
              done={view.summary ? undefined : { label: listOpen ? 'Ver a visão completa' : 'Fechar', onClose: closeKept }}
            />
          )}
          {listOpen && summary ? (
            <div className="diagram" aria-busy={loading || undefined}>
              <div className="toolbar"><div className="bar-trail">{trailNav}</div></div>
              {loading && <div className="busy" aria-hidden="true" />}
              <SystemList
                key={`${base}:${hist.cur}`}
                {...listOf(summary)}
                onOpen={openView}
                onBack={view.summary && view.html !== null ? closeList : undefined}
              />
            </div>
          ) : view.html !== null && (
            <Diagram ref={frame} trail={trailNav} view={{ html: view.html, alertInfo: view.alertInfo }} theme={diagramTheme} onThemeChange={setDiagramTheme} onEvent={onEvent} busy={loading} alertActions={alertActs} canPresent={leaveBrowseEdit} nest={nest ? { label: allLabel(nest), onToggle: onNestAll, disabled: loading, hint: LOADING_VIEW } : undefined} />
          )}
        </div>
      ) : catalog ? (
        <Home
          key={catalog.id}
          ref={title}
          catalog={catalog}
          askEnabled={askEnabled}
          back={last && { title: last.view.title, onBack: () => goStep(hist.cur) }}
          onAsk={(q) => askQuestion(q)}
          onSearch={onSearch}
          onOpenView={openView}
          onOpenUnit={(id) => openMain(id, 'Visão')}
          onFolder={openFolder}
          onAllViews={() => setViewsRequest((n) => n + 1)}
        />
      ) : <div className="empty">{shownStatus}</div>}
      <p className="sr-only" aria-live="polite">{!planning && arrived && arrived === view ? 'Visão completa desenhada' : ''}</p>
      {menu && <ContextMenu at={menu.at} title={menu.title} items={menu.items} onPick={(a) => openAction(a, menu.id, 'Menu')} onClose={closeMenu} nest={nest} nodeId={menu.id} onNest={onNestOne} />}
    </Shell>
  );
}
