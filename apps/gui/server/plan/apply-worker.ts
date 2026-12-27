// Applies a confirmed plan off the GUI's main thread: applyAndDocument is synchronous (git included, with spawnSync), so
// on the main thread its steps would arrive together, already done, and every request would wait meanwhile.
// workerData: ApplyJob. Posts ApplyMessage: { step } at each step, then { result } or { error }.
import { parentPort, workerData } from 'node:worker_threads';
import { openStore, resolveBase, applyAndDocument } from '../../../../scripts/lib/index.ts';
import type { ApplyStep, CodedError, Documented, Plan } from '../../../../scripts/lib/index.ts';

export interface ApplyJob { path: string; plan: Plan }
type WithPlainError<T> = T extends unknown ? Omit<T, 'docError'> & { docError?: { code?: string; message: string } } : never;
/** The round written, as plain data. */
export type WrittenRound = WithPlainError<Documented>;
export type ApplyMessage = { step: ApplyStep; result?: undefined; error?: undefined } | { step?: undefined; result: WrittenRound; error?: undefined }
  | { step?: undefined; result?: undefined; error: { message: string; code?: string } };


try {
  const store = openStore(resolveBase((workerData as ApplyJob).path));
  const res = applyAndDocument(store, (workerData as ApplyJob).plan, { onStep: step => parentPort!.postMessage({ step } satisfies ApplyMessage) });
  const { docError, ...rest } = res;
  parentPort!.postMessage({ result: { ...rest, ...(docError ? { docError: { code: (docError as CodedError).code, message: (docError as CodedError).message } } : {}) } as WrittenRound } satisfies ApplyMessage);
} catch (e) {
  parentPort!.postMessage({ error: { message: (e as CodedError).message, code: (e as CodedError).code } } satisfies ApplyMessage);
}
