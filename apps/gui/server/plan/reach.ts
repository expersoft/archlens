// A draft over its base: what goes away with an element, what the chat and the screen want at odds, and what composeDelta
// needs to know to put the two together.
import { createHash } from 'node:crypto';
import { aliasKey, inferKind } from '../../../../scripts/lib/index.ts';
import { deltaElements, fieldsOf, screenConflicts } from './edits.ts';
import type { C4Kind, Delta, DeltaElement, ElementType, Model, Plan } from '../../../../scripts/lib/index.ts';
import type { Composition, Edits, ElementConflict, Kept, Reading, Touch } from './edits.ts';
import type { Links } from './links.ts';

/** What is read of the base. */
export interface BaseShape {
  model: Model;
  has(id: string): boolean;
  /** The id an id or an old name stands for, as the merge reads a reference. */
  ref(id: string): string;
  /** Who has this old name (an aliasKey). */
  alias(key: string): string | undefined;
  inside(id: string): readonly string[];
}

const shapes = new WeakMap<Model, BaseShape>();
export function shapeOf(model: Model): BaseShape {
  let shape = shapes.get(model);
  if (!shape) {
    const aliases = new Map<string, string>(), children = new Map<string, string[]>();
    for (const [id, el] of model.elements) {
      for (const a of el.aliases) { const k = aliasKey(a); if (!aliases.has(k)) aliases.set(k, id); }
      if (el.parent) children.set(el.parent, [...(children.get(el.parent) ?? []), id]);
    }
    shape = {
      model, has: id => model.elements.has(id), alias: key => aliases.get(key), inside: id => children.get(id) ?? [],
      ref: id => (model.elements.has(id) ? id : aliases.get(aliasKey(id)) ?? id),
    };
    shapes.set(model, shape);
  }
  return shape;
}

/** The elements there are with the draft: the base's, the ones the chat proposes and the ones created on screen. */
export interface Scene {
  base: BaseShape;
  /** The id a reference of the draft stands for. The id of an element created on screen is always that one, whoever has it in the base now. */
  ref(id: string): string;
  known(id: string): boolean;
  name(id: string): string;
  type(id: string): string | undefined;
  kind(id: string): C4Kind | null;
  parent(id: string): string | undefined;
  /** The unit it is in. */
  group(id: string): string | undefined;
  /** The chat's elements by id, as the delta has them. */
  chat: ReadonlyMap<string, DeltaElement>;
  /** Who has this old name, an alias the chat gives included. */
  alias(key: string): string | undefined;
  /** `root` and all inside it. A grouping takes only itself. */
  subtree(root: string): Set<string>;
  /** `root`, created on screen, and what the draft makes inside it. */
  own(root: string): Set<string>;
}

const plainType = (type: unknown) => (typeof type === 'string' ? type.replace(/^archimate:/, '') : undefined);
const list = <T>(v: T[] | null | undefined): T[] => (Array.isArray(v) ? v.filter(x => x !== null && typeof x === 'object') : []);

export function sceneOf(base: BaseShape, delta: Delta | null, edits: Edits): Scene {
  const chat = new Map<string, DeltaElement>(), places = new Map<string, string>(), aliases = new Map<string, string>();
  const ref = (id: string) => (Object.hasOwn(edits, id) && edits[id].create ? id : base.ref(id));
  for (const { el, parent } of deltaElements(delta)) {
    const id = ref(el.id as string);
    if (!chat.has(id)) chat.set(id, el as DeltaElement);
    if (parent) places.set(id, ref(parent));
    for (const a of Array.isArray((el as DeltaElement).aliases) ? (el as DeltaElement).aliases! : []) aliases.set(aliasKey(a), id);
  }
  const made = (id: string) => (Object.hasOwn(edits, id) && !base.has(id) ? edits[id].create : undefined);
  const inside = new Map<string, string[]>();
  for (const id of Object.keys(edits)) { const p = made(id)?.parent; if (p) places.set(id, p); }
  for (const [id, p] of places) inside.set(p, [...(inside.get(p) ?? []), id]);
  const kindOf = (id: string, seen: ReadonlySet<string>): C4Kind | null => {
    const known = base.model.elements.get(id)?.c4?.kind ?? chat.get(id)?.c4?.kind;
    if (known) return known;
    const type = scene.type(id), up = scene.parent(id);
    if (base.has(id) || !type) return null;
    if (type.startsWith('c4:')) return type.slice(3) as C4Kind;
    const above = new Set([...seen, id]); // a draft may have a cycle of parents
    return inferKind(type as ElementType, up ? { type: scene.type(up) as ElementType, kind: above.has(up) ? null : kindOf(up, above) } : null);
  };
  const scene: Scene = {
    base, chat, ref, kind: id => kindOf(id, new Set()),
    known: id => base.has(id) || chat.has(id) || !!made(id),
    name: id => (Object.hasOwn(edits, id) ? edits[id].name : undefined) ?? base.model.elements.get(id)?.name ?? chat.get(id)?.name ?? id,
    type: id => made(id)?.type ?? base.model.elements.get(id)?.type ?? plainType(chat.get(id)?.type),
    parent: id => places.get(id) ?? base.model.elements.get(id)?.parent ?? undefined,
    group: id => made(id)?.group ?? chat.get(id)?.group ?? base.model.elements.get(id)?.group ?? undefined,
    alias: key => base.alias(key) ?? aliases.get(key),
    subtree(root) {
      const out = new Set([root]);
      if (scene.type(root) === 'grouping' || scene.type(root) === 'archimate:grouping') return out;
      for (const id of out) {
        for (const c of base.inside(id)) if (scene.parent(c) === id) out.add(c);
        for (const c of inside.get(id) ?? []) out.add(c);
      }
      return out;
    },
    own(root) {
      const out = new Set([root]);
      for (const id of out) for (const c of inside.get(id) ?? []) if (!base.has(c)) out.add(c);
      return out;
    },
  };
  return scene;
}

