// The record of who logged in, left, was refused and wrote: one JSON line per event, in the file of `audit.file` or on the
// output of the process. Never a token, a cookie, an email, a question nor what the base says.
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { User } from './access.ts';

export type AuditEvent = 'login' | 'login-refused' | 'logout' | 'denied' | 'write';
/** `action`: the capability asked for, or what was written; `result`: "ok", "sem-mudanca", "erro", "incerto" (it stopped half way: the base may have it) or the code of the refusal. */
export interface AuditEntry { event: AuditEvent; user?: User; base?: string; action?: string; result: string; round?: string; commit?: string }
export interface Audit { record(entry: AuditEntry): void }

/** What somebody can repeat without doing anything: the same line is written once per REPEAT_MS, so a forgotten tab does not fill the disk. */
const REPEATED: ReadonlySet<AuditEvent> = new Set(['denied', 'login-refused']);
const REPEAT_MS = 60_000;

export function createAudit({ file, now = () => new Date(), out = line => console.log(line), warn = line => console.warn(line) }:
  { file?: string; now?: () => Date; out?: (line: string) => void; warn?: (line: string) => void } = {}): Audit {
  const lately = new Map<string, number>();
  let failing = false;
  const isRepeated = (key: string, time: number): boolean => {
    for (const [k, t] of lately) if (time - t >= REPEAT_MS) lately.delete(k);
    if (lately.has(key)) return true;
    lately.set(key, time);
    return false;
  };
  return {
    record({ event, user, base, action, result, round, commit }) {
      const at = now();
      const said = { event, id: user?.id, name: user?.name, base, action, result, round, commit };
      if (REPEATED.has(event) && isRepeated(JSON.stringify(said), at.getTime())) return;
      const line = JSON.stringify({ at: at.toISOString(), ...said });
      if (!file) return out(line);
      try {
        mkdirSync(dirname(file), { recursive: true });
        appendFileSync(file, `${line}\n`, { mode: 0o600 });
        failing = false;
      } catch (e) {
        // the request goes on; one warning, not one per request
        if (!failing) warn(`aviso: não consegui escrever o registro em ${file}: ${(e as Error).message}`);
        failing = true;
      }
    },
  };
}
