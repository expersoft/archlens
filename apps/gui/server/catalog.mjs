// What the GUI lists for a base: its views (saved and suggested) and its elements; plus search by name.
import { suggestViews } from '../../../scripts/lib/suggest.mjs';
import { filterByStatus } from '../../../scripts/lib/query.mjs';
import { similarity } from '../../../scripts/lib/match.mjs';
import { groupOf } from '../../../scripts/lib/query-groups.mjs';
import { ELEMENT_TYPES, C4_LABELS } from '../../../scripts/lib/registry.mjs';
import { traversalSpec } from './navigation.mjs';
import { membersOf, unitsOf } from './units.mjs';

/**
 * Display labels of an element, from the same core tables the diagram uses: the ArchiMate type name
 * (singular, as in the diagram's details) and the C4 kind name, or null when it has no C4 kind.
 */
export function labelsOf(ctx, e) {
  const k = ctx.kind(e);
  return { layer: ELEMENT_TYPES[e.type]?.layer, typeLabel: ELEMENT_TYPES[e.type]?.label ?? e.type, c4Label: k ? C4_LABELS[k] ?? k : null };
}

/**
 * Relações diretas por elemento; as de um descendente contam também para o sistema dele (uma vez cada). As aposentadas e
 * as que têm uma ponta aposentada não contam, como nas visões.
 */
function relationCounts(ctx) {
  const counts = new Map();
  const systems = new Map();
  const systemOf = id => {
    if (!systems.has(id)) systems.set(id, ctx.systemOf(id));
    return systems.get(id);
  };
  const add = id => counts.set(id, (counts.get(id) ?? 0) + 1);
  for (const r of filterByStatus(ctx.model).relationships) {
    add(r.from);
    add(r.to);
    // o sistema de cada ponta, quando não é a própria ponta; uma vez só se as duas são do mesmo
    const from = systemOf(r.from);
    const to = systemOf(r.to);
    if (from && from !== r.from && from !== r.to) add(from);
    if (to && to !== from && to !== r.from && to !== r.to) add(to);
  }
  return counts;
}

const startersByModel = new WeakMap();

/** As perguntas prontas da página inicial, sobre a oferta e o sistema de mais relações; calculadas uma vez por modelo. */
function startersOf(ctx) {
  let out = startersByModel.get(ctx.model);
  if (out) return out;
  const counts = relationCounts(ctx);
  const live = [...ctx.model.elements.values()].filter(e => e.status !== 'retired');
  const top = list => list.sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) || a.name.localeCompare(b.name, 'pt'))[0];
  const products = live.filter(e => e.type === 'product');
  const offer = top(products.length ? products : live.filter(e => e.type === 'business-service'));
  const system = top(live.filter(e => ctx.kind(e) === 'softwareSystem' && !e.c4?.external));
  out = [];
  // O gráfico é o "Todos" do menu do elemento: sem a ação, não há o que perguntar.
  for (const [e, mode, title] of [[offer, 'supporters', 'O que sustenta'], [system, 'dependents', 'Quem depende de']]) {
    const spec = e && traversalSpec(ctx, e.id, mode);
    if (spec) out.push({ title: `${title} ${e.name}?`, spec });
  }
  startersByModel.set(ctx.model, out);
  return out;
}

export function catalog(ctx) {
  const { model } = ctx;
  const saved = model.views.map(v => ({ key: v.key, title: v.title ?? v.key, spec: v, saved: true }));
  const keys = new Set(saved.map(v => v.key));
  const suggested = suggestViews(model).filter(v => !keys.has(v.key))
    .map(({ why, ...spec }) => ({ key: spec.key, title: why, spec, saved: false }));
  const members = membersOf(model);
  // `empty`: a unidade não tem nenhum elemento que as visões mostrem
  const elements = [...model.elements.values()].map(e => ({
    id: e.id, name: e.name, type: e.type, layer: e.layer, kind: ctx.kind(e), ...labelsOf(ctx, e), parent: e.parent, group: e.group,
    unit: groupOf(model, e.id), status: e.status, external: !!e.c4?.external,
    ...(e.type === 'grouping' && e.status !== 'retired' && !members.has(e.id) ? { empty: true } : {}),
  }));
  return { id: ctx.id, name: ctx.name, views: [...saved, ...suggested], elements, uses: unitsOf(model).uses, starters: startersOf(ctx) };
}

const norm = s => String(s ?? '').toLowerCase();

export function findElements(ctx, text, limit = 8) {
  const q = norm(text).trim();
  if (!q) return [];
  const out = [];
  for (const e of ctx.model.elements.values()) {
    const name = norm(e.name);
    let score = 0;
    if (name.includes(q) || norm(e.id).includes(q)) {
      // inclusion beats similarity; the larger share of the name it covers, the better
      score = 0.9 + 0.1 * Math.min(1, q.length / Math.max(name.length, 1));
    } else {
      const s = Math.max(similarity(text, e.name ?? ''), ...(e.aliases ?? []).map(a => similarity(text, a)));
      if (s >= 0.5) score = s;
    }
    if (score > 0) out.push({ id: e.id, name: e.name, type: e.type, kind: ctx.kind(e), ...labelsOf(ctx, e), score: Math.round(score * 100) / 100 });
  }
  return out.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, limit);
}
