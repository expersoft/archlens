// The edits made on screen that need the base: create, rename, status, remove, undo and the answers. What only changes the
// screen layer is in edits.ts.
import { validResolution } from '../../../../scripts/lib/index.ts';
import { alikeOf, assertEditable, createElements, freeId, homonyms, knownOf, nameHeld } from './create.ts';
import { applyEdit, chatValue, checkDescription, checkName, checkStatus, citedBy, composeDelta, deltaElements, fieldsOf, reopen, withEntry, withId } from './edits.ts';
import { LINK_OPS, relinked, resolveLink, unlinked } from './link-edits.ts';
import { proposed, reach, readingOf, takenBy } from './reach.ts';
import type { Model, Plan } from '../../../../scripts/lib/index.ts';
import type { CreateOp, Held, Known, Other } from './create.ts';
import type { Draft } from './draft.ts';
import type { Edit, Edits, Kept, NodeEdits } from './edits.ts';
import type { Scene } from './reach.ts';

/**
 * An edit as the browser sends it: nothing in it was checked. By `op`: create (see CreateOp); rename { id, name?, description?,
 * distinct? }; status { id, status }; remove { id }; undo { id, field? }; answer { key, resolution }; link, unlink and undo-link, in link-edits.ts; and properties, doc and
 * resolve, as applyEdit takes them.
 */
export interface ScreenEdit { op: string; id?: string; [field: string]: unknown }
type Named = ScreenEdit & { id: string };
/** The draft with the edit; `held`: the names left out, `created`: the ids made, `also`: same name, another type. */
export interface Changed { draft: Draft; created?: string[]; held?: Held[]; also?: Other[]; /** What was asked for was a removal taken back. */ restored?: true }

const refuse = (message: string, code = 'E_GUI_DRAFT') => Object.assign(new Error(message), { code });
/** Edits that answer the plan or take back what was done: they stand even when the plan gets worse, or there would be no way out. */
export const isWayOut = (edit: { op: string }): boolean => ['undo', 'undo-link', 'resolve', 'answer'].includes(edit.op);

const layerOf = (draft: Draft): { edits: Edits; kept: Kept[] } => ({ edits: draft.edits ?? {}, kept: draft.kept ?? [] });
const withKept = (kept: Kept[], add: Kept[]): Kept[] => [...kept.filter(k => !add.some(a => a.id === k.id && a.field === k.field)), ...add];
/** `draft` without the "keep mine" of `field` (or of all) of a node, and with the chat's questions about it open again. */
function forget(draft: Draft, id: string, fields: string[]): Draft {
  return { ...draft, kept: layerOf(draft).kept.filter(k => !(k.id === id && fields.includes(k.field))), plan: reopen(draft.plan, id, fields) as Plan | null };
}