/** Equal for the same content, whatever the order of its keys. */
export const digestOf = (v: unknown): string => createHash('sha1').update(JSON.stringify(v ?? null, (_, x: unknown) => (
  x !== null && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x))).digest('hex').slice(0, 16);

/** What the chat proposes in `ids` (the ends of its relationships included), each proposal with the digest that tells it from another. */
export function proposed(scene: Scene, delta: Delta | null, ids: ReadonlySet<string>): { touches: Touch[]; digests: string[] } {
  const touches: Touch[] = [], digests: string[] = [];
  const { base, ref } = scene;
  const add = (id: string, what: Touch['what'], proposal: unknown, name = scene.name(id)) => { touches.push({ id, name, what }); digests.push(digestOf([id, what, proposal])); };
  for (const { el, parent } of deltaElements(delta)) {
    const id = ref(el.id as string);
    if (!ids.has(id)) continue;
    const { id: _, children: __, parent: ___, source: ____, sources: _____, ...said } = el as DeltaElement & { source?: unknown };
    const now = base.model.elements.get(id);
    if (now && said.c4?.kind === now.c4?.kind) delete said.c4;
    if (now && !!said.external === !!now.c4?.external) delete said.external;
    if (!now) { add(id, 'create', { ...said, parent }); continue; }
    // what repeats the base proposes nothing
    const news = Object.entries(said).filter(([k, v]) => digestOf(k === 'type' ? plainType(v) : v) !== digestOf((now as unknown as Record<string, unknown>)[k]));
    if (parent && ref(parent) !== now.parent) news.push(['parent', parent]);
    if (news.length) add(id, 'change', Object.fromEntries(news));
  }
  for (const d of list(delta?.docs)) if (ids.has(ref(d.id))) add(ref(d.id), 'change', d);
  for (const op of list(delta?.ops)) if (op.op !== 'remove' && ids.has(ref(op.id))) add(ref(op.id), 'change', op);
  for (const r of list(delta?.model?.relationships)) {
    const from = ref(r.from), to = ref(r.to);
    if (ids.has(from) || ids.has(to)) add(ids.has(from) ? to : from, 'link', r, `${scene.name(from)} → ${scene.name(to)}`);
  }
  return { touches, digests };
}

/** One line for each element and thing done to it. */
const once = (touches: Touch[]): Touch[] => [...new Map(touches.map(t => [JSON.stringify(t), t])).values()];

/** Who has the name or the id of a new element, for the merge: it would write over them. */
export function takenBy(scene: Scene, id: string, name: string, leaving: ReadonlySet<string>): string | undefined {
  for (const k of [aliasKey(id), aliasKey(name)]) {
    const owner = k ? scene.alias(k) : undefined;
    if (owner !== undefined && owner !== id && !leaving.has(owner)) return owner;
  }
  return undefined;
}

/** Who has the id or the name of `id`, created on screen: it can no longer be made as it is. */
function ownerOf(scene: Scene, edits: Edits, id: string, leaving: ReadonlySet<string>): string | undefined {
  return scene.base.has(id) ? id : takenBy(scene, id, edits[id].name ?? id, leaving);
}

export interface Reached {
  scene: Scene; composition: Composition; conflicts: ElementConflict[];
  /** What the chat removes and the draft does not hold back: root → it and all inside it. */
  leaves: ReadonlyMap<string, ReadonlySet<string>>;
}

/** What the chat's values are compared with. */
export function readingOf({ base, ref }: Scene): Reading {
  return {
    ref,
    says(id, field, value) {
      const now = base.model.elements.get(id);
      if (!now) return true;
      if (field === 'name') return ![now.name, ...now.aliases].some(n => aliasKey(n) === aliasKey(value));
      return value !== (now[field] ?? (field === 'status' ? 'active' : undefined));
    },
  };
}

