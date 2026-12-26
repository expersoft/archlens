// Metamodel registry: ArchiMate 3.2 element/relationship catalogue plus the C4 profile on top of it (C4_KIND_TYPES).
import type { RawElement, RawRelationship } from './formats.ts';

export type Layer = (typeof LAYER_ORDER)[number];
export type Aspect = 'active' | 'behavior' | 'passive' | 'motivation' | 'composite';
export interface ElementSpec { layer: Layer; aspect: Aspect; label: string; icon: string }
export interface RelationshipSpec { label: string; category: 'structural' | 'dependency' | 'dynamic' | 'other'; strength: number }
export type ElementType = keyof typeof ELEMENT_TYPES;
export type RelationshipType = keyof typeof RELATIONSHIP_TYPES;
export type Status = (typeof STATUSES)[number];
export type C4Kind = (typeof C4_KINDS)[number];

// The types of the formats come from the JSON Schemas, which come from this file: tsc fails when they drift.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Checked<T extends true[]> = T;
export type SameAsFormats = Checked<[
  Same<ElementType, RawElement['type']>, Same<RelationshipType, NonNullable<RawRelationship['type']>>,
  Same<Status, NonNullable<RawElement['status']>>, Same<C4Kind, NonNullable<RawElement['c4']>['kind']>,
]>;

const el = (layer: Layer, aspect: Aspect, label: string, icon: string): ElementSpec => ({ layer, aspect, label, icon });

export const ELEMENT_TYPES = {
  // Strategy
  'resource': el('strategy', 'passive', 'Resource', 'resource'),
  'capability': el('strategy', 'behavior', 'Capability', 'capability'),
  'value-stream': el('strategy', 'behavior', 'Value Stream', 'value-stream'),
  'course-of-action': el('strategy', 'behavior', 'Course of Action', 'course-of-action'),
  // Business
  'business-actor': el('business', 'active', 'Business Actor', 'actor'),
  'business-role': el('business', 'active', 'Business Role', 'role'),
  'business-collaboration': el('business', 'active', 'Business Collaboration', 'collaboration'),
  'business-interface': el('business', 'active', 'Business Interface', 'interface'),
  'business-process': el('business', 'behavior', 'Business Process', 'process'),
  'business-function': el('business', 'behavior', 'Business Function', 'function'),
  'business-interaction': el('business', 'behavior', 'Business Interaction', 'interaction'),
  'business-event': el('business', 'behavior', 'Business Event', 'event'),
  'business-service': el('business', 'behavior', 'Business Service', 'service'),
  'business-object': el('business', 'passive', 'Business Object', 'object'),
  'contract': el('business', 'passive', 'Contract', 'contract'),
  'representation': el('business', 'passive', 'Representation', 'representation'),
  'product': el('business', 'composite', 'Product', 'product'),
  // Application
  'application-component': el('application', 'active', 'Application Component', 'component'),
  'application-collaboration': el('application', 'active', 'Application Collaboration', 'collaboration'),
  'application-interface': el('application', 'active', 'Application Interface', 'interface'),
  'application-function': el('application', 'behavior', 'Application Function', 'function'),
  'application-interaction': el('application', 'behavior', 'Application Interaction', 'interaction'),
  'application-process': el('application', 'behavior', 'Application Process', 'process'),
  'application-event': el('application', 'behavior', 'Application Event', 'event'),
  'application-service': el('application', 'behavior', 'Application Service', 'service'),
  'data-object': el('application', 'passive', 'Data Object', 'object'),
  // Technology
  'node': el('technology', 'active', 'Node', 'node'),
  'device': el('technology', 'active', 'Device', 'device'),
  'system-software': el('technology', 'active', 'System Software', 'system-software'),
  'technology-collaboration': el('technology', 'active', 'Technology Collaboration', 'collaboration'),
  'technology-interface': el('technology', 'active', 'Technology Interface', 'interface'),
  'path': el('technology', 'active', 'Path', 'path'),
  'communication-network': el('technology', 'active', 'Communication Network', 'network'),
  'technology-function': el('technology', 'behavior', 'Technology Function', 'function'),
  'technology-process': el('technology', 'behavior', 'Technology Process', 'process'),
  'technology-interaction': el('technology', 'behavior', 'Technology Interaction', 'interaction'),
  'technology-event': el('technology', 'behavior', 'Technology Event', 'event'),
  'technology-service': el('technology', 'behavior', 'Technology Service', 'service'),
  'artifact': el('technology', 'passive', 'Artifact', 'artifact'),
  // Physical
  'equipment': el('physical', 'active', 'Equipment', 'equipment'),
  'facility': el('physical', 'active', 'Facility', 'facility'),
  'distribution-network': el('physical', 'active', 'Distribution Network', 'network'),
  'material': el('physical', 'passive', 'Material', 'material'),
  // Motivation
  'stakeholder': el('motivation', 'motivation', 'Stakeholder', 'stakeholder'),
  'driver': el('motivation', 'motivation', 'Driver', 'driver'),
  'assessment': el('motivation', 'motivation', 'Assessment', 'assessment'),
  'goal': el('motivation', 'motivation', 'Goal', 'goal'),
  'outcome': el('motivation', 'motivation', 'Outcome', 'outcome'),
  'principle': el('motivation', 'motivation', 'Principle', 'principle'),
  'requirement': el('motivation', 'motivation', 'Requirement', 'requirement'),
  'constraint': el('motivation', 'motivation', 'Constraint', 'constraint'),
  'meaning': el('motivation', 'motivation', 'Meaning', 'meaning'),
  'value': el('motivation', 'motivation', 'Value', 'value'),
  // Implementation & Migration
  'work-package': el('implementation', 'behavior', 'Work Package', 'work-package'),
  'deliverable': el('implementation', 'passive', 'Deliverable', 'deliverable'),
  'implementation-event': el('implementation', 'behavior', 'Implementation Event', 'event'),
  'plateau': el('implementation', 'composite', 'Plateau', 'plateau'),
  'gap': el('implementation', 'passive', 'Gap', 'gap'),
  // Other
  'grouping': el('other', 'composite', 'Grouping', 'grouping'),
  'location': el('other', 'composite', 'Location', 'location'),
};

