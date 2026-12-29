// The repository attached to a draft: shallow clone by an async git (size and time ceilings, two at a time), scan in
// a worker thread, kept 30 min for read_file/grep, reads confined to the clone. The git token goes to git only through
// GIT_ASKPASS, from the child's environment, and only to the hosts listed in plan.gitTokenHosts.
import { Worker } from 'node:worker_threads';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, realpathSync, statSync, readFileSync } from 'node:fs';
import { readdir, lstat } from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep, isAbsolute } from 'node:path';
import { normalizeRepoUrl, CORE_WORKER_ARGV } from '../../../../scripts/lib/index.ts';
import { cleanRepoUrl } from './draft.ts';
import { assertCloneHost, httpsProxied } from './netguard.ts';
import type { Inventory } from '../../../../scripts/lib/index.ts';
import type { PlanConfig } from '../config.ts';
import type { Env } from '../envfile.ts';
import type { Lookup } from './netguard.ts';

/** A repository that checkRepo let through. */
export interface RepoTarget { url: string; ref?: string }
/** The server's git settings: where the token comes from and the limits of the clone. */
export interface GitSettings {
  env?: Env; plan?: Partial<PlanConfig>;
  /** What a clone may use of this machine: its credentials (absent: the same), or nothing at all, as anybody on the internet. */
  credentials?: 'server' | 'none';
}
export interface RepoOptions extends GitSettings { lookup?: Lookup }
// What repo-worker.ts gets and gives.
export interface ScanJob { job: 'scan'; dir: string; url: string }
export interface GrepJob { job: 'grep'; dir: string; pattern: string; glob?: string; limit: number }
export type RepoJob = ScanJob | GrepJob;
/** `commit` is null for a repository without commits. */
export interface ScannedRepo { commit: string | null; inv: Inventory }
/** `lines`: `path:n: text`; `more`: there were others past the limit. */
export interface GrepFound { lines: string[]; more: boolean }
/** An open clone, in the folder `dir`. */
export interface OpenedRepo extends ScannedRepo { dir: string; commit: string }
interface Clone { tmp: string; repo: OpenedRepo }
/** `late` and `big`: the errors of the two limits. */
interface GitRun { cwd: string; env: NodeJS.ProcessEnv; deadline: number; watch: string; maxBytes: number; late: string; big: string }

export const SECRET_FILES = ['.env', '.env.*', '*.pem', '*.key', '*.p12', '*.pfx', 'id_rsa*', 'id_ed25519*', '.npmrc', '.pypirc', '.netrc', '.git/'];
export const READ_MAX = 200 * 1024;
export const GREP_MAX = 200;
const TTL = 30 * 60 * 1000;
const GREP_TIMEOUT = 10000;
const SCAN_TIMEOUT = 120000;
const SIZE_POLL = 500;
const MAX_CLONES = 2;
const SECRET_NAMES = SECRET_FILES.filter(p => !p.endsWith('/')).map(p => new RegExp(`^${p.replace(/\./g, '\\.').replace(/\*/g, '.*')}$`, 'i'));
const SECRET_DIRS = SECRET_FILES.filter(p => p.endsWith('/')).map(p => p.slice(0, -1));

const NOT_RELEASED = 'este repositório não está liberado para esta base (plan.repositories); fora da lista, só leio repositórios públicos por https';
const repoError = (message: string) => Object.assign(new Error(message), { code: 'E_GUI_REPO' });

/** A path (relative, any separator) that is a secret file or lies inside a secret folder. */
export function isSecretPath(rel: string): boolean {
  const parts = String(rel).split(/[\\/]/).filter(Boolean);
  if (parts.some(p => SECRET_DIRS.includes(p.toLowerCase()))) return true;
  const name = parts.at(-1) ?? '';
  return SECRET_NAMES.some(re => re.test(name));
}

/**
 * scheme and host of a git url, as git sees them: `https://h/…`, `ssh://u@h/…`, `file://…` through `new URL()` (an
 * authority with `?`, `#` or `\`, or `@` in https, is refused: it would name another host than git's), and the scp-like
 * `u@h:path` explicitly; null otherwise.
 */
