// The only door to PostgreSQL: a transaction with the organization declared in it. Nothing else in the project touches a
// connection, so none is ever used without saying for whom.
import pg from 'pg';
import { storeError } from '../../../../scripts/lib/index.ts';
import { databaseError, noDatabase, uncertainError } from './errors.ts';
import type { Connection } from './settings.ts';

export type Query = <R extends object = Record<string, unknown>>(text: string, values?: unknown[]) => Promise<R[]>;
export interface Database {
  /** The name people know it by; see `databases` in the config file. */
  readonly name: string;
  /**
   * One transaction for `org`. `read`: one instant of the base, and nothing can be written. Undone on any failure; the error
   * is then one of ours (see errors.ts), and E_STORE_UNCERTAIN when the answer to the commit of a `write` was lost.
   */
  withOrg<T>(org: string, mode: 'read' | 'write', work: (query: Query) => Promise<T>, limits?: Limits): Promise<T>;
  close(): Promise<void>;
}
/** How long to wait for a row somebody holds, and for the whole transaction. */
export interface Limits { lockMs?: number; totalMs?: number }
export interface DatabaseOptions extends Limits { name?: string; max?: number; connectMs?: number; idleMs?: number }

const nothing = () => {};
/** Drops the socket of a client, which the types of the driver do not show: the only way out of one that does not answer. */
const cut = (client: pg.ClientBase) => (client as unknown as { connection: { stream: { destroy(): void } } }).connection.stream.destroy();
/** One that, refused, lets go: the driver leaves the socket open until the other side tires, a minute later. */
class Client extends pg.Client {
  override connect(done?: unknown): Promise<this> {
    const connect = super.connect as unknown as (cb: (e: Error | null) => void) => void;
    connect.call(this, e => { if (e) cut(this); (done as (e: Error | null) => void)(e); });
    return Promise.resolve(this); // the pool, the only one who calls it, waits for `done`
  }
}

export function openDatabase(c: Connection, { name = c.database, max = 1, connectMs = 5_000, lockMs: lockLimit = 10_000, totalMs: totalLimit = 60_000, idleMs = 60_000 }: DatabaseOptions = {}): Database {
  const options: pg.PoolConfig & { Client: typeof Client } = {
    Client,
    host: c.host, port: c.port, database: c.database, user: c.user,
    password: () => c.password ?? '', // a function: nothing falls back to PGPASSWORD or to a file
    ssl: c.tls && { ...c.tls, rejectUnauthorized: true },
    application_name: 'archlens', max, connectionTimeoutMillis: connectMs, idleTimeoutMillis: idleMs, allowExitOnIdle: true,
  };
  const pool = new pg.Pool(options);
  pool.on('error', nothing); // one that was idle fell: the next asks for another. Without this it would end the process

  async function withOrg<T>(org: string, mode: 'read' | 'write', work: (query: Query) => Promise<T>, { lockMs = lockLimit, totalMs = totalLimit }: Limits = {}): Promise<T> {
    if (!org) throw storeError('E_STORE_DATABASE', 'nenhuma organização foi declarada');
    let client: pg.PoolClient;
    try { client = await pool.connect(); } catch (e) { throw databaseError(e, name, { connecting: true }); }
    client.on('error', nothing); // the query under way says it
    let late = false, broken = false, committing = false;
    const timer = setTimeout(() => { late = true; cut(client); }, totalMs);
    const query: Query = async (text, values) => {
      try { return (await client.query(text, values)).rows; }
      catch (e) {
        const error = late ? noDatabase(name, 'ETIMEDOUT') : databaseError(e, name, { reading: mode === 'read' });
        broken ||= error.unreachable === true;
        throw error;
      }
    };
    try {
      await query(mode === 'read' ? 'begin isolation level repeatable read read only' : 'begin');
      // in the transaction, as a pooler between the two takes neither settings of the connection nor SET
      await query(`select set_config('app.org_id', $1, true), set_config('lock_timeout', $2, true), set_config('statement_timeout', $3, true), set_config('idle_in_transaction_session_timeout', $3, true)`, [org, String(lockMs), String(totalMs)]);
      const result = await work(query);
      committing = true;
      let command: string;
      try { ({ command } = await client.query('commit')); }
      catch (e) {
        const error = late ? noDatabase(name, 'ETIMEDOUT') : databaseError(e, name, { reading: mode === 'read' });
        broken ||= error.unreachable === true;
        throw error.unreachable && mode === 'write' ? uncertainError() : error;
      }
      if (command !== 'COMMIT' && mode === 'write') throw storeError('E_STORE_DATABASE', 'o banco desfez a operação'); // a failure that `work` swallowed
      return result;
    } catch (e) {
      if (!broken && !committing) await query('rollback').catch(() => { broken = true; });
      throw e;
    } finally {
      clearTimeout(timer);
      client.off('error', nothing);
      if (broken) client.on('error', nothing);
      client.release(broken);
    }
  }
  return { name, withOrg, close: () => pool.end() };
}
