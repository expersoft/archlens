// Where the person is and how they got there: the steps, the wait, and everything that opens a view.
import { useCallback, useEffect, useReducer, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { ApiError, type Action, type Catalog, type Notation, type ViewData, type ViewResult, type ViewSpec, type ViewSummary } from '../api';
import { CHANGE, isChange, lastThatOpens } from '../changeView';
import { initialHistory, reducer, withoutChange, type HistoryState, type Pair, type Step } from '../history';
import { mainChart } from '../mainChart';
import { allLabel, oneLabel, toggleAll, toggleOne } from '../nesting';
import type { Source } from '../source';
import { cutOf } from '../summary';
import { folderContents } from '../tree';

const listNames = new Intl.ListFormat('pt-BR', { type: 'conjunction' });
const totalMs = (v: ViewResult) => v.ms.resolve + v.ms.layout + v.ms.render;
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** The server refused what was asked: asking the same again gives the same. */
const refused = (e: unknown) => e instanceof ApiError && [400, 404, 409, 422].includes(e.status);
const NOT_SAVED = 'só existe com as mudanças do rascunho';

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
export const currentFor = (step?: Step, last?: Step) => (step && !step.failed ? step.view.spec : notationOf((step ?? last)?.view.spec));

export interface Navigation {
  hist: HistoryState;
  /** The step on screen; none on the home page. */
  step?: Step;
  /** The last step opened, also from the home page. */
  last?: Step;
  view: ViewResult | null;
  notation: Notation;
  notice: string | null; crossNote: string | null;
  say: Dispatch<SetStateAction<string | null>>; clearCross(): void;
  openSpec(spec: ViewSpec, label: string, opts?: { kind?: Step['kind']; matrix?: boolean; pair?: Pair }): void;
  openAction(a: Action, id: string, kind: Step['kind']): void;
  /** One of the charts of a card, `actions`: opened from it, the main one is titled as from the tree. */
  openChart(a: Action, id: string, actions: Action[]): void;
  /** The main chart of an element; the selection is the caller's. */
  openMain(id: string, kind?: Step['kind']): void;
  /** The primary action, if there is one: a double click on a leaf does not stop what is loading. */
  expand(id: string): void;
  /** Selects it in the open view, or opens its first context view. False: the person chose to stay. */
  pick(id: string): boolean;
  openFolder(key: string, unit: string | null): void;
  openCrossing(units: string[]): void;
  /** The map on screen cut to these units; `of`: the map that stayed on after the whole view came. */
  openCut(ids: string[], of?: ViewSummary): void;
  setNotation(n: Notation): void;
  nestAll(): void; nestOne(id: string): void;
  goStep(index: number): void; goHome(): void; cancel(): void; reset(): void;
  /** The whole view takes the place of the summary it came from. */
  replace(from: ViewResult, view: ViewResult): void;
  nameOf(id: string): string;
  /** Grows on every navigation the person makes: who waits compares it. */
  moved(): number;
  /** The open view drawn from `source`: what it returns puts it on screen, or says why it cannot be. */
  redraw(source: Source, signal: AbortSignal): Promise<(() => void) | null>;
  /** The draft is gone. `settle`: what its change view becomes, null when nothing; the last view that opens in `source` is shown. */
  ended(source: Source, signal: AbortSignal, settle: (change: Step) => ViewSpec | null): Promise<() => void>;
}

export interface NavigationProps {
  source: Source | null; catalog: Catalog | null; selected: string | null;
  /** Selects it and highlights it in the view; `focus`: also brings it into sight. */
  select(id: string | null, focus?: boolean): void;
  /** Asks about an open edit; false: the person stays. */
  leave(): boolean;
}

export function useNavigation(p: NavigationProps): Navigation {
  const [hist, dispatch] = useReducer(reducer, initialHistory);
  const [notice, setNotice] = useState<string | null>(null);
  /** Resposta do último cruzamento sem resultado. */
  const [crossNote, setCrossNote] = useState<string | null>(null);
  const last: Step | undefined = hist.steps[hist.cur];
  const step = hist.home ? undefined : last;
  const view = step?.view ?? null;
  const now = useRef({ ...p, hist, step, last });
  now.current = { ...p, hist, step, last };

  const ticket = useRef(0), expandTicket = useRef(0), moves = useRef(0);
  // O pedido da visão que está carregando: abortado quando ninguém mais a espera.
  const loading = useRef<AbortController | null>(null);
  useEffect(() => () => loading.current?.abort(), []);

  const elementOf = (id: string) => now.current.catalog?.elements.find((e) => e.id === id);
  const nameOf = (id: string) => elementOf(id)?.name ?? id;
  /** O servidor não ofereceu nenhum gráfico do elemento: por quê. */
  const noChart = (id: string) => {
    const e = elementOf(id);
    if (e?.type !== 'grouping') return `sem visão para ${nameOf(id)}`;
    return e.status === 'retired' ? 'Unidade aposentada: não há gráfico.' : 'Esta unidade ainda não tem elementos.';
  };
  const inView = (id: string) => !!(now.current.step?.view.data as ViewData | null)?.nodes?.[id];
  const current = () => currentFor(now.current.step, now.current.last);

  /** Nobody waits for what is loading any longer. */
  const drop = () => { ticket.current++; loading.current?.abort(); };
  /** Reserva o ticket de forma síncrona, antes de qualquer espera; `label` é o que o status mostra enquanto carrega. */
  const reserve = useCallback((label?: string) => {
    loading.current?.abort();
    moves.current++;
    const t = ++ticket.current;
    dispatch({ type: 'request', ticket: t, label });
    setNotice(null);
    setCrossNote(null);
    return t;
  }, []);
  const fail = (t: number, e: unknown) => dispatch({ type: 'failed', ticket: t, error: errMsg(e) });

  /** Goes to a step that this source does not have: the screen says why. */
  const notHere = (index: number, { stamp }: Source, error: string) => {
    dispatch({ type: 'undrawn', index, stamp, error, gone: true });
    dispatch({ type: 'go', index });
  };
  /** The change view is only the draft's. */
  const draftOnly = (spec: ViewSpec, src: Source) => src.showing === 'base' && isChange(spec);

  async function run(t: number, src: Source, spec: ViewSpec, kind: Step['kind'], label: string, { matrix, pair, at }: { matrix?: boolean; pair?: Pair; at?: number } = {}): Promise<void> {
    const ctl = new AbortController();
    loading.current = ctl;
    try {
      for (let from = src; ;) {
        const r = await from.view(spec, { signal: ctl.signal });
        if (ctl.signal.aborted) return;
        const { source } = now.current;
        if (source && source.stamp !== from.stamp) { from = source; continue; } // the screen moved to another source meanwhile
        dispatch({ type: 'loaded', ticket: t, step: { kind, label, asked: spec, stamp: from.stamp, view: r, ms: totalMs(r), matrix, pair }, at });
        return;
      }
    } catch (e) {
      if (at !== undefined && refused(e) && t === ticket.current) notHere(at, now.current.source ?? src, errMsg(e));
      else fail(t, e);
    }
  }

  /** The main chart ready to open; "action: name" is also the title of the view. */
  const mainOf = (actions: Action[], id: string) => {
    const main = mainChart(actions);
    if (!main?.action.spec) return null;
    const label = `${main.name}: ${nameOf(id)}`;
    return { ...main.action, label, spec: { ...main.action.spec, title: label } };
  };

  const openSpec: Navigation['openSpec'] = (spec, label, { kind = 'Visão', ...rest } = {}) => {
    const { source } = now.current;
    if (source) void run(reserve(label), source, spec, kind, label, rest);
  };
  const openAction = (a: Action, id: string, kind: Step['kind']) => {
    if (a.spec) openSpec(a.spec, `${a.label}: ${nameOf(id)}`, { kind, matrix: a.matrix });
  };
  const openChart = (a: Action, id: string, actions: Action[]) => {
    const main = a.main ? mainOf(actions, id) : null;
    if (main) openSpec(main.spec, main.label, { kind: 'Menu', matrix: main.matrix });
    else openAction(a, id, 'Menu');
  };
  const openMain = (id: string, kind: Step['kind'] = 'Árvore') => {
    const { source } = now.current;
    if (!source) return;
    const t = reserve(nameOf(id));
    source.actions(id, current()).then((d) => {
      if (t !== ticket.current) return;
      const main = mainOf(d.actions, id);
      if (!main) { dispatch({ type: 'failed', ticket: t, error: noChart(id) }); return; }
      return run(t, source, main.spec, kind, main.label, { matrix: main.matrix });
    }).catch((err) => { if (t === ticket.current) fail(t, err); });
  };
  const expand = (id: string) => {
    const { source } = now.current;
    if (!source) return;
    // Só reserva ticket se houver ação primária: numa folha o duplo clique não derruba a carga em andamento.
    const xt = ++expandTicket.current, t0 = ticket.current;
    const live = () => xt === expandTicket.current && t0 === ticket.current && source.base === now.current.source?.base;
    source.actions(id, now.current.step?.view.spec).then((d) => {
      if (!live()) return; // superado por outro duplo clique ou por outra navegação
      const main = d.actions.find((a) => a.primary && a.spec);
      if (main) openAction(main, id, 'Clique duplo');
    }).catch((err) => { if (live()) setNotice(errMsg(err)); });
  };

  const openCut: Navigation['openCut'] = (ids, of = now.current.step?.view.summary) => {
    const title = now.current.step?.view.title ?? '';
    const cut = of && cutOf(title, of.units.filter((u) => ids.includes(u.id)));
    if (cut) openSpec(cut, String(cut.title ?? title));
  };
  const pick = (id: string) => {
    const { source, selected, select, step: cur } = now.current;
    if (!source || (id !== selected && !now.current.leave())) return false;
    if (cur?.view.summary && inView(id)) { openCut([id]); return true; } // uma caixa do mapa
    select(id, true);
    if (inView(id)) return true;
    const t = reserve(nameOf(id));
    const shown = current();
    source.actions(id, shown).then((d) => {
      if (t !== ticket.current) return;
      const withSpec = d.actions.filter((a) => a.spec);
      // Só com a notação em uso 'archimate' a escolha fica em ArchiMate; nas demais abre o Contexto.
      const keep = notationOf(shown) === 'archimate'
        ? withSpec.find((x) => x.label === 'Ver em ArchiMate (camadas)') ?? withSpec.find((x) => (x.spec as { notation?: string }).notation === 'archimate' && !x.matrix)
        : undefined;
      const a = keep ?? withSpec.find((x) => /^(Contexto|Containers do sistema|Componentes do container)/.test(x.label)) ?? withSpec[0];
      if (!a) { dispatch({ type: 'failed', ticket: t, error: noChart(id) }); return; }
      return run(t, source, a.spec!, 'Busca', `${nameOf(id)}: ${a.label}`, { matrix: a.matrix });
    }).catch((err) => { if (t === ticket.current) fail(t, err); });
    return true;
  };

  /** O diagrama do que há numa pasta da árvore, na notação em uso quando ela serve. */
  const openFolder = (key: string, unit: string | null) => {
    const { source, catalog } = now.current;
    const folder = catalog && key !== 'units' ? folderContents(catalog, key, unit) : null;
    if (!source || !catalog || (!folder && key !== 'units') || !now.current.leave()) return;
    now.current.select(null);
    setCrossNote(null);
    const notation = notationOf(current());
    if (!folder) {
      openSpec(UNITS_PAIR[notation ?? 'c4'] as ViewSpec, UNITS_TITLE, { kind: 'Árvore', matrix: false, pair: UNITS_PAIR });
      return;
    }
    const t = reserve(folder.title);
    source.folder({ ...folder, notation }).then(({ archimate, c4, open }) => {
      if (t !== ticket.current) return;
      const spec = open === 'c4' ? c4 : archimate;
      if (spec) return run(t, source, spec, 'Árvore', folder.title, { matrix: false, pair: { archimate, c4, noC4: 'Nenhum sistema nem pessoa nesta pasta: não há o que mostrar em C4' } });
      dispatch({ type: 'settle', ticket: t });
      setCrossNote('Todos os elementos desta pasta estão aposentados: não há diagrama');
    }).catch((err) => { if (t === ticket.current) fail(t, err); });
  };
  /**
   * O que cruza entre as unidades marcadas; sem nada a mostrar, a visão fica e a árvore diz. A seleção de antes sai já no
   * clique: o cartão dela cobriria o resultado.
   */
  const openCrossing = (units: string[]) => {
    const { source } = now.current;
    if (!source || !now.current.leave()) return;
    now.current.select(null);
    const t = reserve('O que cruza');
    source.crossing(units).then(({ title, archimate, c4 }) => {
      if (t !== ticket.current) return;
      if (archimate) return run(t, source, archimate, 'Árvore', title, { matrix: false, pair: { archimate, c4 } });
      dispatch({ type: 'settle', ticket: t });
      setCrossNote(`Nada cruza entre ${listNames.format(units.map(nameOf))}`);
    }).catch((err) => { if (t === ticket.current) fail(t, err); });
  };

  const notation: Notation = (view?.spec as { notation?: string } | undefined)?.notation === 'c4' ? 'c4' : 'archimate';
  const setNotation = (n: Notation) => {
    const { source, step: cur } = now.current;
    if (!source || !cur || n === notation) return;
    const label = n === 'c4' ? 'Ver em C4' : 'Ver em ArchiMate';
    if (isChange(cur.asked)) { openSpec({ ...CHANGE, notation: n }, label, { kind: 'Notação' }); return; }
    const { pair } = cur;
    if (pair) {
      const spec = pair[n];
      if (spec) openSpec(spec, label, { kind: 'Notação', matrix: false, pair });
      return;
    }
    const t = reserve(label);
    source.flip(cur.view.spec)
      .then((r) => { if (t === ticket.current) return run(t, source, r.spec, 'Notação', label); })
      .catch((err) => { if (t === ticket.current) fail(t, err); });
  };

  // agrupar é a mesma visão: o par das notações continua, com o agrupamento escolhido
  const nested = (spec: ViewSpec, label: string) => {
    const cur = now.current.step;
    const pair = cur?.pair;
    if (cur && isChange(cur.asked)) spec = { ...CHANGE, notation: spec.notation, ...(spec.nesting === undefined ? {} : { nesting: spec.nesting }) };
    openSpec(spec, label, { matrix: false, pair: pair && { ...pair, archimate: spec } });
  };
  const nestAll = () => {
    const cur = now.current.step?.view;
    if (cur?.nest && !cur.summary) nested(toggleAll(cur.spec, cur.nest), allLabel(cur.nest));
  };
  const nestOne = (id: string) => {
    const cur = now.current.step?.view;
    if (cur?.nest && !cur.summary) nested(toggleOne(cur.spec, cur.nest, id), `${oneLabel(cur.nest, id)}: ${nameOf(id)}`);
  };

  // avança o ticket: o que ainda resolve para onde ir (as ações de um clique duplo, a troca de notação) não tira a pessoa do passo
  const goStep = (index: number) => {
    const { source, hist: { steps } } = now.current;
    const to = steps[index];
    if (source && to && to.stamp !== source.stamp) { // drawn from what is not on screen any more: only shown drawn again, in its place
      const t = reserve(to.view.title);
      if (draftOnly(to.asked, source)) { notHere(index, source, NOT_SAVED); return; }
      void run(t, source, to.asked, to.kind, to.label, { matrix: to.matrix, pair: to.pair, at: index });
      return;
    }
    moves.current++;
    drop();
    setCrossNote(null);
    dispatch({ type: 'go', index });
  };
  /** A página inicial: cancela o que estiver em andamento e limpa a seleção; os passos do histórico ficam. */
  const goHome = () => {
    if (!now.current.leave()) return;
    moves.current++;
    drop();
    setNotice(null);
    now.current.select(null);
    dispatch({ type: 'home' });
  };
  /** Desiste da espera: invalida o ticket (a resposta tardia não entra) e fica a visão atual. */
  const cancel = () => {
    const t = ticket.current; // a espera, se há uma, é a do último ticket
    drop();
    dispatch({ type: 'cancel', ticket: t });
  };
  const reset = () => { drop(); setNotice(null); setCrossNote(null); dispatch({ type: 'reset' }); };

  const redraw: Navigation['redraw'] = async (source, signal) => {
    const { step: at, hist: { cur } } = now.current;
    if (!at) return null;
    const { stamp } = source;
    const put = (a: () => void) => () => { if (now.current.hist.steps[cur]?.view === at.view) a(); };
    if (draftOnly(at.asked, source)) return put(() => dispatch({ type: 'undrawn', index: cur, stamp, error: NOT_SAVED, gone: true }));
    try {
      const got = await source.view(at.asked, { signal });
      return put(() => dispatch({ type: 'redrawn', index: cur, view: got, ms: totalMs(got), stamp }));
    } catch (e) {
      if (signal.aborted) return null;
      return put(() => dispatch({ type: 'undrawn', index: cur, stamp, error: errMsg(e), gone: refused(e) }));
    }
  };
  const ended: Navigation['ended'] = async (source, signal, settle) => {
    const { step: at, hist: { steps, cur } } = now.current;
    const change = steps.find((s) => isChange(s.asked));
    const asked = change ? settle(change) : null;
    if (!at) return () => dispatch({ type: 'ended', asked });
    const next = withoutChange(steps, cur, asked);
    let view: ViewResult | undefined, error: string | undefined;
    const index = await lastThatOpens(next.steps, next.cur, async (s) => {
      try { view = await source.view(s.asked, { signal }); return true; } catch (e) { error = errMsg(e); return !refused(e); }
    });
    const open = index < 0 ? null : { index, stamp: source.stamp, ms: view ? totalMs(view) : 0, ...(view ? { view } : { error }) };
    return () => dispatch({ type: 'ended', asked, ...(now.current.step?.view === at.view ? { open } : {}) });
  };

  // what crosses was said of another version of the base
  // biome-ignore lint/correctness/useExhaustiveDependencies: `stamp` says when
  useEffect(() => { setCrossNote(null); }, [p.source?.stamp]);

  // what was drawn while the screen moved to another source is drawn again in its place
  const stale = !!p.source && !!step && hist.pending === null && step.stamp !== p.source.stamp && step.failed?.stamp !== p.source.stamp;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `stale` says when; the rest is read then
  useEffect(() => {
    const { source } = now.current;
    if (!stale || !source) return undefined;
    const ctl = new AbortController();
    void redraw(source, ctl.signal).then((put) => { if (!ctl.signal.aborted) put?.(); });
    return () => ctl.abort();
  }, [stale, p.source?.stamp, step]);

  return {
    nameOf, hist, step, last, view, notation, notice, crossNote, say: setNotice, clearCross: () => setCrossNote(null),
    openSpec, openAction, openChart, openMain, expand, pick, openFolder, openCrossing, openCut, setNotation, nestAll, nestOne,
    goStep, goHome, cancel, reset, redraw, ended, moved: () => moves.current,
    replace: (from, got) => dispatch({ type: 'replace', from, view: got, ms: totalMs(got) }),
  };
}
