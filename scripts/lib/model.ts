// Load + normalize a 2.0 base into a flat, ArchiMate-typed in-memory model. The free vocabulary (c4:*, "uses",
// "children") is read only by canonical.ts, at the entrance.
import { ELEMENT_TYPES, RELATIONSHIP_TYPES, C4_KIND_TYPES, checkRelationship, STATUSES } from './registry.ts';
import { readSources, sourceProblem } from './sources.ts';
import { aliasKey } from './match.ts';
import { FORMAT, isCanonicalFormat } from './canonical.ts';
import type { Aspect, C4Kind, ElementType, Layer, RelationshipType, Status } from './registry.ts';
import type { RawElement, RawRelationship, RawSource, ViewSpec } from './formats.ts';
import type { UncheckedElement, UncheckedModel } from './unchecked.ts';

export type Properties = NonNullable<RawElement['properties']>;
export interface ModelElement {
  id: string; name: string; type: ElementType; layer: Layer; aspect: Aspect;
  c4: { kind: C4Kind; external: boolean } | null;
  parent: string | null; group: string | null;
  /** The grouping it belongs to, its own or inherited from its ancestors. */
  groupId: string | null;
  tags: string[]; properties: Properties; status: Status; aliases: string[]; sources: RawSource[];
  /** Where it is in the base file, for the messages. */
  path: string;
  description?: string | null; technology?: string | null; owner?: string | null; url?: string | null; inferred?: boolean | null;
  confidence?: RawElement['confidence'] | null; statusReason?: string | null;
}
export interface ModelRelationship {
  id: string; from: string; to: string; type: RelationshipType;
  description?: string | null; technology?: string | null; tags: string[]; properties: Properties;
  path: string; status: Status; sources: RawSource[];
  inferred?: boolean | null; accessType?: RawRelationship['accessType']; statusReason?: string;
}
export interface ModelIssue { level: 'error' | 'warning'; code: string; message: string; path: string; hint: string }
/**
 * The normalized model. What was checked, and is right when `issues` has no error: ids, types, layers, c4, parent, group,
 * properties, status and the kind of each source. The other fields are copied as written in the base, and may be null.
 */
export interface Model {
  name: string; description: string; meta: Record<string, unknown>; assumptions: string[];
  elements: Map<string, ModelElement>; relationships: ModelRelationship[]; views: ViewSpec[]; issues: ModelIssue[];
}

const ELEMENT_FIELDS = ['description', 'technology', 'owner', 'url', 'inferred', 'confidence', 'statusReason'] as const;
const isPropertyValue = (v: unknown) => ['string', 'number', 'boolean'].includes(typeof v) || (Array.isArray(v) && v.every(x => typeof x === 'string'));

