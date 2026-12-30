// A árvore da arquitetura, montada a partir do catálogo. Só funções puras: quem desenha é a tela.
import type { Catalog, ElementEntry, Mark, Palette } from './api';
import { ARCHIMATE_PT, C4_PT, layerLabel, typeHint } from './labels';
import { fold } from './summary';

export type NodeKind = 'folder' | 'unit' | 'element';
export interface TreeNode { key: string; kind: NodeKind; label: string; id?: string; tag?: string; count?: number; layer?: string; status?: string; /** O que o rascunho faz com o elemento. */ change?: Mark; children: TreeNode[] }
export interface Row extends Omit<TreeNode, 'children'> { level: number; expandable: boolean; open: boolean; setSize: number; posInSet: number }

export const INITIAL_OPEN: string[] = ['units', 'layer/business', 'layer/application'];

const LAYER_KEYS = ['motivation', 'strategy', 'business', 'application', 'technology', 'implementation', 'other'];
/** As camadas com pastas fixas; as outras têm uma pasta por tipo. */
export const CORE = ['business', 'application', 'technology'];
const layerName = (layer: string) => (layer === 'technology' ? 'Tecnologia e física' : layerLabel(layer));

/** `prefixed('business', 'service interface')`: business-service e business-interface. */
const prefixed = (prefix: string, ends: string) => ends.split(' ').map((end) => `${prefix}-${end}`);
/** Pastas fixas, na ordem: chave, nome e tipos. */
const FOLDERS: Record<string, [string, string, string[]][]> = {
  business: [
    ['offers', 'Ofertas', ['product', 'contract']],
    ['services', 'Serviços', prefixed('business', 'service interface')],
    ['processes', 'Processos e funções', prefixed('business', 'process function interaction event')],
    ['people', 'Pessoas e papéis', prefixed('business', 'actor role collaboration')],
    ['information', 'Informações', ['business-object', 'representation']],
  ],
  application: [
    ['systems', 'Sistemas', prefixed('application', 'component collaboration')],
    ['app-services', 'Serviços e funções de aplicação', prefixed('application', 'service interface function interaction process event')],
    ['data', 'Dados', ['data-object']],
  ],
  technology: [
    ['nodes', 'Nós e software', ['node', 'device', 'system-software', 'technology-collaboration', 'equipment', 'facility']],
    ['tech-services', 'Serviços de tecnologia', prefixed('technology', 'service interface function process interaction event')],
    ['networks', 'Redes', ['path', 'communication-network', 'distribution-network']],
    ['artifacts', 'Artefatos', ['artifact', 'material']],
  ],
};

interface Folder { layer: string; key: string; label: string; order: number }
const FIXED = new Map<string, Folder>(Object.entries(FOLDERS).flatMap(([layer, folders]) =>
  folders.flatMap(([key, label, types], order) => types.map((type): [string, Folder] => [type, { layer, key, label, order }]))));

function folderOf(e: ElementEntry): Folder {
  const fixed = FIXED.get(e.type);
  if (fixed) return fixed;
  const layer = e.layer === 'physical' ? 'technology' : LAYER_KEYS.includes(e.layer) ? e.layer : 'other';
  const type = e.typeLabel ? ARCHIMATE_PT[e.typeLabel] : undefined;
  // nas camadas sem pastas fixas, a pasta é o próprio tipo, em ordem alfabética
  if (type && !CORE.includes(layer)) return { layer, key: e.type, label: type, order: 0 };
  return { layer, key: 'misc', label: 'Outros', order: Number.MAX_SAFE_INTEGER };
}

const collator = new Intl.Collator('pt-BR', { numeric: true });

export interface FolderDef { key: string; label: string; layer: string; types: string[] }
/** The folders of a layer, empty ones included, in the order of the tree; the layers without fixed folders have one per type. */
export function foldersOf(layer: string, p: Palette): FolderDef[] {
  const known = new Set(p.types.map((t) => t.type));
  if (CORE.includes(layer)) return FOLDERS[layer].map(([key, label, types]) => ({ key, label, layer, types: types.filter((t) => known.has(t)) }));
  return p.types.filter((t) => t.layer === layer).map((t) => ({ key: t.type, label: ARCHIMATE_PT[t.label] ?? t.label, layer, types: [t.type] })).sort((a, b) => collator.compare(a.label, b.label));
}

