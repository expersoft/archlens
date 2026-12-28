// The worker of a base with a connector that is slow, counted or that dies, as test-control.mjs orders.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { applyAndDocument, openStore, planOn } from '../../../scripts/lib/index.ts';
import { serveBase } from './base-jobs.ts';

const top = dirname(workerData.path);
const orders = () => { const p = join(top, 'controle.json'); return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : {}; };
const log = (what, method) => appendFileSync(join(top, 'chamadas.log'), `${what} ${method} ${Date.now()}\n`);
const COUNTED = new Set(['read', 'readIfChanged', 'readDoc', 'version', 'history', 'apply']);

const counted = store => new Proxy(store, { get(target, method) {
  const value = Reflect.get(target, method);
  if (!COUNTED.has(method)) return value;
  return async (...args) => {
    const { delayMs, only, dieIn, exitIdleMs, failIn, writeFirst, blockDocument, breakAfter } = orders();
    log('start', method);
    if (delayMs && (!only || only.includes(method))) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delayMs); // blocks, as the synchronous git does
    if (failIn === method) throw new Error(`EACCES: ${workerData.path}/x`);
    if (dieIn === method && method !== 'apply') process.exit(3);
    if (method === 'apply' && writeFirst) {
      writeFileSync(join(top, 'controle.json'), '{}');
      const other = openStore(target.locator);
      await applyAndDocument(other, planOn(other, await other.read(), writeFirst).plan);
    }
    try {
      const out = await value.apply(target, args);
      if (method === 'apply' && blockDocument) { rmSync(target.locator.docPath); mkdirSync(target.locator.docPath); }
      if (breakAfter === method) writeFileSync(join(target.locator.path, 'model.json'), '{');
      return out;
    } finally {
      log('end', method);
      if (dieIn === method) process.exit(3);
      if (exitIdleMs) setTimeout(() => process.exit(3), exitIdleMs);
    }
  };
} });

serveBase(parentPort, workerData, { open: locator => counted(openStore(locator)) });
