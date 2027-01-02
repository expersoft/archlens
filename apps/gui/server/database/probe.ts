// What the thread that answers requests asks of a database: whether a base changed, and to make one. Never a base: reading
// one is for its worker. One pool for each database, whatever the number of bases in it, and none until one is asked about.
import { openDatabase } from './connect.ts';
import { insertBase, readHead, stampOf } from './rows.ts';
import { assertSchema } from './schema.ts';
import type { Database, DatabaseOptions } from './connect.ts';
import type { Connection, DatabaseRef } from './settings.ts';

const ORG = 'default';
export interface Probes {
  /** What changes when the base does ("<seq>:<applyId>"); null: the database answered that there is no such base. */
  stamp(at: DatabaseRef): Promise<string | null>;
  /** Makes it empty, if it is still not there. */
  create(at: DatabaseRef, name: string): Promise<void>;
  close(): Promise<void>;
}
export function createProbes(connection: (database: string) => Connection, opts: DatabaseOptions = {}): Probes {
  const open = new Map<string, Database>();
  const of = (name: string) => {
    let db = open.get(name);
    if (!db) open.set(name, db = openDatabase(connection(name), { totalMs: 10_000, ...opts, name, max: 2 }));
    return db;
  };
  return {
    stamp: ({ database, base }) => of(database).withOrg(ORG, 'read', async query => { const head = await readHead(query, base); return head && stampOf(head); }),
    create: ({ database, base }, name) => of(database).withOrg(ORG, 'write', async query => { await assertSchema(query); await insertBase(query, base, { archlens: '2.0', name }); }),
    async close() { await Promise.all([...open.values()].map(db => db.close())); },
  };
}