/** `refused`: the removals of the chat answered "no"; `links`: the relationships made on screen, which count as something done in their ends. */
export function reach(base: BaseShape, delta: Delta | null, edits: Edits, kept: Kept[], refused: ReadonlySet<string>, links: readonly { from: string; to: string }[] = []): Reached {
  const scene = sceneOf(base, delta, edits);
  const ids = Object.keys(edits);
  const conflicts: ElementConflict[] = [];
  const skip = new Set<string>(), overruled = new Set<string>(), leaving = new Set<string>(), strip = new Set<string>();
  const leaves = new Map<string, ReadonlySet<string>>();
  const isKept = (id: string, field: string) => kept.find(k => k.id === id && k.field === field);

  for (const op of list(delta?.ops)) {
    const root = scene.ref(op.id);
    if (op.op !== 'remove' || !scene.known(root) || refused.has(root) || leaving.has(root) || (Object.hasOwn(edits, root) && edits[root].remove)) continue;
    const all = scene.subtree(root);
    const mine = ids.filter(id => all.has(id) && fieldsOf(edits[id]).some(f => f !== 'remove'));
    const tied = links.filter(l => all.has(l.from) || all.has(l.to));
    if (mine.length + tied.length && isKept(root, 'remove-chat')) { overruled.add(root); continue; }
    leaving.add(root);
    leaves.set(root, all);
    for (const id of ids) if (all.has(id)) skip.add(id);
    const touches: Touch[] = [...mine.map((id): Touch => ({ id, name: scene.name(id), what: edits[id].create ? 'create' : 'change' })),
      ...tied.map((l): Touch => ({ id: all.has(l.from) ? l.to : l.from, name: `${scene.name(l.from)} → ${scene.name(l.to)}`, what: 'link' }))];
    if (touches.length) conflicts.push({ kind: 'removed-there', id: root, field: 'remove-chat', touches });
  }

  let removed: Composition['removed'] = [];
  for (const root of ids) {
    if (!edits[root].remove || !scene.known(root) || skip.has(root)) continue;
    if (edits[root].create && ownerOf(scene, edits, root, leaving) !== undefined) continue; // the removal would be of the other one
    const gone = scene.subtree(root);
    if (removed.some(r => r.ids.has(root))) continue;
    removed = [...removed.filter(r => !gone.has(r.root)), { root, ids: gone }];
  }
  const gone = new Set<string>();
  for (const { root, ids: all } of removed) {
    leaving.add(root);
    for (const id of all) gone.add(id);
    const before = isKept(root, 'remove')?.value, seen = new Set<unknown>(Array.isArray(before) ? before : []);
    const { touches, digests } = proposed(scene, delta, all);
    const news = touches.filter((_, i) => !seen.has(digests[i]));
    if (news.length) conflicts.push({ kind: 'removed-here', id: root, field: 'remove', touches: once(news) });
  }

  /** Left out of the delta, with what was created in it and what the chat puts there. */
  const leaveOut = (id: string) => { for (const x of scene.own(id)) { skip.add(x); strip.add(x); } };
  for (const id of ids) {
    const { create, name = id } = edits[id];
    if (skip.has(id) || gone.has(id)) continue;
    if (!create) { if (!scene.known(id)) skip.add(id); continue; }
    const by = ownerOf(scene, edits, id, leaving);
    if (by !== undefined) {
      conflicts.push({ kind: 'taken', id, field: 'create', name, by: { id: by, name: base.model.elements.get(by)?.name ?? scene.name(by) }, sameId: by === id });
      leaveOut(id);
    } else if (create.parent && !scene.known(create.parent)) {
      conflicts.push({ kind: 'orphan', id, field: 'create', name, missing: create.parent });
      leaveOut(id);
    }
  }

  const live = Object.fromEntries(Object.entries(edits).filter(([id]) => !skip.has(id) && !gone.has(id)));
  conflicts.push(...screenConflicts(delta, live, kept, readingOf(scene)));
  return { scene, conflicts, leaves, composition: { inBase: base.has, ref: scene.ref, known: scene.known, parent: scene.parent, removed, strip, skip, overruled } };
}

/** The removals of the chat answered "no". */
export const refusedOf = (draft: { plan: Plan | null }): ReadonlySet<string> => new Set((draft.plan?.items ?? []).filter(i => i.class === 'op' && i.op === 'remove' && i.resolution === 'no').map(i => (i as { target: string }).target));

/** The same, of a whole draft. */
export const reachDraft = (draft: { delta: Delta | null; plan: Plan | null; edits?: Edits; kept?: Kept[]; links?: Links }, model: Model): Reached =>
  reach(shapeOf(model), draft.delta, draft.edits ?? {}, draft.kept ?? [], refusedOf(draft), draft.links?.add);
