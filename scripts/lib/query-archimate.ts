// ArchiMate projections: layer viewpoints, anchored traversals (supporters / dependents / both),
// derivation through hidden elements and the impact matrix.
import { LAYER_ORDER, LAYER_LABELS, RELATIONSHIP_TYPES, ELEMENT_TYPES, supportDirection, orientBySupport } from './registry.ts';
import { c4KindOf } from './model.ts';
import { viewError, matchesPattern } from './query-util.ts';
import { groupSpec, groupOf, cutByGroups, cutEdges, frameGroups } from './query-groups.ts';
import { whereSpec, cutByWhere } from './query-where.ts';
import type { Aspect, ElementType, Layer, RelationshipType } from './registry.ts';
import type { Model, ModelElement, ModelRelationship } from './model.ts';
import type { ViewSpec } from './formats.ts';
import type { ViewBase, ViewEdgeBase, ViewNodeBase } from './view-ir.ts';

export type Viewpoint = NonNullable<ViewSpec['viewpoint']>;
export type TraverseMode = 'supporters' | 'dependents' | 'both';
export type Granularity = NonNullable<ViewSpec['granularity']>;
type Role = 'supporter' | 'dependent' | 'both';
/** How a traversal got to an element: from `pred`, through a relationship of type `moveType`. */
export interface Reached { distance: number; role: Role; pred: string; moveType: RelationshipType }
type Info = Reached | { distance: 0; role: 'anchor'; pred?: undefined; moveType?: undefined };
type AccessType = ModelRelationship['accessType'];

export interface ArchimateNode extends ViewNodeBase {
  typeLabel: string; aspect: Aspect; isAnchor: boolean; distance: number | null; role: Info['role'] | null;
  /** Kept by "where" only to frame what matches it. */
  whereFrame?: boolean;
  /** The box it is drawn in, and the description of the relationship that the nesting replaced. */
  nestedIn?: string; nestTip?: string;
}
export interface ArchimateEdge extends ViewEdgeBase {
  type: RelationshipType; derived: boolean; accessType?: AccessType;
  /** From the "parent" of the element, not from a relationship. */
  implicit?: boolean;
  viaIds?: string[]; chain?: RelationshipType[];
}
export interface MatrixRow {
  id: string; name: string; type: ElementType; typeLabel: string; layer: Layer; layerLabel: string;
  role: Info['role']; distance: number; shown: boolean; path: { id: string; name: string; via: RelationshipType }[];
}
export interface Nesting { mode: 'edges' | 'nested'; depth: number | null; except?: string[] }
export interface ArchimateView extends ViewBase {
  notation: 'archimate'; viewpoint: Viewpoint; anchor: string | null; mode: TraverseMode | null; granularity: Granularity;
  layers: Layer[]; nodes: ArchimateNode[]; edges: ArchimateEdge[]; matrix: MatrixRow[] | null; nesting: Nesting;
}
/** An edge as the nesting reads it: of a view or of the model. */
type NestEdge = Pick<ArchimateEdge, 'id' | 'from' | 'to' | 'type'> & { derived?: boolean; label?: string };
interface SupportIndex {
  supporters: Map<string, { id: string; type: RelationshipType }[]>; dependents: Map<string, { id: string; type: RelationshipType }[]>;
  children: Map<string, string[]>; hierarchy: boolean;
}

