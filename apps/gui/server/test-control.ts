// Orders to test-worker.ts, by file: a function does not cross threads. `top` is the folder that contains the base; both files
// stay out of the base, so as not to change what the registry sees of it.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Delta } from '../../../scripts/lib/index.ts';

export const TEST_WORKER = new URL('./test-worker.ts', import.meta.url);

export interface Orders {
  /** How long each connector method blocks the thread (`only` these). */
  delayMs?: number; only?: string[];
  /** The method in which the worker ends with code 3 (an apply writes first), and how long after a call it ends by itself. */
  dieIn?: string; exitIdleMs?: number;
  /** The method that fails, and the code of its error (EACCES). */
  failIn?: string; errno?: string;
  /** A delta somebody else applies right before the next apply. */
  writeFirst?: Delta;
  /** Whether a folder takes the place of the document after an apply. */
  blockDocument?: boolean;
  /** The method after which model.json cannot be read any more. */
  breakAfter?: string;
}
export const control = (top: string, orders: Orders): void => writeFileSync(join(top, 'controle.json'), JSON.stringify(orders));

interface Span { method: string; start: number; end?: number }
/** What reached the connector, in order (no `end`: it did not finish). */
export function spans(top: string): Span[] {
  const log = join(top, 'chamadas.log');
  const out: Span[] = [];
  for (const line of existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []) {
    const [what, method, at] = line.split(' ');
    if (what === 'start') out.push({ method, start: +at });
    else out.findLast(s => s.method === method)!.end = +at;
  }
  return out;
}
export const calls = (top: string): string[] => spans(top).map(s => s.method);
