// The worker of a base with a connector that is slow, counted or that dies, as test-control.mjs orders.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { openStore } from '../../../scripts/lib/index.ts';
import { serveBase } from './base-jobs.ts';

const top = dirname(workerData.path);
const orders = () => { const p = join(top, 'controle.json'); return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : {}; };
const log = (what, method) => appendFileSync(join(top, 'chamadas.log'), `${what} ${method} ${Date.now()}\n`);
const COUNTED = new Set(['read', 'readIfChanged', 'readDoc', 'version', 'history', 'apply']);

const counted = store => new Proxy(store, { get(target, method) {
  const value = Reflect.get(target, method);
  if (!COUNTED.has(method)) return value;
  return async (...args) => {
    const { delayMs, only, dieIn, exitIdleMs } = orders();
    log('start', method);
    if (delayMs && (!only || only.includes(method))) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delayMs); // blocks, as the synchronous git does
    if (dieIn === method && method !== 'apply') process.exit(3);
    try { return await value.apply(target, args); } finally {
      log('end', method);
      if (dieIn === method) process.exit(3);
      if (exitIdleMs) setTimeout(() => process.exit(3), exitIdleMs);
    }
  };
} });

serveBase(parentPort, workerData, { open: locator => counted(openStore(locator)) });
