// A connector over a base in memory: the smallest one that keeps the contract, and one that waits like a remote store does.
import { applyOps, contentVersion } from '../scripts/lib/store/ops.ts';
import { appendedEntry, baseVersions, checkConnector, conflictError, objectConflictError } from '../scripts/lib/store/contract.ts';
import { checkExpect, objectVersionsOf } from '../scripts/lib/store/versions.ts';
import { changedSince, storedSnapshot } from '../scripts/lib/store/snapshot.ts';
import { docOf } from '../scripts/lib/node-doc.ts';
import { docsUnsupported, storeError } from '../scripts/lib/store/errors.ts';

const RESTARTS = 3;

/**
 * A connector over `base` ({ raw, notes, docs? }, or null for none). `latency`: how long, in ms, each method that goes to the
 * store takes. `during()` runs between the check and the write of an apply, where another process could write. `calls` lists
 * the methods called; `reopen(options)` gives another connector over the same base. `careless` writes without checking again:
 * what the contract suite has to catch.
 */
export function memoryConnector(base, options = {}) {
  return connect({ cur: structuredClone(base ?? null), writes: 0 }, options);
}

/** The base as only its model, one version for all of it and no documentation: like the json connector. */
export const memoryBase = raw => memoryConnector(raw && { raw, notes: {} }, { versioning: 'base', supportsDocs: false });

function connect(box, options) {
  const { latency = 0, versioning = 'object', supportsDocs = true, during, careless = false } = options;
  const calls = [];
  /** Every method that goes to the store is async: a failure rejects, it never throws on the call. */
  const io = (name, fn) => async (...args) => {
    calls.push(name);
    if (latency) await new Promise(done => setTimeout(done, latency));
    return fn(...args);
  };
  const snapshot = () => {
    if (!box.cur) return null;
    const { raw, notes, docs } = structuredClone(box.cur);
    return storedSnapshot({ raw, notes, ...(supportsDocs ? { docs: docs ?? {} } : {}) });
  };
  const objectVersions = (refs, base) => (versioning === 'object' ? objectVersionsOf(base, refs) : baseVersions(refs, base));
  /** Throws when what the plan read (`expect`, or `baseVersion`) is no longer what is there. */
  const verify = (base, { expect, baseVersion = null }) => {
    if (expect) {
      const conflicts = checkExpect(objectVersions(Object.keys(expect), base), expect);
      if (conflicts.length) throw objectConflictError(conflicts, base);
    } else if (contentVersion(base) !== baseVersion) throw conflictError(baseVersion, contentVersion(base));
  };

  const apply = async (ops, opts = {}) => {
    if (!supportsDocs && Array.isArray(ops) && ops.some(o => o?.op === 'putDoc')) throw docsUnsupported();
    for (let n = 0; n <= RESTARTS; n++) {
      const { cur, writes } = box;
      verify(cur, opts);
      const next = applyOps(cur, ops);
      const refused = opts.check?.(cur, next) ?? [];
      if (refused.length) throw objectConflictError(refused, cur);
      await during?.();
      // From here to the write nothing waits: what is checked is what gets written over.
      if (!careless && box.writes !== writes) {
        verify(box.cur, opts); // the plan crosses what was written meanwhile
        continue; // it does not: start over from the newer base, or this write would undo that one
      }
      box.cur = structuredClone({ raw: next.raw, notes: next.notes, ...(supportsDocs ? { docs: next.docs } : {}) });
      box.writes++;
      return { version: contentVersion(next), preserved: [], entry: appendedEntry(next, ops) };
    }
    throw storeError('E_STORE_CONFLICT', 'a base mudou a cada tentativa; nada foi gravado', { now: contentVersion(box.cur) });
  };

  return checkConnector({
    kind: 'memory', writable: true, versioning, supportsDocs, calls,
    locator: { kind: 'folder', path: '/x/architecture', docPath: '/x/ARCHITECTURE.md', exists: true },
    describe: () => 'memória',
    objectVersions,
    read: io('read', snapshot),
    readIfChanged: io('readIfChanged', stamp => changedSince(stamp, snapshot())),
    readDoc: io('readDoc', id => docOf(snapshot()?.docs, id)),
    version: io('version', () => snapshot()?.version ?? null),
    history: io('history', () => snapshot()?.raw.changelog ?? []),
    apply: io('apply', apply),
    reopen: (more = {}) => connect(box, { ...options, during: undefined, ...more }),
  });
}
