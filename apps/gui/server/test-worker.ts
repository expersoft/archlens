// The worker of a base with a connector that is slow, counted or that dies, as test-control.ts orders.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { applyAndDocument, openStore, planOn } from '../../../scripts/lib/index.ts';
import { serveBase } from './base-jobs.ts';
import type { OpenedStore } from '../../../scripts/lib/index.ts';
import type { WorkerData } from './base-jobs.ts';
import type { Orders } from './test-control.ts';

const data = workerData as WorkerData;
const { path } = data.place as { path: string };
const top = dirname(path);
const orders = (): Orders => { const p = join(top, 'controle.json'); return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : {}; };
const log = (what: string, method: string) => appendFileSync(join(top, 'chamadas.log'), `${what} ${method} ${Date.now()}\n`);
const COUNTED = new Set(['read', 'readIfChanged', 'readDoc', 'version', 'history', 'apply']);

const counted = (store: OpenedStore) => new Proxy(store, { get(target, method) {
  const value = Reflect.get(target, method);
  if (typeof method !== 'string' || !COUNTED.has(method)) return value;
  return async (...args: unknown[]) => {
    const { delayMs, only, dieIn, exitIdleMs, failIn, errno = 'EACCES', writeFirst, blockDocument, breakAfter } = orders();
    log('start', method);
    if (delayMs && (!only || only.includes(method))) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delayMs); // blocks, as the synchronous git does
    if (failIn === method) throw Object.assign(new Error(`${errno}: ${path}/x`), { code: errno });
    if (dieIn === method && method !== 'apply') process.exit(3);
    if (method === 'apply' && writeFirst) {
      writeFileSync(join(top, 'controle.json'), '{}');
      const other = openStore(target.locator);
      await applyAndDocument(other, planOn(other, await other.read(), writeFirst).plan);
    }
    try {
      const out = await value.apply(target, args);
      if (method === 'apply' && blockDocument) { rmSync(target.locator.docPath!); mkdirSync(target.locator.docPath!); }
      if (breakAfter === method) writeFileSync(join(target.locator.path, 'model.json'), '{');
      return out;
    } finally {
      log('end', method);
      if (dieIn === method) process.exit(3);
      if (exitIdleMs) setTimeout(() => process.exit(3), exitIdleMs);
    }
  };
} });

serveBase(parentPort!, data, { open: locator => counted(openStore(locator)) });