export const RELATIONSHIP_TYPES = {
  composition: { label: 'composition', category: 'structural', strength: 8 },
  aggregation: { label: 'aggregation', category: 'structural', strength: 7 },
  assignment: { label: 'assignment', category: 'structural', strength: 6 },
  realization: { label: 'realization', category: 'structural', strength: 5 },
  serving: { label: 'serving', category: 'dependency', strength: 4 },
  access: { label: 'access', category: 'dependency', strength: 3 },
  influence: { label: 'influence', category: 'dependency', strength: 2 },
  triggering: { label: 'triggering', category: 'dynamic', strength: 1 },
  flow: { label: 'flow', category: 'dynamic', strength: 1 },
  specialization: { label: 'specialization', category: 'other', strength: 0 },
  association: { label: 'association', category: 'other', strength: 0 },
} satisfies Record<string, RelationshipSpec>;

// Presentation order of layers (top → bottom in layered diagrams).
export const LAYER_ORDER = ['motivation', 'strategy', 'business', 'application', 'technology', 'physical', 'implementation', 'other'] as const;
export const CORE_LAYERS = ['business', 'application', 'technology'] as const satisfies readonly Layer[];

/** Lifecycle of elements and relationships; views hide `retired` unless asked. */
export const STATUSES = ['draft', 'planned', 'active', 'deprecated', 'retired'] as const;
export const LAYER_LABELS: Record<Layer, string> = {
  motivation: 'Motivação', strategy: 'Estratégia', business: 'Negócio', application: 'Aplicação',
  technology: 'Tecnologia', physical: 'Física', implementation: 'Implementação e Migração', other: 'Outros',
};
// Abstraction rank used to judge the direction of serving/realization across layers.
export const LAYER_RANK: Record<Layer, number> = { physical: 0, technology: 1, application: 2, business: 3, strategy: 4, motivation: 5, implementation: 2.5, other: 2.5 };

// Tags that make a C4 container a data store (cylinder in C4, 🛢 in the document; a 1.x data-object container).
export const STORE_TAGS: readonly string[] = ['database', 'datastore', 'data-store', 'bucket', 'storage'];

export const C4_KINDS = ['person', 'softwareSystem', 'container', 'component', 'deploymentNode', 'infrastructureNode'] as const;
export const C4_LABELS: Record<C4Kind, string> = {
  person: 'Person', softwareSystem: 'Software System', container: 'Container', component: 'Component',
  deploymentNode: 'Deployment Node', infrastructureNode: 'Infrastructure Node',
};

/** The C4 profile: which ArchiMate types each C4 kind may sit on. */
export const C4_KIND_TYPES: Record<C4Kind, readonly ElementType[]> = {
  person: ['business-actor', 'business-role'],
  softwareSystem: ['application-component'],
  container: ['application-component', 'application-event'],
  component: ['application-component'],
  deploymentNode: ['node', 'device', 'system-software', 'technology-service', 'communication-network'],
  infrastructureNode: ['node', 'device', 'system-software', 'technology-service', 'communication-network'],
};

