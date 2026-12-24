// Unidades de negócio (os "grouping" da base): o que cada uma usa das outras. Não importa navigation.mjs, que importa este.
import { supportDirection } from '../../../scripts/lib/registry.mjs';
import { groupOf } from '../../../scripts/lib/query-groups.mjs';

const byModel = new WeakMap();

/**
 * `supports`: para cada elemento, quem o sustenta diretamente (relação `retired` não sustenta nada).
 * `uses`: para cada unidade, os elementos de outra unidade que sustentam algum elemento dela, na ordem do modelo.
 */
export function unitsOf(model) {
  let out = byModel.get(model);
  if (out) return out;
  const supports = new Map();
  const used = new Map([...model.elements.values()].filter(e => e.type === 'grouping').map(e => [e.id, new Set()]));
  for (const r of model.relationships) {
    const dir = r.status !== 'retired' && supportDirection(r);
    if (!dir) continue;
    const [supporter, supported] = dir;
    let set = supports.get(supported);
    if (!set) supports.set(supported, set = new Set());
    set.add(supporter);
    const from = groupOf(model, supporter);
    const to = groupOf(model, supported);
    if (from && to && from !== to) used.get(to).add(supporter);
  }
  const order = new Map([...model.elements.keys()].map((id, i) => [id, i]));
  const uses = Object.fromEntries([...used].map(([unit, ids]) => [unit, [...ids].sort((a, b) => order.get(a) - order.get(b))]));
  byModel.set(model, out = { uses, supports });
  return out;
}
