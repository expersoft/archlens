// What the screen reads to make a relationship and to look into a line of the diagram, both with the draft.
import { explainEdge } from '../../../../scripts/lib/index.ts';
import { assertEditable, knownOf } from './create.ts';
import { citedText, citing, linkKey, NO_LINKS, reachLinks, refusalOf, chatLinks, viewsOf } from './links.ts';
import { ACCESS_TYPES, allChoices, phrasesFor } from './phrases.ts';
import { previewModel } from './preview.ts';
import { reachDraft } from './reach.ts';
import type { Delta, ElementType, Model, ModelRelationship, PlanPreview, RelationshipType } from '../../../../scripts/lib/index.ts';
import type { Draft } from './draft.ts';
import type { Previewed } from './jobs.ts';
import type { LinkRef } from './link-edits.ts';
import type { Links } from './links.ts';
import type { AccessType, LinkChoice, LinkEnd } from './phrases.ts';
import type { Origin } from './preview.ts';

export interface LinkOptions {
  from: LinkEnd; to: LinkEnd; phrases: LinkChoice[]; more: LinkChoice[];
  /** What already links the two, either way, with the draft. */
  now: { sentence: string; type: string; from: string; to: string }[];
  /** The one that is inside the other. */
  inside: 'from' | 'to' | null;
  refused?: string;
}
/** `leaving`: it is on its way out already; `locked`: why it cannot be excluded. */
export interface LineRel { ref: LinkRef; sentence: string; origin: 'base' | Origin; leaving?: true; locked?: string }
/** `links`: how many relationships each end has, with the draft. */
export interface LineRels { rels: LineRel[]; links: Record<string, { name: string; n: number }> }

type Rel = { from: string; to: string; type: RelationshipType; accessType?: AccessType };
const sentenceOf = (r: Rel, end: (id: string) => { name: string; type: ElementType }) => explainEdge(r, { [r.from]: end(r.from), [r.to]: end(r.to) }, 'archimate').sentence;

/** What may link the two, over the draft; it changes nothing. */
export function linkOptions(draft: Draft, model: Model, from: string, to: string): LinkOptions {
  const known = knownOf(draft, model), { scene } = known;
  const end = (id: string): LinkEnd => ({ id, name: scene.name(id), type: scene.type(id) as ElementType });
  const out: LinkOptions = { from: end(from), to: end(to), phrases: [], more: [], now: [], inside: null };
  try { for (const id of [from, to]) assertEditable(id, known); } catch (e) { return { ...out, refused: (e as Error).message }; }
  // an association is always accepted: what it refuses is the ends
  const refused = refusalOf(scene, { from, to, type: 'association' });
  if (refused) return { ...out, refused };
  const { cut, drop, add } = reachLinks(draft.links, draft.delta, reachDraft(draft, model));
  const between = (r: { from: string; to: string }) => (r.from === from && r.to === to) || (r.from === to && r.to === from);
  const now = new Map([...model.relationships.filter(r => !cut.has(r.id)), ...chatLinks(scene, draft.delta).filter(c => !drop.has(c.i)).map(c => c.r), ...add].filter(between).map(r => [linkKey(r as Rel), r as Rel]));
  return {
    ...out, phrases: phrasesFor(out.from, out.to), more: allChoices(out.from, out.to),
    now: [...now.values()].map(r => ({ sentence: sentenceOf(r, end), type: r.type, from: r.from, to: r.to })),
    inside: scene.subtree(to).has(from) ? 'from' : scene.subtree(from).has(to) ? 'to' : null,
  };
}

/** Preview id → id in the base. */
export const baseIds = (p: Pick<PlanPreview, 'relMap'>): Map<string, string> => new Map([...p.relMap].map(([base, now]) => [now, base]));
const texts = (r: { type: string; description?: string | null; technology?: string | null; accessType?: string | null }) => ({
  ...(r.description ? { description: r.description } : {}), ...(r.technology ? { technology: r.technology } : {}), ...(r.type === 'access' && ACCESS_TYPES.includes(r.accessType as AccessType) ? { accessType: r.accessType as AccessType } : {}),
});
/** A relationship as the screen names it: with its id and its texts of the base, when it is there. */
export function refOf(r: ModelRelationship, inBase: ModelRelationship | undefined): LinkRef {
  const x = inBase ?? r;
  return { ...(inBase ? { id: inBase.id } : {}), from: x.from, to: x.to, type: x.type, ...texts(x) };
}
/** Who proposes a relationship that is not in the base. */
export function originOfLink(scene: Parameters<typeof chatLinks>[0], links: Links, delta: Delta | null): (r: { from: string; to: string; type: string }) => Origin {
  const mine = new Set(links.add.map(linkKey)), theirs = new Set(chatLinks(scene, delta).map(c => linkKey(c.r)));
  return r => { const key = linkKey(r); return !mine.has(key) ? 'chat' : theirs.has(key) ? 'ambos' : 'tela'; };
}

/** The relationships of a line of a view drawn with the draft: `rels` by id, and those between each two followed in `path`. */
export function lineRels(base: Model, draft: Draft, previewed: Previewed | null, rels: readonly string[], path: readonly string[] = []): LineRels {
  const model = previewed ? previewModel(previewed) : base, changes = previewed?.preview.relChanges, back = previewed ? baseIds(previewed.preview) : null;
  const inBase = new Map(base.relationships.map(r => [r.id, r])), wanted = new Set(rels);
  const pairs = new Set(path.slice(1).flatMap((id, i) => [`${path[i]}\n${id}`, `${id}\n${path[i]}`]));
  const found = model.relationships.filter(r => wanted.has(r.id) || pairs.has(`${r.from}\n${r.to}`));
  const gone = (r: ModelRelationship) => changes?.get(r.id)?.kind === 'removed';
  const views = viewsOf(base, draft.delta), origin = originOfLink(reachDraft(draft, base).scene, draft.links ?? NO_LINKS, draft.delta);
  const links: LineRels['links'] = {};
  for (const id of new Set(found.flatMap(r => [r.from, r.to]))) links[id] = { name: model.elements.get(id)!.name, n: model.relationships.filter(r => (r.from === id || r.to === id) && !gone(r)).length };
  return {
    links,
    rels: found.map(r => {
      const was = inBase.get(back ? back.get(r.id) ?? '' : r.id), title = was ? citing(base, views, was.id) : null;
      return {
        ref: refOf(r, was), sentence: sentenceOf(r as Rel, id => model.elements.get(id)!), origin: was ? 'base' as const : origin(r),
        ...(gone(r) ? { leaving: true as const } : {}), ...(title === null ? {} : { locked: citedText(title) }),
      };
    }),
  };
}
