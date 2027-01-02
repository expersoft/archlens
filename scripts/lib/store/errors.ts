// Errors of the knowledge-base store; the message starts with the code, like the merge errors.
export type StoreErrorCode =
  | 'E_STORE_APPLY' | 'E_STORE_BUSY' | 'E_STORE_CONFIG' | 'E_STORE_CONFLICT' | 'E_STORE_CONVERT' | 'E_STORE_DATABASE' | 'E_STORE_DOC' | 'E_STORE_DOC_FOREIGN'
  | 'E_STORE_DUP_ID' | 'E_STORE_EXISTS' | 'E_STORE_FORMAT' | 'E_STORE_GBRAIN_RESERVED' | 'E_STORE_GBRAIN_SIZE'
  | 'E_STORE_GBRAIN_SLUG' | 'E_STORE_GBRAIN_SURFACE' | 'E_STORE_GIT' | 'E_STORE_HISTORY' | 'E_STORE_HISTORY_RETRY'
  | 'E_STORE_JSON' | 'E_STORE_LAYOUT' | 'E_STORE_LEGACY' | 'E_STORE_MD' | 'E_STORE_MD_ID' | 'E_STORE_MD_PATH'
  | 'E_STORE_MD_REL' | 'E_STORE_SCHEMA' | 'E_STORE_TEXT' | 'E_STORE_UNCERTAIN' | 'E_STORE_NOT_BASE' | 'E_STORE_NOT_FOUND' | 'E_STORE_OP' | 'E_STORE_PARTIAL' | 'E_STORE_UNREACHABLE' | 'E_STORE_UNSUPPORTED'
  | 'E_REMOTE_RESPONSE' | 'E_REMOTE_STALE' | 'E_DELTA_DOC' | 'E_UNKNOWN_REF';
export type StoreError = Error & { code: StoreErrorCode };

export function storeError<X extends object = object>(code: StoreErrorCode, message: string, extra: X = {} as X): StoreError & X {
  return Object.assign(new Error(`${code}: ${message}`), { code }, extra);
}

/** A write of node documentation on a connector that has nowhere to keep it. */
export const docsUnsupported = () => storeError('E_STORE_DOC', 'documentação do nó exige uma base markdown ou gbrain; converta com "archlens store convert"');
