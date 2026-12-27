// Navigation of the GUI: context-menu actions per element, the crossing view between units, notation flip and view titles.
// Pure functions over a BaseContext.
import { filterByStatus, resolveView, groupOf, ELEMENT_TYPES } from '../../../scripts/lib/index.ts';
import type { ElementType, Model, ModelElement, SpecInput } from '../../../scripts/lib/index.ts';
import type { BaseContext } from './bases.ts';
import { membersOf, unitsOf } from './units.ts';

/** What the navigation reads of a base: also the preview of a plan has it. */
export type NavContext = Pick<BaseContext, 'model' | 'kind' | 'systemOf'>;
export type Notation = NonNullable<SpecInput['notation']>;
type Mode = NonNullable<NonNullable<SpecInput['traverse']>['mode']>;
/** An entry of the context menu: it opens `spec`, or a submenu (`sub`). */
export interface Action { label: string; spec?: SpecInput; sub?: Action[]; primary?: boolean; main?: boolean; matrix?: boolean }
/** The view on screen. */
export interface CurrentView { spec?: SpecInput; nodes?: string[] }
/** The same subject in the two notations, null in the one that has nothing to show. */
interface BothNotations { archimate: SpecInput | null; c4: SpecInput | null }

const TYPE_LABEL: { [T in ElementType]?: string } = {
  'business-process': 'Processos de negócio', 'business-service': 'Serviços de negócio', product: 'Produtos',
  'application-component': 'Sistemas e containers', 'application-service': 'Serviços de aplicação',
  'application-interface': 'Interfaces', 'business-actor': 'Atores', 'business-role': 'Papéis', node: 'Nós',
  'system-software': 'Software de sistema', 'technology-service': 'Serviços de tecnologia', 'data-object': 'Dados',
  'application-event': 'Eventos', 'business-function': 'Funções de negócio', 'application-process': 'Processos de aplicação',
};
const typeLabel = (t: ElementType): string => TYPE_LABEL[t] ?? ELEMENT_TYPES[t]?.label ?? t;
const isMotivation = (t: ElementType) => ELEMENT_TYPES[t]?.layer === 'motivation';

const nameOf = (ctx: NavContext, id: string) => ctx.model.elements.get(id)?.name ?? id;

