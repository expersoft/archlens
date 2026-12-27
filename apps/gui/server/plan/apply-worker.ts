// Applies a confirmed plan off the GUI's main thread: the connectors do their work in one go (git included, with spawnSync), so
// on the main thread its steps would arrive together, already done, and every request would wait meanwhile. Without a plan,
// only regenerates the document of the base, which in a large one takes as long.
// workerData: ApplyJob. Posts ApplyMessage: { step } at each step of a plan, then { result } or { error }.
import { parentPort, workerData } from 'node:worker_threads';
import { openStore, resolveBase, applyAndDocument, refreshDocument } from '../../../../scripts/lib/index.ts';
import type { ApplyStep, CodedError, Documented, OpenedStore, Plan } from '../../../../scripts/lib/index.ts';

export interface ApplyJob { path: string; plan?: Plan }
type WithPlainError<T> = T extends unknown ? Omit<T, 'docError'> & { docError?: { code?: string; message: string } } : never;
/** The round written, as plain data. */
export type WrittenRound = WithPlainError<Documented>;
/** What a job without a plan gives: the path of the document. */
export interface RefreshedDocument { doc: string }
export type ApplyMessage = { step: ApplyStep; result?: undefined; error?: undefined } | { step?: undefined; result: WrittenRound | RefreshedDocument; error?: undefined }
  | { step?: undefined; result?: undefined; error: { message: string; code?: string } };

/** The plan written, its `docError` as plain data. */
async function written(store: OpenedStore, plan: Plan): Promise<WrittenRound> {
  const { docError, ...rest } = await applyAndDocument(store, plan, { onStep: step => parentPort!.postMessage({ step } satisfies ApplyMessage) });
  return { ...rest, ...(docError ? { docError: { code: (docError as CodedError).code, message: (docError as CodedError).message } } : {}) } as WrittenRound;
}

try {
  const { path, plan } = workerData as ApplyJob;
  const store = openStore(resolveBase(path));
  parentPort!.postMessage({ result: plan ? await written(store, plan) : { doc: await refreshDocument(store) } } satisfies ApplyMessage);
} catch (e) {
  parentPort!.postMessage({ error: { message: (e as CodedError).message, code: (e as CodedError).code } } satisfies ApplyMessage);
}
