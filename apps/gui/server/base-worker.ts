// The entry of the worker of one base: what it does is in base-jobs.ts.
import { parentPort, workerData } from 'node:worker_threads';
import { serveBase } from './base-jobs.ts';
import type { WorkerData } from './base-jobs.ts';

serveBase(parentPort!, workerData as WorkerData);
