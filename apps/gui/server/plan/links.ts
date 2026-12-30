// The relationships made and removed on screen: a layer of the draft beside `edits`, which is by element. It goes over the chat's
// delta before the edits do.
import { canonicalRelationship, checkRelationship, RELATIONSHIP_TYPES } from '../../../../scripts/lib/index.ts';
import { ACCESS_TYPES } from './phrases.ts';
import { digestOf } from './reach.ts';
import type { Delta, DeltaRelationship, ElementType, Model, ModelRelationship, RelationshipType } from '../../../../scripts/lib/index.ts';
import type { LinkConflict } from './edits.ts';
import type { AccessType } from './phrases.ts';
import type { Reached, Scene } from './reach.ts';

interface Link { from: string; to: string; type: RelationshipType; description?: string; technology?: string; accessType?: AccessType; /** What the chat said of it that was already answered. */ seen?: string[] }
export type NewLink = Link;
/** `id`: the one it has in the base; without it, only the chat proposed it. The rest is to find it again: the id of a parallel is its position. */
export interface CutLink extends Link { id?: string; /** It was the only one of its type between the two: the one there now is it, whatever it says. */ alone?: true }
/** `add`: one for each from, type and to. */
export interface Links { add: NewLink[]; remove: CutLink[] }

export const NO_LINKS: Links = { add: [], remove: [] };
export const LINKS_MAX = 2000;
export const linkKey = (l: { from: string; type: string; to: string }): string => JSON.stringify([l.from, l.type, l.to]);
export const hasLinks = (l: Links | undefined): boolean => !!l && l.add.length + l.remove.length > 0;

const linkError = (message: string) => Object.assign(new Error(message), { code: 'E_GUI_DRAFT' });
const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v: unknown) => typeof v === 'string' && v.trim() !== '';
export const isLinkType = (v: unknown): v is RelationshipType => typeof v === 'string' && Object.hasOwn(RELATIONSHIP_TYPES, v);
const COMMON = ['from', 'to', 'type', 'description', 'technology', 'accessType', 'seen'];

function checkLink(l: unknown, cut = false): void {
  if (!isObject(l) || !isText(l.from) || !isText(l.to) || !isLinkType(l.type)) throw linkError('uma ligação da tela no rascunho é inválida');
  const extra = Object.keys(l).filter(k => !COMMON.includes(k) && !(cut && ['id', 'alone'].includes(k)));
  if (extra.length) throw linkError(`campos desconhecidos numa ligação da tela: ${extra.join(', ')}`);
  for (const f of ['description', 'technology']) if (Object.hasOwn(l, f) && typeof l[f] !== 'string') throw linkError('a descrição e a tecnologia de uma ligação precisam ser texto');
  if (Object.hasOwn(l, 'seen') && !(Array.isArray(l.seen) && l.seen.every(x => typeof x === 'string'))) throw linkError('uma ligação da tela no rascunho é inválida');
  if (Object.hasOwn(l, 'id') && !isText(l.id)) throw linkError('uma ligação excluída na tela está sem identificador');
  if (Object.hasOwn(l, 'alone') && l.alone !== true) throw linkError('uma ligação da tela no rascunho é inválida');
  if (Object.hasOwn(l, 'accessType') && !(l.type === 'access' && ACCESS_TYPES.includes(l.accessType as AccessType))) throw linkError('o acesso de uma ligação da tela é inválido');
}

/** Validates the layer read from a draft (absent → empty); throws E_GUI_DRAFT. */
export function checkLinks(v: unknown): Links {
  if (v === undefined) return NO_LINKS;
  if (!isObject(v) || !Array.isArray(v.add) || !Array.isArray(v.remove) || Object.keys(v).length !== 2) throw linkError('as ligações da tela no rascunho são inválidas');
  if (v.add.length + v.remove.length > LINKS_MAX) throw linkError(`o rascunho passa de ${LINKS_MAX} ligações feitas ou excluídas na tela`);
  for (const l of v.add) checkLink(l);
  for (const l of v.remove) checkLink(l, true);
  if (new Set(v.add.map(linkKey)).size !== v.add.length) throw linkError('o rascunho tem a mesma ligação duas vezes');
  return v as unknown as Links;
}

