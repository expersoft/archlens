// A file that only grows, one line at a time, for what the server records. Failing to write never stops the request.
import { appendFileSync, closeSync, fstatSync, mkdirSync, openSync, readSync, statSync } from 'node:fs';
import { dirname } from 'node:path';

/** The last line has no end: whoever wrote it stopped half way. */
function endsMidLine(file: string): boolean {
  let fd: number;
  try { if (!statSync(file).isFile()) return false; } catch { return false; } // opening a pipe to read would wait for who writes
  try { fd = openSync(file, 'r'); } catch { return false; } // no file yet, or one that the write will complain about
  try {
    const { size } = fstatSync(fd);
    const last = Buffer.alloc(1);
    return size > 0 && readSync(fd, last, 0, 1, size - 1) === 1 && last[0] !== 0x0a;
  } catch { return false; } finally { closeSync(fd); }
}

/** Writes a line to `file`, readable only by who runs the server. `what` it is, for the warning: one per run of failures, not one per line. */
export function lineFile(file: string, what: string, warn: (line: string) => void): (line: string) => void {
  let unsure = true, failing = false;
  return line => {
    try {
      mkdirSync(dirname(file), { recursive: true });
      appendFileSync(file, `${unsure && endsMidLine(file) ? '\n' : ''}${line}\n`, { mode: 0o600 });
      unsure = failing = false;
    } catch (e) {
      if (!failing) warn(`aviso: não consegui escrever ${what} em ${file}: ${(e as Error).message}`);
      unsure = failing = true;
    }
  };
}