interface Index {
  /** Todos os elementos, em ordem de nome. */
  sorted: { e: ElementEntry; name: string; id: string }[];
  byId: Map<string, ElementEntry>;
  /** O pai que vale: existe, não é agrupamento e o elemento não está num ciclo. */
  parent: Map<string, string>;
}

const indexes = new WeakMap<Catalog, Index>();

/** O que não muda enquanto o catálogo é o mesmo; a ordem é calculada uma vez, não a cada tecla. */
function indexOf(c: Catalog): Index {
  let out = indexes.get(c);
  if (out) return out;
  const byId = new Map(c.elements.map((e) => [e.id, e]));
  const parent = new Map<string, string>();
  for (const e of c.elements) {
    const up = e.parent ? byId.get(e.parent) : undefined;
    if (up && up.type !== 'grouping') parent.set(e.id, up.id);
  }
  // corta os ciclos: cada cadeia de pais é andada uma vez só
  const done = new Set<string>();
  const cyclic: string[] = [];
  for (const start of parent.keys()) {
    const path: string[] = [];
    const seen = new Set<string>();
    let id: string | undefined = start;
    while (id !== undefined && !done.has(id) && !seen.has(id)) {
      seen.add(id);
      path.push(id);
      id = parent.get(id);
    }
    if (id !== undefined && seen.has(id)) cyclic.push(...path.slice(path.indexOf(id)));
    for (const p of path) done.add(p);
  }
  for (const id of cyclic) parent.delete(id);
  const sorted = [...c.elements]
    .sort((a, b) => collator.compare(a.name, b.name))
    .map((e) => ({ e, name: fold(e.name), id: fold(e.id) }));
  indexes.set(c, out = { sorted, byId, parent });
  return out;
}

/** The element of an id, without going through the whole base. */
export const entryOf = (c: Catalog, id: string): ElementEntry | undefined => indexOf(c).byId.get(id);

const join = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(', ') || undefined;
const external = (e: ElementEntry) => (e.external ? 'externo' : undefined);

const elementNode = (e: ElementEntry, at: string, tag: string | undefined, children: TreeNode[] = []): TreeNode =>
  ({ key: `${at}/${e.id}`, kind: 'element', label: e.name, id: e.id, tag, layer: e.layer, status: e.status, change: e.change, children });

const folderNode = (key: string, label: string, children: TreeNode[], count = children.length, layer?: string): TreeNode =>
  ({ key, kind: 'folder', label, count, layer, children });

/**
 * As pastas de um conjunto de elementos (em ordem de nome), com os filhos debaixo do pai quando os dois estão no
 * conjunto. Vêm por camada, na ordem das camadas, e sem pastas vazias.
 */
function typeFolders(ix: Index, members: ElementEntry[], keyOf: (f: Folder) => string, tag: (e: ElementEntry) => string | undefined) {
  const inside = new Set(members.map((e) => e.id));
  const kids = new Map<string, ElementEntry[]>();
  const roots = new Map<string, { folder: Folder; items: ElementEntry[] }>();
  for (const e of members) {
    const up = ix.parent.get(e.id);
    if (up !== undefined && inside.has(up)) {
      const list = kids.get(up);
      if (list) list.push(e); else kids.set(up, [e]);
      continue;
    }
    const folder = folderOf(e);
    const key = keyOf(folder);
    const slot = roots.get(key);
    if (slot) slot.items.push(e); else roots.set(key, { folder, items: [e] });
  }
  const node = (e: ElementEntry, at: string): TreeNode => {
    const key = `${at}/${e.id}`;
    return elementNode(e, at, tag(e), (kids.get(e.id) ?? []).map((k) => node(k, key)));
  };
  const rank = (f: Folder) => LAYER_KEYS.indexOf(f.layer);
  return [...roots]
    .sort(([, a], [, b]) => rank(a.folder) - rank(b.folder) || a.folder.order - b.folder.order || collator.compare(a.folder.label, b.folder.label))
    .map(([key, { folder, items }]) => ({ layer: folder.layer, node: folderNode(key, folder.label, items.map((e) => node(e, key)), items.length, folder.layer) }));
}

