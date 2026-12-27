// Unidades de negócio (os "grouping" da base): o que cada uma usa das outras e o que as visões mostram dela. Não importa navigation.ts, que importa este.
import { filterByStatus, supportDirection, groupOf } from '../../../scripts/lib/index.ts';
import type { Model, ModelElement } from '../../../scripts/lib/index.ts';

export interface Units { uses: Record<string, string[]>; supports: Map<string, Set<string>> }

const byModel = new WeakMap<Model, Units>();

/**
 * `supports`: para cada elemento, quem o sustenta diretamente (relação `retired` não sustenta nada).
 * `uses`: para cada unidade, os elementos de outra unidade que sustentam algum elemento dela, na ordem do modelo.
 */
export function unitsOf(model: Model): Units {
  let out = byModel.get(model);
  if (out) return out;
  const supports = new Map<string, Set<string>>();
  const used = new Map([...model.elements.values()].filter(e => e.type === 'grouping').map(e => [e.id, new Set<string>()]));
  for (const r of model.relationships) {
    const dir = r.status !== 'retired' && supportDirection(r);
    if (!dir) continue;
    const [supporter, supported] = dir;
    let set = supports.get(supported);
    if (!set) supports.set(supported, set = new Set());
    set.add(supporter);
    const from = groupOf(model, supporter);
    const to = groupOf(model, supported);
    if (from && to && from !== to) used.get(to)!.add(supporter);
  }
  const order = new Map([...model.elements.keys()].map((id, i) => [id, i]));
  const uses = Object.fromEntries([...used].map(([unit, ids]) => [unit, [...ids].sort((a, b) => order.get(a)! - order.get(b)!)]));
  byModel.set(model, out = { uses, supports });
  return out;
}

const membersByModel = new WeakMap<Model, Map<string, ModelElement[]>>();

/** Por unidade, os elementos dela que as visões mostram (fora os aposentados); sem nenhum, a unidade não está no mapa. */
export function membersOf(model: Model): Map<string, ModelElement[]> {
  let out = membersByModel.get(model);
  if (out) return out;
  out = new Map<string, ModelElement[]>();
  const live = filterByStatus(model);
  for (const e of live.elements.values()) {
    const unit = e.type === 'grouping' ? null : groupOf(live, e.id);
    if (!unit) continue;
    if (out.has(unit)) out.get(unit)!.push(e); else out.set(unit, [e]);
  }
  membersByModel.set(model, out);
  return out;
}