export function normalizeModel(raw: UncheckedModel | null | undefined): Model {
  const issues: ModelIssue[] = [];
  const issue = (level: ModelIssue['level'], code: string, message: string, path: string, hint: string) => issues.push({ level, code, message, path, hint });
  const checkStatus = (status: Status | null | undefined, where: string, p: string) => {
    if (status !== undefined && !STATUSES.includes(status!)) issue('error', 'E_STATUS', `status "${status}" inválido em ${where}`, `${p}.status`, `use ${STATUSES.join(' | ')}`);
  };
  /** The sources that are objects, with an issue for each malformed one. */
  const sourcesOf = (list: RawSource[], p: string) => list.filter((s, j) => {
    const why = sourceProblem(s);
    if (why) issue('error', 'E_SOURCE', 'fonte inválida', `${p}.sources[${j}]`, why);
    return s && typeof s === 'object';
  });
  /** `value`, or [] when it is missing or is not a list (then with an issue; `what` starts its message). */
  const listOf = <T>(value: T[] | null | undefined, what: string, p: string, hint: string): T[] => {
    if (!value || Array.isArray(value)) return value || [];
    issue('error', 'E_SCHEMA', `${what} não é uma lista`, p, hint);
    return [];
  };
  const checkProperties = (props: UncheckedElement['properties'], owner: string, p: string) => {
    if (props && (typeof props !== 'object' || Array.isArray(props))) {
      issue('error', 'E_SCHEMA', `"properties" de "${owner}" não é um objeto`, `${p}.properties`, 'use um objeto, ex.: "properties": { "criticidade": "alta" }');
      return;
    }
    for (const [k, v] of Object.entries(props || {})) {
      if (!isPropertyValue(v)) {
        issue('error', 'E_SCHEMA', `propriedade "${k}" de "${owner}" não é texto, número, booleano nem lista de textos`, `${p}.properties.${k}`,
          'use um valor simples ou uma lista de textos, ex.: ["web","mobile"]');
      }
    }
  };
  const elements = new Map<string, ModelElement>();
  const relationships: ModelRelationship[] = [];
  const empty = (): Model => ({ name: raw?.name ?? 'sem nome', description: raw?.description ?? '', meta: {}, assumptions: [], elements, relationships, views: [], issues });

  if (!raw || typeof raw !== 'object' || !raw.model) {
    issue('error', 'E_SCHEMA', 'documento sem a chave "model"', '$', `use { "archlens": "${FORMAT}", "name": "...", "model": { "elements": [], "relationships": [] } }`);
    return empty();
  }
  if (!isCanonicalFormat(raw.archlens)) {
    issue('error', 'E_STORE_FORMAT', `base no formato ${raw.archlens ?? '1.x'}; o archlens lê só o formato ${FORMAT}`, 'archlens',
      'rode "archlens migrate <base>" para converter (a skill pergunta antes de gravar)');
    return empty();
  }

  listOf(raw.model.elements, '"model.elements"', 'model.elements', 'use uma lista de elementos, ex.: [{ "id": "loja", "type": "application-component" }]').forEach((e, i) => {
    const p = `model.elements[${i}]`;
    if (!e || typeof e.id !== 'string' || !e.id) {
      issue('error', 'E_MISSING_ID', 'elemento sem "id"', p, 'todo elemento precisa de um id único (ex.: "loja.api")');
      return;
    }
    if (elements.has(e.id)) {
      issue('error', 'E_DUPLICATE_ID', `id duplicado "${e.id}"`, p, 'renomeie um dos elementos; ids são globais');
      return;
    }
    if (e.children !== undefined) {
      issue('error', 'E_SCHEMA', `"${e.id}" tem "children", que não existe no formato ${FORMAT}`, `${p}.children`, 'liste cada filho no topo com "parent": "<id do pai>"');
    }
    const spec = ELEMENT_TYPES[e.type as ElementType];
    if (!spec) {
      issue('error', 'E_UNKNOWN_TYPE', `tipo desconhecido "${e.type}" em "${e.id}"`, `${p}.type`,
        'use um tipo ArchiMate sem prefixo (veja references/archimate.md); c4:* só vale na entrada (prompt, delta, scan), que o traduz');
      return;
    }
    let c4: ModelElement['c4'] = null;
    if (e.c4 != null) {
      const kind = e.c4?.kind;
      if (!C4_KIND_TYPES[kind]?.includes(e.type as ElementType)) {
        issue('error', 'E_C4_TYPE', `c4.kind "${kind}" não combina com o tipo "${e.type}" em "${e.id}"`, `${p}.c4`,
          C4_KIND_TYPES[kind] ? `um ${kind} é ${C4_KIND_TYPES[kind].join(' ou ')}` : `use ${Object.keys(C4_KIND_TYPES).join(' | ')}`);
      } else c4 = { kind, external: !!e.external };
    }
    const node: Omit<ModelElement, 'groupId'> = {
      id: e.id,
      name: e.name ?? e.id,
      type: e.type as ElementType,
      layer: spec.layer,
      aspect: spec.aspect,
      c4,
      parent: e.parent ?? null,
      group: e.group ?? null,
      tags: listOf(e.tags, `"tags" de "${e.id}"`, `${p}.tags`, 'use uma lista de textos, ex.: "tags": ["crítico"]').map(String),
      properties: { ...(e.properties || {}) } as Properties,
      status: e.status ?? 'active',
      aliases: Array.isArray(e.aliases) ? e.aliases.map(String) : [],
      sources: sourcesOf(readSources(e), p),
      path: p,
    };
    for (const f of ELEMENT_FIELDS) if (e[f] !== undefined) (node as Record<string, unknown>)[f] = e[f];
    checkStatus(e.status, `"${e.id}"`, p);
    if (e.aliases !== undefined && !Array.isArray(e.aliases)) {
      issue('error', 'E_SCHEMA', `"aliases" de "${e.id}" não é uma lista`, `${p}.aliases`, 'use uma lista de nomes, ex.: "aliases": ["orders-service"]');
    }
    checkProperties(e.properties, e.id, p);
    elements.set(e.id, node as ModelElement);
    if (e.group != null && typeof e.group !== 'string') { // null: explicitly no group
      issue('error', 'E_SCHEMA', `"group" de "${e.id}" não é um id`, `${p}.group`, 'use o id de um elemento do tipo "grouping"');
      node.group = null;
    }
  });

  for (const n of elements.values()) {
    if (n.parent != null && !elements.has(n.parent)) {
      issue('error', 'E_UNKNOWN_REF', `parent "${n.parent}" de "${n.id}" não existe`, `${n.path}.parent`, 'corrija o id do pai');
      n.parent = null;
    }
  }
  for (const n of elements.values()) {
    const seen = new Set([n.id]);
    for (let cur: string | null | undefined = n.parent; cur != null; cur = elements.get(cur)?.parent) {
      if (!seen.has(cur)) { seen.add(cur); continue; }
      issue('error', 'E_PARENT_CYCLE', `"${n.id}" está dentro de si mesmo pela cadeia de "parent"`, `${n.path}.parent`, 'corrija o "parent" de um dos elementos do ciclo');
      n.parent = null;
      break;
    }
  }

  // An element nested in (or "parent" of) a grouping is read as its member: groupings are not containers.
  for (const n of elements.values()) {
    const g = n.parent != null ? elements.get(n.parent) : null;
    if (g?.type !== 'grouping') continue;
    n.parent = null;
    if (n.type === 'grouping') {
      issue('error', 'E_GROUP_NESTED', `o agrupamento "${n.id}" não pode ficar dentro de outro ("${g.id}")`, n.path,
        'agrupamentos não se aninham; mova-o para o topo do modelo');
      continue;
    }
    if (n.group == null) n.group = g.id;
    issue('warning', 'W_GROUP_CHILD', `${n.id} está aninhado no agrupamento ${g.id}; foi tratado como membro — prefira "group": "${g.id}" no elemento`, n.path,
      `mova "${n.id}" para o topo do modelo com "group": "${g.id}"`);
  }

  // Groupings: "group" names a grouping element; members inherit it down the parent hierarchy.
  for (const n of elements.values()) {
    if (n.group == null) continue;
    const g = elements.get(n.group);
    if (n.type === 'grouping') {
      issue('error', 'E_GROUP_NESTED', `o agrupamento "${n.id}" não pode pertencer a outro ("${n.group}")`, `${n.path}.group`,
        'agrupamentos não se aninham; remova "group" do agrupamento');
      n.group = null;
    } else if (!g || g.type !== 'grouping') {
      issue('error', 'E_GROUP_REF', g ? `"group" de "${n.id}" aponta para "${n.group}", que não é um agrupamento`
        : `"group" de "${n.id}" aponta para "${n.group}", que não existe`, `${n.path}.group`, 'use o id de um elemento do tipo "grouping"');
      n.group = null;
    }
  }
  const effectiveGroup = (id: string) => {
    const seen = new Set<string>();
    for (let cur: string | null | undefined = id; cur != null && !seen.has(cur); cur = elements.get(cur)?.parent) {
      seen.add(cur);
      const g = elements.get(cur)?.group;
      if (g) return g;
    }
    return null;
  };
  for (const n of elements.values()) n.groupId = n.type === 'grouping' ? null : effectiveGroup(n.id);

  // Aliases identify one element only (compared like the merge compares them).
  const aliasOwner = new Map<string, string>();
  for (const n of elements.values()) aliasOwner.set(aliasKey(n.id), n.id);
  for (const n of elements.values()) {
    for (const a of n.aliases) {
      const k = aliasKey(a);
      const owner = aliasOwner.get(k);
      if (owner && owner !== n.id) {
        issue('error', 'E_ALIAS_CONFLICT', `alias "${a}" de "${n.id}" já identifica "${owner}"`, `${n.path}.aliases`, 'um alias aponta para um único elemento; remova-o de um dos dois');
      } else aliasOwner.set(k, n.id);
    }
  }

  // C4 hierarchy rules
  const expectedParent: Partial<Record<C4Kind, C4Kind>> = { component: 'container', container: 'softwareSystem' };
  for (const n of elements.values()) {
    if (!n.c4) continue;
    const parent = n.parent ? elements.get(n.parent) : null;
    const want = expectedParent[n.c4.kind];
    if (want && parent && parent.c4?.kind !== want) {
      issue('error', 'E_C4_HIERARCHY', `${n.c4.kind} "${n.id}" está dentro de ${parent.c4?.kind ?? parent.type} "${parent.id}"`, n.path,
        `um ${n.c4.kind} deve ficar dentro de um ${want}`);
    } else if (want && !parent) {
      issue('warning', 'W_C4_ORPHAN', `${n.c4.kind} "${n.id}" sem ${want} pai`, n.path, `aninhe-o em um ${want} para aparecer nas visões C4`);
    } else if (!want && parent?.c4 && ['person', 'softwareSystem'].includes(n.c4.kind)) {
      issue('error', 'E_C4_HIERARCHY', `${n.c4.kind} "${n.id}" não pode estar dentro de "${parent.id}"`, n.path, 'pessoas e sistemas são elementos de topo');
    }
  }

  const seen = new Map<string, number>();
  listOf(raw.model.relationships, '"model.relationships"', 'model.relationships', 'use uma lista de relacionamentos, ex.: [{ "from": "web", "to": "api", "type": "serving" }]').forEach((r, i) => {
    const p = `model.relationships[${i}]`;
    if (!r || !r.from || !r.to) {
      issue('error', 'E_SCHEMA', 'relacionamento sem "from"/"to"', p, 'informe from e to com ids de elementos');
      return;
    }
    let bad = false;
    for (const end of ['from', 'to'] as const) {
      if (!elements.has(r[end]!)) {
        issue('error', 'E_UNKNOWN_REF', `${end} "${r[end]}" não existe`, `${p}.${end}`, 'use o id de um elemento declarado');
        bad = true;
      }
    }
    if (bad) return;
    const grp = (['from', 'to'] as const).find(end => elements.get(r[end]!)!.type === 'grouping');
    if (grp) {
      issue('error', 'E_GROUP_REL', `relação com o agrupamento "${r[grp]}"`, `${p}.${grp}`,
        'agrupamentos não são nós: indique os membros com "group" em vez de relacioná-los ao agrupamento');
      return;
    }
    if (!RELATIONSHIP_TYPES[r.type as RelationshipType]) {
      issue('error', 'E_REL_TYPE', `tipo de relacionamento desconhecido "${r.type}"`, `${p}.type`,
        `use ${Object.keys(RELATIONSHIP_TYPES).join('|')}; "uses" só vale na entrada, que o traduz para serving ou access`);
      return;
    }
    const rel: Omit<ModelRelationship, 'id'> & { id?: string } = {
      from: r.from, to: r.to, type: r.type as RelationshipType,
      description: r.description, technology: r.technology,
      tags: listOf(r.tags, `"tags" de ${r.from} → ${r.to}`, `${p}.tags`, 'use uma lista de textos, ex.: "tags": ["crítico"]').map(String), properties: { ...(r.properties || {}) },
      path: p, status: r.status ?? 'active', sources: sourcesOf(readSources(r), p),
    };
    if (r.inferred !== undefined) rel.inferred = r.inferred;
    if (r.type === 'access' && r.accessType) rel.accessType = r.accessType;
    if (r.statusReason) rel.statusReason = r.statusReason;
    checkStatus(r.status, p, p);
    checkProperties(r.properties, `${r.from} → ${r.to}`, p);
    const check = checkRelationship(rel.type, elements.get(rel.from)!.type, elements.get(rel.to)!.type);
    if (check) issue(check.level, check.code, `${rel.type} "${rel.from}" → "${rel.to}"`, p, check.hint);
    let id = r.id ?? `${rel.from}-${rel.type}-${rel.to}`;
    if (seen.has(id)) { seen.set(id, seen.get(id)! + 1); id = `${id}#${seen.get(id)}`; } else seen.set(id, 1);
    rel.id = id;
    relationships.push(rel as ModelRelationship);
  });

  const views = listOf(raw.views, '"views"', 'views', 'use uma lista de visões, ex.: [{ "key": "panorama", "notation": "c4", "level": "landscape" }]').filter((v, i) => {
    if (v && typeof v === 'object') return true;
    issue('error', 'E_SCHEMA', 'visão que não é um objeto', `views[${i}]`, 'use { "key": "...", "notation": "c4" } ou remova o item');
    return false;
  });

  listOf(raw.changelog, '"changelog"', 'changelog', 'o histórico é uma lista de rodadas, escrita pelo "archlens apply"').forEach((e, i) => {
    if (!e || typeof e !== 'object') issue('error', 'E_SCHEMA', 'rodada do histórico que não é um objeto', `changelog[${i}]`, 'remova o item');
  });
  const assumptions = listOf(raw.assumptions, '"assumptions"', 'assumptions', 'use uma lista de textos, ex.: ["o pagamento é externo"]');

  return {
    name: raw.name ?? 'Arquitetura',
    description: raw.description ?? '',
    meta: { ...(raw.meta || {}) },
    assumptions,
    elements, relationships,
    views,
    issues,
  };
}

export function childrenOf(model: Model, id: string): ModelElement[] {
  const out: ModelElement[] = [];
  for (const e of model.elements.values()) if (e.parent === id) out.push(e);
  return out;
}

export function ancestors(model: Model, id: string): string[] {
  const out: string[] = [];
  let cur = model.elements.get(id)?.parent;
  while (cur) { out.push(cur); cur = model.elements.get(cur)?.parent; }
  return out;
}

/** C4 kind of an element: the stored c4.kind (2.0 never infers it on read). */
export function c4KindOf(model: Model, el: ModelElement | null | undefined): C4Kind | null {
  return el?.c4?.kind ?? null;
}

/** Orientation of a relationship as a C4 "uses" arrow (consumer → provider), or null if structural. */
export function c4Orientation(rel: Pick<ModelRelationship, 'type' | 'from' | 'to'>): { from: string; to: string } | null {
  switch (rel.type) {
    case 'serving': return { from: rel.to, to: rel.from };
    case 'access': case 'flow': case 'triggering': case 'association': return { from: rel.from, to: rel.to };
    default: return null;
  }
}
