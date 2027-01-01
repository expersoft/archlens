// An answer that takes long, as NDJSON: one event for each line. Whoever reads it skips the empty ones.
import { SAFE_HEADERS } from './headers.ts';
import type { ServerResponse } from 'node:http';

/** How often an answer that takes minutes sends something, so that nobody on the way takes the connection for dead. */
export const KEEP_ALIVE_MS = 15_000;

export interface Lines { write(ev: object): void; end(): void }

/** Sends the headers; `write` is silent once the browser left. An empty line goes after `idleMs` without a line. */
export function openLines(res: ServerResponse, idleMs = KEEP_ALIVE_MS): Lines {
  res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', ...SAFE_HEADERS });
  let beat: NodeJS.Timeout | undefined;
  const say = (line: string) => {
    clearInterval(beat);
    if (res.destroyed || res.writableEnded) return;
    if (line) res.write(line);
    beat = setInterval(() => res.write('\n'), idleMs);
  };
  res.on('close', () => clearInterval(beat));
  say('');
  return {
    write(ev) { say(JSON.stringify(ev) + '\n'); },
    end() { clearInterval(beat); res.end(); },
  };
}
