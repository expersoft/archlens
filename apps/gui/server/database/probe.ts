// What the thread that answers requests asks of a database: whether a base changed, and to make one. Never a base: reading
// one is for its worker. One pool for each database, whatever the number of bases in it, and none until one is asked about: who
// has no base in a database does not even load the driver.
import type { Database, DatabaseOptions, Query } from './connect.ts';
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
  const load = async () => ({ ...await import('./connect.ts'), ...await import('./rows.ts'), ...await import('./schema.ts') });
  let loaded: ReturnType<typeof load> | undefined;
  const open = new Map<string, Database>();
  const inside = async <T>({ database: name }: DatabaseRef, mode: 'read' | 'write', work: (query: Query, tools: Awaited<ReturnType<typeof load>>) => Promise<T>): Promise<T> => {
    const tools = await (loaded ??= load());
    let db = open.get(name);
    if (!db) open.set(name, db = tools.openDatabase(connection(name), { totalMs: 10_000, ...opts, name, max: 2 }));
    return db.withOrg(ORG, mode, query => work(query, tools));
  };
  return {
    stamp: at => inside(at, 'read', async (query, { readHead, stampOf }) => { const head = await readHead(query, at.base); return head && stampOf(head); }),
    create: (at, name) => inside(at, 'write', async (query, { assertSchema, insertBase }) => { await assertSchema(query); await insertBase(query, at.base, { archlens: '2.0', name }); }),
    async close() {
      await loaded; // who waited for it has its pool by now
      await Promise.all([...open.values()].map(db => db.close()));
    },
  };
}
