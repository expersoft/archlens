// What a connector gives when read: the base with its version and the stamp of that same read. Pure, but for readSubgraph.
import { createHash } from 'node:crypto';
import { contentVersion, manifestOf } from './ops.ts';
import { storeError } from './errors.ts';
import type { RawModel } from '../formats.ts';
import type { Snapshot } from './ops.ts';
import type { Connector, SubgraphQuery } from './contract.ts';

/**
 * A base as read. `version`: contentVersion, what plans are pinned to. `stamp`: changes with anything in the snapshot
 * (documentation included), only to compare two reads of the same connector; never written nor shown. Both are worked out
 * when first asked for: whoever changes a snapshot asks first. `revisions`: page slug → revision, for a connector whose
 * store versions its own pages.
 */
export type StoredSnapshot = Snapshot & { version: string | null; stamp: string; revisions?: Record<string, string> };
/** The answer of readIfChanged: `snapshot` null when there is no base any more. */
export type Changed = { changed: false } | { changed: true; snapshot: StoredSnapshot | null };

const sha = (text: string) => `sha256:${createHash('sha256').update(text).digest('hex')}`;

/** `parts` with their version and stamp. A model out of shape is still read, for validate to describe it: its version is the hash of its JSON. */
export function storedSnapshot(parts: Snapshot & { revisions?: Record<string, string> }): StoredSnapshot {
  const { raw, notes, docs, revisions } = parts;
  let version: string | null | undefined, stamp: string | undefined;
  return {
    ...parts,
    get version() {
      if (version === undefined) try { version = contentVersion(parts); } catch { version = sha(JSON.stringify(raw)); }
      return version;
    },
    get stamp() { return (stamp ??= sha(JSON.stringify([raw, notes, docs ?? null, revisions ?? null]))); },
  };
}

/** What readIfChanged answers, for a connector that has to read to know. `stamp` null: there was no base. */
export const changedSince = (stamp: string | null, snapshot: StoredSnapshot | null): Changed =>
  ((snapshot?.stamp ?? null) === stamp ? { changed: false } : { changed: true, snapshot });

/** The part of the base around `query.seeds` (see subgraphOf): the connector's own partial read when it has one. */
export async function readSubgraph(store: Pick<Connector, 'read' | 'describe' | 'partial'>, query: SubgraphQuery = {}): Promise<{ raw: RawModel }> {
  if (store.partial) return store.partial.readSubgraph(query);
  const base = await store.read();
  if (!base) throw storeError('E_STORE_NOT_FOUND', `base não encontrada: ${store.describe()}`);
  return subgraphOf(base.raw, query);
}

/**
 * The part of `raw` reachable from `seeds` in `depth` hops over relationships (of the types in `via`, all when absent)
 * and parent links, plus the ancestors and groupings of what was reached, so the result validates.
 */
export function subgraphOf(raw: RawModel, { seeds = [], depth = 1, via }: SubgraphQuery = {}): { raw: RawModel } {
  const els = new Map((raw.model?.elements ?? []).filter(e => e && typeof e.id === 'string').map(e => [e.id, e]));
  for (const s of seeds) if (!els.has(s)) throw storeError('E_UNKNOWN_REF', `"${s}" não existe na base`);
  const allowed = via ? new Set(via) : null;
  const next = new Map<string, Set<string>>();
  const link = (a: string, b: string) => { if (!next.has(a)) next.set(a, new Set<string>()); next.get(a)!.add(b); };
  for (const r of raw.model?.relationships ?? []) {
    if (r && els.has(r.from) && els.has(r.to) && (!allowed || allowed.has(r.type))) { link(r.from, r.to); link(r.to, r.from); }
  }
  for (const e of els.values()) if (e.parent != null && els.has(e.parent)) { link(e.id, e.parent); link(e.parent, e.id); }
  const keep = new Set(seeds);
  let frontier = [...seeds];
  for (let d = 0; d < depth; d++) {
    const found: string[] = [];
    for (const id of frontier) for (const x of next.get(id) ?? []) if (!keep.has(x)) { keep.add(x); found.push(x); }
    frontier = found;
  }
  for (const id of [...keep]) {
    for (let p = els.get(id)?.parent; p != null && els.has(p) && !keep.has(p); p = els.get(p)!.parent) keep.add(p);
  }
  for (const id of [...keep]) { const g = els.get(id)?.group; if (g != null && els.has(g)) keep.add(g); }
  return { raw: { ...manifestOf(raw), model: {
    elements: (raw.model?.elements ?? []).filter(e => keep.has(e?.id)),
    relationships: (raw.model?.relationships ?? []).filter(r => keep.has(r?.from) && keep.has(r?.to)),
  } } };
}
