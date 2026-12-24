// Navigation of the GUI: context-menu actions per element, notation flip and view titles. Pure functions over a BaseContext.
import { resolveView } from '../../../scripts/lib/query.mjs';
import { ELEMENT_TYPES } from '../../../scripts/lib/registry.mjs';

const TYPE_LABEL = {
  'business-process': 'Processos de negócio', 'business-service': 'Serviços de negócio', product: 'Produtos',
  'application-component': 'Sistemas e containers', 'application-service': 'Serviços de aplicação',
  'application-interface': 'Interfaces', 'business-actor': 'Atores', 'business-role': 'Papéis', node: 'Nós',
  'system-software': 'Software de sistema', 'technology-service': 'Serviços de tecnologia', 'data-object': 'Dados',
  'application-event': 'Eventos', 'business-function': 'Funções de negócio', 'application-process': 'Processos de aplicação',
};
const typeLabel = t => TYPE_LABEL[t] ?? ELEMENT_TYPES[t]?.label ?? t;
const isMotivation = t => ELEMENT_TYPES[t]?.layer === 'motivation';

const nameOf = (ctx, id) => ctx.model.elements.get(id)?.name ?? id;

/** Count of the element types found by traversing from `id` in `mode`, motivation types left out. */
function traversalCounts(ctx, id, mode) {
  const counts = {};
  try {
    const v = resolveView(ctx.model, { key: 't', notation: 'archimate', viewpoint: 'layered', anchor: id,
      traverse: { mode }, granularity: 'component' });
    for (const n of v.nodes) {
      if (n.id === id) continue;
      const t = ctx.model.elements.get(n.id)?.type;
      if (t && !isMotivation(t)) counts[t] = (counts[t] ?? 0) + 1;
    }
  } catch { /* no traversal for this element */ }
  return counts;
}

/** The view behind "Todos" of "Quem depende" and "Do que depende". */
const allSpec = (id, mode) => ({ notation: 'archimate', viewpoint: 'layered', anchor: id, traverse: { mode }, granularity: 'container' });

/** `model` cut to the relationships of `id`, their ends and the ancestors of these (which the status filter reads). */
function neighbourhood(model, id) {
  const relationships = model.relationships.filter(r => r.from === id || r.to === id);
  const elements = new Map();
  for (const end of [id, ...relationships.flatMap(r => [r.from, r.to])]) {
    for (let e = model.elements.get(end); e && !elements.has(e.id); e = model.elements.get(e.parent)) elements.set(e.id, e);
  }
  return { ...model, elements, relationships };
}

/**
 * The spec of that "Todos", or null when the menu has no such action, without traversing the whole model: what is found
 * in the neighbourhood is also found there; only when nothing is does the whole model answer.
 */
export function traversalSpec(ctx, id, mode) {
  const has = model => Object.keys(traversalCounts({ model }, id, mode)).length > 0;
  return has(neighbourhood(ctx.model, id)) || has(ctx.model) ? allSpec(id, mode) : null;
}

/** The view on screen as `actionsFor` wants it: its spec and the ids it shows (left out when the spec does not resolve). */
export function currentOf(model, spec) {
  try { return { spec, nodes: resolveView(model, { key: 'cur', ...spec }).nodes.map(n => n.id) }; } catch { return { spec }; }
}

