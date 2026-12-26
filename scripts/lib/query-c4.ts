// C4 projections: landscape, context, container, component, dynamic — with focus, lifting and filters.
import { c4KindOf, c4Orientation, childrenOf, ancestors } from './model.ts';
import { C4_LABELS, STORE_TAGS } from './registry.ts';
import { viewError, matchesPattern } from './query-util.ts';
import { groupSpec, groupOf, cutByGroups, cutEdges, frameGroups } from './query-groups.ts';
import { whereSpec, cutByWhere } from './query-where.ts';
import type { C4Kind, ElementType, Status } from './registry.ts';
import type { Model, ModelElement, ModelRelationship } from './model.ts';
import type { ViewSpec } from './formats.ts';
import type { ViewBase, ViewEdgeBase, ViewNodeBase } from './view-ir.ts';

export type C4Level = NonNullable<ViewSpec['level']>;
export interface C4Node extends ViewNodeBase {
  c4Label: string | null; external: boolean; queue: boolean; database: boolean;
  /** The open boundary it sits in; `parentName` tells where one outside of them comes from. */
  boundary: string | null; parentName: string | null; isScope: boolean; isFocus: boolean;
}
/** One line per pair of visible elements (one per step in a dynamic view), whatever the number of relationships. */
export interface C4Edge extends ViewEdgeBase { type: 'uses'; status: Status; count: number; step?: number }
export interface C4Boundary { id: string; name: string; c4Kind: C4Kind | null; c4Label: string; group?: string }
export interface C4View extends ViewBase {
  notation: 'c4'; level: C4Level; scope: string | null;
  nodes: C4Node[]; edges: C4Edge[]; boundaries: C4Boundary[];
  /** A dynamic view does not apply "where". */
  whereIgnored?: true;
}
interface LiftedEdge {
  id: string; from: string; to: string; type: 'uses'; descriptions: string[]; technologies: string[]; relIds: string[]; count: number;
  statuses?: Status[]; step?: number; direct?: boolean; via?: string[];
}

// Tags that draw a C4 element as a message queue/topic (horizontal cylinder, like C4-PlantUML ContainerQueue).
const QUEUE_TAGS = ['queue', 'topic', 'messaging'];

const LEVEL_TITLES: Record<C4Level, string> = { landscape: 'System Landscape', context: 'System Context', container: 'Container', component: 'Component', dynamic: 'Dynamic' };

// Behaviour and interfaces of an application: a C4 arrow to or from one of them is an arrow to or from its owner.
const INTERMEDIARY = new Set<ElementType | undefined>(['application-service', 'application-interface', 'application-function', 'application-process']);
const OWNING = new Set(['realization', 'assignment', 'composition']);

/** intermediary id → the C4 elements that own it (realize, are assigned to or compose it), through chains of intermediaries. */
export function intermediaryOwners(model: Model): Map<string, string[]> {
  const direct = new Map<string, string[]>();
  const add = (x: string, o: string) => { if (!direct.has(x)) direct.set(x, []); if (!direct.get(x)!.includes(o)) direct.get(x)!.push(o); };
  for (const r of model.relationships) if (OWNING.has(r.type) && INTERMEDIARY.has(model.elements.get(r.to)?.type)) add(r.to, r.from);
  for (const e of model.elements.values()) if (INTERMEDIARY.has(e.type) && e.parent) add(e.id, e.parent);
  const resolve = (x: string, seen: Set<string>): string[] => {
    const out: string[] = [];
    for (const o of direct.get(x) ?? []) {
      const el = model.elements.get(o);
      if (el?.c4) { if (!out.includes(o)) out.push(o); continue; }
      if (INTERMEDIARY.has(el?.type) && !seen.has(o)) for (const y of resolve(o, new Set([...seen, o]))) if (!out.includes(y)) out.push(y);
    }
    return out;
  };
  const owners = new Map<string, string[]>();
  for (const x of direct.keys()) { const o = resolve(x, new Set([x])); if (o.length) owners.set(x, o); }
  return owners;
}

