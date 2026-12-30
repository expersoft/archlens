// New elements made on screen: whether the name is free, the id, and the place.
import { aliasKey, describe, findCandidates } from '../../../../scripts/lib/index.ts';
import { checkDescription, checkEdits, checkName, deltaElements, NAME_MAX, RESERVED_KEYS } from './edits.ts';
import { palette } from './palette.ts';
import { reach, shapeOf } from './reach.ts';
import { refusedOf } from './draft.ts';
import type { ElementType, Model, RawElement } from '../../../../scripts/lib/index.ts';
import type { Draft } from './draft.ts';
import type { Edits, NewElement, NodeEdits, ScreenConflict } from './edits.ts';
import type { Scene } from './reach.ts';

/** `distinct`: the person said they are others, whatever they look like. */
export interface CreateOp { op: 'create'; names: string[]; type: string; tags?: string[]; parent?: string; group?: string; description?: string; distinct?: boolean }
export interface Other { id: string; name: string; type: string }
/** A name left out. `alias`: it is an old name of `of`, and the merge would write over it; `alike`: ask the person (`same`: equal). */
export interface Held { name: string; why: 'alias' | 'alike'; same: boolean; of: Other }
/** `also`: elements of another type with the same name; only told. */
export interface Created { draft: Draft; created: string[]; held: Held[]; also: Other[] }

export const CREATE_MAX = 50;
const ID_MAX = 80;
const refuse = (message: string) => Object.assign(new Error(message), { code: 'E_GUI_DRAFT' });

/** What there is to compare a name with, and what is on its way out. */
export interface Known {
  scene: Scene;
  conflicts: ScreenConflict[];
  /** What the screen (`gone`) and the chat (`leaving`) remove: root → it and all inside it. Nothing goes in there. */
  gone: ReadonlyMap<string, ReadonlySet<string>>;
  leaving: ReadonlyMap<string, ReadonlySet<string>>;
  others(except?: string): { id: string; name: string; aliases: string[]; type: string; parent: string | null }[];
  usedIds: ReadonlySet<string>;
}

export function knownOf(draft: Draft, model: Model): Known {
  const edits = draft.edits ?? {}, base = shapeOf(model);
  const { scene, composition, conflicts, leaves: leaving } = reach(base, draft.delta, edits, draft.kept ?? [], refusedOf(draft));
  const gone = new Map(composition.removed.map(r => [r.root, r.ids]));
  const out = new Set(composition.removed.flatMap(r => [...r.ids]));
  const ids = new Set([...model.elements.keys(), ...scene.chat.keys(), ...Object.keys(edits).filter(id => edits[id].create)]);
  return {
    scene, conflicts, gone, leaving,
    others: except => [...ids].filter(id => id !== except && !out.has(id)).map(id => {
      const el = model.elements.get(id), name = scene.name(id);
      // the name an element of the base has now becomes an old one when the draft renames it
      const old = el && aliasKey(el.name) !== aliasKey(name) ? [el.name] : [];
      const given = scene.chat.get(id)?.aliases;
      return { id, name, aliases: [...old, ...(el?.aliases ?? []), ...(Array.isArray(given) ? given : [])], type: scene.type(id) ?? '', parent: scene.parent(id) ?? null };
    }),
    usedIds: new Set([...ids, ...model.relationships.map(r => r.id), ...deltaElements(draft.delta).map(x => x.el.id as string), ...RESERVED_KEYS]),
  };
}

function heldBy(name: string, el: { id?: string; type: string; parent?: string }, known: Known): Held[] {
  const key = aliasKey(name), others = known.others(el.id);
  const of = ({ id, name: n, type }: Other): Other => ({ id, name: n, type });
  const owner = key ? others.find(o => o.aliases.some(a => aliasKey(a) === key) && aliasKey(o.name) !== key) : undefined;
  if (owner) return [{ name, why: 'alias', same: false, of: of(owner) }];
  // by the names people see: an id carries its parent's, and would make alike all that is in one system
  const byId = new Map(others.map(o => [o.id, o]));
  const pool = others.map(o => ({ id: o.id, type: o.type as ElementType, names: [o.name, ...o.aliases] }));
  return findCandidates({ id: el.id ?? '', type: el.type as ElementType, names: [name] }, pool)
    .map(c => ({ name, why: 'alike', same: aliasKey(byId.get(c.id)!.name) === key, of: of(byId.get(c.id)!) }) satisfies Held);
}

/** Who keeps `name` from being given to `el` (`id`: the element that already is); null when it is free. */
export const nameHeld = (name: string, el: { id?: string; type: string; parent?: string }, draft: Draft, model: Model): Held | null => heldBy(name, el, knownOf(draft, model))[0] ?? null;

export const homonyms = (name: string, el: { id?: string; type: string }, known: Known): Other[] => known.others(el.id)
  .filter(o => o.type !== el.type && aliasKey(o.name) === aliasKey(name)).map(({ id, name: n, type }) => ({ id, name: n, type }));