/** "Usa de outras unidades": os elementos das outras, separados pela unidade de origem, sem hierarquia. */
function usesFolder(ix: Index, used: string[], at: string): TreeNode | undefined {
  const wanted = new Set(used);
  const origins = new Map<string, ElementEntry[]>();
  for (const { e } of ix.sorted) {
    if (!wanted.has(e.id) || !e.unit) continue;
    const list = origins.get(e.unit);
    if (list) list.push(e); else origins.set(e.unit, [e]);
  }
  if (!origins.size) return undefined;
  /** O sistema de um container ou componente: o ancestral do topo. */
  const system = (e: ElementEntry) => {
    let id = ix.parent.get(e.id);
    for (let up = id; up !== undefined; up = ix.parent.get(up)) id = up;
    return id === undefined ? undefined : ix.byId.get(id)?.name;
  };
  const folders = [...origins]
    .map(([origin, items]) => ({ origin, items, label: ix.byId.get(origin)?.name ?? origin }))
    .sort((a, b) => collator.compare(a.label, b.label))
    .map(({ origin, items, label }) => {
      const key = `${at}/${origin}`;
      return folderNode(key, label, items.map((e) => elementNode(e, key, join(system(e), external(e)))));
    });
  return folderNode(at, 'Usa de outras unidades', folders, folders.reduce((n, f) => n + f.children.length, 0));
}

const fullTrees = new WeakMap<Catalog, TreeNode[]>();

/**
 * A árvore inteira, montada uma vez por catálogo; com `unit`, só as camadas com os elementos dela. `scaffold`: as unidades e
 * as camadas principais também sem nada dentro, para uma base começar por ali.
 */
export function buildTree(c: Catalog, unit?: string | null, { scaffold = false } = {}): TreeNode[] {
  if (scaffold) return [unitsNode(), ...CORE.map(layerNode)].filter((n) => !assemble(c).some((o) => o.key === n.key)).reduce(insert, assemble(c));
  if (unit) return assemble(c, unit);
  let out = fullTrees.get(c);
  if (!out) fullTrees.set(c, out = assemble(c));
  return out;
}

function assemble(c: Catalog, unit?: string): TreeNode[] {
  const ix = indexOf(c);
  const units: ElementEntry[] = [];
  const members: ElementEntry[] = [];
  const byUnit = new Map<string, ElementEntry[]>();
  for (const { e } of ix.sorted) {
    if (e.type === 'grouping') { units.push(e); continue; }
    if (!unit || e.unit === unit) members.push(e);
    if (unit || !e.unit) continue;
    const list = byUnit.get(e.unit);
    if (list) list.push(e); else byUnit.set(e.unit, [e]);
  }

  const unitName = (e: ElementEntry) => (e.unit ? ix.byId.get(e.unit)?.name : undefined);
  const layered = typeFolders(ix, members, (f) => `layer/${f.layer}/${f.key}`, (e) => join(unitName(e), external(e)));
  const layers = LAYER_KEYS.flatMap((layer) => {
    const folders = layered.filter((f) => f.layer === layer).map((f) => f.node);
    return folders.length ? [folderNode(`layer/${layer}`, layerName(layer), folders, folders.reduce((n, f) => n + f.children.length, 0), layer)] : [];
  });
  if (unit || !units.length) return layers;

  const unitNodes = units.map((u): TreeNode => {
    const key = `units/${u.id}`;
    const children = typeFolders(ix, byUnit.get(u.id) ?? [], (f) => `${key}/${f.key}`, external).map((f) => f.node);
    const uses = usesFolder(ix, c.uses?.[u.id] ?? [], `${key}/uses`);
    if (uses) children.push(uses);
    return { key, kind: 'unit', label: u.name, id: u.id, status: u.status, change: u.change, children };
  });
  return [folderNode('units', 'Unidades de negócio', unitNodes), ...layers];
}

