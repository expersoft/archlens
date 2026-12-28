// Time limits and cancelling for what the agents wait on.
import type { CodedError } from '../../../../scripts/lib/index.ts';

/** `timedOut`: the abort came from the time limit. */
export type TimedController = AbortController & { timedOut?: boolean };

export const abortError = (): CodedError => Object.assign(new Error('busca cancelada'), { code: 'E_LLM_ABORT' });

// Node 18 has no AbortSignal.any.
export function combine(signal: AbortSignal | null | undefined, ms: number): { ctl: TimedController; done(): void } {
  const ctl: TimedController = new AbortController();
  const timer = setTimeout(() => { ctl.timedOut = true; ctl.abort(); }, ms);
  const onAbort = () => ctl.abort();
  if (signal?.aborted) ctl.abort(); else signal?.addEventListener('abort', onAbort, { once: true });
  return { ctl, done: () => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); } };
}

// Rejects as soon as the signal aborts, even if the provider ignores it.
export function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal | null): Promise<T> {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortError());
    // the promise is watched even then: its own rejection, with nobody to get it, would end the server
    if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}