/** Actions of the context menu. `current` ({ spec, nodes? }) is the view on screen: its notation is kept by the actions. */
export function actionsFor(ctx, id, current) {
  const e = ctx.model.elements.get(id);
  if (!e) return [];
  const k = ctx.kind(e);
  const kids = [...ctx.model.elements.values()].filter(x => x.parent === id);
  const am = current?.spec?.notation === 'archimate';
  const out = [];
  // On an ArchiMate view the C4 opening stays in the menu, labelled, and the ArchiMate one is the primary.
  const c4 = (label, spec) => ({ label: am ? `${label} (C4)` : label, spec, ...(am ? {} : { primary: true }) });
  const nested = granularity => ({ label: 'Abrir em camadas (aninhado)', primary: true, spec: { notation: 'archimate',
    viewpoint: 'layered', anchor: id, traverse: { mode: 'both', maxDepth: 2 }, granularity, nesting: { mode: 'nested', depth: 1 } } });
  if (k === 'softwareSystem') {
    if (kids.some(x => ctx.kind(x) === 'container')) {
      if (am) out.push(nested('container'));
      out.push(c4('Abrir containers', { notation: 'c4', level: 'container', scope: id }));
    }
    out.push({ label: 'Contexto (C4)', spec: { notation: 'c4', level: 'context', scope: id } });
  } else if (k === 'container') {
    if (kids.some(x => ctx.kind(x) === 'component')) {
      if (am) out.push(nested('component'));
      out.push(c4('Abrir componentes', { notation: 'c4', level: 'component', scope: id }));
    }
    const sys = ctx.systemOf(id);
    if (sys) out.push({ label: 'Containers do sistema, foco aqui (C4)', spec: { notation: 'c4', level: 'container', scope: sys, focus: [id], depth: 1 } });
  } else if (k === 'component') {
    if (e.parent) out.push({ label: 'Componentes do container (C4)', spec: { notation: 'c4', level: 'component', scope: e.parent, focus: [id], depth: 1 } });
  } else if (e.type === 'grouping') {
    if (am) {
      out.push({ label: 'Abrir grupo em camadas (aninhado)', primary: true, spec: { notation: 'archimate', viewpoint: 'application',
        groups: { only: [id], frames: true }, nesting: { mode: 'nested', depth: 1 } } });
    }
    out.push(c4('Abrir grupo', { notation: 'c4', level: 'landscape', groups: { only: [id], frames: true } }));
  }
  if (e.type === 'grouping') return out;

  out.push({ label: 'Ver em ArchiMate (camadas)', spec: { notation: 'archimate', viewpoint: 'layered', anchor: id,
    traverse: { mode: 'both', maxDepth: 2 }, granularity: 'container' } });
  for (const [mode, label] of [['dependents', 'Quem depende'], ['supporters', 'Do que depende']]) {
    const counts = traversalCounts(ctx, id, mode);
    const total = Object.values(counts).reduce((a, c) => a + c, 0);
    if (!total) continue;
    out.push({ label: `${label} (${total})`, sub: [
      { label: `Todos (${total})`, spec: allSpec(id, mode) },
      ...Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([t, c]) => ({
        label: `${typeLabel(t)} (${c})`,
        spec: { notation: 'archimate', viewpoint: 'layered', anchor: id, traverse: { mode }, types: [...new Set([t, e.type])], derive: true, granularity: 'component' },
      })),
    ] });
  }
  out.push({ label: 'Matriz de dependência', spec: { notation: 'archimate', viewpoint: 'impact', anchor: id }, matrix: true });
  const sys = (k === 'container' || k === 'component') ? ctx.systemOf(id) : null;
  const archFocus = { notation: 'archimate', viewpoint: 'layered', anchor: id, traverse: { mode: 'both', maxDepth: 1 }, granularity: 'component' };
  let focus;
  if (am) focus = archFocus;
  else if (sys) focus = { notation: 'c4', level: k, scope: k === 'component' ? e.parent : sys, focus: [id], depth: 1 };
  else if (current?.spec?.notation === 'c4' && k === 'softwareSystem') focus = { notation: 'c4', level: 'context', scope: id };
  else if (current?.spec?.notation === 'c4' && current.nodes?.includes(id)) {
    // the view's own key and title (a saved view, the change view) do not belong to the focused one
    const { key: _key, title: _title, ...view } = current.spec;
    focus = { ...view, focus: [id], depth: 1 };
  }
  else focus = archFocus;
  out.push({ label: 'Focar (só vizinhos)', spec: focus });
  return out;
}

/** The same subject in the other notation. */
export function flipSpec(ctx, spec) {
  if (spec.notation === 'c4') {
    const id = spec.focus?.[0] ?? spec.scope;
    return id
      ? { notation: 'archimate', viewpoint: 'layered', anchor: id, traverse: { mode: 'both', maxDepth: 2 }, granularity: 'container' }
      : { notation: 'archimate', viewpoint: 'application', granularity: 'container' };
  }
  const a = spec.anchor && ctx.model.elements.get(spec.anchor);
  if (!a) return { notation: 'c4', level: 'landscape' };
  const k = ctx.kind(a);
  if (k === 'softwareSystem') return { notation: 'c4', level: 'context', scope: a.id };
  if (k === 'container') return { notation: 'c4', level: 'container', scope: ctx.systemOf(a.id), focus: [a.id], depth: 1 };
  if (k === 'component') return { notation: 'c4', level: 'component', scope: a.parent, focus: [a.id], depth: 1 };
  // ArchiMate-only element: context of the first system around it
  let near;
  try {
    near = resolveView(ctx.model, { key: 'n', notation: 'archimate', viewpoint: 'layered', anchor: a.id, traverse: { mode: 'both' }, granularity: 'system' })
      .nodes.map(n => ctx.model.elements.get(n.id)).find(x => x && ctx.kind(x) === 'softwareSystem');
  } catch { /* fall through to the landscape */ }
  return near ? { notation: 'c4', level: 'context', scope: near.id } : { notation: 'c4', level: 'landscape' };
}

export function titleFor(ctx, spec) {
  const n = id => nameOf(ctx, id);
  if (spec.notation === 'c4') {
    const base = {
      landscape: 'Paisagem', context: `Contexto de ${n(spec.scope)}`, container: `Containers de ${n(spec.scope)}`,
      component: `Componentes de ${n(spec.scope)}`, dynamic: `Fluxo em ${n(spec.scope)}`,
    }[spec.level] ?? 'Visão C4';
    return base + (spec.focus?.length ? ` (foco em ${spec.focus.map(n).join(', ')})` : '');
  }
  if (spec.viewpoint === 'impact') return `Impacto de ${n(spec.anchor)}`;
  if (spec.anchor) {
    const mode = spec.traverse?.mode;
    const verb = mode === 'dependents' ? 'O que depende de' : mode === 'both' ? 'Em volta de' : 'O que sustenta';
    return `${verb} ${n(spec.anchor)}${spec.types ? ` (${spec.types.map(typeLabel).join(', ')})` : ''}`;
  }
  return `ArchiMate: ${spec.viewpoint ?? 'visão'}`;
}
