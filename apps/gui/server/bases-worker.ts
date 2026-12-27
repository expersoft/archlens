// Reads one base off the GUI's main thread: a large base takes seconds to parse, and a remote connector (gbrain git) fetches
// on every read, running git synchronously; either would stall every request meanwhile. The base comes as `locator`, already
// resolved. Posts { version, raw } (raw only when the version is not
// `known`), { text } (the documentation of the node `doc`, when given) or { error }.
import { parentPort, workerData } from 'node:worker_threads';
import { openStore, contentVersion } from '../../../scripts/lib/index.ts';
import type { CodedError } from '../../../scripts/lib/index.ts';
import type { ReadBase, ReadDoc, ReadFailure, ReadJob } from './bases.ts';

try {
  const store = openStore((workerData as ReadJob).locator);
  if ((workerData as ReadJob).doc !== undefined) parentPort!.postMessage({ text: store.readDoc((workerData as ReadJob).doc!) } satisfies ReadDoc);
  else {
    const snap = store.read();
    const version = contentVersion(snap);
    parentPort!.postMessage((version === (workerData as ReadJob).known ? { version } : { version, raw: snap?.raw ?? null }) satisfies ReadBase);
  }
} catch (e) {
  parentPort!.postMessage({ error: { message: (e as CodedError).message, code: (e as CodedError).code } } satisfies ReadFailure);
}
