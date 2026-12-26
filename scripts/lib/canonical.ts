// The only reader of the free vocabulary: c4:* types, archimate:* prefixes, "uses", nested "children" and the
// "archimate" override. Prompts, deltas and 1.x bases go through here; everything else reads the 2.0 format
// (ArchiMate types, c4.kind, flat "parent", ArchiMate relationships). Pure.
import { ELEMENT_TYPES, RELATIONSHIP_TYPES, STORE_TAGS } from './registry.ts';
import { orderDelta } from './raw-tree.ts';
import type { C4Kind, ElementType, RelationshipType } from './registry.ts';
import type { DeltaElement, DeltaRelationship, RawModel } from './formats.ts';

/** A 1.x base, or one in the free vocabulary: toCanonical makes a RawModel of it. */
export interface FreeModel {
  model?: { elements?: DeltaElement[]; relationships?: DeltaRelationship[]; [k: string]: unknown };
  [k: string]: unknown;
}
/** `type` is missing when a delta only enriches an element the base has; an unknown one stays as written, and `issues` names it. */
export type CanonicalElement = Omit<DeltaElement, 'type' | 'archimate' | 'children'> & { type?: ElementType };
export type CanonicalRelationship = Omit<DeltaRelationship, 'type'> & { type: RelationshipType };
export interface TypeAndKind { type?: ElementType; kind?: C4Kind | null }
export interface TypeIssue { code: 'E_UNKNOWN_TYPE'; id: string; type: unknown }
export interface CanonicalElements {
  elements: CanonicalElement[]; issues: TypeIssue[]; report: { types: number; kinds: number; databases: number };
  /** ids whose C4 kind was inferred, and ids of the containers that 1.x read as databases */
  inferred: Set<string>; databases: Set<string>;
}

export const FORMAT = '2.0';
export const isCanonicalFormat = (v: unknown): v is string => typeof v === 'string' && /^2\.\d+$/.test(v);

const C4_TO_ARCHIMATE: Record<C4Kind, ElementType> = {
  person: 'business-actor', softwareSystem: 'application-component', container: 'application-component',
  component: 'application-component', deploymentNode: 'node', infrastructureNode: 'node',
};
// Tags that made a 1.x c4:container a data-object; in 2.0 such a container is an application-component.
export const DATA_TAGS = STORE_TAGS;
const NEXT_KIND: Partial<Record<C4Kind, C4Kind>> = { softwareSystem: 'container', container: 'component' };
const isPassiveType = (t: string | null | undefined) => ELEMENT_TYPES[t as ElementType]?.aspect === 'passive';

/** Free element type ("c4:container", "archimate:node", "node") → ArchiMate type + C4 kind. */
export function canonicalType(raw: unknown, { archimate }: { archimate?: string } = {}): { type: ElementType; c4Kind: C4Kind | null; error?: undefined } | { error: 'E_UNKNOWN_TYPE' } {
  if (typeof raw !== 'string') return { error: 'E_UNKNOWN_TYPE' };
  const [ns, name] = raw.includes(':') ? raw.split(':', 2) : ['archimate', raw];
  if (ns === 'c4') {
    if (!Object.hasOwn(C4_TO_ARCHIMATE, name)) return { error: 'E_UNKNOWN_TYPE' };
    if (archimate == null) return { type: C4_TO_ARCHIMATE[name as C4Kind], c4Kind: name as C4Kind };
    const override = String(archimate).replace(/^archimate:/, '');
    return ELEMENT_TYPES[override as ElementType] ? { type: override as ElementType, c4Kind: name as C4Kind } : { error: 'E_UNKNOWN_TYPE' };
  }
  return ns === 'archimate' && ELEMENT_TYPES[name as ElementType] ? { type: name as ElementType, c4Kind: null } : { error: 'E_UNKNOWN_TYPE' };
}

/** C4 kind of an element written without one, from its type and parent (as 1.x read it); parent null = top level. */
export function inferKind(type: ElementType, parent: TypeAndKind | null | undefined): C4Kind | null {
  if (type === 'application-component') return parent ? NEXT_KIND[parent.kind!] ?? null : 'softwareSystem';
  if (type === 'business-actor' || type === 'business-role') return parent ? null : 'person';
  return null;
}

/**
 * Free-vocabulary elements (nested "children" or "parent") → flat 2.0 elements, parents first. `lookup(id)` gives
 * { type, kind } of elements outside the list (the base); kinds are inferred only for elements it does not know.
 * Unknown types are kept as written, so validation reports them.
 */
