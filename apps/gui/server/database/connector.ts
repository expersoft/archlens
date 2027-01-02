// A base in PostgreSQL. Who writes holds the row of the base until the end: two writes of the same base wait for each other,
// and what one checks is what it writes over.
import { authorName, objectVersionsOf, prepareWrite, storeError } from '../../../../scripts/lib/index.ts';
import { assertSchema } from './schema.ts';
import { assertStorable, baseOf, readChanges, readHead, readRows, snapshotOf, stampOf, writeRows } from './rows.ts';
import type { ApplyResult, Connector, RawChangelogEntry } from '../../../../scripts/lib/index.ts';
import type { Database, Query } from './connect.ts';
import type { Rows } from './rows.ts';

/** `base`: its name in the database. */
export function postgresConnector({ db, base, org = 'default' }: { db: Database; base: string; org?: string }): Connector<ApplyResult> {
  const path = `${db.name}/${base}`;
  const missing = () => storeError('E_STORE_NOT_FOUND', `a base "${base}" não existe no banco "${db.name}"`);
  /** The last reading, which the next one starts from. */
  let rows: Rows | null = null;
  let known = false; // the schema was checked
  let last: Promise<unknown> = Promise.resolve();
  /** One at a time: there is one connection, and who waited for it would take that for no contact. */
  const turn = <T>(work: () => Promise<T>): Promise<T> => {
    const mine = last.then(work, work);
    last = mine.catch(() => {});
    return mine;
  };
  const inside = <T>(mode: 'read' | 'write', work: (query: Query) => Promise<T>) => db.withOrg(org, mode, async query => {
    if (!known) { await assertSchema(query); known = true; }
    return work(query);
  });
  const reading = <T>(work: (query: Query) => Promise<T>) => turn(() => inside('read', work));
  const current = async (query: Query) => (rows = (rows && await readChanges(query, base, rows)) ?? await readRows(query, base));

  return {
    kind: 'postgres', writable: true, versioning: 'object', supportsDocs: true,
    locator: { kind: 'database', path, exists: true },
    describe: () => path,
    objectVersions: (refs, snapshot) => objectVersionsOf(snapshot, refs),
    read: () => reading(async query => { const now = await current(query); return now && snapshotOf(now); }),
    readIfChanged: stamp => reading(async query => {
      const head = await readHead(query, base);
      if ((head && stampOf(head)) === stamp) return { changed: false };
      const now = await current(query);
      return { changed: true, snapshot: now && snapshotOf(now) };
    }),
    readDoc: id => reading(async query => (await query<{ text: string }>('select text from archlens.doc where base_id = $1 and element_id = $2', [base, id]))[0]?.text ?? null),
    version: () => reading(async query => (await query<{ version: string }>('select version from archlens.base where id = $1', [base]))[0]?.version ?? null),
    history: () => reading(async query => (await query<{ data: RawChangelogEntry }>('select data from archlens.round where base_id = $1 order by position', [base])).map(r => r.data)),
    apply: (ops, opts = {}) => turn(async () => {
      let next: Rows | null = null;
      const result = await inside('write', async (query): Promise<ApplyResult> => {
        if (!await readHead(query, base, { lock: true })) throw missing();
        const now = await current(query);
        if (!now) throw missing();
        const write = prepareWrite(baseOf(now), ops, opts);
        assertStorable(write.changes, write.rounds);
        next = await writeRows(query, base, now, write, { author: authorName(opts.author?.name) });
        return { version: write.version, preserved: [], entry: write.entry && structuredClone(write.entry) };
      });
      rows = next;
      return result;
    }),
  };
}
