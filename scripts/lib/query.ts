import { resolveC4 } from './query-c4.ts';
import { resolveArchimate } from './query-archimate.ts';
import { viewError } from './query-util.ts';
import { STATUSES } from './registry.ts';
import type { C4View } from './query-c4.ts';
import type { ArchimateView } from './query-archimate.ts';
import type { Status } from './registry.ts';
import type { Model } from './model.ts';
import type { ViewSpec } from './formats.ts';
import type { SpecInput } from './view-ir.ts';

/** A resolved view: `notation` tells which. */
export type View = C4View | ArchimateView;

const DEFAULT_STATUS = STATUSES.filter(s => s !== 'retired');

/** The model as a view sees it: elements (and everything nested in them) and relationships whose status is allowed. */
export function filterByStatus(model: Model, allowed: readonly Status[] = DEFAULT_STATUS, keep: Set<string> = new Set()): Model {
  const ok = new Set(allowed);
  const shown = (id: string) => {
    if (keep.has(id)) return true;
    const seen = new Set<string>();
    for (let cur: string | null | undefined = id; cur != null && !seen.has(cur); cur = model.elements.get(cur)?.parent) {
      seen.add(cur);
      const e = model.elements.get(cur);
      if (e && !ok.has(e.status ?? 'active')) return false;
    }
    return true;
  };
  const elements = new Map([...model.elements].filter(([id]) => shown(id)));
  const relationships = model.relationships.filter(r => elements.has(r.from) && elements.has(r.to) && (ok.has(r.status ?? 'active') || keep.has(r.id)));
  if (elements.size === model.elements.size && relationships.length === model.relationships.length) return model;
  return { ...model, elements, relationships };
}

/** Resolve a view spec against a normalized model into a view IR (nodes, edges, boundaries/layers). */
export function resolveView(model: Model, spec: SpecInput | null | undefined, { keep }: { keep?: Set<string> } = {}): View {
  if (!spec || typeof spec !== 'object') throw viewError('E_VIEW_SPEC', 'visão inválida', 'passe um objeto com "key" e "notation"');
  const withKey = { ...spec, key: spec.key ?? 'view' } as ViewSpec; // the notation is checked below
  const status = withKey.status ?? DEFAULT_STATUS;
  if (!Array.isArray(status)) {
    throw viewError('E_VIEW_STATUS', `"status" da visão "${withKey.key}" precisa ser uma lista`, `use uma lista, ex.: ["planned","active"] (opções: ${STATUSES.join(' | ')})`);
  }
  const unknown = status.find(s => !STATUSES.includes(s));
  if (unknown) throw viewError('E_VIEW_STATUS', `status desconhecido "${unknown}" na visão "${withKey.key}"`, `use ${STATUSES.join(' | ')}`);
  const visible = filterByStatus(model, status, keep);
  for (const ref of [withKey.scope, withKey.anchor, ...(withKey.focus || [])]) {
    if (ref && model.elements.has(ref) && !visible.elements.has(ref)) {
      throw viewError('E_VIEW_STATUS', `"${ref}" está oculto pelo filtro de status da visão "${withKey.key}" (${status.join(', ')})`,
        'acrescente o status dele em "status" da visão, ex.: ["active","deprecated","retired"]');
    }
  }
  const only = withKey.groups?.only;
  for (const gid of Array.isArray(only) ? only : []) {
    if (model.elements.get(gid)?.type === 'grouping' && !visible.elements.has(gid)) {
      throw viewError('E_VIEW_GROUP', `"${gid}" em groups.only da visão "${withKey.key}" está oculto pelo filtro de status (${status.join(', ')})`,
        `remova-o de groups.only ou acrescente "${model.elements.get(gid)!.status}" em "status" da visão`);
    }
  }
  if (withKey.notation === 'c4') return resolveC4(visible, withKey);
  if (withKey.notation === 'archimate') return resolveArchimate(visible, withKey, { keep });
  throw viewError('E_VIEW_NOTATION', `notação "${spec.notation}" desconhecida`, 'use "c4" ou "archimate"');
}