export function canonicalElements(list: DeltaElement[] = [], { lookup = () => null }: { lookup?: (id: string) => TypeAndKind | null | undefined } = {}): CanonicalElements {
  const elements: CanonicalElement[] = [];
  const issues: TypeIssue[] = [];
  const inferred = new Set<string>();
  const databases = new Set<string>();
  const report = { types: 0, kinds: 0, databases: 0 };
  const seen = new Map<string, TypeAndKind>();
  const info = (id: string) => seen.get(id) ?? lookup(id);
  for (const { el, parent } of orderDelta(list)) {
    const { archimate, ...node } = el as Omit<DeltaElement, 'children' | 'type'> & { type?: ElementType };
    if (parent != null) node.parent = parent; else delete node.parent;
    let kind: C4Kind | null = el.c4?.kind ?? null;
    if (el.type !== undefined) {
      const r = canonicalType(el.type, { archimate });
      if (r.error) issues.push({ code: 'E_UNKNOWN_TYPE', id: el.id, type: el.type });
      else {
        if (r.type !== el.type || archimate !== undefined) report.types++;
        if (r.c4Kind === 'container' && archimate === undefined && (el.tags || []).some(t => DATA_TAGS.includes(String(t).toLowerCase()))) {
          databases.add(el.id);
          report.databases++;
        }
        node.type = r.type;
        kind = r.c4Kind ?? kind;
      }
    }
    if (!kind && ELEMENT_TYPES[node.type!] && !lookup(el.id)) {
      const p = parent != null ? info(parent) : null;
      kind = inferKind(node.type!, p && p.type !== 'grouping' ? p : null);
      if (kind) { inferred.add(el.id); report.kinds++; }
    }
    if (kind) node.c4 = { kind }; else delete node.c4;
    seen.set(el.id, { type: node.type ?? lookup(el.id)?.type, kind: kind ?? lookup(el.id)?.kind ?? null });
    elements.push(node);
  }
  return { elements, issues, report, inferred, databases };
}

/**
 * A free relationship in 2.0 form, or null when its type is unknown. "uses" is reversed serving, or access when the
 * target is passive; an accessType that serving cannot carry is kept in properties.accessType.
 */
export function canonicalRelationship(r: DeltaRelationship, typeOf: (id: string) => ElementType | null | undefined = () => null): CanonicalRelationship | null {
  const s = String(r.type ?? 'uses');
  const [ns, name] = s.includes(':') ? s.split(':', 2) : [null, s];
  const { accessType, ...rest } = r;
  if ((ns === 'c4' || ns === null) && name === 'uses') {
    if (isPassiveType(typeOf(r.to))) return { ...rest, type: 'access', accessType: accessType ?? 'readwrite' };
    return toServing({ ...rest, type: 'serving', accessType }, true);
  }
  if ((ns === 'archimate' || ns === null) && RELATIONSHIP_TYPES[name as RelationshipType]) {
    return { ...rest, type: name as RelationshipType, ...(name === 'access' && accessType ? { accessType } : {}) };
  }
  return null;
}

/** serving with the ends of `r` (swapped when `swap`), keeping a read/write-only access in properties. */
function toServing({ accessType, ...r }: CanonicalRelationship, swap: boolean): CanonicalRelationship {
  const out: CanonicalRelationship = { ...r, type: 'serving', ...(swap ? { from: r.to, to: r.from } : {}) };
  if (accessType && accessType !== 'readwrite') out.properties = { ...r.properties, accessType };
  return out;
}

/** Elements reordered so every parent comes before its children; the rest keeps its order. */
export function sortParentsFirst<T extends { id: string; parent?: string | null }>(elements: T[]): T[] {
  const byId = new Map(elements.filter(e => e && typeof e.id === 'string').map(e => [e.id, e]));
  const out: T[] = [];
  const done = new Set<T>();
  const visiting = new Set<T>();
  const visit = (e: T) => {
    if (done.has(e) || visiting.has(e)) return;
    visiting.add(e);
    const p = e.parent != null ? byId.get(e.parent) : null;
    if (p) visit(p);
    visiting.delete(e);
    done.add(e);
    out.push(e);
  };
  for (const e of elements) if (e && typeof e === 'object') visit(e); else out.push(e);
  return out;
}

/** A 1.x database engine (system-software or node) realizing a database: in 2.0 the engine serves it. */
const ENGINE_TYPES: readonly (ElementType | undefined)[] = ['system-software', 'node'];
export const isEngineRealization = (r: Pick<CanonicalRelationship, 'type' | 'from' | 'to'>, types: Map<string, ElementType | undefined>, databases: Set<string>): boolean =>
  r.type === 'realization' && ENGINE_TYPES.includes(types.get(r.from)) && databases.has(r.to);

/**
 * A whole base (1.x or free vocabulary) in 2.0. An access to a 1.x database becomes serving from it; an engine
 * realizing it becomes serving it.
 */
export function toCanonical(raw: FreeModel | null | undefined): { raw: RawModel; report: CanonicalElements['report'] & { uses: number }; issues: TypeIssue[]; databases: Set<string> } {
  const els = canonicalElements(raw?.model?.elements ?? []);
  const types = new Map(els.elements.map(e => [e.id, e.type]));
  const report = { ...els.report, uses: 0 };
  const relationships = (raw?.model?.relationships ?? []).map(r => {
    if (!r || typeof r !== 'object') return r;
    const c = canonicalRelationship(r, id => types.get(id));
    if (!c) return r;
    if (/^(c4:)?uses$/.test(String(r.type ?? 'uses'))) report.uses++;
    if (c.type === 'access' && els.databases.has(c.to)) return toServing(c, true);
    if (isEngineRealization(c, types, els.databases)) return { ...c, type: 'serving' };
    return c;
  });
  // Same key order as the input (only "archlens" goes first), so a saved and reloaded base hashes the same.
  const out: Record<string, unknown> = { archlens: FORMAT };
  for (const [k, v] of Object.entries(raw ?? {})) if (k !== 'archlens') out[k] = v;
  out.model = { ...raw?.model, elements: sortParentsFirst(els.elements), relationships };
  return {
    raw: out as unknown as RawModel, // an unknown type stays as written: validateModel reports it
    report, issues: els.issues, databases: els.databases,
  };
}
