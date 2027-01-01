// All that the running server writes. In text, as people read it in a terminal; in JSON, one line for each message, for
// whatever collects the output of a container.
import { requests } from './request-context.ts';

export type LogFormat = 'text' | 'json';
export type LogLevel = 'info' | 'warn' | 'error';
/** `error` is shown whole: what goes to the log stays in the server. In text, the other fields are left out. */
export interface LogFields { error?: unknown; [field: string]: unknown }

let format: LogFormat = 'text';
/** Of the whole process, as its output is one. */
export function setLogFormat(to: LogFormat): void { format = to; }
export const logsJson = (): boolean => format === 'json';

const PRINT = { info: 'log', warn: 'warn', error: 'error' } as const;

/** The stacks of an error and of its causes. */
function stackOf(e: unknown, depth = 0): string {
  if (!(e instanceof Error)) return String(e);
  const own = e.stack ?? `${e.name}: ${e.message}`;
  return e.cause === undefined || depth > 4 ? own : `${own}\ncausa: ${stackOf(e.cause, depth + 1)}`;
}

function write(level: LogLevel, msg: string, { error, ...fields }: LogFields = {}): void {
  if (format === 'text') {
    console[PRINT[level]](...(error === undefined ? [msg] : [msg, error]));
    return;
  }
  const request = requests.getStore()?.id;
  const code = (error as { code?: unknown } | null | undefined)?.code;
  const head = {
    at: new Date().toISOString(), level, msg: msg.replace(/^(archlens|aviso): /, '').replace(/:$/, ''), ...(request ? { request } : {}),
    ...(typeof code === 'string' ? { code } : {}), ...(error === undefined ? {} : { stack: stackOf(error) }),
  };
  let line: string;
  try { line = JSON.stringify({ ...head, ...fields }); } catch { line = JSON.stringify(head); } // a field that is not data
  process.stdout.write(`${line}\n`);
}

export const log: Record<LogLevel, (msg: string, fields?: LogFields) => void> = {
  info: (msg, fields) => write('info', msg, fields),
  warn: (msg, fields) => write('warn', msg, fields),
  error: (msg, fields) => write('error', msg, fields),
};