/** Count of the element types found by traversing from `id` in `mode`, motivation types left out. */
function traversalCounts(ctx: Pick<NavContext, 'model'>, id: string, mode: Mode) {
  const counts: { [T in ElementType]?: number } = {};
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

/** A visão do "Todos" de "Quem depende" e de "Do que depende". */
const allSpec = (id: string, mode: Mode): SpecInput => ({ notation: 'archimate', viewpoint: 'layered', anchor: id, traverse: { mode }, granularity: 'container' });

/** `model` recortado nas relações de `id`, nas pontas delas e nos ancestrais das pontas (que o filtro de status lê). */
function neighbourhood(model: Model, id: string): Model {
  const relationships = model.relationships.filter(r => r.from === id || r.to === id);
  const elements = new Map<string, ModelElement>();
  for (const end of [id, ...relationships.flatMap(r => [r.from, r.to])]) {
    for (let e = model.elements.get(end); e && !elements.has(e.id); e = model.elements.get(e.parent!)) elements.set(e.id, e);
  }
  return { ...model, elements, relationships };
}

/**
 * O spec desse "Todos", ou null quando o menu não tem a ação, sem percorrer o modelo inteiro: o que se acha na
 * vizinhança também se acha nele; só quando ela não acha nada é o modelo inteiro que responde.
 */
export function traversalSpec(ctx: Pick<NavContext, 'model'>, id: string, mode: Mode): SpecInput | null {
  const has = (model: Model) => Object.keys(traversalCounts({ model }, id, mode)).length > 0;
  return has(neighbourhood(ctx.model, id)) || has(ctx.model) ? allSpec(id, mode) : null;
}

/** The view on screen as `actionsFor` wants it: its spec and the ids it shows (left out when the spec does not resolve). */
export function currentOf(model: Model, spec: SpecInput): CurrentView {
  try { return { spec, nodes: resolveView(model, { key: 'cur', ...spec }).nodes.map(n => n.id) }; } catch { return { spec }; }
}

/**
 * As ações de uma unidade; a primeira é a principal, também no clique duplo do diagrama. Só entra a que mostra alguma
 * coisa: a unidade vazia e a aposentada não têm nenhuma, e a que não tem sistema nem pessoa (o que a paisagem C4
 * desenha) abre em camadas, com tudo o que é dela.
 */
function unitActions(ctx: NavContext, id: string, current?: CurrentView): Action[] {
  const members = membersOf(ctx.model).get(id);
  if (!members) return [];
  const groups: SpecInput['groups'] = { only: [id], frames: true };
  const layers: Action = { label: 'Abrir grupo em camadas', spec: { notation: 'archimate', viewpoint: 'layered', groups } };
  const inLandscape = members.some(e => !e.parent && ['softwareSystem', 'person'].includes(ctx.kind(e)!));
  const landscape: SpecInput = { notation: 'c4', level: 'landscape', groups };
  let out = [layers];
  if (inLandscape && current?.spec?.notation === 'archimate') {
    const nested: Action = { label: 'Abrir grupo em camadas (aninhado)', spec: { notation: 'archimate', viewpoint: 'application', groups, nesting: { mode: 'nested', depth: 1 } } };
    out = [members.some(e => e.layer === 'application') ? nested : layers, { label: 'Abrir grupo (C4)', spec: landscape }];
  } else if (inLandscape) out = [{ label: 'Abrir grupo', spec: landscape }];
  Object.assign(out[0], { primary: true, main: true });
  return out;
}

/**
 * Actions of the context menu. `current` ({ spec, nodes? }) is the view on screen: its notation is kept by the actions.
 * Uma única ação com `spec` leva `main`: o gráfico principal do nó (dois cliques na árvore), também na notação de `current`.
 */
export function actionsFor(ctx: NavContext, id: string, current?: CurrentView): Action[] {
  const e = ctx.model.elements.get(id);
  if (!e) return [];
  if (e.type === 'grouping') return unitActions(ctx, id, current);
  const k = ctx.kind(e);
  const kids = [...ctx.model.elements.values()].filter(x => x.parent === id);
  const am = current?.spec?.notation === 'archimate';
  const out: Action[] = [];
  let main: Action | undefined; // o gráfico principal pela tabela por tipo; sem ele, vale "Ver em ArchiMate (camadas)"
  // On an ArchiMate view the C4 opening stays in the menu, labelled, and the ArchiMate one is the primary.
  const c4 = (label: string, spec: SpecInput): Action => ({ label: am ? `${label} (C4)` : label, spec, ...(am ? {} : { primary: true }) });
  const nested = (granularity: SpecInput['granularity']): Action => ({ label: 'Abrir em camadas (aninhado)', primary: true, spec: { notation: 'archimate',
    viewpoint: 'layered', anchor: id, traverse: { mode: 'both', maxDepth: 2 }, granularity, nesting: { mode: 'nested', depth: 1 } } });
  if (k === 'softwareSystem') {
    if (kids.some(x => ctx.kind(x) === 'container')) {
      if (am) out.push(nested('container'));
      out.push(c4('Abrir containers', { notation: 'c4', level: 'container', scope: id }));
    }
    out.push(main = { label: 'Contexto (C4)', spec: { notation: 'c4', level: 'context', scope: id } });
  } else if (k === 'container') {
    if (kids.some(x => ctx.kind(x) === 'component')) {
      if (am) out.push(nested('component'));
      out.push(c4('Abrir componentes', { notation: 'c4', level: 'component', scope: id }));
    }
    const sys = ctx.systemOf(id);
    if (sys) out.push(main = { label: 'Containers do sistema, foco aqui (C4)', spec: { notation: 'c4', level: 'container', scope: sys, focus: [id], depth: 1 } });
  } else if (k === 'component') {
    if (inContainer(ctx, e)) out.push(main = { label: 'Componentes do container (C4)', spec: { notation: 'c4', level: 'component', scope: e.parent!, focus: [id], depth: 1 } });
  }

  const layered: Action = { label: 'Ver em ArchiMate (camadas)', spec: { notation: 'archimate', viewpoint: 'layered', anchor: id,
    traverse: { mode: 'both', maxDepth: 2 }, granularity: 'container' } };
  out.push(layered);
  // A notação em uso prevalece: numa visão ArchiMate, o principal de sistema, container e componente é o de camadas.
  if (am) main = layered;
  // Eles têm um gráfico em cada notação; nos demais, só há ArchiMate, e a camada decide a travessia.
  let mainMode: Mode | undefined;
  if (!['softwareSystem', 'container', 'component'].includes(k!)) {
    mainMode = ['technology', 'physical'].includes(e.layer) ? 'dependents' : 'supporters';
  }
  for (const [mode, label] of [['dependents', 'Quem depende'], ['supporters', 'Do que depende']] as [Mode, string][]) {
    const counts = traversalCounts(ctx, id, mode);
    const total = Object.values(counts).reduce((a, c) => a + c, 0);
    if (!total) continue;
    const all: Action = { label: `Todos (${total})`, spec: allSpec(id, mode) };
    if (mode === mainMode) main = all;
    out.push({ label: `${label} (${total})`, sub: [
      all,
      ...(Object.entries(counts) as [ElementType, number][]).sort((a, b) => b[1] - a[1]).map(([t, c]): Action => ({
        label: `${typeLabel(t)} (${c})`,
        spec: { notation: 'archimate', viewpoint: 'layered', anchor: id, traverse: { mode }, types: [...new Set([t, e.type])], derive: true, granularity: 'component' },
      })),
    ] });
  }
  out.push({ label: 'Matriz de dependência', spec: { notation: 'archimate', viewpoint: 'impact', anchor: id }, matrix: true });
  const sys = (k === 'container' || k === 'component') ? ctx.systemOf(id) : null;
  const archFocus: SpecInput = { notation: 'archimate', viewpoint: 'layered', anchor: id, traverse: { mode: 'both', maxDepth: 1 }, granularity: 'component' };
  let focus: SpecInput;
  if (am) focus = archFocus;
  else if (sys && (k === 'container' || inContainer(ctx, e))) focus = { notation: 'c4', level: k as 'container' | 'component', scope: k === 'component' ? e.parent! : sys, focus: [id], depth: 1 };
  else if (current?.spec?.notation === 'c4' && k === 'softwareSystem') focus = { notation: 'c4', level: 'context', scope: id };
  else if (current?.spec?.notation === 'c4' && current.nodes?.includes(id)) {
    // the view's own key and title (a saved view, the change view) do not belong to the focused one
    const { key: _key, title: _title, ...view } = current.spec;
    focus = { ...view, focus: [id], depth: 1 };
  }
  else focus = archFocus;
  out.push({ label: 'Focar (só vizinhos)', spec: focus });
  (main ?? layered).main = true;
  return out;
}

const recusa = (message: string) => Object.assign(new Error(message), { code: 'E_GUI_CROSSING' });

/** "A e B", "A, B e C". */
const juntar = (names: string[]) => `${names.slice(0, -1).join(', ')} e ${names.at(-1)}`;

/**
 * O que cruza entre as unidades marcadas, só com relações diretas e sem os aposentados (as visões os escondem):
 * os elementos delas ligados a outra marcada e os de fora sustentados por pelo menos duas delas, com quem os sustenta.
 * Devolve `{ title, archimate, c4 }`; as visões vêm nulas quando não há o que mostrar (em C4, sem sistema nem pessoa).
 */
export function crossing(ctx: NavContext, unitIds: unknown): BothNotations & { title: string } {
  const marked = new Set<string>(Array.isArray(unitIds) ? unitIds : []); // each one must be the id of a unit, below
  if (marked.size < 2) throw recusa('marque pelo menos duas unidades diferentes');
  const live = filterByStatus(ctx.model);
  for (const id of marked) {
    const unit = ctx.model.elements.get(id);
    if (!unit) throw recusa(`"${id}" não existe na base`);
    if (unit.type !== 'grouping') throw recusa(`"${unit.name}" não é uma unidade de negócio`);
    if (!live.elements.has(id)) throw recusa(`a unidade "${unit.name}" está aposentada`);
  }
  const title = `${juntar([...marked].map(id => nameOf(ctx, id)))}: o que cruza`;

  const found = new Set<string>();
  const unitOf = (id: string) => groupOf(live, id);
  for (const { from, to } of live.relationships) {
    const a = unitOf(from), b = unitOf(to);
    if (a !== b && marked.has(a!) && marked.has(b!)) found.add(from).add(to);
  }
  for (const [supported, supporters] of unitsOf(live).supports) {
    if (marked.has(unitOf(supported)!)) continue;
    const ours = [...supporters].filter(id => marked.has(unitOf(id)!));
    if (new Set(ours.map(unitOf)).size < 2) continue;
    for (const id of [supported, ...ours]) found.add(id);
  }
  const include = [...live.elements.keys()].filter(id => found.has(id)); // na ordem do modelo
  if (!include.length) return { title, archimate: null, c4: null };

  const focus = new Set<string>();
  for (const id of include) {
    const k = ctx.kind(live.elements.get(id));
    const top = k === 'person' ? id : ['softwareSystem', 'container', 'component'].includes(k!) ? ctx.systemOf(id) : null;
    if (top) focus.add(top);
  }
  const groups = { frames: true };
  return {
    title,
    // `include` sem camadas: `focus` não recorta uma visão ArchiMate sem âncora.
    archimate: { notation: 'archimate', viewpoint: 'custom', layers: [], include, derive: false, groups, title },
    c4: focus.size ? { notation: 'c4', level: 'landscape', focus: [...focus], depth: 0, groups: { ...groups }, title: title as string } : null,
  };
}

/** O pedido como chega do navegador: quem confere é `folderView`. */
export interface FolderRequest { ids?: unknown; around?: unknown; near?: unknown; title?: unknown; notation?: unknown }

/**
 * O diagrama de uma pasta da árvore: os elementos `ids`, sem os aposentados. Com `around`, entra também o que se liga direto
 * a eles (com `near`, só o que é daquela unidade), porque numa categoria os elementos raramente se ligam entre si. Sem
 * `around`, os containers entram dentro dos sistemas, porque é neles que as ligações costumam estar.
 * Devolve `{ archimate, c4, open }`: `c4` é nula quando a pasta não tem sistema nem pessoa, e `open` é a notação que abre, a
 * em uso (C4 se não houver) quando o C4 desenha a pasta inteira.
 */
export function folderView(ctx: NavContext, { ids, around = false, near, title, notation }: FolderRequest = {}): BothNotations & { open: Notation } {
  const invalid = (message: string) => Object.assign(new Error(message), { code: 'E_GUI_FOLDER' });
  if (!Array.isArray(ids) || !ids.length) throw invalid('informe os elementos da pasta');
  if (near != null && typeof near !== 'string') throw invalid('near deve ser o id de uma unidade');
  if (title != null && typeof title !== 'string') throw invalid('title deve ser texto');
  if (notation != null && notation !== 'c4' && notation !== 'archimate') throw invalid('notation deve ser "c4" ou "archimate"');
  title ??= 'Pasta';
  notation ??= 'c4';
  const unknown = ids.find(id => !ctx.model.elements.has(id));
  if (unknown !== undefined) throw invalid(`"${unknown}" não existe na base`);
  const live = filterByStatus(ctx.model);
  const members = new Set<string>(ids.filter(id => live.elements.has(id) && live.elements.get(id)!.type !== 'grouping'));
  if (!members.size) return { archimate: null, c4: null, open: 'archimate' };

  const shown = new Set(members);
  if (around) {
    const add = (id: string) => { if (!members.has(id) && (!near || groupOf(live, id) === near)) shown.add(id); };
    for (const { from, to } of live.relationships) {
      if (members.has(from)) add(to);
      if (members.has(to)) add(from);
    }
  } else {
    for (const e of live.elements.values()) if (e.parent && members.has(e.parent) && ctx.kind(e) === 'container') shown.add(e.id);
  }

  const drawable = (id: string) => ['softwareSystem', 'person'].includes(ctx.kind(live.elements.get(id))!);
  const top = (id: string) => (ctx.kind(live.elements.get(id)) === 'person' ? id : ctx.systemOf(id));
  const focus = [...members].some(top) ? [...new Set([...shown].map(top).filter(Boolean))] as string[] : [];
  const groups = { frames: true };
  return {
    archimate: { notation: 'archimate', viewpoint: 'custom', layers: [], include: [...live.elements.keys()].filter(id => shown.has(id)), derive: false, groups,
      ...(around ? {} : { nesting: { mode: 'nested', depth: 1 } }), title: title as string },
    c4: focus.length ? { notation: 'c4', level: 'landscape', focus, depth: 0, groups: { ...groups }, title: title as string } : null,
    open: notation === 'c4' && [...members].every(drawable) ? 'c4' : 'archimate',
  };
}

/** Only a component inside a container has a component view. */
const inContainer = (ctx: NavContext, e: ModelElement) => ctx.kind(ctx.model.elements.get(e.parent!)) === 'container';

/** The same subject in the other notation. */
export function flipSpec(ctx: NavContext, spec: SpecInput): SpecInput {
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
  const sys = ctx.systemOf(a.id);
  if (k === 'container' && sys) return { notation: 'c4', level: 'container', scope: sys, focus: [a.id], depth: 1 };
  if (k === 'component' && inContainer(ctx, a)) return { notation: 'c4', level: 'component', scope: a.parent!, focus: [a.id], depth: 1 };
  // ArchiMate-only element, or one outside the system or container its view needs: context of the first system around it
  let near: ModelElement | undefined;
  try {
    near = resolveView(ctx.model, { key: 'n', notation: 'archimate', viewpoint: 'layered', anchor: a.id, traverse: { mode: 'both' }, granularity: 'system' })
      .nodes.map(n => ctx.model.elements.get(n.id)).find(x => x && ctx.kind(x) === 'softwareSystem');
  } catch { /* fall through to the landscape */ }
  return near ? { notation: 'c4', level: 'context', scope: near.id } : { notation: 'c4', level: 'landscape' };
}

export function titleFor(ctx: NavContext, spec: SpecInput): string {
  const n = (id: string) => nameOf(ctx, id);
  if (spec.notation === 'c4') {
    const base = {
      landscape: 'Paisagem', context: `Contexto de ${n(spec.scope!)}`, container: `Containers de ${n(spec.scope!)}`,
      component: `Componentes de ${n(spec.scope!)}`, dynamic: `Fluxo em ${n(spec.scope!)}`,
    }[spec.level!] ?? 'Visão C4';
    return base + (spec.focus?.length ? ` (foco em ${spec.focus.map(n).join(', ')})` : '');
  }
  if (spec.viewpoint === 'impact') return `Impacto de ${n(spec.anchor!)}`;
  if (spec.anchor) {
    const mode = spec.traverse?.mode;
    const verb = mode === 'dependents' ? 'O que depende de' : mode === 'both' ? 'Em volta de' : 'O que sustenta';
    return `${verb} ${n(spec.anchor)}${spec.types ? ` (${(spec.types as ElementType[]).map(typeLabel).join(', ')})` : ''}`;
  }
  return `ArchiMate: ${spec.viewpoint ?? 'visão'}`;
}