const VIEWPOINT_LAYERS: Record<Viewpoint, readonly Layer[]> = {
  business: ['business'],
  application: ['application'],
  technology: ['technology', 'physical'],
  strategy: ['strategy'],
  motivation: ['motivation'],
  'implementation-migration': ['implementation'],
  'application-cooperation': ['application'],
  'implementation-deployment': ['application', 'technology', 'physical'],
  layered: LAYER_ORDER,
  impact: LAYER_ORDER,
  'product-support': ['strategy', 'business', 'application', 'technology', 'physical'],
  custom: LAYER_ORDER,
};
const VIEWPOINT_TITLES: Record<Viewpoint, string> = {
  business: 'Camada de Negócio', application: 'Camada de Aplicação', technology: 'Camada de Tecnologia',
  strategy: 'Estratégia', motivation: 'Motivação', 'implementation-migration': 'Implementação e Migração',
  'application-cooperation': 'Cooperação de Aplicações', 'implementation-deployment': 'Implementação e Implantação',
  layered: 'Visão em Camadas', impact: 'Matriz de Impacto', 'product-support': 'Suporte ao Produto', custom: 'Visão Personalizada',
};
const DEFAULT_VIA: readonly RelationshipType[] = ['composition', 'aggregation', 'assignment', 'realization', 'serving', 'access', 'influence'];
const DEFAULT_DEPTH = 12;
const DEFAULT_MODE: Partial<Record<Viewpoint, TraverseMode>> = { impact: 'both', 'product-support': 'supporters' };
const DEFAULT_GRANULARITY: Partial<Record<Viewpoint, Granularity>> = { impact: 'container', 'product-support': 'container' };

