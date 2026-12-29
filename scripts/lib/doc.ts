// ARCHITECTURE.md: the human-readable knowledge-base document, generated from the base folder (never read back).
import { normalizeModel, c4KindOf, childrenOf, c4Orientation } from './model.ts';
import { plainWikilinks, demoteHeadings } from './node-doc.ts';
import { filterByStatus, resolveView } from './query.ts';
import { supportReach } from './query-archimate.ts';
import { ELEMENT_TYPES, LAYER_ORDER, LAYER_LABELS, C4_LABELS, STORE_TAGS } from './registry.ts';
import { authorName } from './author.ts';
import type { Layer } from './registry.ts';
import type { Model, ModelElement, ModelRelationship } from './model.ts';
import type { ArchimateView } from './query-archimate.ts';
import type { RawModel } from './formats.ts';
import type { CodedError } from './coded-error.ts';
import type { Docs } from './node-doc.ts';

/** The rounds of the history. Whatever is not a round is left out: validation reports it. */
const roundsOf = (raw: RawModel) => (Array.isArray(raw.changelog) ? raw.changelog : []).filter(e => e && typeof e === 'object');

/** The revision of a base: how many rounds its history has, and the date of the last one. */
export function revisionOf(raw: RawModel): { revision: number; updated?: string } {
  const rounds = roundsOf(raw);
  return { revision: rounds.length, ...(rounds.length ? { updated: rounds.at(-1)!.date } : {}) };
}

export type NoteName = 'overview' | 'notes' | 'assumptions';
/** Hand-written notes that are there, by name. */
export type Notes = { [name in NoteName]?: string };

/** Hand-written notes of a knowledge base (architecture/notes/<name>.md). */
export const NOTE_NAMES: readonly NoteName[] = ['overview', 'notes', 'assumptions'];

export const NOTE_GUIDES = {
  overview: '_Descreva aqui o propósito da arquitetura, o problema de negócio e as principais decisões._',
  notes: '_Decisões, riscos e pendências._',
};

/** What the document shows for each note when the base has none. */
export function noteDefaults(raw: RawModel | null | undefined): Record<NoteName, string> {
  return {
    overview: raw?.description || NOTE_GUIDES.overview,
    assumptions: (Array.isArray(raw?.assumptions) ? raw.assumptions : []).map(a => `- ${a}`).join('\n') || '_Nenhuma premissa registrada._',
    notes: NOTE_GUIDES.notes,
  };
}

const BLOCK_RE = /```archlens-json[^\n]*\n([\s\S]*?)\n```/;

export function extractModel(markdown: string): unknown {
  const m = BLOCK_RE.exec(markdown);
  if (!m) {
    const err: CodedError = new Error('E_NO_MODEL_BLOCK: o markdown não tem um bloco ```archlens-json (gere-o com "archlens doc")');
    err.code = 'E_NO_MODEL_BLOCK';
    throw err;
  }
  try {
    return JSON.parse(m[1]);
  } catch (e) {
    const err: CodedError = new Error(`E_MODEL_JSON: o bloco archlens-json não é JSON válido: ${(e as Error).message}`);
    err.code = 'E_MODEL_JSON';
    throw err;
  }
}

/** A `\` right before a `|`, or at the end, would undo the escape of the one or eat the border of the cell. */
const escaped = (s: string) => s.replace(/(\\*)(\||$)/g, (_, bars: string, pipe: string) => bars + bars + (pipe && '\\|'));
const cell = (v: unknown) => (v === undefined || v === null || v === '' ? '—' : escaped(String(v).replace(/\s*\n\s*/g, ' ')));
const table = (head: string[], rows: unknown[][]) => rows.length
  ? [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map(r => `| ${r.map(cell).join(' | ')} |`)].join('\n')
  : '_Nenhum._';

/**
 * What depends on an application and what sustains it: (id) => { business, technology }, lists of names in the order of the
 * model. The same answer as the layered view anchored on it (tests/doc-dependencies.test.mjs), without resolving one per application.
 */