function partsOf(url: string): { scheme: string; host: string } | null {
  const m = /^([a-z][a-z0-9+.-]*):\/\/([^/]*)/i.exec(url);
  if (m) {
    const scheme = m[1].toLowerCase();
    // node reads `\` as a separator, git and curl as a literal: the two would name different hosts
    if (/[?#\\]/.test(m[2]) || (scheme === 'https' && m[2].includes('@'))) return null;
    let u: URL;
    try { u = new URL(url); } catch { return null; }
    return { scheme, host: u.hostname.toLowerCase() };
  }
  if (url.includes('\\')) return null;
  const scp = /^[^@/:?#]+@([^:/?#@]+):/.exec(url);
  return scp ? { scheme: 'ssh', host: scp[1].toLowerCase() } : null;
}

/**
 * `{ url, ref }` safe to hand to git: https or ssh (file:// only with `allowFileUrls`), no credentials, no host or url
 * starting with a dash, a plain ref.
 */
export function checkRepo({ url, ref }: { url?: unknown; ref?: unknown } = {}, { allowFileUrls = false }: { allowFileUrls?: boolean } = {}): RepoTarget {
  if (typeof url !== 'string' || !url.trim()) throw repoError('informe a URL do repositório');
  let clean: string;
  try { clean = cleanRepoUrl(url); } catch (e) { throw repoError((e as Error).message); }
  const p = partsOf(clean);
  if (p?.scheme === 'file' && !allowFileUrls) throw repoError('URLs file:// estão desligadas neste servidor; use uma URL https:// ou ssh');
  if (!p || !['https', 'ssh', 'file'].includes(p.scheme) || clean.startsWith('-') || /[\s\0]/.test(clean)
    || (p.scheme !== 'file' && (!p.host || p.host.startsWith('-')))) {
    throw repoError('informe uma URL git https:// ou ssh (ssh://… ou git@host:caminho)');
  }
  if (ref !== undefined && !(typeof ref === 'string' && ref.length <= 200 && /^\w[\w./-]*$/.test(ref) && !ref.includes('..'))) {
    throw repoError('ref inválida: use um branch, uma tag ou um commit');
  }
  return { url: clean, ...(ref === undefined ? {} : { ref } as { ref: string }) };
}

/** Text without userinfo in urls nor the token itself. */
export const scrub = (text: unknown, token?: string | null): string => {
  const s = String(text).replace(/([a-z][a-z0-9+.-]*:\/\/)[^@/\s]+@/gi, '$1');
  return token ? s.split(token).join('***') : s;
};

/** Text without the credentials of its urls (cleanRepoUrl's rule: a bare ssh user, as in ssh://git@h, is no secret). */
export const scrubCredentials = (text: unknown): string => String(text).replace(/([a-z][a-z0-9+.-]*:\/\/)([^@/\s]+)@/gi,
  (all, scheme: string, user: string) => (scheme.toLowerCase() === 'ssh://' && !user.includes(':') ? all : scheme));

/** Text without the server's temp folders: a path inside a clone becomes relative to it, the clone itself "o clone". */
export const hidePaths = (text: unknown): string => String(text)
  .replace(/[^\s'"`(]*archlens-plan-[A-Za-z0-9_-]+[\\/]clone[\\/]/g, '')
  .replace(/[^\s'"`(]*archlens-plan-[A-Za-z0-9_-]+(?:[\\/]clone)?/g, 'o clone');

/** The token for `url`: only https and a host on plan.gitTokenHosts (exact, any case). */
function tokenFor(url: string, { env = {}, plan = {} }: GitSettings): { token: string; host: string } | null {
  const token = plan.gitTokenEnv && typeof env[plan.gitTokenEnv] === 'string' ? env[plan.gitTokenEnv] : '';
  const p = partsOf(url);
  if (!token || p?.scheme !== 'https' || !(plan.gitTokenHosts ?? []).includes(p.host)) return null;
  return { token, host: p.host };
}

// The variables git, ssh and the proxies need; nothing else (the LLM key never reaches git, ssh or the askpass).
const KEEP = new Set(['PATH', 'HOME', 'USER', 'LOGNAME', 'TMPDIR', 'TEMP', 'TMP', 'TZ', 'LANG', 'LANGUAGE', 'SystemRoot', 'windir',
  'ComSpec', 'PATHEXT', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'ProgramData', 'XDG_CONFIG_HOME',
  'SSH_AUTH_SOCK', 'SSH_AGENT_PID', 'GIT_SSH', 'GIT_SSH_COMMAND', 'GIT_SSH_VARIANT', 'GIT_SSL_CAINFO', 'GIT_SSL_CAPATH',
  'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM', 'GIT_EXEC_PATH', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'CURL_CA_BUNDLE',
  'http_proxy', 'https_proxy', 'HTTP_PROXY', 'HTTPS_PROXY', 'no_proxy', 'NO_PROXY', 'all_proxy', 'ALL_PROXY',
  'NODE_COMPILE_CACHE', 'NODE_DISABLE_COMPILE_CACHE']); // the last two: the caches of the core, in its worker
const machineEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => KEEP.has(k) || k.startsWith('LC_')));

// Answers only prompts for the token's host, from the child's environment: the token is never written to disk.
const ASKPASS = `#!/bin/sh
case "$1" in
  *"//$ARCHLENS_GIT_HOST'"*|*"@$ARCHLENS_GIT_HOST'"*) ;;
  *) exit 0 ;;
esac
case "$1" in
  [Uu]sername*) printf '%s\\n' "$ARCHLENS_GIT_USER" ;;
  [Pp]assword*) printf '%s\\n' "$ARCHLENS_GIT_TOKEN" ;;
esac
`;

// What of the machine would carry a credential, or lead git to one: its keys, its config, its home (.netrc).
const PERSONAL = new Set(['HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'XDG_CONFIG_HOME', 'GIT_CONFIG_GLOBAL']);
/** The environment of a clone that only reads what is public: https, an empty home in `tmp`, no config and no key. */
function anonymousEnv(tmp: string): NodeJS.ProcessEnv {
  const home = join(tmp, 'home');
  mkdirSync(home, { recursive: true });
  const kept = Object.entries(machineEnv()).filter(([k]) => !PERSONAL.has(k) && !/^(SSH_|GIT_SSH)/.test(k));
  return {
    ...Object.fromEntries(kept), HOME: home, USERPROFILE: home, GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: 'https',
    GIT_CONFIG_COUNT: '3', GIT_CONFIG_KEY_0: 'http.followRedirects', GIT_CONFIG_VALUE_0: 'false', GIT_CONFIG_KEY_1: 'credential.helper', GIT_CONFIG_VALUE_1: '',
    GIT_CONFIG_KEY_2: 'http.emptyAuth', GIT_CONFIG_VALUE_2: 'false', // no Kerberos or NTLM ticket of the account that runs the server
  };
}

/**
 * The environment of a GUI clone: the machine's git/ssh/proxy variables only, never a prompt, no redirects, only the
 * https and ssh protocols (+ file with `allowFileUrls`). With a token for the url's host, GIT_ASKPASS points to a
 * script in `tmp` (0700) that answers the user (`plan.gitUser`) and the token for that host only, and the machine's
 * credential helpers are set aside. ssh and file urls use the machine's git.
 */
export function gitEnv(url: string, { env = {}, plan = {}, credentials }: GitSettings = {}, tmp: string): NodeJS.ProcessEnv {
  if (credentials === 'none') return anonymousEnv(tmp);
  const config: [string, string][] = [['http.followRedirects', 'false']];
  const out: NodeJS.ProcessEnv = { ...machineEnv(), GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: plan.allowFileUrls ? 'https:ssh:file' : 'https:ssh' };
  const auth = tokenFor(url, { env, plan });
  if (auth) {
    const script = join(tmp, 'askpass.sh');
    writeFileSync(script, ASKPASS, { mode: 0o700 });
    config.push(['credential.helper', '']);
    Object.assign(out, { GIT_ASKPASS: script, ARCHLENS_GIT_HOST: auth.host, ARCHLENS_GIT_USER: plan.gitUser ?? 'x-access-token', ARCHLENS_GIT_TOKEN: auth.token });
  }
  out.GIT_CONFIG_COUNT = String(config.length);
  config.forEach(([k, v], i) => { out[`GIT_CONFIG_KEY_${i}`] = k; out[`GIT_CONFIG_VALUE_${i}`] = v; });
  return out;
}

async function sizeOf(dir: string): Promise<number> {
  let total = 0;
  let list: Dirent[];
  try { list = await readdir(dir, { withFileTypes: true }); } catch { return 0; }
  for (const e of list) {
    const p = join(dir, e.name);
    if (e.isDirectory()) total += await sizeOf(p);
    else { try { total += (await lstat(p)).size; } catch { /* gone meanwhile */ } }
  }
  return total;
}

// At most MAX_CLONES clones at a time, server-wide; the others wait their turn.
let running = 0;
const waiting: (() => void)[] = [];
const acquire = () => new Promise<void>(go => { if (running < MAX_CLONES) { running++; go(); } else waiting.push(go); });
const release = () => { const next = waiting.shift(); if (next) next(); else running--; };

/**
 * One git command, async. Past the deadline or with `watch` above `maxBytes`, the whole process group is killed and the
 * promise rejects only once git has exited. Resolves { code, stderr } otherwise.
 */
function git(args: string[], { cwd, env, deadline, watch, maxBytes, late, big }: GitRun): Promise<{ code: number | null; stderr: string }> {
  return new Promise((done, fail) => {
    const group = process.platform !== 'win32';
    const child = spawn('git', ['-c', 'safe.directory=*', ...args], { cwd, env, stdio: ['ignore', 'ignore', 'pipe'], detached: group });
    let stderr = '';
    let why: string | null = null;
    let closed = false;
    child.stderr.on('data', d => { stderr = (stderr + d).slice(-4000); });
    const kill = (reason: string) => {
      if (why || closed) return; // after close the pid may belong to another process
      why = reason;
      try { if (group) process.kill(-child.pid!, 'SIGKILL'); else child.kill('SIGKILL'); } catch { /* already gone */ }
    };
    const timer = setTimeout(() => kill(late), Math.max(0, deadline - Date.now()));
    let polling = false;
    const poll = setInterval(() => {
      if (polling) return;
      polling = true;
      void sizeOf(watch).then(n => { if (n > maxBytes) kill(big); }).finally(() => { polling = false; });
    }, SIZE_POLL);
    const stop = () => { clearTimeout(timer); clearInterval(poll); };
    child.once('error', e => { stop(); fail(repoError(`git indisponível: ${e.message}`)); });
    child.once('close', code => { closed = true; stop(); if (why) fail(repoError(why)); else done({ code, stderr }); });
  });
}

const lastLine = (s: string) => s.trim().split('\n').at(-1) ?? '';

/** One job of repo-worker.ts; past `ms` the worker is stopped and `late` is the error. */
function inWorker<T extends ScannedRepo | GrepFound>(data: RepoJob, ms: number, late: string): Promise<T> {
  return new Promise((done, fail) => {
    const w = new Worker(new URL('./repo-worker.ts', import.meta.url), { workerData: data, env: machineEnv(), execArgv: CORE_WORKER_ARGV });
    let settled = false;
    const end = <V>(fn: (v: V) => void, v: V) => { if (!settled) { settled = true; clearTimeout(timer); fn(v); } };
    const timer = setTimeout(() => { end(fail, repoError(late)); void w.terminate(); }, ms);
    w.once('message', (m: { result: T; error?: undefined } | { error: { message: string } }) => (m.error ? end(fail, repoError(hidePaths(m.error.message))) : end(done, m.result)));
    w.once('error', (e: Error) => end(fail, repoError(hidePaths(e.message))));
    w.once('exit', code => end(fail, repoError(`a leitura do repositório parou (código ${code})`)));
  });
}

const entries = new Map<string, Clone & { timer: NodeJS.Timeout }>(); // url@commit → { tmp, timer, repo: { dir, commit, inv } }
const latest = new Map<string, string>(); // url#ref → url@commit
const pending = new Map<string, Promise<OpenedRepo>>(); // url#ref → Promise
let hooked = false;

function forget(key: string): void {
  const e = entries.get(key);
  if (!e) return;
  clearTimeout(e.timer);
  rmSync(e.tmp, { recursive: true, force: true });
  entries.delete(key);
  for (const [id, k] of latest) if (k === key) latest.delete(id);
}

/** Removes every clone kept (server close, process exit). */
export function closeRepos(): void {
  for (const key of [...entries.keys()]) forget(key);
}

/** git clone --depth 1 of `url` into `tmp`/clone (a full sha: fetched on its own and checked out); returns the folder. */
async function cloneInto(url: string, ref: string | undefined, tmp: string, opts: RepoOptions): Promise<string> {
  const { plan = {} } = opts;
  const timeoutMs = plan.cloneTimeoutMs ?? 120000;
  const maxMb = plan.cloneMaxMb ?? 200;
  const dir = join(tmp, 'clone');
  const deadline = Date.now() + timeoutMs;
  const run = (args: string[], cwd: string) => git(args, {
    cwd, env: gitEnv(url, opts, tmp), deadline, watch: dir, maxBytes: maxMb * 1024 * 1024,
    late: `o clone passou de ${Math.round(timeoutMs / 1000)} s`, big: `o repositório passou de ${maxMb} MB`,
  });
  const sha = ref && /^[0-9a-f]{40}$/i.test(ref);
  const r = await run(['clone', '-q', '--depth', '1', ...(ref && !sha ? ['--branch', ref] : []), '--', url, dir], tmp);
  if (r.code !== 0) throw repoError(`não foi possível clonar ${normalizeRepoUrl(url)}: ${hidePaths(lastLine(r.stderr))}${opts.credentials === 'none' ? ` (${NOT_RELEASED})` : ''}`);
  if (sha) {
    const f = await run(['fetch', '-q', '--depth', '1', 'origin', ref], dir);
    const c = f.code === 0 ? await run(['checkout', '-q', 'FETCH_HEAD'], dir) : f;
    if (c.code !== 0) throw repoError(`não foi possível obter o commit ${ref.slice(0, 7)} de ${normalizeRepoUrl(url)}: ${hidePaths(lastLine(c.stderr))}`);
  }
  if (await sizeOf(dir) > maxMb * 1024 * 1024) throw repoError(`o repositório passou de ${maxMb} MB`);
  return dir;
}

async function cloneAndScan(url: string, ref: string | undefined, opts: RepoOptions): Promise<Clone> {
  const token = opts.credentials === 'none' ? null : tokenFor(url, opts)?.token;
  const tmp = mkdtempSync(join(tmpdir(), 'archlens-plan-'));
  await acquire();
  try {
    const dir = await cloneInto(url, ref, tmp, opts);
    rmSync(join(tmp, 'askpass.sh'), { force: true });
    const repo = await inWorker<ScannedRepo>({ job: 'scan', dir, url }, SCAN_TIMEOUT, `a leitura do repositório passou de ${SCAN_TIMEOUT / 1000} s`);
    if (!repo.commit) throw repoError('o repositório não tem commits: não há o que ler'); // the draft is tied to a commit
    return { tmp, repo: { ...repo, commit: repo.commit, dir } };
  } catch (e) {
    rmSync(tmp, { recursive: true, force: true });
    throw repoError(scrub(hidePaths((e as Error).message), token));
  } finally { release(); }
}

/**
 * The clone of `{ url, ref }`: `{ dir, commit, inv }` (inv: the scan inventory, without the clone's path). Kept for
 * 30 min under url@commit, apart for each `credentials`; a second call within that time reuses it. `opts`: `{ env, plan }` of the server (and
 * `lookup`, the DNS resolver, for the tests).
 */
export async function openRepo(target: { url?: unknown; ref?: unknown }, opts: RepoOptions = {}): Promise<OpenedRepo> {
  const { url, ref } = checkRepo(target, { allowFileUrls: !!opts.plan?.allowFileUrls });
  const { scheme, host } = partsOf(url)!; // checkRepo refuses a url without them
  const open = opts.credentials === 'none';
  if (open && scheme !== 'https') throw repoError(NOT_RELEASED);
  // Two clones of one repository when one was made with the server's credentials: who may not use them never gets that one.
  const kept = `${open ? 'public ' : ''}${normalizeRepoUrl(url)}`;
  const id = `${kept}#${ref ?? ''}`;
  const hit = entries.get(latest.get(id)!);
  if (hit) return hit.repo;
  if (pending.has(id)) return pending.get(id)!;
  // Every clone of the GUI passes here: no clone to the server's own network (see netguard.ts).
  if (scheme !== 'file') {
    await assertCloneHost(host, { gitHosts: opts.plan?.gitHosts, trusted: open ? undefined : opts.plan?.gitTokenHosts, proxied: scheme === 'https' && httpsProxied(machineEnv()), lookup: opts.lookup });
  }
  const p = cloneAndScan(url, ref, opts).then(({ tmp, repo }) => {
    const key = `${kept}@${repo.commit}`;
    if (entries.has(key)) rmSync(tmp, { recursive: true, force: true });
    else {
      const timer = setTimeout(() => forget(key), TTL);
      timer.unref();
      entries.set(key, { tmp, timer, repo });
      if (!hooked) { hooked = true; process.once('exit', closeRepos); }
    }
    latest.set(id, key);
    return entries.get(key)!.repo;
  }).finally(() => pending.delete(id));
  pending.set(id, p);
  return p;
}

/** The text of `path` inside the clone `dir`: relative, no `..`, no secret file, no link out of it, up to READ_MAX. */
export function readRepoFile(dir: string, path: unknown): string {
  if (typeof path !== 'string' || !path.trim()) throw repoError('informe "path"');
  const out = repoError('caminho fora do repositório');
  if (isAbsolute(path) || /^[a-z]:/i.test(path) || path.split(/[\\/]/).includes('..')) throw out;
  const secret = repoError('arquivo de segredo: não é lido');
  if (isSecretPath(path)) throw secret;
  const top = realpathSync(dir);
  let real: string;
  try { real = realpathSync(join(top, path)); } catch { throw repoError(`arquivo não encontrado: ${path}`); }
  if (!real.startsWith(top + sep)) throw out;
  if (isSecretPath(relative(top, real))) throw secret;
  const st = statSync(real);
  if (!st.isFile()) throw repoError(`não é um arquivo: ${path}`);
  if (st.size > READ_MAX) throw repoError(`arquivo grande demais (${Math.ceil(st.size / 1024)} KB; máximo ${READ_MAX / 1024} KB)`);
  const buf = readFileSync(real);
  if (buf.includes(0)) throw repoError(`arquivo binário: ${path}`);
  return buf.toString('utf8');
}

/** Lines `path:n: text` matching `pattern` (a regex) in the clone, up to GREP_MAX; run in a worker with a time ceiling. */
export async function grepRepo(dir: string, { pattern, glob }: { pattern?: unknown; glob?: unknown }): Promise<GrepFound> {
  if (typeof pattern !== 'string' || !pattern || pattern.length > 500) throw repoError('informe "pattern" (até 500 caracteres)');
  if (glob !== undefined && (typeof glob !== 'string' || glob.length > 200)) throw repoError('"glob" deve ser texto');
  try { new RegExp(pattern); } catch (e) { throw repoError(`pattern inválido: ${(e as Error).message}`); }
  return inWorker({ job: 'grep', dir, pattern, glob, limit: GREP_MAX }, GREP_TIMEOUT, `a busca passou de ${GREP_TIMEOUT / 1000} s`);
}
