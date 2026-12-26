// Index over the raw model, so the merge edits it in place (also reads 1.x "children").
import type { DeltaElement, RawElement, RawModel } from './formats.ts';

export interface TreeEntry { el: RawElement; list: RawElement[]; parent: string | null }
export type TreeIndex = Map<string, TreeEntry>;
/** An element of a delta without its children, and the id of its parent, declared or by nesting. */
export interface FlatElement { el: Omit<DeltaElement, 'children'>; parent: string | null }

/** id → { el, list, parent }: the raw element, the array holding it and its parent id. */
export function indexTree(raw: RawModel): TreeIndex {
  const index: TreeIndex = new Map();
  const walk = (list: (RawElement & { children?: RawElement[] })[], parent: string | null) => {
    for (const el of list) {
      if (!el || typeof el.id !== 'string') continue;
      index.set(el.id, { el, list, parent: el.parent ?? parent });
      if (Array.isArray(el.children)) walk(el.children, el.id);
    }
  };
  walk(raw.model.elements, null);
  return index;
}

/**
 * Delta elements flattened (children → parent id) and ordered so that a parent declared in the delta
 * always comes before its children, even when a child is listed first with "parent".
 */
export function orderDelta(elements: DeltaElement[] = []): FlatElement[] {
  const flat: FlatElement[] = [];
  const walk = (list: DeltaElement[] | undefined, parent: string | null) => {
    for (const e of list || []) {
      if (!e || typeof e !== 'object') continue;
      const { children, ...el } = e;
      flat.push({ el, parent: e.parent ?? parent ?? null });
      walk(children, e.id);
    }
  };
  walk(elements, null);
  const byId = new Map(flat.map(x => [x.el.id, x]));
  const out: FlatElement[] = [];
  const done = new Set<FlatElement>();
  const visit = (x: FlatElement, stack: Set<FlatElement>) => {
    if (done.has(x) || stack.has(x)) return;
    stack.add(x);
    const p = byId.get(x.parent!);
    if (p) visit(p, stack);
    done.add(x);
    out.push(x);
  };
  for (const x of flat) visit(x, new Set());
  return out;
}

/** Puts `el` in the flat element list with its "parent" (2.0 never nests elements). */
export function attach(raw: RawModel, index: TreeIndex, el: RawElement, parentId?: string | null): void {
  if (parentId != null) el.parent = parentId; else delete el.parent;
  raw.model.elements.push(el);
  index.set(el.id, { el, list: raw.model.elements, parent: parentId ?? null });
}

/** Takes `id` out of the array that holds it (nested children go with it). */
export function detach(index: TreeIndex, id: string): void {
  const entry = index.get(id)!;
  const i = entry.list.indexOf(entry.el);
  if (i >= 0) entry.list.splice(i, 1);
}

/** ids nested under `id`, at any depth. */
export function descendantsOf(index: TreeIndex, id: string): string[] {
  const out: string[] = [];
  for (const [x, { parent }] of index) {
    const seen = new Set<string>();
    for (let cur: string | null | undefined = parent; cur != null && !seen.has(cur); cur = index.get(cur)?.parent) {
      seen.add(cur);
      if (cur === id) { out.push(x); break; }
    }
  }
  return out;
}