// --- over a base and the chat's delta
type Views = readonly { key?: string; title?: string; steps?: unknown }[];
type Rel = DeltaRelationship;
export const linkName = (scene: Scene, l: { from: string; to: string }): string => `${scene.name(l.from)} → ${scene.name(l.to)}`;
/** What tells an entry of the layer in a conflict. */
export const fieldOf = (l: NewLink | CutLink): string => `link:${linkKey(l)}${(l as CutLink).id ?? ''}`;
interface Said { description?: string | null; technology?: string | null; accessType?: string | null }
/** What tells parallels apart: of two accesses with no text, one may read and the other write. */
export const sameSaid = (a: Said, b: Said) => (['description', 'technology', 'accessType'] as const).every(f => (a[f] ?? '') === (b[f] ?? ''));

/** A relationship of the chat as it will be read: `uses` turned round, old names resolved. Null: the plan says what is wrong with it. */
export function chatLink(scene: Scene, r: Rel): (Rel & { type: RelationshipType }) | null {
  if (r === null || typeof r !== 'object' || typeof r.from !== 'string' || typeof r.to !== 'string') return null;
  return canonicalRelationship({ ...r, from: scene.ref(r.from), to: scene.ref(r.to) }, id => scene.type(id) as ElementType) as (Rel & { type: RelationshipType }) | null;
}
export interface ChatLink { i: number; r: Rel & { type: RelationshipType } }
/** The chat's relationships by position, those that can be read. */
export const chatLinks = (scene: Scene, delta: Delta | null): ChatLink[] =>
  (Array.isArray(delta?.model?.relationships) ? delta.model.relationships : []).flatMap((x, i) => { const r = chatLink(scene, x); return r ? [{ i, r }] : []; });

/** The views that cite it as a step: by its id, or by the one of a later parallel, whose id is a position that would change. */
export function citing(model: Model, views: Views, id: string): string | null {
  const at = model.relationships.findIndex(r => r.id === id);
  if (at < 0) return null;
  const { from, type, to } = model.relationships[at], plain = `${from}-${type}-${to}`;
  const byPlace = (x: string) => x === plain || (x.startsWith(`${plain}#`) && /^\d+$/.test(x.slice(plain.length + 1)));
  const moves = new Set(byPlace(id) ? model.relationships.slice(at).map(r => r.id).filter(byPlace) : [id]);
  const v = views.find(x => Array.isArray(x?.steps) && x.steps.some(s => isObject(s) && moves.has(s.rel as string)));
  return v ? v.title ?? v.key ?? '' : null;
}
export const citedText = (title: string) => `a visão "${title}" usa essa ligação como passo; mude a visão pela Conversa antes de excluir`;
export const viewsOf = (model: Model, delta: Delta | null): Views => [...model.views, ...(Array.isArray(delta?.views) ? delta.views : [])] as Views;

/** Where each cut is in the base now. The id of a parallel is its position: what it says counts more. Without a place, someone else removed it. */
function placed(model: Model, cuts: CutLink[]): Map<CutLink, string> {
  const byKey = new Map<string, ModelRelationship[]>();
  if (cuts.length) for (const r of model.relationships) byKey.set(linkKey(r), [...(byKey.get(linkKey(r)) ?? []), r]);
  const out = new Map<CutLink, string>(), taken = new Set<string>();
  const put = (c: CutLink, r: ModelRelationship | undefined) => { if (r && !taken.has(r.id)) { taken.add(r.id); out.set(c, r.id); } };
  const all = (c: CutLink) => byKey.get(linkKey(c)) ?? [];
  const named = cuts.filter(c => c.id !== undefined);
  for (const c of named) put(c, all(c).find(r => r.id === c.id && sameSaid(r, c)));
  for (const c of named) if (!out.has(c)) put(c, all(c).find(r => !taken.has(r.id) && sameSaid(r, c)));
  // an id written in the base is of that one, whatever it says now; a place in the list is not
  const isPlace = (c: CutLink) => c.id!.startsWith(`${c.from}-${c.type}-${c.to}`);
  for (const c of named) if (!out.has(c)) put(c, isPlace(c) ? (c.alone && all(c).length === 1 ? all(c)[0] : undefined) : all(c).find(r => r.id === c.id));
  return out;
}

