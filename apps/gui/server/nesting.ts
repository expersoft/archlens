// Estado do aninhamento de uma visão: quem pode guardar filhos (holders) e quem guarda de fato (open).
import { resolveView, nestingSpec, visualParents } from '../../../scripts/lib/index.ts';
import type { ArchimateView, Model, SpecInput } from '../../../scripts/lib/index.ts';

export interface NestState { mode: 'edges' | 'nested'; except: string[]; holders: string[]; open: string[] }

/** null fora do ArchiMate, ou quando ninguém pode guardar filhos. */
export function nestState(ctx: { model: Model }, spec: SpecInput | null | undefined): NestState | null {
  if (spec?.notation !== 'archimate') return null;
  const n = nestingSpec(spec.nesting);
  // os pais visuais saem da visão sem aninhamento: aninhada, ela perde as arestas de composição/agregação
  const flat = resolveView(ctx.model, { ...spec, nesting: 'edges' }) as ArchimateView; // the notation was checked above
  const parents = visualParents(new Set(flat.nodes.map(x => x.id)), flat.edges, ctx.model);
  // with a depth, a holder whose children all sit deeper has no visible toggle: leave it out
  const level = (id: string) => { let n = 0; for (let c = id; parents.has(c); c = parents.get(c)!) n++; return n; };
  const effective = ([child]: [string, string]) => n.mode === 'edges' || n.depth == null || level(child) <= n.depth;
  const holders = [...new Set([...parents].filter(effective).map(([, h]) => h))];
  if (!holders.length) return null;
  const view = n.mode === 'edges' && !n.except ? flat : resolveView(ctx.model, spec) as ArchimateView;
  const open = holders.filter(h => view.nodes.some(x => x.nestedIn === h));
  return { mode: n.mode, except: n.except ?? [], holders, open };
}