// Without the names every object inherits, so a "toString" written in a base is not a type.
for (const table of [ELEMENT_TYPES, RELATIONSHIP_TYPES, C4_LABELS, C4_KIND_TYPES]) Object.setPrototypeOf(table, null);

export const isPassive = (t: string | null | undefined): boolean => ELEMENT_TYPES[t as ElementType]?.aspect === 'passive';
export const isMotivation = (t: string | null | undefined): boolean => ELEMENT_TYPES[t as ElementType]?.layer === 'motivation';

export interface RelationshipProblem { level: 'error' | 'warning'; code: string; hint: string }

/**
 * Simplified ArchiMate relationship rules. Returns null when fine, or { level, code, hint }.
 * Not the full normative table: it catches the mistakes that matter for traversal.
 */
export function checkRelationship(type: RelationshipType, src: ElementType, dst: ElementType): RelationshipProblem | null {
  const a = ELEMENT_TYPES[src], b = ELEMENT_TYPES[dst];
  if (!a || !b) return null;
  const composite = (x: ElementSpec) => x.aspect === 'composite';
  if (type === 'association') return null;
  if (type === 'specialization') {
    return src === dst ? null : { level: 'error', code: 'E_REL_INVALID', hint: 'specialization só entre elementos do mesmo tipo' };
  }
  if (type === 'access') {
    if (b.aspect !== 'passive') return { level: 'error', code: 'E_REL_INVALID', hint: `access precisa de um alvo passivo (data-object, business-object, artifact...), mas "${dst}" é ${b.aspect}` };
    if (a.aspect === 'passive') return { level: 'error', code: 'E_REL_INVALID', hint: 'a origem de access deve ser comportamento ou estrutura ativa' };
    return null;
  }
  if (type === 'influence') {
    return (a.layer === 'motivation' || b.layer === 'motivation') ? null
      : { level: 'warning', code: 'W_REL_SUSPECT', hint: 'influence normalmente envolve elementos de motivação' };
  }
  if (type === 'assignment') {
    if (a.aspect === 'passive') return { level: 'error', code: 'E_REL_INVALID', hint: 'assignment parte de estrutura ativa (ator, componente, nó...)' };
    return null;
  }
  if (type === 'serving') {
    if (a.aspect === 'passive' || b.aspect === 'passive') {
      return { level: 'error', code: 'E_REL_INVALID', hint: 'serving liga comportamento/estrutura ativa; para dados use access' };
    }
    if (a.layer !== 'motivation' && b.layer !== 'motivation' && !composite(a) && !composite(b)
      && LAYER_RANK[a.layer] > LAYER_RANK[b.layer]) {
      return { level: 'warning', code: 'W_REL_DIRECTION', hint: `serving normalmente vai da camada inferior para a superior; "${src}" (${a.layer}) servindo "${dst}" (${b.layer}) parece invertido` };
    }
    return null;
  }
  if (type === 'realization') {
    if (b.layer === 'motivation' || b.layer === 'strategy' || a.layer === 'implementation') return null;
    if (LAYER_RANK[a.layer] > LAYER_RANK[b.layer] && !composite(a) && !composite(b)) {
      return { level: 'warning', code: 'W_REL_DIRECTION', hint: `realization normalmente vai do concreto (camada inferior) para o abstrato; "${src}" → "${dst}" parece invertido` };
    }
    return null;
  }
  if (type === 'triggering' || type === 'flow') {
    if (a.aspect === 'passive' || b.aspect === 'passive') return { level: 'error', code: 'E_REL_INVALID', hint: `${type} liga comportamentos (ou estruturas ativas), nunca elementos passivos` };
    return null;
  }
  return null; // composition / aggregation: accepted
}

/** Which end of a relationship "supports" the other. Returns [supporter, supported] or null. */
export function supportDirection(rel: { type: RelationshipType; from: string; to: string }): [supporter: string, supported: string] | null {
  switch (rel.type) {
    case 'serving': case 'realization': case 'assignment': case 'influence':
      return [rel.from, rel.to];
    case 'composition': case 'aggregation': case 'access':
      return [rel.to, rel.from];
    case 'triggering': case 'flow':
      return [rel.from, rel.to];
    default:
      return null;
  }
}

/** Orient a (derived) relationship of `type` given supporter/supported ends. */
export function orientBySupport(type: RelationshipType, supporter: string, supported: string): { from: string; to: string } {
  return ['composition', 'aggregation', 'access'].includes(type)
    ? { from: supported, to: supporter }
    : { from: supporter, to: supported };
}
