// The "where" filter of a view: only the nodes with a property value stay, with their ancestors as context frames.
import { ancestors } from './model.ts';
import { viewError } from './query-util.ts';
import type { Model, ModelElement } from './model.ts';
import type { ViewSpec } from './formats.ts';

/** The checked "where" of a view: property → the values that match, as text. */
export type Where = Record<string, string[]>;

const isValue = (v: unknown) => ['string', 'number', 'boolean'].includes(typeof v);
const normalized = (v: unknown) => String(v).trim().toLowerCase();
/** The comparable values of a property: a simple value or the items of a list; anything else matches nothing. */
const valuesOf = (v: unknown) => (Array.isArray(v) ? v : [v]).filter(isValue).map(normalized);

/** Normalized "where" of a view spec: { property: [values] }, or null without it. */
export function whereSpec(spec: Pick<ViewSpec, 'key' | 'where'>): Where | null {
  const where = spec.where;
  if (where === undefined) return null;
  const invalid = () => viewError('E_VIEW_WHERE', `"where" da visão "${spec.key}" precisa ser um objeto de propriedades com texto, número, booleano ou lista desses`,
    'ex.: { "squad": "Checkout", "canais": ["web", "app"] }');
  if (!where || typeof where !== 'object' || Array.isArray(where) || !Object.keys(where).length) throw invalid();
  return Object.fromEntries(Object.entries(where).map(([key, value]) => {
    const list = Array.isArray(value) ? value : [value];
    if (!list.length || !list.every(isValue)) throw invalid();
    return [key, list.map(String)];
  }));
}

/** True when every key of `where` has one of its values on the element's own properties (no inheritance). */
export function matchesWhere(el: Pick<ModelElement, 'properties'>, where: Where): boolean {
  return Object.entries(where).every(([key, wanted]) => {
    const have = valuesOf(el.properties?.[key]);
    return wanted.some(w => have.includes(normalized(w)));
  });
}

/**
 * The answer for a view with no node matching its `where`. It speaks of the view only: the model may have the value
 * elsewhere, as containers in a landscape, and then it says how many and at which C4 level or type.
 */
export function whereEmptyNote(model: Model, spec: ViewSpec): string {
  const where = whereSpec(spec)!;
  const count = new Map<string, number>();
  for (const el of model.elements.values()) {
    if (!matchesWhere(el, where)) continue;
    const label = (spec.notation === 'c4' ? el.c4?.kind : null) ?? el.type;
    count.set(label, (count.get(label) ?? 0) + 1);
  }
  const total = [...count.values()].reduce((a, b) => a + b, 0);
  const note = 'Nenhum nó desta visão tem esse valor em "where".';
  if (!total) return note;
  return `${note} Fora dela, ${total === 1 ? '1 nó tem' : `${total} nós têm`} o valor: ${[...count].map(([k, n]) => `${k} ${n}`).join(', ')}.`;
}

/** What to say about a resolved view with no nodes. */
export const emptyViewMessage = (model: Model, spec: ViewSpec, view: { whereResults?: string[] | null }): string => (view.whereResults?.length === 0
  ? `visão "${spec.key}": ${whereEmptyNote(model, spec)}`
  : `visão "${spec.key}" ficou vazia — revise scope/anchor/filtros`);

/** The cut of `where` over `nodeIds`: `results` match it or are named in `include`; `kept` adds their ancestors in `nodeIds`. */
export function cutByWhere(model: Model, where: Where, nodeIds: Set<string>, { include = [] }: { include?: string[] } = {}): { kept: Set<string>; results: Set<string> } {
  const results = new Set(include.filter(id => nodeIds.has(id)));
  for (const id of nodeIds) if (matchesWhere(model.elements.get(id)!, where)) results.add(id);
  const kept = new Set(results);
  for (const id of results) for (const a of ancestors(model, id)) if (nodeIds.has(a)) kept.add(a);
  return { kept, results };
}
