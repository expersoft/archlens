import type { ViewResult, ViewSpec } from './api';

/** O mesmo assunto nas duas notações (null: não há visão nessa); `noC4`: por que não há em C4, quando não é o de sempre. */
export type Pair = { archimate: ViewSpec | null; c4: ViewSpec | null; noC4?: string };

export type Step = {
  kind: 'Visão' | 'Menu' | 'Clique duplo' | 'Notação' | 'Árvore' | 'Busca' | 'Pergunta';
  label: string;
  view: ViewResult;
  ms: number;
  matrix?: boolean;
  /** O que cruza entre unidades vem pronto nas duas notações: o seletor troca entre elas. */
  pair?: Pair;
};

/** `pendingLabel`: o rótulo da espera (título ou ação), para o status "Carregando “…”". */
export type HistoryState = { steps: Step[]; cur: number;
  /** A tela é a página inicial; `cur` guarda o último passo aberto. */
  home: boolean; pending: number | null; pendingLabel?: string; error?: string;
  /** A espera é a de uma pergunta ao assistente, que pode nem abrir uma visão. */
  asking?: boolean };

export type HistoryAction =
  | { type: 'request'; ticket: number; label?: string; asking?: boolean }
  | { type: 'cancel'; ticket: number }
  /** `at`: a visão pedida de novo toma o lugar desse passo, em vez de virar um passo novo. */
  | { type: 'loaded'; ticket: number; step: Step; at?: number }
  | { type: 'failed'; ticket: number; error: string }
  | { type: 'settle'; ticket: number }
  | { type: 'go'; index: number }
  | { type: 'home' }
  /** A visão completa toma o lugar do resumo `from`, se ele ainda é o mostrado. */
  | { type: 'replace'; from: ViewResult; view: ViewResult; ms: number }
  | { type: 'reset' };

export const initialHistory: HistoryState = { steps: [], cur: -1, home: true, pending: null };

export function reducer(state: HistoryState, a: HistoryAction): HistoryState {
  switch (a.type) {
    case 'request':
      return { ...state, pending: a.ticket, pendingLabel: a.label, asking: a.asking, error: undefined };
    case 'cancel': // o usuário desistiu da espera: fica a visão atual, sem erro
      return a.ticket === state.pending ? { ...state, pending: null, pendingLabel: undefined } : state;
    case 'loaded': {
      if (a.ticket !== state.pending) return state;
      const { at } = a;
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
    case 'reset':
      return initialHistory;
  }
}