/** The elements of the base the merge itself would ask about for the new one, answered beforehand: the person already saw the names. */
export function alikeOf(id: string, name: string, type: string, parent: string | undefined, model: Model): string[] {
  const pool = [...model.elements.values()].map(e => describe(e as unknown as RawElement, e.parent));
  return findCandidates(describe({ id, name, type } as RawElement, parent), pool).map(c => c.id);
}

export function freeId(name: string, parent: string | undefined, known: Known): string {
  const part = aliasKey(name).replaceAll(' ', '-').slice(0, ID_MAX).replace(/-+$/, '') || 'elemento';
  const stem = parent ? `${parent}.${part}` : part;
  // an id that reads as an old name would be taken for its owner
  const free = (id: string) => !known.usedIds.has(id) && known.scene.alias(aliasKey(id)) === undefined;
  let id = stem;
  for (let n = 2; !free(id); n++) id = `${stem}-${n}`;
  return id;
}

/** Refuses to edit what does not exist or is on its way out: the edit would have no effect. */
export function assertEditable(id: string, { scene, gone, leaving }: Known): void {
  if (!scene.known(id)) throw Object.assign(refuse(`"${id}" não existe na base nem no rascunho`), { code: 'E_UNKNOWN_REF' });
  const rootOf = (all: Known['gone']) => [...all].find(([, ids]) => ids.has(id))?.[0];
  const chat = rootOf(leaving), mine = rootOf(gone);
  if (chat !== undefined) throw refuse(`responda em Mudanças: o chat quer excluir "${scene.name(chat)}"`);
  if (mine !== undefined) throw refuse(`desfaça a exclusão de "${scene.name(mine)}" para mudar o que está nele`);
}

/** What the browser asks to create, checked against the palette and the place. */
function checkCreate(op: CreateOp, known: Known): NewElement {
  const { scene } = known, { type, parent, group, tags } = op;
  const p = palette(), same = (t: { type: string; tags?: string[] }) => t.type === type && JSON.stringify(t.tags ?? []) === JSON.stringify(tags ?? []);
  const here = (id: unknown, what: string): id is string => {
    if (typeof id !== 'string' || !scene.known(id)) throw refuse(`${what} "${id}" não existe na base nem no rascunho`);
    assertEditable(id, known);
    return true;
  };
  if (parent !== undefined && here(parent, 'o elemento')) {
    const kind = scene.kind(parent);
    const fits = kind === 'softwareSystem' || kind === 'container' ? p.inside[kind] : [];
    if (!fits.some(same)) throw refuse(`não dá para criar isso dentro de "${scene.name(parent)}"`);
    if (group !== undefined) throw refuse('a unidade de quem está dentro de um sistema é a do sistema');
    return { type, ...(tags?.length ? { tags } : {}), parent };
  }
  if (same(p.unit)) {
    if (group !== undefined) throw refuse('uma unidade não fica dentro de outra unidade');
    return { type };
  }
  if (!p.types.some(same)) throw refuse(`não dá para criar um elemento do tipo "${type}"`);
  if (group !== undefined && here(group, 'a unidade') && scene.type(group) !== 'grouping') throw refuse(`"${scene.name(group)}" não é uma unidade`);
  return { type, ...(group === undefined ? {} : { group }) };
}

/** Puts new elements in the draft, all of one type and in one place; the names that are not free come back in `held`. */
export function createElements(draft: Draft, op: CreateOp, model: Model): Created {
  if (!Array.isArray(op.names) || !op.names.every(n => typeof n === 'string')) throw refuse('dê um nome ao elemento');
  const names = op.names.map(n => n.trim()).filter(Boolean);
  if (!names.length) throw refuse('dê um nome ao elemento');
  if (names.length > CREATE_MAX) throw refuse(`no máximo ${CREATE_MAX} por vez; há ${names.length}`);
  for (const n of names) if (n.length > NAME_MAX) throw refuse(`o nome "${n.slice(0, 40)}…" passa de ${NAME_MAX} caracteres`); else checkName(n, n);
  if (op.description !== undefined) checkDescription(names[0], op.description);
  let next: Draft = { ...draft, edits: { ...draft.edits } };
  const create = checkCreate(op, knownOf(next, model));
  const created: string[] = [], held: Held[] = [], also: Other[] = [];
  for (const name of names) {
    const known = knownOf(next, model);
    const [first] = heldBy(name, { type: create.type, parent: create.parent }, known);
    if (first && (first.why === 'alias' || !op.distinct)) { held.push(first); continue; }
    const id = freeId(name, create.parent, known);
    const distinct = alikeOf(id, name, create.type, create.parent, model);
    const entry: NodeEdits = { name, ...(op.description ? { description: op.description } : {}), create, ...(distinct.length ? { distinct } : {}) };
    also.push(...homonyms(name, { type: create.type }, known));
    const edits: Edits = { ...next.edits, [id]: entry };
    checkEdits({ [id]: entry }, []);
    next = { ...next, edits };
    created.push(id);
  }
  return { draft: next, created, held, also };
}