function rename(draft: Draft, edit: Named, model: Model): Changed {
  const { id } = edit, { edits } = layerOf(draft);
  const known = knownOf(draft, model), { scene } = known;
  assertEditable(id, known);
  const entry: NodeEdits = { ...(Object.hasOwn(edits, id) ? edits[id] : {}) };
  const now = model.elements.get(id), reading = readingOf(scene);
  if (now && entry.create) throw refuse(`o identificador de "${scene.name(id)}" agora é de outro elemento da base: desfaça a criação`);
  const name = edit.name === undefined ? scene.name(id) : typeof edit.name === 'string' ? edit.name.trim() : edit.name;
  checkName(id, name);
  if (edit.description !== undefined) checkDescription(id, edit.description);
  const seen: Kept[] = [];
  let also: Other[] = [], to = id;
  const left: string[] = [];
  /** `value` in the layer, unless it is what the base has and nobody proposes another. */
  const put = (field: 'name' | 'description', value: string) => {
    const theirs = chatValue(draft.delta, id, field, reading);
    if (theirs !== undefined && theirs !== value && entry[field] !== value) seen.push({ id, field, value: theirs });
    if (now && value === (now[field] ?? '') && (theirs === undefined || theirs === value)) { if (entry[field] !== undefined) left.push(field); delete entry[field]; } else entry[field] = value;
  };
  const proposal = edit.name === undefined ? undefined : chatValue(draft.delta, id, 'name', reading);
  if (name !== scene.name(id) || (proposal !== undefined && proposal !== name)) {
    const type = scene.type(id) ?? '', parent = scene.parent(id);
    const held = nameHeld(name, { id, type, parent }, draft, model);
    if (held && (held.why === 'alias' || edit.distinct !== true)) return { draft, held: [held] };
    also = homonyms(name, { id, type }, known);
    put('name', name);
    if (!now) {
      // its id came from the name: one that reads as somebody's old name has to go with it
      if (entry.create && takenBy(scene, id, scene.name(id), new Set())) to = freeId(name, entry.create.parent, known);
      const distinct = alikeOf(to, name, type, parent, model);
      if (distinct.length) entry.distinct = distinct; else delete entry.distinct;
    }
  }
  if (edit.description !== undefined) put('description', edit.description as string);
  const next = to === id ? withEntry(edits, id, entry) : moved(edits, id, to, entry);
  // a new name of a new element is another question of the plan
  const out = forget({ ...draft, edits: next }, id, [...left, ...(name !== scene.name(id) && !now ? ['name'] : [])]);
  const answered = withKept(layerOf(out).kept, seen);
  // under another id, what the chat said of it goes along: the old one may be somebody else's
  const there = to === id ? { kept: answered } : { delta: withId(draft.delta, id, to), kept: answered.map(k => (k.id === id ? { ...k, id: to } : k)) };
  return { draft: relinked({ ...out, ...there }, id, to), ...(also.length ? { also } : {}) };
}

/** A created element under another id, with what was created in it. */
function moved(edits: Edits, from: string, to: string, entry: NodeEdits): Edits {
  return Object.fromEntries(Object.entries(edits).map(([id, e]): [string, NodeEdits] => {
    if (id === from) return [to, entry];
    const { create } = e;
    if (create?.parent !== from && create?.group !== from) return [id, e];
    return [id, { ...e, create: { ...create, ...(create.parent === from ? { parent: to } : {}), ...(create.group === from ? { group: to } : {}) } }];
  }));
}

function setStatus(draft: Draft, { id, status }: Named, model: Model): Changed {
  const { edits, kept } = layerOf(draft);
  const known = knownOf(draft, model);
  assertEditable(id, known);
  checkStatus(id, status);
  const { status: before, ...rest }: NodeEdits = Object.hasOwn(edits, id) ? edits[id] : {};
  const theirs = chatValue(draft.delta, id, 'status', readingOf(known.scene));
  const now = model.elements.get(id);
  if (now && status === (now.status ?? 'active') && (theirs === undefined || theirs === status)) {
    const next = { ...draft, edits: withEntry(edits, id, rest) };
    return { draft: before === undefined ? next : forget(next, id, ['status']) };
  }
  const seen: Kept[] = theirs !== undefined && theirs !== status && before !== status ? [{ id, field: 'status', value: theirs }] : [];
  return { draft: { ...draft, edits: withEntry(edits, id, { ...rest, status }), kept: withKept(kept, seen) } };
}

/** The screen layer without a created element and what was created in it; of a grouping, those that were in it stay. */
function uncreate(draft: Draft, root: string, scene: Scene): Draft {
  const { edits, kept } = layerOf(draft), all = scene.own(root);
  const next: Edits = {};
  for (const [id, e] of Object.entries(edits)) {
    if (all.has(id) && e.create) continue;
    const { create } = e;
    if (create?.group !== root) { next[id] = e; continue; }
    const { group: _, ...rest } = create;
    next[id] = { ...e, create: rest };
  }
  return unlinked({ ...draft, edits: next, kept: kept.filter(k => Object.hasOwn(next, k.id) || !Object.hasOwn(edits, k.id)) }, new Set([...all].filter(id => !scene.base.has(id))));
}