export function resolveArchimate(model: Model, spec: ViewSpec, { keep = new Set() }: { keep?: Set<string> } = {}): ArchimateView {
  const viewpoint = spec.viewpoint ?? 'layered';
  if (!VIEWPOINT_LAYERS[viewpoint]) throw viewError('E_VIEW_VIEWPOINT', `viewpoint desconhecido "${viewpoint}"`, `use ${Object.keys(VIEWPOINT_LAYERS).join(' | ')}`);
  const layers = spec.layers ?? VIEWPOINT_LAYERS[viewpoint];
  const types: Set<string> | null = spec.types ? new Set(spec.types.map(t => t.replace(/^archimate:/, ''))) : null;
  const collapse = new Set<string>((spec.collapse || []).map(t => t.replace(/^archimate:/, '')));
  const derive = spec.derive ?? true;
  const kind = (el: ModelElement | null | undefined) => c4KindOf(model, el);
  const excluded = (el: ModelElement) => (spec.exclude || []).some(p => matchesPattern(el, p, kind));
  const allowed = (el: ModelElement) => el.type !== 'grouping' && layers.includes(el.layer) && (!types || types.has(el.type)) && !collapse.has(el.type) && !excluded(el);

  let anchor: ModelElement | null | undefined = null;
  const info = new Map<string, Info>();
  if (spec.anchor) {
    anchor = model.elements.get(spec.anchor);
    if (!anchor) throw viewError('E_UNKNOWN_REF', `anchor "${spec.anchor}" não existe`, 'use o id de um elemento do modelo');
    if (anchor.type === 'grouping') throw viewError('E_VIEW_GROUP', `anchor "${spec.anchor}" é um agrupamento, que não é nó`, 'use groups.only para recortar por agrupamento');
    const mode = spec.traverse?.mode ?? DEFAULT_MODE[viewpoint] ?? 'supporters';
    if (!['supporters', 'dependents', 'both'].includes(mode)) throw viewError('E_VIEW_TRAVERSE', `modo "${mode}" inválido`, 'use supporters | dependents | both');
    const via = new Set<RelationshipType>(spec.traverse?.via ?? (viewpoint === 'impact' ? [...DEFAULT_VIA, 'flow'] : DEFAULT_VIA));
    const maxDepth = spec.traverse?.maxDepth ?? DEFAULT_DEPTH;
    const hierarchy = spec.traverse?.hierarchy ?? true;
    info.set(anchor.id, { distance: 0, role: 'anchor' });
    const index = supportIndex(model, via, hierarchy);
    const s = mode !== 'dependents' ? traverse(model, index, anchor.id, 'supporters', maxDepth) : new Map<string, Reached>();
    const t = mode !== 'supporters' ? traverse(model, index, anchor.id, 'dependents', maxDepth) : new Map<string, Reached>();
    for (const [id, i] of s) info.set(id, i);
    for (const [id, i] of t) {
      const prev = info.get(id);
      if (!prev) info.set(id, i);
      else prev.role = 'both';
    }
  }

  const candidates = anchor ? [...info.keys()].map(id => model.elements.get(id)!) : [...model.elements.values()];
  // C4 granularity: 'component' shows everything; 'container' lifts components to their container and
  // hides a software system whose containers are on the view; 'system' keeps only systems.
  const granularity = spec.granularity ?? DEFAULT_GRANULARITY[viewpoint] ?? 'component';
  if (!['component', 'container', 'system'].includes(granularity)) throw viewError('E_VIEW_GRANULARITY', `granularity "${granularity}" inválida`, 'use component | container | system');
  const candidateIds = new Set(candidates.map(e => e.id));
  const tooFine = (e: ModelElement) => {
    const k = kind(e);
    if (granularity === 'system') return k === 'container' || k === 'component';
    if (granularity === 'container') {
      if (k === 'component') return true;
      if (k === 'softwareSystem') return [...candidateIds].some(id => model.elements.get(id)!.parent === e.id && kind(model.elements.get(id)) === 'container');
    }
    return false;
  };
  const kept = new Set(candidates.filter(e => e.id === anchor?.id || (allowed(e) && !tooFine(e))).map(e => e.id));
  for (const id of spec.include || []) if (model.elements.has(id) && model.elements.get(id)!.type !== 'grouping') kept.add(id);
  const gs = groupSpec(model, spec);
  if (gs.only) {
    const cut = cutByGroups(model, gs, kept, model.relationships, { depth: spec.depth ?? 0, keepIds: anchor ? [anchor.id] : [] });
    for (const id of [...kept]) if (!cut.has(id)) kept.delete(id);
  }
  // The anchor may leave here: roles and distances stay measured from it, without drawing it.
  const where = whereSpec(spec);
  const whereCut = where ? cutByWhere(model, where, kept, { include: spec.include ?? [] }) : null;
  if (whereCut) for (const id of [...kept]) if (!whereCut.kept.has(id)) kept.delete(id);

  // Real + implicit (nesting) edges among kept elements.
  const edges: ArchimateEdge[] = [];
  const pairKey = (a: string, b: string) => `${a}|${b}`;
  const linked = new Set<string>();
  for (const r of model.relationships) {
    if (!kept.has(r.from) || !kept.has(r.to)) continue;
    edges.push({
      id: r.id, from: r.from, to: r.to, type: r.type,
      label: r.description ?? '', technology: r.technology ?? '', accessType: r.accessType,
      derived: false, relIds: [r.id], status: r.status ?? 'active',
    });
    linked.add(pairKey(r.from, r.to)); linked.add(pairKey(r.to, r.from));
  }
  for (const id of kept) {
    const p = model.elements.get(id)!.parent;
    if (p && kept.has(p) && !linked.has(pairKey(p, id))) {
      edges.push({ id: `${p}-composition-${id}`, from: p, to: id, type: 'composition', label: '', technology: '', derived: false, implicit: true, relIds: [] });
      linked.add(pairKey(p, id)); linked.add(pairKey(id, p));
    }
  }

  // The visible element that stands for `id`: itself, or the nearest ancestor when only the granularity hides what is in between.
  // With an anchor, what the traversal did not reach stands for nothing, so siblings do not leak in.
  const stands = new Map<string, string | null>();
  const visibleFor = (id: string): string | null => {
    if (stands.has(id)) return stands.get(id)!;
    let el: ModelElement | null | undefined = anchor && !info.has(id) ? null : model.elements.get(id);
    while (el && !kept.has(el.id)) el = allowed(el) && tooFine(el) ? model.elements.get(el.parent!) : null;
    stands.set(id, el?.id ?? null);
    return stands.get(id)!;
  };
  if (derive && granularity !== 'component') {
    // In a preview, a line that is only on its way out (`keep`) does not stand in for what rises between the same two.
    const live = new Set(edges.filter(e => !e.relIds.length || e.relIds.some(id => !keep.has(id))).flatMap(e => [pairKey(e.from, e.to), pairKey(e.to, e.from)]));
    for (const e of liftEdges(model, kept, live, visibleFor, keep)) {
      edges.push(e);
      linked.add(pairKey(e.from, e.to)); linked.add(pairKey(e.to, e.from));
    }
  }

  // Derived edges: walk the traversal tree through hidden elements back to a visible one, or to the one that stands for it.
  if (anchor && derive) {
    const seen = new Set<string>();
    for (const id of kept) {
      if (id === anchor.id || !info.has(id)) continue;
      const chain: RelationshipType[] = [];
      const via: string[] = [];
      let cur = id;
      let hops = 0;
      while (cur !== anchor.id && hops++ < 64) {
        const i = info.get(cur);
        if (!i?.pred) break;
        chain.push(i.moveType);
        cur = i.pred;
        if (kept.has(cur)) break;
        via.push(cur);
        const stand = granularity === 'component' ? null : visibleFor(cur);
        if (stand && stand !== id) { cur = stand; break; }
      }
      if (via.length === 0 || !kept.has(cur)) continue;
      const type = chain.reduce((w, t) => RELATIONSHIP_TYPES[t].strength < RELATIONSHIP_TYPES[w].strength ? t : w, chain[0]);
      const role = info.get(id)!.role;
      const [supporter, supported] = role === 'dependent' ? [cur, id] : [id, cur];
      const { from, to } = orientBySupport(type, supporter, supported);
      if (linked.has(pairKey(from, to)) || seen.has(pairKey(from, to))) continue;
      seen.add(pairKey(from, to));
      edges.push({
        id: `derived:${from}-${type}-${to}`, from, to, type, derived: true,
        label: '', technology: '', via: via.map(v => model.elements.get(v)!.name), viaIds: via, chain, relIds: [],
      });
    }
  }

  const shownEdges = cutEdges(model, gs, edges);
  const pos = new Map([...model.elements.keys()].map((id, i) => [id, i]));
  const nodes = [...kept].sort((a, b) => pos.get(a)! - pos.get(b)!).map((id): ArchimateNode => {
    const el = model.elements.get(id)!;
    const i = info.get(id);
    return {
      id, name: el.name, type: el.type, typeLabel: ELEMENT_TYPES[el.type].label, layer: el.layer, aspect: el.aspect,
      c4Kind: kind(el), technology: el.technology, description: el.description, tags: el.tags, properties: el.properties,
      ...(whereCut && !whereCut.results.has(id) ? { whereFrame: true } : {}),
      isAnchor: id === anchor?.id, distance: i?.distance ?? null, role: i?.role ?? null, inferred: !!el.inferred, status: el.status ?? 'active', statusReason: el.statusReason,
      ...(groupOf(model, id) ? { group: groupOf(model, id)! } : {}),
    };
  });
  const groups = frameGroups(model, gs, nodes);
  const nesting = nestingSpec(spec.nesting);
  let outEdges = shownEdges;
  for (const x of nesting.except ?? []) {
    if (!model.elements.has(x)) throw viewError('E_UNKNOWN_REF', `nesting.except "${x}" não existe`, 'use ids de elementos do modelo');
  }
  if (nesting.mode === 'nested' || nesting.except) {
    const n = nestElements(new Set(nodes.map(x => x.id)), shownEdges, model, nesting);
    outEdges = shownEdges.filter(e => !n.replaced.has(e.id));
    for (const node of nodes) {
      if (n.nestedIn.has(node.id)) node.nestedIn = n.nestedIn.get(node.id);
      if (n.tips.has(node.id)) node.nestTip = n.tips.get(node.id);
    }
  }
  const presentLayers = LAYER_ORDER.filter(l => nodes.some(n => n.layer === l));

  let matrix: MatrixRow[] | null = null;
  if (anchor && ((spec.output || []).includes('matrix') || viewpoint === 'impact')) {
    matrix = [...info.entries()].filter(([id]) => id !== anchor.id).map(([id, i]) => {
      const el = model.elements.get(id)!;
      const path: MatrixRow['path'] = [];
      let cur: string | undefined = id;
      while (cur && cur !== anchor.id) { path.unshift({ id: cur, name: model.elements.get(cur)!.name, via: info.get(cur)!.moveType! }); cur = info.get(cur)!.pred; }
      return {
        id, name: el.name, type: el.type, typeLabel: ELEMENT_TYPES[el.type].label, layer: el.layer, layerLabel: LAYER_LABELS[el.layer],
        role: i.role, distance: i.distance, shown: kept.has(id), path,
      };
    }).sort((a, b) => (a.role === b.role ? 0 : a.role === 'dependent' ? -1 : 1)
      || LAYER_ORDER.indexOf(a.layer) - LAYER_ORDER.indexOf(b.layer) || a.distance - b.distance || a.name.localeCompare(b.name));
  }

  return {
    key: spec.key, notation: 'archimate', viewpoint,
    title: spec.title ?? `${VIEWPOINT_TITLES[viewpoint]}${anchor ? ` — ${anchor.name}` : ''}`,
    description: spec.description ?? '',
    anchor: anchor?.id ?? null,
    mode: anchor ? (spec.traverse?.mode ?? DEFAULT_MODE[viewpoint] ?? 'supporters') : null,
    granularity,
    animation: spec.animation ?? (anchor ? 'impact' : 'layers'),
    direction: 'DOWN',
    layout: spec.layout ?? null,
    layers: presentLayers, nodes, edges: outEdges, matrix,
    nesting,
    ...(groups ? { groups } : {}),
    ...(whereCut ? { whereResults: nodes.filter(n => whereCut.results.has(n.id)).map(n => n.id) } : {}),
  };
}

