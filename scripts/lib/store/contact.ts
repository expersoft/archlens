// Whether a store can be reached: an error that says it cannot, told from an answer that does not serve, and the cheap
// question of whether a remote has changed. Nothing here blocks the thread: a server asks while it answers others.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { validateStore } from './config.ts';
import { storeError } from './errors.ts';
import { MANIFEST, readJson, storeKind } from './folder.ts';
import { baseEnv } from './gbrain-git.ts';
import type { GitStore, McpStore } from './config.ts';
import type { StoreError } from './errors.ts';

/** What the system says when a disk, a network folder or a host does not answer. A missing file or a denied one is an answer. */
const NO_CONTACT = new Set(['EIO', 'ESTALE', 'ETIMEDOUT', 'EBUSY', 'ENOTCONN', 'ECONNREFUSED', 'ECONNRESET', 'EHOSTDOWN', 'EHOSTUNREACH', 'ENETDOWN', 'ENETUNREACH', 'ENODEV', 'ENXIO']);

/** Whether `e` says the store could not be reached, and not that its answer does not serve. */
export function isUnreachable(e: unknown): boolean {
  const seen = new Set<unknown>();
  for (let at = e; at && typeof at === 'object' && !seen.has(at); at = (at as { cause?: unknown }).cause) {
    seen.add(at);
    const { unreachable, code } = at as { unreachable?: unknown; code?: unknown };
    if (unreachable === true || NO_CONTACT.has(code as string)) return true;
  }
  return false;
}

export const unreachableError = (message: string, cause?: unknown): StoreError & { unreachable: true } =>
  storeError('E_STORE_UNREACHABLE', message, { unreachable: true as const, ...(cause === undefined ? {} : { cause }) });

interface Run { status: number | string | null; out: string; error: Error | null }
const run = (cwd: string, args: string[], env: NodeJS.ProcessEnv, timeout: number) => new Promise<Run>(done => {
  execFile('git', ['-C', cwd, ...args], { encoding: 'utf8', env, timeout }, (error, out) => done({ status: error ? error.code ?? null : 0, out, error }));
});

/**
 * What changes when the remote of the base does, without reading it: for a gbrain in git mode, the commit of its branch, and
 * where the manifest says it is. undefined: this connector only knows by reading. Rejects only when there is no contact; what
 * is wrong here (no clone, no such remote) is for who reads the base to say.
 */
export async function probeStore(path: string, { timeoutMs = 15_000 }: { timeoutMs?: number } = {}): Promise<string | undefined> {
  const manifest = join(path, MANIFEST);
  if (!existsSync(manifest)) return undefined;
  const given = readJson(manifest) as { store?: Record<string, unknown> };
  if (storeKind(given, manifest) !== 'gbrain') return undefined;
  const store = validateStore(given.store) as GitStore | McpStore;
  if (store.mode === 'mcp') return undefined;
  const at = (tip: string | null) => JSON.stringify([given.store, tip]);
  const repo = resolve(path, store.repo);
  if (!existsSync(repo)) return at(null);
  const env = baseEnv();
  if (!env.GIT_SSH_COMMAND && !env.GIT_SSH && !(await run(repo, ['config', 'core.sshCommand'], env, timeoutMs)).out.trim()) env.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes'; // as gitEnvFor
  const ls = await run(repo, ['ls-remote', '--heads', store.remote, `refs/heads/${store.branch}`], env, timeoutMs);
  if (!ls.error) return at(ls.out.split(/\s/)[0] || null);
  if (ls.status === 'ENOENT' || (await run(repo, ['remote', 'get-url', store.remote], env, timeoutMs)).status !== 0) return at(null);
  throw unreachableError(`${store.remote}/${store.branch} não respondeu`, ls.error);
}
