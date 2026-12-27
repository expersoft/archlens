// Imported for its effect, before any module of the core or of the server of the GUI: turns Node's compile cache on in this thread.
// Who loads it: the entry of the CLI and, through CORE_WORKER_ARGV (scripts/lib/worker-argv.ts), the workers of the GUI.
// NODE_DISABLE_COMPILE_CACHE=1 turns all of it off. NODE_COMPILE_CACHE, read by Node itself, chooses the folder of its cache.
//
// TECH DEBT (docs/superpowers/specs/2026-12-26-node-24-tech-debt.md): Node 22 and 23 cache the bytecode but not the source
// without types, and would strip all of it again in every process (~90 ms). So here, on those lines only, that source is
// kept too. When the minimum is Node 24, keepStripped() goes, with what only it uses; ownFolder() stays.
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import * as nodeModule from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OURS = ['./', '../apps/gui/server/'].map(p => new URL(p, import.meta.url).href);
const END = '\n//# archlens-ts\n'; // an entry without it was cut short

const dir = process.env.NODE_DISABLE_COMPILE_CACHE ? undefined : ownFolder();
if (dir) {
  // Not Node's default folder: Node takes it from whoever made it, and in a shared /tmp that may be another user.
  nodeModule.enableCompileCache(process.env.NODE_COMPILE_CACHE || join(dir, 'node'));
  if (Number(process.versions.node.split('.')[0]) < 24) keepStripped();
}

function keepStripped() {
  nodeModule.registerHooks({
    load(url, context, nextLoad) {
      if (!OURS.some(p => url.startsWith(p)) || !url.endsWith('.ts')) return nextLoad(url, context);
      const source = readFileSync(fileURLToPath(url), 'utf8');
      const key = createHash('sha256').update(process.version).update('\0').update(source).digest('hex');
      const file = join(dir, `${key}.js`);
      return { format: 'module', source: read(file) ?? write(file, strip(source)), shortCircuit: true };
    },
  });
}

/** The folder of the cache, or undefined. What is in it runs as code: only this user may write there. */
function ownFolder() {
  const uid = process.getuid?.();
  const folder = join(tmpdir(), `archlens-ts-${uid ?? 'win'}`);
  try { mkdirSync(folder, { mode: 0o700 }); } catch { /* it exists, or there is nowhere to write: lstat tells */ }
  try {
    const s = lstatSync(folder); // not stat: a link would point the cache elsewhere
    if (s.isDirectory() && (uid === undefined || (s.uid === uid && (s.mode & 0o022) === 0))) return folder;
  } catch { /* no cache */ }
  return undefined;
}

function read(file) {
  try {
    const text = readFileSync(file, 'utf8');
    if (text.endsWith(END)) return text;
  } catch { /* not kept yet */ }
  return undefined;
}

function write(file, code) {
  const part = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}`;
  try { // renamed when whole: another process may be reading
    writeFileSync(part, code + END, { mode: 0o600, flag: 'wx' });
    renameSync(part, file);
  } catch { // the cache is only speed
    try { rmSync(part, { force: true }); } catch { /* nothing to do */ }
  }
  return code;
}

/** Same positions as the source (types become spaces). The function is experimental in these lines and warns: not our user's concern. */
function strip(source) {
  const { emitWarning } = process;
  process.emitWarning = () => {};
  try { return nodeModule.stripTypeScriptTypes(source); } finally { process.emitWarning = emitWarning; }
}
