// The files of a local base, seen from the thread that answers requests: whether they can be reached, and what they look like.
import { createHash } from 'node:crypto';
import { readdirSync, realpathSync, statSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { isUnreachable, unreachableError } from '../../../scripts/lib/index.ts';

/**
 * Rejects when a path does not answer within `timeoutMs`, or answers that the disk or the network failed; a path that is not
 * there is an answer. Asked before anything synchronous, which a network folder that hangs would hold, and everybody with it.
 */
export function createReach(timeoutMs = 2000): (path: string) => Promise<void> {
  const pending = new Map<string, Promise<void>>(); // one that hangs holds a thread of the process: never two for a path
  return async path => {
    let asked = pending.get(path);
    if (!asked) {
      asked = stat(path).then(() => {}, e => { if (isUnreachable(e)) throw unreachableError('o disco da base não respondeu', e); }).finally(() => { pending.delete(path); });
      asked.catch(() => {}); // it may fail after whoever asked gave up
      pending.set(path, asked);
    }
    let over: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, no) => { over = setTimeout(() => no(unreachableError('o disco da base não respondeu a tempo')), timeoutMs); });
    try { await Promise.race([asked, late]); } finally { clearTimeout(over); }
  };
}

// Folders people's tools keep inside a base and change all the time: no connector reads from them.
const TOOL_FOLDERS = new Set(['.git', '.obsidian']);

const SLICE_MS = 5;

/**
 * What the files of a local base look like, without reading them: path, times and size of everything under `path` (a folder,
 * or the file of an old base). It covers more than the connector reads, so that no file is missed: too much only costs a
 * read. null when it cannot tell. In slices, giving way to the requests: with thousands of files, an asynchronous `stat` for
 * each keeps this thread busy over ten times longer than the synchronous ones (docs/desempenho/medicao-2.md).
 */
export async function signatureOf(path: string): Promise<string | null> {
  const hash = createHash('sha256');
  const pending: { at: string; above: string[] }[] = [{ at: path, above: [] }]; // `above`: the real paths of the folders it is in, for a link that leads back to one
  let since = performance.now();
  try {
    while (pending.length) {
      if (performance.now() - since > SLICE_MS) {
        await nextTurn();
        since = performance.now();
      }
      const { at, above } = pending.pop()!;
      const s = statSync(at, { throwIfNoEntry: false }); // undefined: it went away meanwhile, or is a link to nothing
      hash.update(JSON.stringify(s?.isDirectory() ? [at] : [at, s?.mtimeMs, s?.ctimeMs, s?.size]));
      if (!s?.isDirectory()) continue;
      const real = realpathSync(at);
      if (above.includes(real)) continue;
      const inside = [...above, real];
      for (const name of readdirSync(at)) if (!TOOL_FOLDERS.has(name)) pending.push({ at: join(at, name), above: inside });
    }
  } catch { return null; }
  return hash.digest('hex');
}
