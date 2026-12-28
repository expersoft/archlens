// Orders to test-worker.mjs, by file: a function does not cross threads. `top` is the folder that contains the base; both files
// stay out of the base, so as not to change what the registry sees of it.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const TEST_WORKER = new URL('./test-worker.mjs', import.meta.url);

/**
 * { delayMs, only, dieIn, exitIdleMs, failIn, writeFirst, blockDocument, breakAfter }: how long each connector method blocks the thread (`only` these: 'read', 'readIfChanged',
 * 'readDoc', 'apply'); the method in which the worker ends with code 3 (an apply writes first); how long after a call it ends by itself;
 * the method that fails; a delta somebody else applies right before the next apply; whether a folder takes the place of the document after an apply;
 * the method after which model.json cannot be read any more.
 */
export const control = (top, orders) => writeFileSync(join(top, 'controle.json'), JSON.stringify(orders));

/** What reached the connector, in order: { method, start, end } (no `end`: it did not finish). */
export function spans(top) {
  const log = join(top, 'chamadas.log');
  const out = [];
  for (const line of existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []) {
    const [what, method, at] = line.split(' ');
    if (what === 'start') out.push({ method, start: +at });
    else out.findLast(s => s.method === method).end = +at;
  }
  return out;
}
export const calls = top => spans(top).map(s => s.method);
