// Per-object versions: the objects a plan reads and writes, and their versions in a base. An object is an element, a
// relationship, a view, a note, the documentation of a node or the manifest; the history never is. Pure.
import { createHash } from 'node:crypto';
import { canonicalJson } from '../merge.ts';
import { docHash, docOf } from '../node-doc.ts';
import { manifestOf, relationshipsById } from './ops.ts';
import type { NoteName } from '../doc.ts';
import type { MaybeEmpty, StoredRelationship, StoreOp } from './ops.ts';

/** An object of a base by its reference (see refOf), at two moments; null when it does not exist. */
export interface ObjectConflict { ref: string; reason?: undefined; planned: string | null; current: string | null }
/** An element the plan creates that looks like one (`candidate`) the plan did not know. */
export interface DuplicateConflict { ref: string; reason: 'possible-duplicate'; candidate: string }
/** ref → the version a plan read, null for an object that did not exist. */
export type ExpectedVersions = Record<string, string | null>;

/** "element:<id>", "relationship:<id>", "view:<key>", "note:<name>", "doc:<id>"; the manifest is just "manifest". */
export const refOf = (kind: string, id?: string | null): string => (kind === 'manifest' ? 'manifest' : `${kind}:${id}`);

const parseRef = (ref: string) => {
  const at = ref.indexOf(':');
  return at < 0 ? { kind: ref, id: null } : { kind: ref.slice(0, at), id: ref.slice(at + 1) };
};

/**
 * The objects `ops` write. A relationship lives with its origin element, so writing it writes that element too
 * (for a removed relationship, the origin is looked up in `snapshot` when given).
 */
export function writeSetOf(ops: StoreOp[] | null | undefined, snapshot?: MaybeEmpty | null): Set<string> {
  const out = new Set<string>();
  let origins: Map<string, StoredRelationship>;
  const originOf = (id: string) => {
    origins ??= relationshipsById(snapshot?.raw);
    return origins.get(id)?.from;
  };
  for (const op of ops ?? []) {
    switch (op?.op) {
      case 'setManifest': out.add('manifest'); break;
      case 'upsertElement': out.add(refOf('element', op.element.id)); break;
      case 'removeElement': out.add(refOf('element', op.id)); break;
      case 'upsertRelationship':
        out.add(refOf('relationship', op.relationship.id));
        if (op.relationship.from != null) out.add(refOf('element', op.relationship.from));
        break;
      case 'removeRelationship': {
        out.add(refOf('relationship', op.id));
        const from = originOf(op.id);
        if (from != null) out.add(refOf('element', from));
        break;
      }
      case 'putView': out.add(refOf('view', op.view.key)); break;
      case 'removeView': out.add(refOf('view', op.key)); break;
      case 'putNote': out.add(refOf('note', op.name)); break;
      case 'putDoc': out.add(refOf('doc', op.id)); break;
      default: break; // appendHistory: the history is never a conflict
    }
  }
  return out;
}

const sha = (text: string) => `sha256:${createHash('sha256').update(text).digest('hex')}`;

/**
 * ref → version in `snapshot` ({ raw, notes, docs? } or null), null when the object does not exist: the hash of the
 * canonical content of an element with the relationships that leave it (a relationship has its origin element's version),
 * of a view, of a note's text, of a node's documentation or of the manifest. For connectors without their own objectVersions.
 */
export function objectVersionsOf(snapshot: MaybeEmpty | null | undefined, refs: Iterable<string>): Map<string, string | null> {
  const raw = snapshot?.raw ?? null;
  const elements = new Map((raw?.model?.elements ?? []).filter(e => e && typeof e.id === 'string').map(e => [e.id, e]));
  const rels = relationshipsById(raw);
  const outgoing = new Map<string, StoredRelationship[]>();
  for (const r of rels.values()) outgoing.set(r.from, [...(outgoing.get(r.from) ?? []), r]);
  const elementVersion = (id: string) => {
    const element = elements.get(id);
    if (!element) return null;
    const relationships = (outgoing.get(id) ?? []).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return sha(canonicalJson({ element, relationships }));
  };
  const versionOf = (ref: string) => {
    const { kind, id } = parseRef(ref) as { kind: string; id: string }; // only "manifest" has no id, and does not read it
    switch (kind) {
      case 'element': return elementVersion(id);
      case 'relationship': return rels.has(id) ? elementVersion(rels.get(id)!.from) : null;
      case 'view': {
        const view = (raw?.views || []).find(v => v?.key === id);
        return view ? sha(canonicalJson(view)) : null;
      }
      case 'note': return snapshot?.notes?.[id as NoteName] != null ? sha(snapshot.notes[id as NoteName]!) : null;
      case 'doc': {
        const text = docOf(snapshot?.docs, id);
        return text ? docHash(text) : null;
      }
      case 'manifest': return raw ? sha(canonicalJson(manifestOf(raw))) : null;
      default: return null;
    }
  };
  return new Map([...refs].map((ref): [string, string | null] => [ref, versionOf(ref)]));
}

/** The refs of `expect` (ref → version a plan read) whose version in `current` (ref → version) differs. */
export function checkExpect(current: Map<string, string | null>, expect: ExpectedVersions | null | undefined): ObjectConflict[] {
  const out: ObjectConflict[] = [];
  for (const [ref, planned] of Object.entries(expect ?? {})) {
    const now = current.get(ref) ?? null;
    if (now !== (planned ?? null)) out.push({ ref, planned: planned ?? null, current: now });
  }
  return out;
}