/**
 * Derived edges for the relationships with an end the granularity hides, moved to the element that stands for it: one per
 * pair of elements not yet `linked`, the strongest (the first of the model when they tie), with the ids of all that rose to
 * it in `relIds`. A relationship a preview shows only because it is leaving (`keep`) gives way to one that stays.
 */
function liftEdges(model: Model, kept: Set<string>, linked: Set<string>, visibleFor: (id: string) => string | null, keep: Set<string>): ArchimateEdge[] {
  const within = (id: string, box: string) => { for (let el = model.elements.get(id); el; el = model.elements.get(el.parent!)) if (el.id === box) return true; return false; };
  const best = new Map<string, { rel: ModelRelationship; from: string; to: string; relIds: string[]; accessType: AccessType }>(); // by pair
  for (const r of model.relationships) {
    if (kept.has(r.from) && kept.has(r.to)) continue;
    const from = visibleFor(r.from), to = visibleFor(r.to);
    if (!from || !to || linked.has(`${from}|${to}`) || within(from, to) || within(to, from)) continue;
    const pair = from < to ? `${from}|${to}` : `${to}|${from}`;
    const prev = best.get(pair);
    const relIds = [...(prev?.relIds ?? []), r.id];
    const rank = (x: ModelRelationship) => (keep.has(x.id) ? 0 : 100) + RELATIONSHIP_TYPES[x.type].strength;
    if (prev && rank(prev.rel) >= rank(r)) {
      prev.relIds = relIds;
      if (r.type === 'access' && rank(prev.rel) === rank(r) && prev.accessType !== r.accessType) prev.accessType = 'readwrite';
    } else best.set(pair, { rel: r, from, to, relIds, accessType: r.accessType });
  }
  return [...best.values()].map(({ rel, from, to, relIds, accessType }) => {
    const viaIds = [rel.from, rel.to].filter(id => !kept.has(id));
    return {
      id: `derived:${from}-${rel.type}-${to}`, from, to, type: rel.type, derived: true, ...(accessType ? { accessType } : {}),
      label: '', technology: '', via: viaIds.map(v => model.elements.get(v)!.name), viaIds, chain: [rel.type], relIds,
    };
  });
}

