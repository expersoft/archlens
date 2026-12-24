import type { Action } from './api';

/**
 * O gráfico principal do nó (o que o servidor marcou com `main`) e o nome dele. Dentro de um grupo ("Do que depende
 * (47)" › "Todos (47)"), o nome é o do grupo, sem a contagem.
 */
export function mainChart(actions: Action[]): { action: Action; group?: Action; name: string } | null {
  for (const a of actions) {
    if (a.main) return { action: a, name: a.label };
    const inner = a.sub?.find((s) => s.main);
    if (inner) return { action: inner, group: a, name: a.label.replace(/ \(\d+\)$/, '') };
  }
  return null;
}
