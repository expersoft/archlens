import type { ViewResult, ViewSpec } from './api';
import { isChange } from './changeView';

/** O mesmo assunto nas duas notações (null: não há visão nessa); `noC4`: por que não há em C4, quando não é o de sempre. */
export type Pair = { archimate: ViewSpec | null; c4: ViewSpec | null; noC4?: string };

/** `gone`: o servidor recusou a visão (o assunto dela não existe nesta fonte); sem ele, o pedido é que falhou. */
export type Undrawn = { stamp: string; error: string; gone?: boolean };

export type Step = {
  kind: 'Visão' | 'Menu' | 'Clique duplo' | 'Notação' | 'Árvore' | 'Busca' | 'Pergunta' | 'Mudança';
  label: string;
  /** O que se pediu; `view.spec` é o que saiu disso no último desenho. */
  asked: ViewSpec;
  view: ViewResult;
  /** A fonte (`Source.stamp`) de onde `view` foi desenhada. */
  stamp: string;
  /** Por que a visão não se desenha em outra fonte; `view` continua a do último desenho. */
  failed?: Undrawn;
  ms: number;
  matrix?: boolean;
  /** O que cruza entre unidades vem pronto nas duas notações: o seletor troca entre elas. */
  pair?: Pair;
};

/** `pendingLabel`: o rótulo da espera (título ou ação), para o status "Carregando “…”". */
export type HistoryState = { steps: Step[]; cur: number;
  /** A tela é a página inicial; `cur` guarda o último passo aberto. */
  home: boolean; pending: number | null; pendingLabel?: string; error?: string };

export type HistoryAction =
  | { type: 'request'; ticket: number; label?: string }
  | { type: 'cancel'; ticket: number }
  /** `at`: a visão pedida de novo toma o lugar desse passo, em vez de virar um passo novo. */
  | { type: 'loaded'; ticket: number; step: Step; at?: number }
  | { type: 'failed'; ticket: number; error: string }
  | { type: 'settle'; ticket: number }
  | { type: 'go'; index: number }
  | { type: 'home' }
  /** A visão completa toma o lugar do resumo `from`, se ele ainda é o mostrado. */
  | { type: 'replace'; from: ViewResult; view: ViewResult; ms: number }
  /** O passo desenhado de novo no lugar, de outra fonte; `asked`: o pedido também mudou. */
  | { type: 'redrawn'; index: number; view: ViewResult; ms: number; stamp: string; asked?: ViewSpec }
  | { type: 'undrawn'; index: number } & Undrawn
  /**
   * O rascunho acabou: o passo "O que muda" passa a pedir `asked` ou, sem ele, sai. `open`: o passo mostrado, contado já sem
   * o que saiu, com o desenho dele ou por que não veio; null: nenhum abre; sem valor, a pessoa já foi para outro.
   */
  | { type: 'ended'; asked: ViewSpec | null; open?: { index: number; stamp: string; view?: ViewResult; ms: number; error?: string } | null }
  | { type: 'reset' };

export const initialHistory: HistoryState = { steps: [], cur: -1, home: true, pending: null };

/** Os passos sem a visão viva do rascunho: `asked` toma o lugar do pedido dela ou, sem ele, o passo sai. */
export function withoutChange(steps: Step[], cur: number, asked: ViewSpec | null): { steps: Step[]; cur: number } {
  const at = steps.findIndex((s) => isChange(s.asked));
  if (at < 0) return { steps, cur };
  if (asked) return { steps: steps.map((s, i) => (i === at ? { ...s, asked, stamp: '', failed: undefined } : s)), cur };
  return { steps: steps.filter((_, i) => i !== at), cur: cur >= at ? cur - 1 : cur };
}

export function reducer(state: HistoryState, a: HistoryAction): HistoryState {
  switch (a.type) {
    case 'request':
      return { ...state, pending: a.ticket, pendingLabel: a.label, error: undefined };
    case 'cancel': // o usuário desistiu da espera: fica a visão atual, sem erro
      return a.ticket === state.pending ? { ...state, pending: null, pendingLabel: undefined } : state;
    case 'loaded': {
      if (a.ticket !== state.pending) return state;
      // "O que muda" é uma só: abri-la de novo volta ao passo dela
      const change = isChange(a.step.asked) ? state.steps.findIndex((s) => isChange(s.asked)) : -1;
      const at = a.at ?? (change >= 0 ? change : undefined);
      const steps = at === undefined ? [...state.steps.slice(0, state.cur + 1), a.step] : state.steps.map((s, i) => (i === at ? a.step : s));
      return { steps, cur: at ?? steps.length - 1, home: false, pending: null, pendingLabel: undefined };
    }
    case 'failed':
      if (a.ticket !== state.pending) return state;
      return { ...state, pending: null, pendingLabel: undefined, error: a.error };
    case 'settle': // pedido que terminou sem passo novo (pergunta que só esclarece)
      return a.ticket === state.pending ? { ...state, pending: null, pendingLabel: undefined } : state;
    case 'go':
      if (a.index < 0 || a.index >= state.steps.length) return state;
      // a escolha do usuário vence: uma resposta tardia não o tira deste passo
      return { ...state, cur: a.index, home: false, pending: null, pendingLabel: undefined, error: undefined };
    case 'home': // os passos ficam: dá para voltar a eles
      return { ...state, home: true, pending: null, pendingLabel: undefined, error: undefined };
    case 'replace':
      if (state.steps[state.cur]?.view !== a.from) return state;
      return { ...state, steps: state.steps.map((s, i) => (i === state.cur ? { ...s, view: a.view, ms: a.ms } : s)) };
    case 'redrawn': {
      if (!state.steps[a.index]) return state;
      const { view, ms, stamp } = a;
      return { ...state, steps: state.steps.map((s, i) => (i === a.index ? { ...s, view, ms, stamp, asked: a.asked ?? s.asked, failed: undefined } : s)) };
    }
    case 'undrawn':
      if (!state.steps[a.index]) return state;
      return { ...state, steps: state.steps.map((s, i) => (i === a.index ? { ...s, failed: { stamp: a.stamp, error: a.error, ...(a.gone ? { gone: true } : {}) } } : s)) };
    case 'ended': {
      const { steps, cur } = withoutChange(state.steps, state.cur, a.asked);
      if (a.open === undefined) return { ...state, steps, cur: cur < 0 && steps.length ? 0 : cur };
      if (!a.open) return { ...initialHistory, pending: state.pending, pendingLabel: state.pendingLabel };
      const { index, stamp, view, ms, error } = a.open;
      const next = { ...state, steps, cur: index };
      return view ? reducer(next, { type: 'redrawn', index, view, ms, stamp }) : reducer(next, { type: 'undrawn', index, stamp, error: error ?? '' });
    }
    case 'reset':
      return initialHistory;
  }
}
