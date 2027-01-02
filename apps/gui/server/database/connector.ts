// A base in PostgreSQL. Who writes holds the row of the base until the end: two writes of the same base wait for each other,
// and what one checks is what it writes over.
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { authorName, objectVersionsOf, prepareWrite, storeError } from '../../../../scripts/lib/index.ts';
import { assertSchema } from './schema.ts';
import { assertStorable, baseOf, readChanges, readHead, readRows, snapshotOf, stampOf, writeRows } from './rows.ts';
import type { ApplyResult, Connector, RawChangelogEntry } from '../../../../scripts/lib/index.ts';
import type { Database, Query } from './connect.ts';
import type { DatabaseError } from './errors.ts';
import type { Rows } from './rows.ts';

/** `base`: its name in the database. `findMs`: how long to look for a write whose answer was lost. */
export function postgresConnector({ db, base, org = 'default', findMs = 10_000 }: { db: Database; base: string; org?: string; findMs?: number }): Connector<ApplyResult> {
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

  /**
   * The answer to the commit was lost: whether the write `applyId` went in. It waits for the row of the base, as the database
   * may still be at it. Throws the same `lost` when there is no telling.
   */
  const landed = async (applyId: string, lost: unknown): Promise<boolean> => {
    for (const until = Date.now() + findMs; ; await sleep(Math.min(500, findMs))) {
      const left = until - Date.now();
      if (left <= 0) throw lost;
      try {
        return await db.withOrg(org, 'write', async query => {
          await readHead(query, base, { lock: true });
          return (await query('select 1 from archlens.change where base_id = $1 and apply_id = $2 limit 1', [base, applyId])).length > 0;
        }, { lockMs: left, totalMs: left });
      } catch { /* still no contact, or still at it */ }
    }
  };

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
      const applyId = randomUUID();
      let next: Rows | null = null, result: ApplyResult | undefined;
      await inside('write', async query => {
        if (!await readHead(query, base, { lock: true })) throw missing();
        const now = await current(query);
        if (!now) throw missing();
        const write = prepareWrite(baseOf(now), ops, opts);
        assertStorable(write.changes, write.rounds);
        next = await writeRows(query, base, now, write, { author: authorName(opts.author?.name), applyId });
        result = { version: write.version, preserved: [], entry: write.entry && structuredClone(write.entry) };
      }).catch(async e => {
        if (!(e as DatabaseError).uncertain) throw e;
        if (next === rows) return; // it changed nothing: there is nothing to have been lost
        if (!await landed(applyId, e)) throw storeError('E_STORE_BUSY', 'o banco caiu antes de confirmar; nada foi gravado. Tente de novo');
      });
      rows = next;
      return result!;
    }),
  };
}