/** The same, and the chat's delta without what it said of them: once the id is somebody else's, or the place is gone, it has no use. */
function purge(draft: Draft, id: string, scene: Scene): Draft {
  const strip = scene.own(id);
  return { ...uncreate(draft, id, scene), delta: composeDelta(draft.delta, {}, { strip, ref: scene.ref, inBase: scene.base.has }) };
}

/** Whether the chat's delta counts on a created element, or on something in it: without it, the delta would not be accepted. */
function isCited(draft: Draft, all: ReadonlySet<string>, scene: Scene): boolean {
  const { delta } = draft, { ref } = scene;
  return deltaElements(delta).some(({ el, parent }) => all.has(ref(el.id as string)) || (!!parent && all.has(ref(parent))) || all.has(ref(String((el as { group?: unknown }).group))))
    || proposed(scene, delta, all).touches.length > 0 || !!delta?.ops?.some(o => o && all.has(ref(o.id))) || !!delta?.views?.some(v => v && citedBy(v as unknown as Record<string, unknown>).some(x => all.has(ref(x))));
}

/** A created element that can no longer be made: its name or its place in the base is gone. */
const isStranded = (known: Known, id: string) => known.conflicts.some(c => c.id === id && (c.kind === 'taken' || c.kind === 'orphan'));

function remove(draft: Draft, id: string, model: Model): Draft {
  const { edits, kept } = layerOf(draft);
  if (Object.hasOwn(edits, id) && edits[id].remove) return draft;
  const known = knownOf(draft, model), { scene } = known;
  if (isStranded(known, id)) return purge(draft, id, scene);
  assertEditable(id, known);
  const all = scene.subtree(id);
  if (Object.hasOwn(edits, id) && edits[id].create && !scene.base.has(id) && !isCited(draft, all, scene)) return uncreate(draft, id, scene);
  const { digests } = proposed(scene, draft.delta, all);
  return { ...draft, edits: withEntry(edits, id, { ...(Object.hasOwn(edits, id) ? edits[id] : {}), remove: true }), kept: withKept(kept, digests.length ? [{ id, field: 'remove', value: digests }] : []) };
}

function undo(draft: Draft, id: string, field: unknown, model: Model): Draft {
  const { edits } = layerOf(draft);
  const entry = Object.hasOwn(edits, id) ? edits[id] : undefined;
  const known = knownOf(draft, model);
  if (entry?.create && (field === undefined || field === 'create') && isStranded(known, id)) return purge(draft, id, known.scene);
  if (field === undefined) {
    if (!entry?.create) return applyEdit(draft, { op: 'undo', id }) as Draft;
    if (entry.remove) return undo(draft, id, 'remove', model);
  }
  const f = field ?? 'create';
  if (!entry || typeof f !== 'string' || !fieldsOf(entry).includes(f)) throw refuse(`a tela não mudou "${String(f)}" de "${id}"`);
  // what the chat hung on it needs it gone the way a removal goes, which can be taken back
  if (f === 'create') return remove(draft, id, model);
  if (f === 'name' && entry.create) throw refuse(`o nome de "${id}" é parte da criação: desfaça a criação`);
  const { [f as 'name']: _, ...rest } = entry;
  if (f === 'name') delete rest.distinct;
  if (f.startsWith('properties.')) { rest.properties = { ...entry.properties }; delete rest.properties[f.slice('properties.'.length)]; }
  return forget({ ...draft, edits: withEntry(edits, id, rest) }, id, [f]);
}

/** A created element with the chat's name for it: it needs one, so the field cannot just go back to the chat. The plan asks about new look-alikes. */
function namedByChat(draft: Draft, id: string, name: unknown, model: Model): Draft {
  const { edits } = layerOf(draft), { scene } = knownOf(draft, model), { distinct = [], ...entry } = edits[id];
  checkName(id, name);
  const type = scene.type(id) ?? '', parent = scene.parent(id);
  const held = nameHeld(name, { id, type, parent }, draft, model);
  if (held?.why === 'alias') throw refuse(`"${name}" é um nome antigo de "${held.of.name}": mantenha o seu ou dê outro nome`);
  const still = alikeOf(id, name, type, parent, model).filter(x => distinct.includes(x));
  return forget({ ...draft, edits: withEntry(edits, id, { ...entry, name, ...(still.length ? { distinct: still } : {}) }) }, id, ['name']);
}

