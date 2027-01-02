// What the driver says, in our words: its messages bring the host and the user, so only the code goes on, and not even as the cause.
import { isUnreachable, storeError, unreachableError } from '../../../../scripts/lib/index.ts';
import type { StoreError } from '../../../../scripts/lib/index.ts';

/** `admin`: what the log tells who runs the server. `sqlstate`: the code of the database or of the system. */
export type DatabaseError = StoreError & { unreachable?: true; uncertain?: true; incomplete?: true; admin?: string; sqlstate?: string };

/** The disk of the database, or the database itself, failed. */
const FAILED = /^(58...|XX...)$/;
/** A lock or a time that ran out, or two transactions that crossed: trying again is the answer. */
const BUSY = new Set(['55P03', '57014', '40001', '40P01']);
/** A table or a column that is not there, or is not for this user. */
const SCHEMA = new Set(['42501', '42P01', '3F000', '42703']);
/** The database leaving, or with no room for another connection. */
const GONE = /^(08...|53...|57P0[1-5]|25P03)$/;

const codeOf = (e: unknown): string | undefined => {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[A-Z0-9_]+$/.test(code) ? code : undefined;
};

/** No contact with the database `name`. `why`: a code, never a message. */
export const noDatabase = (name: string, why: string | undefined): DatabaseError =>
  Object.assign(unreachableError(`o banco "${name}" não respondeu${why ? ` (${why})` : ''}`), why ? { sqlstate: why } : {}, { admin: 'rode "archlens db check --config …" para saber o motivo' });

/** The rows are not the ones the last write left: as with no contact, what was read before stays, and nothing is written over it. */
export const halfBase = (base: string): DatabaseError =>
  Object.assign(unreachableError(`a base "${base}" está incompleta no banco`), { incomplete: true as const, admin: 'o banco está sendo restaurado, foi restaurado pela metade, ou alguém apagou linhas direto nele; termine a restauração ou traga uma cópia com "archlens store copy … --replace"' });

export const schemaError = (message = 'O banco precisa ser atualizado por quem administra o servidor.', admin = 'rode "archlens db migrate --config …"'): DatabaseError =>
  storeError('E_STORE_SCHEMA', message, { admin });

/** Nobody knows whether the write went in: the database fell between the end and its answer. */
export const uncertainError = (): DatabaseError =>
  storeError('E_STORE_UNCERTAIN', 'Não consegui confirmar se a mudança entrou. Quando o contato voltar, confira o histórico antes de aplicar de novo. Seu rascunho está guardado.', { uncertain: true as const });

/** The error for whoever asked, from one of the driver; one of ours goes on as it is. `connecting`: then any refusal is no contact. `reading`: so is a time that ran out, as there is nothing to try again. */
export function databaseError(e: unknown, name: string, { connecting = false, reading = false } = {}): DatabaseError {
  const code = codeOf(e);
  if (code?.startsWith('E_STORE_')) return e as DatabaseError;
  // without a code: the connection that fell, in the words of the driver
  if (connecting || !code || GONE.test(code) || isUnreachable(e) || code === 'EPIPE' || (reading && (BUSY.has(code) || FAILED.test(code)))) return noDatabase(name, code);
  if (BUSY.has(code)) return storeError('E_STORE_BUSY', 'o banco não respondeu a tempo; nada foi gravado. Tente de novo', { sqlstate: code });
  if (SCHEMA.has(code)) return Object.assign(schemaError(), { sqlstate: code });
  return storeError('E_STORE_DATABASE', `o banco recusou a operação (${code})`, { sqlstate: code });
}