export interface LinksReached {
  /** Into the delta, with what the chat says of the same ones. */
  add: Rel[];
  /** To remove from the base, by id. */
  cut: ReadonlySet<string>;
  /** Relationships of the chat left out, by position. */
  drop: ReadonlySet<number>;
  /** The layer as it is now: without the cuts of what the base no longer has. */
  links: Links;
  conflicts: LinkConflict[];
}

const PARTS = ['description', 'technology', 'accessType'] as const;
const told = (part: string, value: unknown) => digestOf([part, value]);

/** Why it can no longer be made; null: it can. */
export function refusalOf(scene: Scene, l: { from: string; to: string; type: RelationshipType }): string | null {
  for (const id of [l.from, l.to]) {
    if (!scene.known(id)) return `"${id}" não existe mais na base`;
    if (scene.type(id) === 'grouping') return 'uma unidade não recebe ligações: ligue quem está nela';
  }
  if (l.from === l.to) return 'um elemento não se liga a ele mesmo';
  const problem = checkRelationship(l.type, scene.type(l.from) as ElementType, scene.type(l.to) as ElementType);
  return problem?.level === 'error' ? problem.hint : null;
}

/** What the chat says of a relationship cut. With `others`, parallels that stay, only what is surely of this one; of two of its own, the one that says the same. */
function aboutIt(chat: ChatLink[], c: CutLink, others: boolean): ChatLink[] {
  const all = chat.filter(({ r }) => linkKey(r) === linkKey(c)), exact = all.filter(({ r }) => (c.id !== undefined && r.id === c.id) || sameSaid(r, c));
  return others || (c.id === undefined && exact.length) ? exact : all;
}
/** The digests of what the chat says of it now: a cut made with it at sight is the answer to it. */
export const saidOf = (scene: Scene, delta: Delta | null, c: CutLink, others: boolean): string[] => aboutIt(chatLinks(scene, delta), c, others).map(x => digestOf(x.r));

/** What the layer comes to over this base and this delta. What has an end on its way out waits in the layer, and comes back with it. */
export function reachLinks(links: Links | undefined, delta: Delta | null, { scene, composition: { removed, skip, strip }, leaves }: Reached): LinksReached {
  const { model } = scene.base;
  const { add, remove } = links ?? NO_LINKS;
  const conflicts: LinkConflict[] = [], drop = new Set<number>(), cut = new Set<string>();
  const out: LinksReached = { add: [], cut, drop, links: links ?? NO_LINKS, conflicts };
  if (!add.length && !remove.length) return out;
  const leaving = new Set([...removed.flatMap(r => [...r.ids]), ...[...leaves.values()].flatMap(ids => [...ids]), ...strip, ...skip]);
  const waits = (l: { from: string; to: string }) => leaving.has(l.from) || leaving.has(l.to);
  const chat = chatLinks(scene, delta);

  for (const l of add) {
    if (waits(l)) continue;
    const place = { id: l.from, name: linkName(scene, l) };
    const why = refusalOf(scene, l);
    if (why) { conflicts.push({ kind: 'link-refused', ...place, field: fieldOf(l), why }); continue; }
    const { seen = [], ...mine } = l;
    const theirs = chat.find(c => !drop.has(c.i) && linkKey(c.r) === linkKey(l));
    if (theirs) drop.add(theirs.i);
    for (const part of PARTS) {
      const [a, b] = [l[part as 'description'], theirs?.r[part]];
      if (a !== undefined && typeof b === 'string' && a !== b && !seen.includes(told(part, b))) conflicts.push({ kind: 'link-differs', ...place, field: `${fieldOf(l)}:${part}`, part, mine: a, theirs: b });
    }
    const { id: _, source: __, sources: ___, ...said } = (theirs?.r ?? {}) as Rel & { source?: unknown; sources?: unknown };
    out.add.push({ ...said, ...mine, sources: [{ kind: 'prompt', ref: 'gui' }] } as Rel);
  }

  const places = placed(model, remove), views = viewsOf(model, delta);
  const stay = remove.flatMap((c): CutLink[] => { const id = places.get(c); return c.id === undefined ? [c] : id === undefined ? [] : id === c.id ? [c] : [{ ...c, id }]; });
  if (stay.length !== remove.length || stay.some((c, i) => c !== remove[i])) out.links = { add, remove: stay };
  const going = new Set(stay.map(c => c.id));
  for (const c of stay) {
    if (waits(c)) continue;
    const place = { id: c.from, name: linkName(scene, c), field: fieldOf(c) };
    const title = c.id === undefined ? null : citing(model, views, c.id);
    if (title !== null) { conflicts.push({ kind: 'link-refused', ...place, why: citedText(title) }); continue; }
    if (c.id !== undefined) cut.add(c.id);
    const others = c.id !== undefined && model.relationships.some(r => linkKey(r) === linkKey(c) && !going.has(r.id));
    const about = aboutIt(chat.filter(({ i }) => !drop.has(i)), c, others);
    for (const { i } of about) drop.add(i);
    if (about.some(({ r }) => !(c.seen ?? []).includes(digestOf(r)))) conflicts.push({ kind: 'link-removed', ...place });
  }
  return out;
}