/** The view's nesting ("edges" by default): { mode, depth, except? } with depth null = every level. */
export function nestingSpec(v: ViewSpec['nesting']): Nesting {
  if (v === undefined || v === 'edges') return { mode: 'edges', depth: null };
  if (v === 'nested') return { mode: 'nested', depth: null };
  const exceptOk = (x: unknown) => x === undefined || (Array.isArray(x) && x.every(i => typeof i === 'string'));
  if (v && typeof v === 'object' && ['edges', 'nested'].includes(v.mode) && (v.depth === undefined || (Number.isInteger(v.depth) && v.depth >= 1)) && exceptOk(v.except)) {
    return { mode: v.mode, depth: v.mode === 'nested' ? v.depth ?? null : null, ...(v.except?.length ? { except: [...new Set(v.except)] } : {}) };
  }
  throw viewError('E_VIEW_NESTING', `"nesting" inválido: ${JSON.stringify(v)}`, 'use "edges", "nested" ou { "mode": "nested", "depth": 1, "except": ["id"] }');
}

const NESTING = new Set<RelationshipType>(['composition', 'aggregation']);

/** The visual parent of each shown element: its parent, else the first composition/aggregation from a shown element (never making a cycle). */
function parentsAndMade(kept: Set<string>, edges: NestEdge[], model: Model) {
  const vparent = new Map<string, string>();
  const made = new Map<string, NestEdge>(); // child → edge that the nesting replaces
  const holds = (a: string, b: string) => { for (let c: string | undefined = a; c != null; c = vparent.get(c)) if (c === b) return true; return false; };
  for (const id of kept) {
    const p = model.elements.get(id)?.parent;
    if (p && kept.has(p)) vparent.set(id, p);
  }
  for (const e of edges) {
    if (e.derived || !NESTING.has(e.type) || !kept.has(e.from) || !kept.has(e.to)) continue;
    if (vparent.get(e.to) === e.from) { if (!made.has(e.to)) made.set(e.to, e); continue; }
    if (!vparent.has(e.to) && !holds(e.from, e.to)) { vparent.set(e.to, e.from); made.set(e.to, e); }
  }
  return { vparent, made };
}

