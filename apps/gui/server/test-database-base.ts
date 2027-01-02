// Bases in a test database, made without the code that copies a folder.
import { randomUUID } from 'node:crypto';
import { openDatabase } from './database/connect.ts';
import { postgresConnector } from './database/connector.ts';
import { fillBase, insertBase } from './database/rows.ts';
import type { Connector, Snapshot, StoreOp } from '../../../scripts/lib/index.ts';
import type { Database, DatabaseOptions } from './database/connect.ts';
import type { Connection } from './database/settings.ts';

export interface TestBases {
  /** Another connector, with a connection of its own, as another process has. */
  open(base: string, opts?: DatabaseOptions & { at?: Connection; through?: (db: Database) => Database; findMs?: number }): Connector;
  /** An empty base with `ops` applied; the name of it. */
  make(ops: StoreOp[], base?: string): Promise<string>;
  /** The whole of a base, as a copy puts it. */
  fill(snapshot: Snapshot, base?: string): Promise<string>;
  db: Database;
}
export function testBases(t: { after(fn: () => Promise<void>): void }, app: Connection): TestBases {
  const all: Database[] = [];
  const track = (c: Connection, opts: DatabaseOptions = {}) => { const db = openDatabase(c, { name: 'principal', ...opts }); all.push(db); return db; };
  t.after(async () => { await Promise.all(all.map(db => db.close())); });
  const db = track(app);
  const open: TestBases['open'] = (base, { at = app, through = (d: Database) => d, findMs, ...opts } = {}) => postgresConnector({ db: through(track(at, opts)), base, ...(findMs === undefined ? {} : { findMs }) });
  return {
    db, open,
    async fill(snapshot, base = `b-${randomUUID().slice(0, 8)}`) {
      await db.withOrg('default', 'write', async q => { await insertBase(q, base, { archlens: '2.0', name: base }); await fillBase(q, base, snapshot); });
      return base;
    },
    async make(ops, base = `b-${randomUUID().slice(0, 8)}`) {
      await db.withOrg('default', 'write', q => insertBase(q, base, { archlens: '2.0', name: base }));
      const store = open(base);
      await store.apply(ops, { baseVersion: await store.version() });
      return base;
    },
  };
}