/** Where a folder goes among the others: the units, then by layer, then as in FOLDERS. */
const rankOf = (n: TreeNode): [number, number, string] => {
  const key = n.key.slice(n.key.lastIndexOf('/') + 1);
  const fixed = FOLDERS[n.layer as string]?.findIndex(([k]) => k === key) ?? 0;
  return [n.key === 'units' ? -1 : n.layer ? LAYER_KEYS.indexOf(n.layer) : LAYER_KEYS.length, key === 'misc' || fixed < 0 ? Number.MAX_SAFE_INTEGER : fixed, n.label];
};
const before = (a: TreeNode, b: TreeNode) => { const x = rankOf(a), y = rankOf(b); return x[0] - y[0] || x[1] - y[1] || collator.compare(x[2], y[2]); };
const insert = (list: TreeNode[], n: TreeNode) => { const i = list.findIndex((o) => before(n, o) < 0); return i < 0 ? [...list, n] : [...list.slice(0, i), n, ...list.slice(i)]; };
const layerNode = (layer: string) => folderNode(`layer/${layer}`, layerName(layer), [], 0, layer);
const unitsNode = () => folderNode('units', 'Unidades de negócio', []);

/** The tree with the folder `key` in it, though empty; as it is when the folder is there, or what holds it is not. */
export function withFolder(nodes: TreeNode[], key: string, p: Palette): TreeNode[] {
  const [root, first, second, ...deeper] = key.split('/');
  if (root === 'units' && first === undefined) return nodes.some((n) => n.key === key) ? nodes : insert(nodes, unitsNode());
  if (second === undefined || deeper.length) return nodes;
  const folder = (root === 'layer' ? [first] : LAYER_KEYS).flatMap((l) => foldersOf(l, p)).find((f) => f.key === second);
  if (!folder) return nodes;
  const add = (n: TreeNode): TreeNode => (n.children.some((k) => k.key === key) ? n : { ...n, children: insert(n.children, folderNode(key, folder.label, [], 0, folder.layer)) });
  const under = key.slice(0, key.lastIndexOf('/'));
  if (root === 'layer') return (nodes.some((n) => n.key === under) ? nodes : insert(nodes, layerNode(first))).map((n) => (n.key === under ? add(n) : n));
  return nodes.map((n) => (n.key === 'units' ? { ...n, children: n.children.map((u) => (u.key === under ? add(u) : u)) } : n));
}

/** What the tree could have at its top and does not. `units`: they too. */
export const missingRows = (nodes: TreeNode[], units: boolean): Row[] =>
  [...(units ? [unitsNode()] : []), ...LAYER_KEYS.filter((l) => l !== 'other').map(layerNode)].filter((n) => !nodes.some((o) => o.key === n.key)).map((n) => row(n, 1, false, 1, 1));

const row = ({ children, ...node }: TreeNode, level: number, open: boolean, setSize: number, posInSet: number): Row =>
  ({ ...node, level, expandable: children.length > 0, open, setSize, posInSet });