/** Map child → visual parent (the hierarchy, else the first composition/aggregation without a cycle). */
export function visualParents(kept: Set<string>, edges: NestEdge[], model: Model): Map<string, string> {
  return parentsAndMade(kept, edges, model).vparent;
}

/**
 * Who sits inside whom on the view. Up to `depth` an element sits in its visual parent; deeper, in the box of its
 * nearest ancestor that still nests (next to its parent, linked by the diamond). `except` lists the parents that do
 * the opposite of `mode`: in "nested" they do not hold their children; in "edges" they are the only ones that do.
 * `replaced`: edges the nesting draws instead; `tips`: their descriptions, for the child's tooltip.
 */
export function nestElements(kept: Set<string>, edges: NestEdge[], model: Model, { depth, mode = 'nested', except = [] }: Partial<Nesting>): { nestedIn: Map<string, string>; replaced: Set<string>; tips: Map<string, string>; level: Map<string, number> } {
  const { vparent, made } = parentsAndMade(kept, edges, model);
  const exc = new Set(except);
  const holdsKids = (p: string) => (mode === 'nested' ? !exc.has(p) : exc.has(p));
  const level = new Map<string, number>();
  const levelOf = (id: string): number => {
    if (level.has(id)) return level.get(id)!;
    level.set(id, 0);
    const n = vparent.has(id) ? levelOf(vparent.get(id)!) + 1 : 0;
    level.set(id, n);
    return n;
  };
  for (const id of kept) levelOf(id);
  const nestedIn = new Map<string, string>();
  const replaced = new Set<string>();
  const tips = new Map<string, string>();
  const boxOf = (id: string): string | null => {
    if (!vparent.has(id)) return null;
    const p = vparent.get(id)!;
    return holdsKids(p) && (depth == null || level.get(id)! <= depth) ? p : boxOf(p);
  };
  for (const id of kept) {
    const box = boxOf(id);
    if (box) nestedIn.set(id, box);
    if (box && box === vparent.get(id) && made.has(id)) {
      const e = made.get(id)!;
      replaced.add(e.id);
      if (e.label) tips.set(id, e.label);
    }
  }
  return { nestedIn, replaced, tips, level };
}