function resolve(draft: Draft, edit: Named, model: Model): Draft {
  const { id, field, choice } = edit, { edits, kept } = layerOf(draft);
  if (choice !== 'mine' && choice !== 'theirs') throw refuse(`resposta de conflito desconhecida: ${choice}`);
  if (typeof field === 'string' && field.startsWith('link:')) return resolveLink(draft, field, choice, model);
  const known = knownOf(draft, model), { scene } = known;
  const c = known.conflicts.find(x => x.id === id && x.field === field);
  if (!c) throw refuse(`não há conflito em "${field}" de "${id}"`);
  switch (c.kind) {
    case 'removed-here':
      if (choice === 'theirs') return undo(draft, id, 'remove', model);
      return { ...draft, kept: withKept(kept, [{ id, field: 'remove', value: proposed(scene, draft.delta, scene.subtree(id)).digests }]) };
    case 'removed-there': {
      if (choice === 'mine') return { ...draft, kept: withKept(kept, [{ id, field: 'remove-chat', value: true }]) };
      const all = scene.subtree(id);
      const next = Object.fromEntries(Object.entries(edits).filter(([x]) => !all.has(x)));
      // choosing the chat's removal is the answer to its question
      const plan = draft.plan && { ...draft.plan, items: draft.plan.items.map(i => (i.class === 'op' && i.op === 'remove' && i.target === id ? { ...i, resolution: 'yes' } : i)) };
      return unlinked({ ...draft, edits: next, kept: kept.filter(k => !all.has(k.id)), plan }, all);
    }
    case 'taken': case 'orphan':
      if (choice === 'theirs') return purge(draft, id, scene);
      throw refuse(c.kind === 'taken' && !c.sameId ? 'dê outro nome ao elemento, ou desfaça a criação' : 'só dá para desfazer a criação');
    default:
      if (choice === 'theirs' && field === 'name' && edits[id].create) return namedByChat(draft, id, c.theirs, model);
      return applyEdit(draft, edit as Edit, model.elements.get(id)?.properties ?? {}, readingOf(scene)) as Draft;
  }
}

/** An answer to a question of the plan, checked as the merge checks it. */
export function answerPlan(draft: Draft, key: unknown, resolution: unknown): Draft {
  const item = draft.plan?.items?.find(i => i.key === key && 'resolution' in i);
  if (!item) throw refuse(`a decisão "${String(key)}" não está no plano do rascunho`);
  if (!validResolution(item, resolution)) throw refuse(`a decisão "${item.key}" não aceita essa resposta`);
  return { ...draft, plan: { ...draft.plan!, items: draft.plan!.items.map(i => (i === item ? { ...i, resolution: resolution as string } : i)) } };
}

/** `draft` with the edit in it, not planned again. */
export function changeDraft(draft: Draft, edit: ScreenEdit, model: Model): Changed {
  if (edit.op === 'create') return createElements(draft, edit as unknown as CreateOp, model);
  if (edit.op === 'answer') return { draft: answerPlan(draft, edit.key, edit.resolution) };
  if (Object.hasOwn(LINK_OPS, edit.op)) return LINK_OPS[edit.op](draft, edit, model);
  if (typeof edit.id !== 'string' || !edit.id.trim()) throw refuse('edição inválida');
  switch (edit.op) {
    case 'rename': return rename(draft, edit as Named, model);
    case 'status': return setStatus(draft, edit as Named, model);
    case 'remove': return { draft: remove(draft, edit.id, model) };
    case 'undo': return { draft: undo(draft, edit.id, edit.field, model) };
    case 'resolve': return { draft: resolve(draft, edit as Named, model) };
    default:
      assertEditable(edit.id, knownOf(draft, model));
      return { draft: applyEdit(draft, edit as Edit, model.elements.get(edit.id)?.properties ?? {}) as Draft };
  }
}