/** As linhas à mostra, na ordem da tela, com o que a ARIA pede de cada uma. */
export function visibleRows(nodes: TreeNode[], open: ReadonlySet<string>): Row[] {
  const out: Row[] = [];
  const walk = (list: TreeNode[], level: number) => list.forEach((node, i) => {
    const isOpen = node.children.length > 0 && open.has(node.key);
    out.push(row(node, level, isOpen, list.length, i + 1));
    if (isOpen) walk(node.children, level + 1);
  });
  walk(nodes, 1);
  return out;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** O tipo em pt-BR, o do C4 quando houver. */
const typeName = (e: ElementEntry) => {
  if (e.type === 'grouping') return 'Unidade de negócio'; // como na pasta delas
  const hint = typeHint(e);
  return capital(C4_PT[hint] ?? ARCHIMATE_PT[hint] ?? hint);
};

/** A lista que fica no lugar da árvore quando se filtra: até `limit` linhas e quantas ficaram de fora. */
export function filterElements(c: Catalog, q: string, unit?: string | null, limit = 100): { rows: Row[]; rest: number } {
  const ix = indexOf(c);
  const f = fold(q);
  const found = ix.sorted.filter((s) => (!unit || s.e.unit === unit) && (s.name.includes(f) || s.id.includes(f)));
  const shown = found.slice(0, limit);
  const rows = shown.map(({ e }, i): Row => {
    const tag = join(typeName(e), e.unit ? ix.byId.get(e.unit)?.name : undefined, external(e));
    const node = { ...elementNode(e, 'filter', tag), kind: e.type === 'grouping' ? 'unit' as const : 'element' as const };
    return row(node, 1, false, shown.length, i + 1);
  });
  return { rows, rest: found.length - shown.length };
}

/** O que o diagrama de uma pasta mostra; `around`: também o que se liga direto, só o da unidade `near` quando houver. */
export interface FolderContents { title: string; ids: string[]; around: boolean; near?: string }

/** Pastas cujos elementos já se ligam entre si: o diagrama fica só neles. */
const SELF_LINKED = 'systems';

/**
 * O conteúdo da pasta `key` para um diagrama, com a árvore recortada em `unit`. Numa categoria entram também os elementos
 * que a árvore mostra debaixo de um pai (menos containers e componentes, que estão dentro dos sistemas).
 */
export function folderContents(c: Catalog, key: string, unit?: string | null): FolderContents | null {
  let inUnit: TreeNode | undefined;
  let node: TreeNode | undefined;
  for (let list = buildTree(c, unit); !node; ) {
    const next = list.find((n) => n.key === key || key.startsWith(`${n.key}/`));
    if (!next) return null;
    if (next.kind === 'unit') inUnit = next;
    if (next.key === key) node = next; else list = next.children;
  }
  if (node.kind !== 'folder') return null;
  const idsOf = (n: TreeNode): string[] => n.children.flatMap((k) => (k.kind === 'folder' ? idsOf(k) : [k.id as string]));
  const roots = idsOf(node);
  const uses = inUnit && `${inUnit.key}/uses`;
  if (inUnit && uses && (key === uses || key.startsWith(`${uses}/`))) {
    return { title: key === uses ? `${inUnit.label}: usa de outras unidades` : `${inUnit.label}: usa de ${node.label}`, ids: roots, around: true, near: inUnit.id };
  }
  const scope = inUnit?.id ?? (unit || undefined);
  const of = scope ? ` de ${indexOf(c).byId.get(scope)?.name ?? scope}` : '';
  if (node.children.some((k) => k.kind === 'folder')) return { title: `${node.label}${of}`, ids: roots, around: false };
  const keyOf = (f: Folder) => (inUnit ? `${inUnit.key}/${f.key}` : `layer/${f.layer}/${f.key}`);
  const nested = c.elements.filter((e) => e.type !== 'grouping' && (!scope || e.unit === scope) && e.kind !== 'container' && e.kind !== 'component' && keyOf(folderOf(e)) === key);
  const ids = [...new Set([...roots, ...nested.map((e) => e.id)])];
  const around = !key.endsWith(`/${SELF_LINKED}`);
  return { title: `${node.label}${of}${around ? ' e ligações diretas' : ''}`, ids, around };
}

/** As portas de "Pelos nós": unidades, as pastas de negócio, aplicação e tecnologia e cada outra camada com elementos. */
export function doors(c: Catalog): { key: string; label: string; count: number }[] {
  const tree = buildTree(c);
  const door = ({ key, label, count = 0 }: TreeNode) => ({ key, label, count });
  const layers = tree.filter((n) => n.key !== 'units');
  const isCore = (n: TreeNode) => CORE.includes(n.layer as string);
  return [
    ...tree.filter((n) => n.key === 'units').map(door),
    ...layers.filter(isCore).flatMap((n) => n.children.map(door)),
    ...layers.filter((n) => !isCore(n)).map(door),
  ];
}

/** A pasta e as que a contêm, de fora para dentro (`layer` sozinho não é pasta). */
export function openTo(key: string): string[] {
  const parts = key.split('/');
  return parts.map((_, i) => parts.slice(0, i + 1).join('/')).filter((k) => k !== 'layer');
}