/** What `traverse` walks: the support edges of `via` in both directions and, with `hierarchy`, the parts of each whole. */
function supportIndex(model: Model, via: Set<RelationshipType>, hierarchy: boolean): SupportIndex {
  const supporters: SupportIndex['supporters'] = new Map(); // by the supported
  const dependents: SupportIndex['dependents'] = new Map(); // by the supporter
  const push = <V>(m: Map<string, V[]>, k: string, v: V) => { const list = m.get(k); if (list) list.push(v); else m.set(k, [v]); };
  for (const r of model.relationships) {
    if (!via.has(r.type)) continue;
    const d = supportDirection(r);
    if (!d) continue;
    push(supporters, d[1], { id: d[0], type: r.type });
    push(dependents, d[0], { id: d[1], type: r.type });
  }
  const children = new Map<string, string[]>();
  if (hierarchy) for (const e of model.elements.values()) if (e.parent) push(children, e.parent, e.id);
  return { supporters, dependents, children, hierarchy };
}

/**
 * The supporters and the dependents of any element of `model`, as an anchored view with the default traversal finds them, for
 * who asks about many: the model is indexed once.
 */
export function supportReach(model: Model): (id: string) => { supporters: Map<string, Reached>; dependents: Map<string, Reached> } {
  const index = supportIndex(model, new Set(DEFAULT_VIA), true);
  return id => ({
    supporters: traverse(model, index, id, 'supporters', DEFAULT_DEPTH),
    dependents: traverse(model, index, id, 'dependents', DEFAULT_DEPTH),
  });
}

/**
 * BFS from `start` along the support edges of `index` (see supportIndex). Nesting counts as composition: a part supports its whole.
 * Moving to the whole for context is always allowed, but after an upward hop we never descend
 * again, so the siblings of a part do not leak into the result.
 */
function traverse(model: Model, index: SupportIndex, start: string, mode: 'supporters' | 'dependents', maxDepth: number): Map<string, Reached> {
  const { children, hierarchy } = index;
  const linked = index[mode];
  const role = mode === 'supporters' ? 'supporter' : 'dependent';
  const found = new Map<string, Reached>();
  const expanded = new Set<string>(); // reached by a way that may still descend
  const expandedUp = new Set<string>(); // reached by an upward hop
  let frontier = [{ id: start, cameUp: false }];
  for (let d = 1; d <= maxDepth && frontier.length; d++) {
    const next: typeof frontier = [];
    for (const { id, cameUp } of frontier) {
      if (expanded.has(id) || (cameUp && expandedUp.has(id))) continue;
      (cameUp ? expandedUp : expanded).add(id);
      const moves: { id: string; type: RelationshipType; up: boolean }[] = (linked.get(id) || []).map(n => ({ id: n.id, type: n.type, up: false }));
      const parent = model.elements.get(id)!.parent;
      if (hierarchy && parent) moves.push({ id: parent, type: 'composition', up: true });
      if (hierarchy && !cameUp) for (const c of children.get(id) || []) moves.push({ id: c, type: 'composition', up: false });
      for (const mv of moves) {
        if (mv.id === start) continue;
        if (!found.has(mv.id)) found.set(mv.id, { distance: d, role, pred: id, moveType: mv.type });
        next.push({ id: mv.id, cameUp: mv.up });
      }
    }
    frontier = next;
  }
  return found;
}

export const ARCHIMATE_VIEWPOINTS: string[] = Object.keys(VIEWPOINT_LAYERS);
