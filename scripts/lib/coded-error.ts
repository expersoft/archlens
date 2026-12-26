/** What the core throws on purpose: an Error with a stable code (E_…) and sometimes a hint of what to do. For `(e as CodedError).code` in a catch. */
export type CodedError = Error & { code?: string; hint?: string };