/** The chat's delta with the layer on top; nothing to put there: `delta` itself. */
export function composeLinks(delta: Delta | null, { add, cut, drop }: LinksReached): Delta | null {
  if (!add.length && !cut.size && !drop.size) return delta;
  const out: Delta = delta ? structuredClone(delta) : emptyDelta();
  if (add.length || drop.size) {
    out.model ??= {} as NonNullable<Delta['model']>;
    out.model.relationships = [...(out.model.relationships ?? []).filter((_, i) => !drop.has(i)), ...add];
  }
  if (cut.size) out.ops = [...(out.ops ?? []).filter(o => !(o?.op === 'remove' && cut.has(o.id))), ...[...cut].map(id => ({ op: 'remove' as const, id }))];
  return out;
}
export const emptyDelta = (): Delta => ({ 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'gui' }, summary: 'Edições feitas na tela' }) as Delta;

/** `draft` with this layer, which leaves it when empty: a version without it still opens the draft. */
export function withLinks<D extends { links?: Links }>({ links: _, ...draft }: D, links: Links): D {
  return (hasLinks(links) ? { ...draft, links } : draft) as D;
}

/** The answer to a conflict: the layer after it; null when there is none under that name. */
export function answerLink(links: Links | undefined, delta: Delta | null, reached: Reached, field: string, choice: 'mine' | 'theirs'): { links: Links; undone?: CutLink } | null {
  const { conflicts, links: now } = reachLinks(links, delta, reached);
  const c = conflicts.find(x => x.field === field);
  if (!c) return null;
  const seen = (l: { seen?: string[] }, more: string[]) => [...new Set([...(l.seen ?? []), ...more])];
  const without = (): Links => ({ add: now.add.filter(l => fieldOf(l) !== field), remove: now.remove.filter(l => fieldOf(l) !== field) });
  if (c.kind === 'link-differs') {
    const change = (l: NewLink): NewLink => (choice === 'mine' ? { ...l, seen: seen(l, [told(c.part, c.theirs)]) } : { ...l, [c.part]: c.theirs });
    return { links: { ...now, add: now.add.map(l => (`${fieldOf(l)}:${c.part}` === field ? change(l) : l)) } };
  }
  if (choice === 'theirs') { const undone = now.remove.find(l => fieldOf(l) === field); return { links: without(), ...(undone ? { undone } : {}) }; }
  if (c.kind === 'link-refused') throw linkError('só dá para desfazer');
  return { links: { ...now, remove: now.remove.map(l => (fieldOf(l) === field ? { ...l, seen: seen(l, saidOf(reached.scene, delta, l, false)) } : l)) } };
}
