// Which pages a change touches: the page of what the operations name, and the ones that show something of it (a page shows
// the name and the type of its parent, its group, its children and what its relationships point at).
import { relationshipIds } from '../merge.ts';
import type { RawElement, RawModel } from '../formats.ts';
import type { StoreOp } from './ops.ts';

const byId = (raw: RawModel) => new Map((raw.model?.elements ?? []).filter(e => typeof e?.id === 'string').map((e): [string, RawElement] => [e.id, e]));

/** The ids of the elements whose page changes when `ops` takes `before` to `after`; also the ones that are gone. */
export function touchedPages(before: RawModel, after: RawModel, ops: StoreOp[]): Set<string> {
  const named = new Set<string>();
  const linked = new Set<string>();
  for (const o of ops) {
    if (o.op === 'upsertElement') named.add(o.element.id);
    else if (o.op === 'removeElement' || o.op === 'putDoc') named.add(o.id);
    else if (o.op === 'upsertRelationship') linked.add(o.relationship.id!);
    else if (o.op === 'removeRelationship') linked.add(o.id);
  }
  const touched = new Set(named);
  const [was, is] = [byId(before), byId(after)];
  const renamed = new Set<string>(); // created, removed, or shown with another name or type
  for (const id of named) {
    const [a, b] = [was.get(id), is.get(id)];
    const shown = a?.name !== b?.name || a?.type !== b?.type || !a !== !b;
    if (shown) renamed.add(id);
    if (shown || a?.parent !== b?.parent) for (const parent of [a?.parent, b?.parent]) if (parent != null) touched.add(parent);
  }
  for (const raw of [before, after]) {
    if (renamed.size) for (const e of raw.model?.elements ?? []) if (renamed.has(e?.parent as string) || renamed.has(e?.group as string)) touched.add(e.id);
    const ids = relationshipIds(raw);
    for (const r of raw.model?.relationships ?? []) if (renamed.has(r?.to) || linked.has(r?.id ?? ids.get(r)!)) touched.add(r.from);
  }
  return touched;
}
