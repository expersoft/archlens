// The request under way, for whoever writes to the log or answers an error far from the handler of the server.
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';

export interface RequestContext {
  /** What ties the error somebody sees to its line of the log. */
  id: string;
  /** Counts an error told to the client. */
  onError(code: string): void;
}
export const requests = new AsyncLocalStorage<RequestContext>();
/** Short enough to be dictated. */
export const newRequestId = (): string => randomBytes(6).toString('hex');

/** The name of a route, the same whatever the address: /^\/api\/bases\/([^/]+)\/ask$/ → "/api/bases/:x/ask". */
export const routeName = (re: RegExp): string => re.source.replace(/^\^|\$$/g, '').replace(/\\\//g, '/').replace(/\([^()]*\)/g, ':x');
/** Of an address that is no route. */
export const NO_ROUTE = 'outra';