export function appDependencies(model: Model): (id: string) => { business: string[]; technology: string[] } {
  const visible = filterByStatus(model);
  const reach = supportReach(visible);
  const order = new Map([...visible.elements.keys()].map((id, i) => [id, i]));
  const names = (found: Map<string, unknown>, layers: Layer[]) => [...found.keys()]
    .filter(id => { const e = visible.elements.get(id)!; return e.type !== 'grouping' && layers.includes(e.layer); })
    .sort((a, b) => order.get(a)! - order.get(b)!).map(id => visible.elements.get(id)!.name);
  return id => {
    // an application hidden by its status is no anchor: the view says so, with its error
    if (!visible.elements.has(id)) resolveView(model, { key: `imp-${id}`, notation: 'archimate', viewpoint: 'layered', anchor: id });
    const { supporters, dependents } = reach(id);
    return { business: names(dependents, ['business', 'strategy']), technology: names(supporters, ['technology', 'physical']) };
  };
}

export function generateDoc(raw: RawModel, { notes = {}, source = 'architecture/', docs }: { notes?: Notes; source?: string; docs?: Docs } = {}): string {
  const model = normalizeModel(raw);
  const src = source.endsWith('/') ? source : `${source}/`;
  const note = (name: NoteName) => notes[name] ?? noteDefaults(raw)[name];
  const els = [...model.elements.values()];
  const name = (id: string) => model.elements.get(id)?.name ?? id;
  const kind = (el: ModelElement) => c4KindOf(model, el);
  // A C4 "uses": serving between two C4 elements, read consumer → provider.
  const uses = (r: ModelRelationship) => r.type === 'serving' && !!model.elements.get(r.from)?.c4 && !!model.elements.get(r.to)?.c4;
  const hasC4 = els.some(e => e.c4);
  const hasArchimate = els.some(e => !e.c4);
  const hasStatus = els.some(e => e.status !== 'active') || model.relationships.some(r => r.status !== 'active');
  const hasSources = els.some(e => e.sources.length);
  const KIND_ABBR = { prompt: 'P', repo: 'R', doc: 'D', manual: 'M' };
  const extraHead = [...(hasStatus ? ['Status'] : []), ...(hasSources ? ['Fontes'] : [])];
  const extra = (e: ModelElement) => [
    ...(hasStatus ? [e.status] : []),
    ...(hasSources ? [[...new Set(e.sources.map(s => KIND_ABBR[s.kind] ?? s.kind))].join(' ')] : []),
  ];
  const out: string[] = [];

  out.push('---');
  out.push(`archlens: "${raw.archlens ?? '1.0'}"`);
  out.push(`name: ${JSON.stringify(model.name)}`);
  out.push(`source: ${src}`);
  const changelog = roundsOf(raw);
  const { revision, updated } = revisionOf(raw);
  out.push(`revision: ${revision}`);
  if (revision) out.push(`updated: ${updated}`);
  out.push(`notations: [${[hasC4 && 'c4', hasArchimate && 'archimate'].filter(Boolean).join(', ')}]`);
  out.push(`elements: ${els.length}`);
  out.push(`relationships: ${model.relationships.length}`);
  out.push('---', '');
  out.push(`# ${model.name}`, '');
  out.push(`> Gerado por archlens a partir de \`${src}\`. Não edite: escreva em \`${src}notes/*.md\` e evolua a base com \`archlens plan\` e \`archlens apply\`.`, '');

  out.push('## Visão geral', '');
  out.push(note('overview'), '');

  // Summary
  out.push('## Resumo', '');
  const layered = els.filter(e => e.type !== 'grouping'); // groupings have their own section
  const byLayer = LAYER_ORDER.map(l => [LAYER_LABELS[l], layered.filter(e => e.layer === l).length]).filter(r => r[1]);
  out.push(table(['Camada', 'Elementos'], byLayer), '');
  if (hasC4) {
    const c4counts = (['person', 'softwareSystem', 'container', 'component'] as const).map(k => [C4_LABELS[k], els.filter(e => kind(e) === k).length]).filter(r => r[1]);
    out.push(table(['Tipo C4', 'Quantidade'], c4counts), '');
  }

  // Actors
  const actors = els.filter(e => ['business-actor', 'business-role', 'stakeholder'].includes(e.type));
  out.push('## Contexto e atores', '');
  out.push(table(['Ator', 'Tipo', 'Descrição', 'id'], actors.map(a => [a.name, ELEMENT_TYPES[a.type].label, a.description, `\`${a.id}\``])), '');

  // Groupings: their direct members by layer (inherited ones — containers, components — are not repeated)
  const groupings = els.filter(e => e.type === 'grouping');
  if (groupings.length) {
    out.push('## Agrupamentos', '');
    for (const g of groupings) {
      out.push(`### ${g.name}`, '');
      out.push(`\`${g.id}\`${g.status !== 'active' ? ` · status: ${g.status}` : ''}`, '');
      if (g.description) out.push(g.description, '');
      const direct = els.filter(e => e.group === g.id);
      const rows = LAYER_ORDER.map(l => [LAYER_LABELS[l], direct.filter(e => e.layer === l).map(e => e.name).join(', ')]).filter(r => r[1]);
      out.push(rows.length ? table(['Camada', 'Membros'], rows) : '_Sem membros._', '');
    }
  }

  // C4 hierarchy
  if (hasC4) {
    out.push('## Modelo C4', '');
    const systems = els.filter(e => kind(e) === 'softwareSystem');
    for (const s of systems) {
      out.push(`### ${s.name} — Software System${s.c4?.external ? ' (externo)' : ''}`, '');
      if (s.description) out.push(s.description, '');
      const containers = childrenOf(model, s.id).filter(c => kind(c) === 'container');
      if (containers.length) {
        out.push(table(['Container', 'Tecnologia', 'Descrição', ...extraHead, 'id'], containers.map(c => [c.name + (c.tags.some(t => STORE_TAGS.includes(t.toLowerCase())) ? ' 🛢' : ''), c.technology, c.description, ...extra(c), `\`${c.id}\``])), '');
        for (const c of containers) {
          const comps = childrenOf(model, c.id).filter(x => kind(x) === 'component');
          if (!comps.length) continue;
          out.push(`#### Componentes de ${c.name}`, '');
          out.push(table(['Componente', 'Tecnologia', 'Descrição', ...extraHead, 'id'], comps.map(x => [x.name, x.technology, x.description, ...extra(x), `\`${x.id}\``])), '');
        }
      }
    }
  }

  // ArchiMate layers
  for (const layer of LAYER_ORDER) {
    const list = layered.filter(e => e.layer === layer);
    if (!list.length) continue;
    out.push(`## Camada de ${LAYER_LABELS[layer]}`, '');
    out.push(table(['Elemento', 'Tipo ArchiMate', 'Descrição', ...extraHead, 'id'], list.map(e => [
      e.name + (e.inferred ? ' ⚠︎' : ''), ELEMENT_TYPES[e.type].label + (e.c4 ? ` (C4 ${C4_LABELS[e.c4.kind]})` : ''), e.description, ...extra(e), `\`${e.id}\``,
    ])), '');
  }

  // Relationships
  out.push('## Relacionamentos', '');
  out.push(table(['Origem', 'Relação', 'Destino', 'Descrição', 'Tecnologia'], model.relationships.map(r => {
    if (uses(r)) return [name(r.to), 'usa', name(r.from), r.description, r.technology];
    return [name(r.from), r.type, name(r.to), r.description, r.technology];
  })), '');

  // Traceability
  out.push('## Rastreabilidade', '');
  out.push('Cadeias de suporte calculadas a partir do modelo (o que sustenta cada oferta, e quem depende de cada aplicação).', '');
  // A view hides what is retired, and everything nested in it: none of it can be an anchor. "Ciclo de vida" lists the retired.
  const live = [...filterByStatus(model).elements.values()];
  const anchors = live.filter(e => ['product', 'capability', 'value-stream'].includes(e.type));
  const fallback = anchors.length ? anchors : live.filter(e => e.type === 'business-service');
  const groupByLayer = (view: ArchimateView) => LAYER_ORDER.map((l): [Layer, ArchimateView['nodes']] => [l, view.nodes.filter(n => !n.isAnchor && n.layer === l)]).filter(([, ns]) => ns.length);
  for (const a of fallback) {
    const v = resolveView(model, { key: `trace-${a.id}`, notation: 'archimate', viewpoint: 'layered', anchor: a.id, traverse: { mode: 'supporters' } }) as ArchimateView;
    out.push(`### ${a.name} (${ELEMENT_TYPES[a.type].label}) — o que sustenta`, '');
    const groups = groupByLayer(v);
    if (!groups.length) out.push('_Nenhum elemento de suporte modelado._', '');
    for (const [l, ns] of groups) out.push(`- **${LAYER_LABELS[l]}:** ${ns.map(n => n.name).join(', ')}`);
    out.push('');
  }
  const apps = live.filter(e => e.type === 'application-component' && ['softwareSystem', 'container'].includes(kind(e)!) && !e.c4?.external);
  if (apps.length) {
    const dependenciesOf = appDependencies(model);
    out.push('### Dependências por aplicação', '');
    out.push(table(['Aplicação', 'Negócio que depende dela', 'Tecnologia que a sustenta'], apps.map(a => {
      const { business, technology } = dependenciesOf(a.id);
      return [a.name, business.join(', '), technology.join(', ')];
    })), '');
  }

  // Lifecycle
  out.push('## Ciclo de vida', '');
  const lifecycle = [
    ...els.filter(e => e.status !== 'active').map(e => [e.name, ELEMENT_TYPES[e.type].label, e.status, e.statusReason, `\`${e.id}\``]),
    ...model.relationships.filter(r => r.status !== 'active').map(r => {
      const o = c4Orientation(r) ?? r;
      return [`${name(o.from)} → ${name(o.to)}`, uses(r) ? 'usa' : r.type, r.status, r.statusReason, `\`${r.id}\``];
    }),
  ];
  out.push(lifecycle.length ? table(['Item', 'Tipo', 'Status', 'Motivo', 'id'], lifecycle) : '_Todos os elementos e relações estão ativos._', '');

  // Assumptions
  out.push('## Premissas e inferências', '');
  const inferred = els.filter(e => e.inferred);
  const inferredRels = model.relationships.filter(r => r.inferred);
  out.push(note('assumptions'), '');
  if (inferred.length || inferredRels.length) {
    out.push(table(['Item', 'Tipo', 'Confiança', 'Origem no texto'], [
      ...inferred.map(e => [e.name, ELEMENT_TYPES[e.type].label, e.confidence, e.sources.map(s => s.excerpt).filter(Boolean).join(' · ')]),
      ...inferredRels.map(r => { const o = c4Orientation(r) ?? r; return [`${name(o.from)} → ${name(o.to)}`, uses(r) ? 'usa' : r.type, '—', '—']; }),
    ]), '');
  }

  // Properties (free-form key/value pairs of the elements)
  const propRows = els
    .flatMap(e => Object.entries(e.properties ?? {}).map(([k, v]): [string, string, unknown] => [e.name, k, Array.isArray(v) ? v.join(', ') : v]))
    .sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
  if (propRows.length) out.push('## Propriedades', '', table(['Elemento', 'Propriedade', 'Valor'], propRows), '');

  // Documentation of the nodes (the text people write on their pages), by name; headings go under the node's own
  const documented = els
    .map((e): [ModelElement, string] => [e, (docs && Object.hasOwn(docs, e.id) ? docs[e.id] : '').trim()])
    .filter(([, text]) => text)
    .sort((a, b) => a[0].name.localeCompare(b[0].name) || a[0].id.localeCompare(b[0].id));
  if (documented.length) {
    out.push('## Documentação dos nós', '');
    for (const [e, text] of documented) out.push(`### ${e.name} (\`${e.id}\`)`, '', demoteHeadings(plainWikilinks(text), 3), '');
  }

  // Sources
  out.push('## Fontes', '');
  const bySource = new Map<string, { kind: string; ref: string; path?: string; date?: string; items: Set<string> }>();
  for (const item of [...els, ...model.relationships]) {
    for (const s of item.sources) {
      const k = `${s.kind}|${s.ref ?? ''}|${s.path ?? ''}`;
      const row = bySource.get(k) ?? { kind: s.kind, ref: s.ref ?? (s.path ? '' : '(trechos de texto livre)'), path: s.path, date: s.date, items: new Set<string>() };
      row.items.add(item.id);
      if (s.date && (!row.date || s.date > row.date)) row.date = s.date;
      bySource.set(k, row);
    }
  }
  out.push(bySource.size
    ? table(['Tipo', 'Referência', 'Data', 'Itens'], [...bySource.values()].map(r => [r.kind, r.path ? `${r.ref} · ${r.path}` : r.ref, r.date, r.items.size]))
    : '_Nenhuma fonte registrada._', '');

  // Views catalogue
  out.push('## Visões', '');
  out.push(table(['key', 'Notação', 'Tipo', 'Escopo / âncora', 'Descrição'], model.views.map(v => [
    `\`${v.key}\``, v.notation, v.notation === 'c4' ? v.level : `${v.viewpoint ?? 'layered'}${v.traverse?.mode ? ` (${v.traverse.mode})` : ''}`,
    [v.scope, v.anchor, ...(v.focus || [])].filter(Boolean).map(name as (id: string | undefined) => string).join(', '), v.title ?? v.description,
  ])), '');

  // History
  out.push('## Histórico', '');
  if (!changelog.length) out.push('_Nenhuma rodada de merge registrada._', '');
  else {
    const shown = changelog.slice(-10).reverse();
    const authors = shown.some(e => authorName(e.author));
    out.push(table(['Data', ...(authors ? ['Autor'] : []), 'Fonte', 'Resumo', 'Mudanças', 'Decisões'], shown.map(e => [
      e.date, ...(authors ? [authorName(e.author) ?? '—'] : []), e.source ? `${e.source.kind}${e.source.ref ? ` ${e.source.ref}` : ''}` : '—', e.summary,
      [`+${e.added?.length ?? 0}`, `~${e.changed?.length ?? 0}`, `−${e.removed?.length ?? 0}`,
        Object.keys(e.status ?? {}).length ? `status ${Object.keys(e.status!).length}` : '',
        e.docs?.length ? `doc ${e.docs.length}` : ''].filter(Boolean).join(' '),
      (e.decisions ?? []).join('; '),
    ])), '');
    if (changelog.length > 10) out.push(`_Mostrando as 10 rodadas mais recentes de ${changelog.length}; o histórico completo está em \`${src}changelog.json\`._`, '');
  }

  out.push('## Notas', '', note('notes'), '');

  out.push('## Modelo canônico', '');
  out.push(`A fonte de verdade está em \`${src}\`: \`archlens.json\` (manifesto), \`model.json\` ou \`model/*.json\``
    + ' (elementos e relações), `views.json` (visões), `changelog.json` (histórico) e `notes/*.md` (texto autoral).'
    + ' Consulte-a com a CLI (`archlens views`, `archlens resolve`) em vez de copiar trechos daqui.', '');
  return out.join('\n');
}
