// Docker for the tests of this folder: containers and volumes that go away at the end of each test.
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const IMAGE = process.env.ARCHLENS_IMAGE;
/** How the image is meant to run. */
export const LOCKED = ['--read-only', '--tmpfs', '/tmp', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges'];

export function docker(...args) {
  const r = spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim(), all: `${r.stdout}${r.stderr}` };
}
export function must(...args) {
  const r = docker(...args);
  if (r.code !== 0) throw new Error(`docker ${args.join(' ')}\n${r.all}`);
  return r.out;
}
export const wait = ms => new Promise(ok => setTimeout(ok, ms));
/** What `fn` gives once it is truthy; the last thing it said, when it never is. */
export async function until(fn, what, ms = 60_000) {
  let last;
  for (const end = Date.now() + ms; Date.now() < end; await wait(100)) {
    try { const v = await fn(); if (v) return v; last = v; } catch (e) { last = e; }
  }
  throw new Error(`não aconteceu: ${what} (${last?.message ?? last})`);
}

/** What a test makes in Docker, all with one name, taken away by `t`. */
export function scene(t) {
  const name = `archlens-teste-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  const made = { containers: [], volumes: [], networks: [] };
  t.after(() => {
    if (t.passed === false) for (const c of made.containers) console.log(`--- ${c}\n${docker('logs', c).all.slice(-4000)}`);
    for (const c of made.containers) docker('rm', '-f', c);
    for (const v of made.volumes) docker('volume', 'rm', '-f', v);
    for (const n of made.networks) docker('network', 'rm', n);
  });
  /** A folder the user of the image can read, with `files` (text, or an object as JSON). */
  const folder = files => {
    const dir = mkdtempSync(join(tmpdir(), 'archlens-imagem-'));
    chmodSync(dir, 0o755);
    for (const [f, v] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, f)), { recursive: true });
      writeFileSync(join(dir, f), typeof v === 'string' ? v : JSON.stringify(v));
    }
    return dir;
  };
  return {
    folder,
    volume(what) { const v = `${name}-${what}`; must('volume', 'create', v); made.volumes.push(v); return v; },
    network() { must('network', 'create', name); made.networks.push(name); return name; },
    /** A container in the background; `args` before the image, `command` after. */
    container(what, args, command = [], image = IMAGE) {
      const id = `${name}-${what}`;
      made.containers.push(id);
      must('run', '-d', '--name', id, ...args, image, ...command);
      return id;
    },
    /** The server with `config`; the addresses of its two ports. */
    async server({ config, data, args = [], what = 'archlens' }) {
      const id = this.container(what, [...LOCKED, '-v', `${folder({ 'archlens-gui.json': config })}:/config:ro`, '-v', `${data}:/data`, '-p', '127.0.0.1::5180', '-p', '127.0.0.1::9464', ...args]);
      const at = port => `http://${must('port', id, String(port)).split('\n')[0]}`;
      const srv = { id, url: at(5180), internal: at(9464), health: () => must('inspect', '-f', '{{.State.Health.Status}}', id), status: async path => (await fetch(srv.internal + path)).status };
      await until(async () => await srv.status('/healthz') === 200, '/healthz 200');
      return srv;
    },
  };
}
/** Runs the image once over `data`, as an administrator would. */
export const once = (data, ...command) => docker('run', '--rm', ...LOCKED, '-v', `${data}:/data`, IMAGE, ...command);
/** docker, without holding this process. */
export const background = (...args) => new Promise(ok => spawn('docker', args, { stdio: 'ignore' }).on('exit', ok));
