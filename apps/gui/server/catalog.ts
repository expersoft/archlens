// What the GUI lists for a base: its views (saved and suggested) and its elements; plus search by name.
import { suggestViews, filterByStatus, similarity, groupOf, ELEMENT_TYPES, C4_LABELS } from '../../../scripts/lib/index.ts';
import { traversalSpec } from './navigation.ts';
import { membersOf, unitsOf } from './units.ts';
import type { C4Kind, ElementType, Layer, ModelElement, SpecInput, Status } from '../../../scripts/lib/index.ts';
import type { BaseContext } from './bases.ts';
import type { NavContext } from './navigation.ts';

export interface ElementLabels { layer?: Layer; typeLabel: string; c4Label: string | null }
export interface CatalogView { key: string; title: string; spec: SpecInput; saved: boolean }
/** How a draft leaves an element: new, changed, or gone (removed or retired). */
export type Mark = '+' | '~' | '−';
export interface CatalogElement extends ElementLabels {
  id: string; name: string; type: ElementType; kind: C4Kind | null; parent: string | null; group: string | null;
  /** The unit it belongs to, its own or inherited; `empty`: a unit with nothing the views show. */
  unit: string | null; status: Status; external: boolean; empty?: boolean;
  /** Only in the catalog of a draft, on what it touches. */
  change?: Mark;
}
/** A ready question of the home page. */
export interface Starter { title: string; spec: SpecInput }
export interface Catalog {
  id: string; name: string; views: CatalogView[]; elements: CatalogElement[]; uses: Record<string, string[]>; starters: Starter[];
}
/** `score`: 0 to 1, how close the name is to what was searched. */
export interface FoundElement extends ElementLabels { id: string; name: string; type: ElementType; kind: C4Kind | null; score: number }

/**
 * Display labels of an element, from the same core tables the diagram uses: the ArchiMate type name
 * (singular, as in the diagram's details) and the C4 kind name, or null when it has no C4 kind.
 */
export function labelsOf(ctx: Pick<NavContext, 'kind'>, e: ModelElement): ElementLabels {
  const k = ctx.kind(e);
  return { layer: ELEMENT_TYPES[e.type]?.layer, typeLabel: ELEMENT_TYPES[e.type]?.label ?? e.type, c4Label: k ? C4_LABELS[k] ?? k : null };
}

/**
 * Relações diretas por elemento; as de um descendente contam também para o sistema dele (uma vez cada). As aposentadas e
 * as que têm uma ponta aposentada não contam, como nas visões.
 */
function relationCounts(ctx: NavContext) {
  const counts = new Map<string, number>();
  const systems = new Map<string, string | null>();
  const systemOf = (id: string) => {
    if (!systems.has(id)) systems.set(id, ctx.systemOf(id));
    return systems.get(id);
  };
  const add = (id: string) => counts.set(id, (counts.get(id) ?? 0) + 1);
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

const startersByModel = new WeakMap<BaseContext['model'], Starter[]>();

/** As perguntas prontas da página inicial, sobre a oferta e o sistema de mais relações; calculadas uma vez por modelo. */
function startersOf(ctx: NavContext): Starter[] {
  let out = startersByModel.get(ctx.model);
  if (out) return out;
  const counts = relationCounts(ctx);
  const live = [...ctx.model.elements.values()].filter(e => e.status !== 'retired');
  const top = (list: ModelElement[]): ModelElement | undefined => list.sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) || a.name.localeCompare(b.name, 'pt'))[0];
  const products = live.filter(e => e.type === 'product');
  const offer = top(products.length ? products : live.filter(e => e.type === 'business-service'));
  const system = top(live.filter(e => ctx.kind(e) === 'softwareSystem' && !e.c4?.external));
  out = [];
  // O gráfico é o "Todos" do menu do elemento: sem a ação, não há o que perguntar.
  for (const [e, mode, title] of [[offer, 'supporters', 'O que sustenta'], [system, 'dependents', 'Quem depende de']] as const) {
    const spec = e && traversalSpec(ctx, e.id, mode);
    if (spec) out.push({ title: `${title} ${e.name}?`, spec });
  }
  startersByModel.set(ctx.model, out);
  return out;
}

export function catalog(ctx: BaseContext): Catalog {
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

const norm = (s: unknown) => String(s ?? '').toLowerCase();

/** As many ends of a relationship as the search for one lists, and one more: there are others. */
export const ENDS_MAX = 51;
/** `ends`: only what a relationship may have at its end, and those with the same name are found by where they are too ("api loja"). */
export function findElements(ctx: NavContext, text: string, limit = 8, ends = false): FoundElement[] {
  const q = norm(text).trim();
  if (!q) return [];
  const words = q.split(/\s+/), { elements } = ctx.model;
  const placed = (e: ModelElement) => { const own = norm(e.name), all = `${own} ${[e.parent, e.group].map(id => norm(id && elements.get(id)?.name)).join(' ')}`; return words.length > 1 && words.some(w => own.includes(w)) && words.every(w => all.includes(w)); };
  const out: FoundElement[] = [];
  for (const e of ctx.model.elements.values()) {
    if (ends && e.type === 'grouping') continue;
    const name = norm(e.name);
    let score = 0;
    if (name.includes(q) || norm(e.id).includes(q)) {
      // inclusion beats similarity; the larger share of the name it covers, the better
      score = 0.9 + 0.1 * Math.min(1, q.length / Math.max(name.length, 1));
    } else if (ends && placed(e)) score = 1; // all that was written is said of it
    else {
      const s = Math.max(similarity(text, e.name ?? ''), ...(e.aliases ?? []).map(a => similarity(text, a)));
      if (s >= 0.5) score = s;
    }
    if (score > 0) out.push({ id: e.id, name: e.name, type: e.type, kind: ctx.kind(e), ...labelsOf(ctx, e), score: Math.round(score * 100) / 100 });
  }
  return out.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, limit);
}
