import type { AlertAction } from './AlertBadge';
import type { NestState, ViewSpec } from './api';
import { isChange } from './changeView';
import { layerLabel } from './labels';
import type { Pair } from './history';
import { allLabel } from './nesting';

export interface AlertActionsInput {
  spec: ViewSpec;
  nest: NestState | null;
  selected: string | null;
  selectedName: string;
  /** Camadas presentes na visão. */
  layers: string[];
  notation: string;
  nestAll: () => void;
  /** Abre uma visão derivada da atual, com o par dela nas duas notações quando a atual tem um. */
  runSpec: (spec: ViewSpec, label: string, pair?: Pair) => void;
  /** O par da visão atual (o que cruza entre unidades). */
  pair?: Pair;
  /** A camada de um elemento da base. */
  layerOf?: (id: string) => string | undefined;
}

/**
 * Só uma camada do que cruza. Essa visão é a lista `include`, sem camadas: pedir a camada traria a base inteira dela. Em C4,
 * os sistemas e pessoas da camada; sem nenhum, não há visão.
 */
function crossingLayer(spec: ViewSpec, pair: Pair, layer: string, layerOf: (id: string) => string | undefined) {
  const only = (ids: unknown) => (ids as string[]).filter((id) => layerOf(id) === layer);
  const archimate = { ...spec, include: only(spec.include) };
  if (!pair.c4) return { archimate, c4: null, noC4: pair.noC4 };
  const focus = only(pair.c4.focus);
  return focus.length ? { archimate, c4: { ...pair.c4, focus } } : { archimate, c4: null, noC4: 'Nenhum sistema nem pessoa nesta camada: não há o que mostrar em C4' };
}

/** As ações do painel de avisos: só as que se aplicam à visão e à seleção. */
export function alertActions(i: AlertActionsInput): AlertAction[] {
  // o que sai de "O que muda" é uma visão comum: sem a chave dela
  const { key: _, ...plain } = i.spec;
  const from = isChange(i.spec) ? plain : i.spec;
  const out: AlertAction[] = [];
  if (i.nest) out.push({ id: 'nest', label: allLabel(i.nest), run: i.nestAll });
  if (i.selected) {
    const id = i.selected;
    const spec = { ...from, focus: [id], depth: 1 };
    // o foco é no mesmo assunto: na outra notação continua o que cruza
    const pair = i.pair && { ...i.pair, [i.notation === 'c4' ? 'c4' : 'archimate']: spec };
    out.push({ id: 'focus', label: 'Focar no selecionado', run: () => i.runSpec(spec, `Focar: ${i.selectedName}`, ...(pair ? [pair] : [])) });
  }
  if (i.notation !== 'c4' && i.layers.length > 1) {
    const only = (layer: string) => {
      const label = `Só a camada ${layerLabel(layer)}`;
      if (!i.pair || !i.layerOf) { i.runSpec({ ...from, layers: [layer] }, label); return; }
      const pair = crossingLayer(i.spec, i.pair, layer, i.layerOf);
      i.runSpec(pair.archimate, label, pair);
    };
    out.push({
      id: 'layer', label: 'Mostrar só uma camada', run: () => {},
      options: i.layers.map((l) => ({ label: layerLabel(l), run: () => only(l) })),
    });
  }
  return out;
}
