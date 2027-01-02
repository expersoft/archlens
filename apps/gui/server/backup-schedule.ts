// When the server copies the bases by itself. Each copy is made by the CLI, in a process of its own: it reads the whole base,
// and who serves people does not wait for that.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { backupsIn } from '../../../scripts/lib/index.ts';
import { log } from './log.ts';
import type { BackupConfig } from './ops-config.ts';

const CLI = fileURLToPath(new URL('../../../scripts/archlens.mjs', import.meta.url));
const TURN_MS = 60_000;
const RETRY_MS = 15 * 60_000;
const HOUR_MS = 3600_000;

export interface ScheduleOptions {
  /** The bases that are open now. */
  bases: () => { id: string; /** Its folder; a base of a database has none. */ path?: string }[];
  /** Where the bases of a database are told: their copies are made from it, so that no secret is in the command line. */
  config?: { file?: string; envFile?: string | null };
  backup: BackupConfig;
  ready: Promise<void>;
  /** A copy of `base` was made at `at`; when the server starts, of the last one there is. */
  copied?: (base: string, at: Date) => void;
  /** Runs the CLI with `args`; rejects when it fails, with the code of the error if there is one. */
  run?: (args: string[], signal: AbortSignal) => Promise<void>;
}

function runCli(args: string[], signal: AbortSignal): Promise<void> {
  return new Promise((ok, fail) => {
    const child = spawn(process.execPath, [CLI, ...args], { stdio: ['ignore', 'ignore', 'pipe'], signal });
    let said = '';
    child.stderr.setEncoding('utf8').on('data', (s: string) => { said = (said + s).slice(-4000); });
    child.on('error', fail);
    child.on('close', (code, by) => {
      if (code === 0) return ok();
      const why = said.trim() || `a cópia terminou com ${by ?? `o código ${code}`}`;
      fail(Object.assign(new Error(why), { code: /\bE_\w+/.exec(why)?.[0] }));
    });
  });
}

export function scheduleBackups({ bases, config: { file, envFile } = {}, backup: { dir, everyHours, keep }, ready, copied = () => {}, run = runCli }: ScheduleOptions): { close(): Promise<void> } {
  const every = everyHours * HOUR_MS;
  const due = new Map<string, number>(); // base → when its next copy is made; Infinity: never
  const stop = new AbortController();
  let timer: NodeJS.Timeout | undefined, turn: Promise<void> | null = null;

  /** The first time a base is seen: the next copy counts from the last one there is. */
  const dueOf = (id: string): number => {
    const known = due.get(id);
    if (known !== undefined) return known;
    const last = backupsIn(dir).find(c => c.info.id === id);
    const at = last && new Date(last.info.at);
    if (at) copied(id, at);
    const next = at ? Math.min(at.getTime(), Date.now()) + every : 0; // a date in the future would hold the copies back
    due.set(id, next);
    return next;
  };
  async function copy(id: string, path: string | undefined): Promise<void> {
    try {
      if (dueOf(id) > Date.now()) return;
      const to = ['--out', dir];
      const what = path !== undefined ? [path, ...to, '--id', id] : ['--config', file!, ...(envFile ? ['--env-file', envFile] : []), ...to, '--base', id, '--if-changed'];
      await run(['backup', ...what, '--keep', String(keep), '--json'], stop.signal);
      due.set(id, Date.now() + every);
      copied(id, new Date());
    } catch (e) {
      if (stop.signal.aborted) return;
      const remote = (e as { code?: string }).code === 'E_BACKUP_REMOTE';
      due.set(id, remote ? Infinity : Date.now() + RETRY_MS);
      if (remote) log.warn(`aviso: a base "${id}" está num gbrain e não entra na cópia agendada; quem a guarda é o repositório dela`, { base: id });
      else log.error(`archlens: a cópia da base "${id}" falhou; nova tentativa em 15 minutos:`, { error: e, base: id });
    }
  }
  const around = async () => { for (const { id, path } of bases()) if (!stop.signal.aborted) await copy(id, path); };
  const next = () => { turn ??= around().finally(() => { turn = null; }); };

  void ready.then(() => {
    if (stop.signal.aborted) return;
    timer = setInterval(next, TURN_MS);
    timer.unref();
    next();
  });
  return {
    async close() {
      stop.abort();
      clearInterval(timer);
      await turn;
    },
  };
}
