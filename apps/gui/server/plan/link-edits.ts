// The edits of the relationships made on screen: link, unlink and what takes them back. The layer they change is in links.ts.
import { explainEdge } from '../../../../scripts/lib/index.ts';
import { assertEditable, knownOf } from './create.ts';
import { reopen } from './edits.ts';
import { answerLink, chatLinks, citedText, citing, isLinkType, linkKey, NO_LINKS, refusalOf, sameSaid, saidOf, viewsOf, withLinks } from './links.ts';
import { ACCESS_TYPES } from './phrases.ts';
import { reachDraft } from './reach.ts';
import type { ElementType, Model, Plan, RelationshipType } from '../../../../scripts/lib/index.ts';
import type { Changed, ScreenEdit } from './change.ts';
import type { Draft } from './draft.ts';
import type { CutLink, Links, NewLink } from './links.ts';
import type { AccessType } from './phrases.ts';
import type { Scene } from './reach.ts';

/** A relationship as the screen shows it. `id`: the one of the base, when it is there, and then what it says is the base's too. */
export interface LinkRef { id?: string; from: string; to: string; type: RelationshipType; description?: string; technology?: string; accessType?: AccessType }

const refuse = (message: string) => Object.assign(new Error(message), { code: 'E_GUI_DRAFT' });
const RELS_MAX = 100;
const CHANGED = 'essa ligação mudou desde que você abriu o cartão: confira de novo';

function checkText(v: unknown): string | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'string') throw refuse('a descrição e a tecnologia de uma ligação precisam ser texto');
  return v.trim() || undefined;
}
/** What it says besides its ends and type. */
const texts = (x: object, type: RelationshipType) => {
  const { description: d, technology: t, accessType } = x as { description?: unknown; technology?: unknown; accessType?: unknown };
  if (accessType !== undefined && accessType !== null && !(type === 'access' && ACCESS_TYPES.includes(accessType as AccessType))) throw refuse('o acesso dessa ligação é inválido');
  const description = checkText(d), technology = checkText(t);
  return { ...(description === undefined ? {} : { description }), ...(technology === undefined ? {} : { technology }), ...(accessType ? { accessType: accessType as AccessType } : {}) };
};
/** Of the base or of the chat, where what is not said may be null. */
const saidIn = (r: { type: RelationshipType; description?: string | null; technology?: string | null; accessType?: string | null }) =>
  texts({ description: r.description ?? undefined, technology: r.technology ?? undefined, accessType: r.type === 'access' && ACCESS_TYPES.includes(r.accessType as AccessType) ? r.accessType : undefined }, r.type);
function checkEnds(x: Record<string, unknown>): { from: string; to: string; type: RelationshipType } {
  const { from, to, type } = x;
  if (typeof from !== 'string' || typeof to !== 'string' || !isLinkType(type)) throw refuse('informe a origem, o destino e o tipo da ligação');
  return { from, to, type };
}
const sentence = (scene: Scene, l: { from: string; to: string; type: RelationshipType; accessType?: AccessType }) =>
  explainEdge(l, Object.fromEntries([l.from, l.to].map(id => [id, { name: scene.name(id), type: scene.type(id) as ElementType }])), 'archimate').sentence.replace(/\.$/, '');

/** The draft with this layer, and the plan's question about each cut taken back open again. */
const layered = (draft: Draft, links: Links, undone: (CutLink | undefined)[] = []): Draft => {
  const plan = undone.reduce((p: Draft['plan'], c) => (c?.id === undefined ? p : reopen(p, c.id, ['remove']) as Plan | null), draft.plan);
  return withLinks({ ...draft, plan }, links);
};

function link(draft: Draft, edit: ScreenEdit, model: Model): Changed {
  const ends = checkEnds(edit), known = knownOf(draft, model), { scene } = known;
  for (const id of [ends.from, ends.to]) assertEditable(id, known);
  const l: NewLink = { ...ends, ...texts(edit, ends.type) };
  const why = refusalOf(scene, l);
  if (why) throw refuse(why);
  const key = linkKey(l), { add, remove } = draft.links ?? NO_LINKS;
  // to make again what the person removed is to take the removal back; to make it say another thing is to change one for the other
  const cuts = remove.filter(c => linkKey(c) === key), wrote = l.description !== undefined || l.technology !== undefined;
  const back = cuts.find(c => sameSaid(c, l)) ?? (wrote ? undefined : cuts.find(c => c.accessType === l.accessType));
  if (back) return { draft: layered(draft, { add, remove: remove.filter(c => c !== back) }, [back]), restored: true };
  const inBase = model.relationships.filter(r => linkKey(r) === key && !cuts.some(c => c.id === r.id));
  if (inBase.length && inBase.every(r => draft.delta?.ops?.some(o => o?.op === 'remove' && o.id === r.id))) throw refuse('a Conversa quer excluir essa ligação: responda em Mudanças');
  const there = add.find(x => linkKey(x) === key) ?? inBase[0] ?? chatLinks(scene, draft.delta).find(x => linkKey(x.r) === key && !cuts.some(c => c.id === undefined && sameSaid(c, saidIn(x.r))))?.r;
  if (there) {
    const other = l.type === 'access' && l.accessType !== ((there.accessType as AccessType | null | undefined) ?? undefined);
    throw refuse(`essa ligação já existe: ${sentence(scene, there as NewLink)}${other ? '. Para mudar o acesso, peça na Conversa' : ''}`);
  }
  return { draft: layered(draft, { add: [...add, l], remove }) };
}

