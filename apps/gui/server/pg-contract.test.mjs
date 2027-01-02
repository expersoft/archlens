// The contract of every connector, over a real PostgreSQL: straight, and through a pooler that changes the connection at each transaction.
import { after, test } from 'node:test';
import { diffRaw } from '../../../scripts/lib/store/ops.ts';
import { contractSuite } from '../../../tests/contract-suite.mjs';
import { testBases } from './test-database-base.ts';
import { testDatabase } from './test-postgres.ts';

for (const through of ['direct', 'pgbouncer']) {
  let why;
  const d = await testDatabase({ skip: text => { why = text; }, after }, { through });
  if (!d) { test(`[postgres, ${through}] contrato`, { skip: why }, () => {}); continue; }
  const bases = testBases({ after }, d.app);
  contractSuite(`postgres, ${through}`, async (base, { during } = {}) => {
    const name = await bases.make(diffRaw(null, base));
    const store = bases.open(name);
    return {
      // Before the write, and not inside it: who writes holds the base, and nobody gets in.
      store: during ? { ...store, apply: async (...args) => { await during(); return store.apply(...args); } } : store,
      reopen: () => bases.open(name),
      files: () => [], // nothing of it is a file
    };
  });
}
