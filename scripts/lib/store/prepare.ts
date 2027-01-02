// A write worked out before anybody makes it: what it changes, object by object, over the base it was checked against. For
// the connectors that keep each object apart. Pure.
import { canonicalJson } from '../merge.ts';
import { docOf } from '../node-doc.ts';
import { appendedEntry, assertExpected, objectConflictError } from './contract.ts';
import { applyOps, contentVersion, manifestOf, relationshipsById } from './ops.ts';
import { objectVersionsOf, refOf, writeSetOf } from './versions.ts';
import type { RawChangelogEntry } from '../formats.ts';
import type { NoteName } from '../doc.ts';
import type { ApplyOptions } from './contract.ts';
import type { AppliedOps, MaybeEmpty, Snapshot, StoreOp } from './ops.ts';

export type ObjectKind = 'manifest' | 'element' | 'relationship' | 'view' | 'note' | 'doc';
/** One object that is another after the write; `before` and `after` are its content, null where there is none. `version`: see objectVersionsOf. */
export interface ObjectChange {
  ref: string; kind: ObjectKind; id: string | null; op: 'insert' | 'update' | 'delete';
  before: unknown; after: unknown; version: string | null;
}
export interface PreparedWrite {
  next: AppliedOps; version: string | null; entry: RawChangelogEntry | null;
  /** Only the objects whose content is another one, the documentation of a removed element included. */
  changes: ObjectChange[];
  /** The rounds appended, as written. */
  rounds: RawChangelogEntry[];
}

/** What a base has under each reference, null for nothing. */
function contentOf(base: MaybeEmpty | null): (kind: ObjectKind, id: string | null) => unknown {
  const raw = base?.raw ?? null;
  const elements = new Map((raw?.model?.elements ?? []).map(e => [e?.id, e]));
  const relationships = relationshipsById(raw);
  const views = new Map((raw?.views ?? []).map(v => [String(v?.key), v]));
  return (kind, id) => {
    switch (kind) {
      case 'manifest': return raw ? manifestOf(raw) : null;
      case 'element': return elements.get(id!) ?? null;
      case 'relationship': return relationships.get(id!) ?? null;
      case 'view': return views.get(id!) ?? null;
      case 'note': return base?.notes?.[id as NoteName] ?? null;
      case 'doc': return docOf(base?.docs, id!) || null;
    }
  };
}

/**
 * The write of `ops` over `base`, refused as every connector refuses it: E_STORE_CONFLICT when what the plan read moved or
 * `check` says so, E_STORE_OP on a bad op. Nothing is written, and `base` stays as it is.
 */
export function prepareWrite(base: Snapshot | null, ops: StoreOp[], opts: Pick<ApplyOptions, 'expect' | 'baseVersion' | 'check'> = {}): PreparedWrite {
  assertExpected(base, refs => objectVersionsOf(base, refs), opts);
  const next = applyOps(base, ops);
  const refused = opts.check?.(base, next) ?? [];
  if (refused.length) throw objectConflictError(refused, base);

  const refs = writeSetOf(ops, base);
  for (const op of ops) if (op.op === 'removeElement') refs.add(refOf('doc', op.id));
  const [was, is] = [contentOf(base), contentOf(next)];
  const changes: ObjectChange[] = [];
  for (const ref of refs) {
    const colon = ref.indexOf(':');
    const kind = (colon < 0 ? ref : ref.slice(0, colon)) as ObjectKind, id = colon < 0 ? null : ref.slice(colon + 1);
    const before = was(kind, id), after = is(kind, id);
    if (canonicalJson(before) === canonicalJson(after)) continue;
    changes.push({ ref, kind, id, op: before === null ? 'insert' : after === null ? 'delete' : 'update', before, after, version: null });
  }
  const versions = objectVersionsOf(next, changes.map(c => c.ref));
  for (const c of changes) c.version = versions.get(c.ref) ?? null;
  return { next, version: contentVersion(next), entry: appendedEntry(next, ops), changes, rounds: (next.raw.changelog ?? []).slice(base?.raw.changelog?.length ?? 0) };
}