function unlink(draft: Draft, { rels }: ScreenEdit, model: Model): Changed {
  if (!Array.isArray(rels) || !rels.length || rels.length > RELS_MAX) throw refuse(`escolha de 1 a ${RELS_MAX} ligações para excluir`);
  const known = knownOf(draft, model), { scene } = known, views = viewsOf(model, draft.delta);
  let { add, remove } = draft.links ?? NO_LINKS;
  for (const x of rels) {
    if (x === null || typeof x !== 'object') throw refuse('informe a origem, o destino e o tipo da ligação');
    const ends = checkEnds(x), ref = { ...ends, ...texts(x, ends.type) }, { id } = x as { id?: unknown }, key = linkKey(ref);
    for (const end of [ref.from, ref.to]) assertEditable(end, known);
    const now = id === undefined ? undefined : model.relationships.find(r => r.id === id);
    if (id !== undefined && (!now || linkKey(now) !== key || !sameSaid(saidIn(now), ref))) throw refuse(CHANGED);
    if (remove.some(c => (now ? c.id === now.id : c.id === undefined && linkKey(c) === key && sameSaid(c, ref)))) continue;
    const mine = add.find(l => linkKey(l) === key);
    if (mine) add = add.filter(l => l !== mine);
    if (now) {
      const title = citing(model, views, now.id);
      if (title !== null) throw refuse(citedText(title));
      const all = model.relationships.filter(r => linkKey(r) === key);
      const cut: CutLink = { id: now.id, from: now.from, to: now.to, type: now.type, ...saidIn(now), ...(all.length === 1 ? { alone: true as const } : {}) };
      const seen = saidOf(scene, draft.delta, cut, all.length > 1);
      remove = [...remove, { ...cut, ...(seen.length ? { seen } : {}) }];
      continue;
    }
    // what the screen made may be what the chat proposes too: its own text is then what tells it
    const said = chatLinks(scene, draft.delta).filter(c => linkKey(c.r) === key), theirs = said.find(c => sameSaid(saidIn(c.r), ref)) ?? (mine ? said[0] : undefined);
    if (!theirs) { if (mine) continue; throw refuse(CHANGED); }
    const cut: CutLink = { ...checkEnds(ref), ...saidIn(theirs.r) };
    remove = [...remove, { ...cut, seen: saidOf(scene, draft.delta, cut, false) }];
  }
  return { draft: layered(draft, { add, remove }) };
}

function undoLink(draft: Draft, { rel }: ScreenEdit): Changed {
  if (rel === null || typeof rel !== 'object') throw refuse('informe a ligação');
  const x = rel as Record<string, unknown>, ends = checkEnds(x), ref = { ...ends, ...texts(x, ends.type) }, key = linkKey(ref);
  const { add, remove } = draft.links ?? NO_LINKS;
  const cut = remove.find(c => (x.id === undefined ? c.id === undefined && linkKey(c) === key && sameSaid(c, ref) : c.id === x.id));
  if (cut) return { draft: layered(draft, { add, remove: remove.filter(c => c !== cut) }, [cut]) };
  const mine = x.id === undefined ? add.find(l => linkKey(l) === key) : undefined;
  if (!mine) throw refuse('a tela não fez nem excluiu essa ligação');
  return { draft: layered(draft, { add: add.filter(l => l !== mine), remove }) };
}

/** An answer to a conflict about a relationship. */
export function resolveLink(draft: Draft, field: string, choice: 'mine' | 'theirs', model: Model): Draft {
  const reached = reachDraft(draft, model), out = answerLink(draft.links, draft.delta, reached, field, choice);
  if (!out) throw refuse('não há conflito nessa ligação');
  return layered(draft, out.links, [out.undone]);
}

/** The layer without what has an end in `ids`. */
export function unlinked(draft: Draft, ids: ReadonlySet<string>): Draft {
  const { links } = draft, stays = (l: { from: string; to: string }) => !ids.has(l.from) && !ids.has(l.to);
  return links ? withLinks(draft, { add: links.add.filter(stays), remove: links.remove.filter(stays) }) : draft;
}
/** The layer with the element `from` written as `to`. */
export function relinked(draft: Draft, from: string, to: string): Draft {
  const id = (x: string) => (x === from ? to : x), put = <L extends { from: string; to: string }>(l: L): L => ({ ...l, from: id(l.from), to: id(l.to) });
  return draft.links ? { ...draft, links: { add: draft.links.add.map(put), remove: draft.links.remove.map(put) } } : draft;
}

export const LINK_OPS: Record<string, (draft: Draft, edit: ScreenEdit, model: Model) => Changed> = { link, unlink, 'undo-link': undoLink };
