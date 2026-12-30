// The base as a draft leaves it, in the shape the query tools read: what the agent answers questions about the draft from.
import { annotateView, formatViewAnswer, normalizeModel, relationshipIds, resolveView, viewAnswer } from '../../../../scripts/lib/index.ts';
import { navHelpers } from '../bases.ts';
import { isTouched } from './draft.ts';
import { docOfDraft } from './preview.ts';
import type { PlanPreview, RawElement, RawModel, SpecInput, View, ViewAnswer } from '../../../../scripts/lib/index.ts';
import type { BaseContext } from '../bases.ts';
import type { Draft } from './draft.ts';

/** `preview`: what the draft changes. */
export interface AfterDraft { ctx: BaseContext; preview: PlanPreview }
/** The table of a view; `pending`: how many of its nodes and relationships differ from the base, with those it lost. */
export interface AnsweredView { answer: ViewAnswer; markdown: string; pending: number }

type Nested = RawElement & { children?: Nested[] };

/** The preview's model without what the draft removes, which the preview keeps to draw it as removed. */
function withoutRemoved({ raw, changes, relChanges }: PlanPreview): RawModel {
  const gone = (id: string | null | undefined) => id != null && changes.get(id)?.kind === 'removed';
  const kept = (list: Nested[]): Nested[] => list.filter(e => !gone(e.id)).map(({ group, children, ...e }) => ({
    ...e, ...(group === undefined || gone(group) ? {} : { group }), ...(children ? { children: kept(children) } : {}),
  }));
  const ids = relationshipIds(raw);
  return {
    ...raw,
    model: { ...raw.model, elements: kept(raw.model.elements as Nested[]), relationships: raw.model.relationships?.filter(r => relChanges.get(ids.get(r)!)?.kind !== 'removed') },
  };
}

/** Null when the draft changes nothing. Throws what the preview refuses, as a blocked plan. */
export async function afterDraft(ctx: BaseContext, draft: Draft): Promise<AfterDraft | null> {
  if (!isTouched(draft)) return null;
  // the screen edits only reach the preview through a plan
  const planned = draft.plan ? draft : (await ctx.run('replan', { draft })).draft;
  const { preview } = await ctx.run('preview', { draft: { delta: planned.delta, plan: planned.plan, edits: planned.edits, links: planned.links } });
  return afterOf(ctx, planned, preview);
}

/** The same from a preview already made. */
export function afterOf(ctx: BaseContext, planned: Draft, preview: PlanPreview): AfterDraft {
  const raw = withoutRemoved(preview);
  const model = normalizeModel(raw);
  return {
    preview,
    ctx: {
      ...ctx, raw, model, ...navHelpers(model), version: `${ctx.version}+draft`,
      readDoc: async id => docOfDraft(planned, id) ?? (ctx.model.elements.has(id) ? ctx.readDoc(id) : null),
    },
  };
}

/** What the same view shows in the base and no longer shows. */
function lostIn(view: View, before: BaseContext, spec: SpecInput): number {
  let was: View;
  try { was = resolveView(before.model, spec); } catch { return 0; } // a view about something new
  const nodes = new Set(view.nodes.map(n => n.id));
  const line = (e: View['edges'][number]) => `${e.from} ${e.to} ${e.type}`;
  const lines = new Set(view.edges.map(line)), rels = new Set(view.edges.flatMap(e => e.relIds ?? []));
  return was.nodes.filter(n => !nodes.has(n.id)).length + was.edges.filter(e => !lines.has(line(e)) && !(e.relIds ?? []).some(id => rels.has(id))).length;
}

/** `before`: the base the draft starts from, for `pending` to count what the view lost. */
export function answerOf({ ctx, preview, before }: { ctx: BaseContext; preview?: PlanPreview; before?: BaseContext }, spec: SpecInput): AnsweredView {
  const answer = viewAnswer(ctx.model, spec);
  const view = preview && annotateView(resolveView(ctx.model, spec), preview);
  const pending = view ? [...view.nodes, ...view.edges].filter(x => x.change).length + (before ? lostIn(view, before, spec) : 0) : 0;
  return { answer, markdown: formatViewAnswer(answer), pending };
}