export function resolveC4(model: Model, spec: ViewSpec): C4View {
  const level = spec.level ?? 'context';
  if (!LEVEL_TITLES[level]) throw viewError('E_VIEW_LEVEL', `nível C4 desconhecido "${level}"`, 'use landscape | context | container | component | dynamic');
  const kind = (el: ModelElement | null | undefined) => c4KindOf(model, el);
  const topLevel = [...model.elements.values()].filter(e => !e.parent && ['person', 'softwareSystem'].includes(kind(e)!));

  let scope: ModelElement | null | undefined = null;
  if (level !== 'landscape') {
    if (!spec.scope) throw viewError('E_VIEW_SCOPE', `a visão C4 "${level}" precisa de "scope"`, level === 'component' ? 'informe o id de um container' : 'informe o id de um software system');
    scope = model.elements.get(spec.scope);
    if (!scope) throw viewError('E_UNKNOWN_REF', `scope "${spec.scope}" não existe`, 'use o id de um elemento do modelo');
  }

  const gs = groupSpec(model, spec);
  const where = whereSpec(spec);

  // Which elements may appear, and which of them sit inside the opened boundary.
  const visible = new Set<string>();
  const internal = new Set<string>();
  let boundary: ModelElement | null = null;
  let dynamicDepth: C4Level = level;
  if (level === 'dynamic') dynamicDepth = kind(scope) === 'container' ? 'component' : 'container';

  const effective = level === 'dynamic' ? dynamicDepth : level;
  if (effective === 'landscape' || effective === 'context') {
    topLevel.forEach(e => visible.add(e.id));
  } else if (effective === 'container') {
    if (kind(scope) !== 'softwareSystem') throw viewError('E_VIEW_SCOPE', `scope "${scope!.id}" não é um software system`, 'a visão de containers abre um software system');
    childrenOf(model, scope!.id).filter(c => kind(c) === 'container').forEach(c => { visible.add(c.id); internal.add(c.id); });
    topLevel.filter(e => e.id !== scope!.id).forEach(e => visible.add(e.id));
    boundary = scope!;
  } else if (effective === 'component') {
    if (kind(scope) !== 'container') throw viewError('E_VIEW_SCOPE', `scope "${scope!.id}" não é um container`, 'a visão de componentes abre um container');
    childrenOf(model, scope!.id).filter(c => kind(c) === 'component').forEach(c => { visible.add(c.id); internal.add(c.id); });
    const system = scope!.parent;
    if (system) childrenOf(model, system).filter(c => c.id !== scope!.id && kind(c) === 'container').forEach(c => visible.add(c.id));
    topLevel.filter(e => e.id !== system).forEach(e => visible.add(e.id));
    boundary = scope!;
  }

  // expand: also open other software systems (container level), each in its own boundary.
  const boundaryOf = new Map<string, ModelElement>();
  const expanded: ModelElement[] = [];
  if (spec.expand?.length) {
    if (effective !== 'container') throw viewError('E_VIEW_SCOPE', '"expand" só vale em visões container e dynamic com scope num software system', 'remova "expand" ou mude o scope');
    for (const sid of spec.expand) {
      const sys = model.elements.get(sid);
      if (!sys) throw viewError('E_UNKNOWN_REF', `expand "${sid}" não existe`, 'use o id de um software system');
      if (kind(sys) !== 'softwareSystem') throw viewError('E_VIEW_SCOPE', `expand "${sid}" não é um software system`, 'expand abre software systems');
      if (sid === scope!.id) continue;
      visible.delete(sid);
      childrenOf(model, sid).filter(c => kind(c) === 'container').forEach(c => { visible.add(c.id); boundaryOf.set(c.id, sys); });
      expanded.push(sys);
    }
  }

  const rep = (id: string) => [id, ...ancestors(model, id)].find(x => visible.has(x));
  const excluded = (id: string) => (spec.exclude || []).some(p => matchesPattern(model.elements.get(id), p, kind));
  for (const id of [...visible]) if (excluded(id)) { visible.delete(id); internal.delete(id); }

  // Lift relationships to the visible level and aggregate parallel ones.
  const edgeMap = new Map<string, LiftedEdge>();
  const addEdge = (a: string, b: string, rel: ModelRelationship | null | undefined, extra: { step?: number } = {}) => {
    const key = extra.step ? `step-${extra.step}` : `${a}->${b}`;
    let e = edgeMap.get(key);
    if (!e) { e = { id: key, from: a, to: b, type: 'uses', descriptions: [], technologies: [], relIds: [], count: 0, ...extra }; edgeMap.set(key, e); }
    e.count++;
    if (rel) {
      e.relIds.push(rel.id);
      (e.statuses ??= []).push(rel.status ?? 'active');
      if (rel.description && !e.descriptions.includes(rel.description)) e.descriptions.push(rel.description);
      if (rel.technology && !e.technologies.includes(rel.technology)) e.technologies.push(rel.technology);
    }
    return e;
  };

  if (level === 'dynamic') {
    // The nth step over the same pair uses the nth parallel relationship (e.g. POST /balances, then /operations).
    const seenPairs = new Map<string, number>();
    if (spec.steps && !Array.isArray(spec.steps)) throw viewError('E_VIEW_STEP', '"steps" não é uma lista', 'use uma lista de { "from", "to", "description" } ou { "rel" }');
    (spec.steps || []).forEach((s, i) => {
      if (!s || typeof s !== 'object') throw viewError('E_VIEW_STEP', `passo ${i + 1} não é um objeto`, 'use { "from", "to", "description" } ou { "rel" }');
      let rel: ModelRelationship | null | undefined = null;
      if (s.rel) rel = model.relationships.find(r => r.id === s.rel);
      else {
        const pair = model.relationships.filter(r => { const o = c4Orientation(r); return o && o.from === s.from && o.to === s.to; });
        const nth = seenPairs.get(`${s.from}>${s.to}`) ?? 0;
        seenPairs.set(`${s.from}>${s.to}`, nth + 1);
        rel = pair[nth] ?? pair[0];
      }
      const o = rel && c4Orientation(rel); // null for a structural relationship: it says nothing of who calls whom
      if (rel && !o && (s.from == null || s.to == null)) {
        throw viewError('E_VIEW_STEP', `passo ${i + 1} usa a relação "${s.rel}" (${rel.type}), que não tem sentido de interação`, 'informe "from" e "to" no passo, ou use em "rel" uma relação de uso ou de fluxo');
      }
      const from = (s.from ?? o?.from)!, to = (s.to ?? o?.to)!; // one that is missing is refused below
      for (const x of [from, to]) if (!model.elements.has(x)) throw viewError('E_UNKNOWN_REF', `passo ${i + 1} referencia "${x}", que não existe`, 'use ids de elementos ou "rel" com o id de um relacionamento');
      const a = rep(from), b = rep(to);
      if (!a || !b) throw viewError('E_VIEW_STEP', `passo ${i + 1} (${from} → ${to}) não é visível nesta visão`, 'confira o scope da visão dinâmica');
      const e = addEdge(a, b, rel, { step: i + 1 });
      if (s.description) e.descriptions = [s.description];
      if (s.technology) e.technologies = [s.technology];
    });
  } else {
    const owners = spec.derive === false ? new Map<string, string[]>() : intermediaryOwners(model);
    const ends = (id: string) => (INTERMEDIARY.has(model.elements.get(id)?.type) ? owners.get(id) ?? [] : [id]);
    for (const r of model.relationships) {
      const o = c4Orientation(r);
      if (!o) continue;
      const via = [o.from, o.to].filter(id => INTERMEDIARY.has(model.elements.get(id)?.type)).map(id => model.elements.get(id)!.name);
      for (const f of ends(o.from)) for (const t of ends(o.to)) {
        const a = rep(f), b = rep(t);
        if (!a || !b || a === b) continue;
        const e = addEdge(a, b, r);
        if (!via.length) { e.direct = true; continue; }
        e.via = [...new Set([...(e.via ?? []), ...via])];
        if (!r.description && !e.descriptions.includes(via[0])) e.descriptions.push(via[0]);
      }
    }
  }
  const edges = [...edgeMap.values()];

  // Decide which nodes to show.
  let nodes: Set<string>;
  if (level === 'landscape') {
    nodes = new Set(visible);
  } else if (level === 'context') {
    nodes = new Set([scope!.id]);
    for (const e of edges) {
      if (e.from === scope!.id) nodes.add(e.to);
      if (e.to === scope!.id) nodes.add(e.from);
    }
  } else if (level === 'dynamic') {
    nodes = new Set(edges.flatMap(e => [e.from, e.to]));
  } else {
    nodes = new Set(internal);
    for (const e of edges) {
      if (internal.has(e.from)) nodes.add(e.to);
      if (internal.has(e.to)) nodes.add(e.from);
    }
  }
  for (const id of spec.include || []) {
    const r = model.elements.has(id) ? rep(id) : null;
    if (r) nodes.add(r);
  }

  // Dynamic steps are authored, so the group cut does not apply there (frames still do). The context scope and the
  // inside of the opened boundary always stay.
  if (level !== 'dynamic') {
    const keepIds = level === 'context' ? [scope!.id] : [...internal];
    nodes = cutByGroups(model, gs, nodes, edges, { depth: spec.focus?.length ? 0 : (spec.depth ?? 0), keepIds });
  }

  // Stricter than the group cut: neither the scope nor the inside of the boundary is kept. Dynamic steps stay authored.
  const whereCut = where && level !== 'dynamic' ? cutByWhere(model, where, nodes, { include: (spec.include || []).map(rep) as string[] }) : null;
  if (whereCut) nodes = whereCut.kept;

  // Focus: keep the neighbourhood (undirected) of the focused elements up to `depth`.
  const focus = new Set<string>();
  if (spec.focus?.length) {
    for (const f of spec.focus) {
      if (!model.elements.has(f)) throw viewError('E_UNKNOWN_REF', `focus "${f}" não existe`, 'use ids de elementos do modelo');
      const r = rep(f);
      if (r) focus.add(r);
    }
    const depth = spec.depth ?? 1;
    const keep = new Set(focus);
    let frontier = [...focus];
    for (let d = 0; d < depth; d++) {
      const next: string[] = [];
      for (const e of edges) {
        if (!nodes.has(e.from) || !nodes.has(e.to)) continue;
        if (frontier.includes(e.from) && !keep.has(e.to)) { keep.add(e.to); next.push(e.to); }
        if (frontier.includes(e.to) && !keep.has(e.from)) { keep.add(e.from); next.push(e.from); }
      }
      frontier = next;
    }
    nodes = new Set([...nodes].filter(n => keep.has(n)));
  }

  const outEdges = cutEdges(model, gs, edges.filter(e => nodes.has(e.from) && nodes.has(e.to))).map((e): C4Edge => ({
    id: e.id, from: e.from, to: e.to, type: 'uses',
    label: e.descriptions.length > 2 ? `${e.descriptions.length} interações: ${e.descriptions.join('; ')}` : e.descriptions.join('; '),
    technology: e.technologies.join(', '),
    status: e.statuses?.length && e.statuses.every(s => s === 'draft') ? 'draft' : 'active',
    count: e.count, relIds: e.relIds,
    ...(e.via && !e.direct ? { derived: true, via: e.via } : {}), ...(e.step ? { step: e.step } : {}),
  }));

  const pos = new Map([...model.elements.keys()].map((id, i) => [id, i]));
  const outNodes = [...nodes].sort((a, b) => pos.get(a)! - pos.get(b)!).map((id): C4Node => {
    const el = model.elements.get(id)!;
    const k = kind(el);
    const parent = el.parent ? model.elements.get(el.parent) : null;
    return {
      id, name: el.name, type: el.type, layer: el.layer, c4Kind: k,
      c4Label: C4_LABELS[k!] ?? k,
      technology: el.technology, description: el.description, tags: el.tags, properties: el.properties,
      external: !!el.c4?.external,
      queue: el.tags.some(t => QUEUE_TAGS.includes(t.toLowerCase())),
      database: !el.tags.some(t => QUEUE_TAGS.includes(t.toLowerCase())) && el.tags.some(t => STORE_TAGS.includes(t.toLowerCase())),
      boundary: internal.has(id) ? boundary!.id : boundaryOf.get(id)?.id ?? null,
      parentName: !internal.has(id) && !boundaryOf.has(id) && parent && k !== 'person' && k !== 'softwareSystem' ? parent.name : null,
      isScope: scope?.id === id,
      isFocus: focus.has(id),
      inferred: !!el.inferred, status: el.status ?? 'active', statusReason: el.statusReason,
      ...(groupOf(model, id) ? { group: groupOf(model, id)! } : {}),
    };
  });

  const boundaries = [boundary, ...expanded].filter((b): b is ModelElement => (b && outNodes.some(n => n.boundary === b.id)) as boolean)
    .map(b => ({ id: b.id, name: b.name, c4Kind: kind(b), c4Label: C4_LABELS[kind(b)!], ...(groupOf(model, b.id) ? { group: groupOf(model, b.id)! } : {}) }));
  const groups = frameGroups(model, gs, [...outNodes, ...boundaries]);

  return {
    key: spec.key, notation: 'c4', level,
    title: spec.title ?? `${LEVEL_TITLES[level]}${scope ? ` — ${scope.name}` : ''}`,
    description: spec.description ?? '',
    scope: scope?.id ?? null,
    animation: spec.animation ?? (level === 'dynamic' ? 'story' : 'trace'),
    direction: spec.layout?.direction ?? spec.direction as string | undefined ?? 'RIGHT',
    layout: spec.layout ?? null,
    nodes: outNodes, edges: outEdges, boundaries,
    ...(groups ? { groups } : {}),
    ...(whereCut ? { whereResults: outNodes.filter(n => whereCut.results.has(n.id)).map(n => n.id) } : {}),
    ...(where && !whereCut ? { whereIgnored: true } : {}),
  };
}
