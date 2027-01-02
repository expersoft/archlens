// The schema of the database: numbered SQL files, each in its own transaction, and what a server asks of it before anything.
import { readdirSync, readFileSync } from 'node:fs';
import { openDatabase } from './connect.ts';
import { storeError } from '../../../../scripts/lib/index.ts';
import { schemaError } from './errors.ts';
import type { Query } from './connect.ts';
import type { Connection } from './settings.ts';

/** `compatible`: a server of before it still works, and so can come back. */
export interface Step { number: number; name: string; compatible: boolean; sql: string }

const DIR = new URL('schema/', import.meta.url);
export const STEPS: readonly Step[] = readdirSync(DIR).filter(f => /^\d+-.+\.sql$/.test(f)).sort().map(f => {
  const sql = readFileSync(new URL(f, DIR), 'utf8');
  const said = /^-- archlens: compatible=(true|false)$/m.exec(sql);
  if (!said) throw new Error(`${f}: falta dizer se é compatível com servidores anteriores`);
  return { number: Number.parseInt(f, 10), name: f.replace(/^\d+-|\.sql$/g, ''), compatible: said[1] === 'true', sql };
});
export const SCHEMA_VERSION: number = STEPS.at(-1)!.number;
/** Any number, the same for every archlens: who migrates at the same time waits. */
const LOCK = 4_150_223_001;

export interface Migrated { from: number; to: number; applied: string[] }

/** Each table and what the application may do with its rows: what was changed is not rewritten, and no base is dropped. */
export const GRANTS: Record<string, string> = {
  migration: 'select', base: 'select, insert, update', change: 'select, insert',
  ...Object.fromEntries(['element', 'relationship', 'view', 'doc', 'note', 'round'].map(t => [t, 'select, insert, update, delete'])),
};

/** What to say of a PostgreSQL of before 16; `version`: its server_version_num. */
export const oldServer = (version: number): string | null =>
  (version < 160_000 ? `o servidor é um PostgreSQL ${Math.floor(version / 10_000)}; o archlens precisa do 16 ou mais novo` : null);

/** Why the isolation would not hold for `role` (absent: who is asking): the owner of the tables and a superuser pass over it. `owner`: who the tables are of, before they exist. */
export async function roleProblem(query: Query, role?: string, owner?: string): Promise<string | null> {
  const [who] = await query<{ above: boolean }>(`
    select r.rolsuper or r.rolbypassrls or exists (
      select 1 from pg_roles o where pg_has_role(r.oid, o.oid, 'member')
        and (o.rolname = $2 or o.oid in (select relowner from pg_class where relnamespace = to_regnamespace('archlens')))) as above
    from pg_roles r where r.rolname = coalesce($1, current_user)`, [role ?? null, owner ?? null]);
  if (!who) return 'o usuário da aplicação (o de urlEnv) não existe neste servidor; crie-o antes (docs/servidor.md, "PostgreSQL")';
  return who.above ? 'o usuário da aplicação (o de urlEnv) passa por cima do isolamento entre organizações: é o dono das tabelas ou tem poder de administrador; crie um usuário só para a aplicação' : null;
}

/** Brings the schema up to date, through the connection of who owns it, and lets the user of the application in. Doing it again does nothing. */
export async function migrate(admin: Connection, app: { user: string }, { name, steps = STEPS }: { name?: string; steps?: readonly Step[] } = {}): Promise<Migrated> {
  const db = openDatabase(admin, { name, lockMs: 60_000, totalMs: 600_000 });
  const inTurn = <T>(work: (query: Query) => Promise<T>) => db.withOrg('default', 'write', async query => {
    await query('select pg_advisory_xact_lock($1)', [LOCK]);
    return work(query);
  });
  const done = (query: Query) => query<{ number: number }>('select number from archlens.migration order by number');
  try {
    const from = await inTurn(async query => {
      const [{ version, me }] = await query<{ version: number; me: string }>(`select current_setting('server_version_num')::int as version, current_user::text as me`);
      const problem = oldServer(version) ?? await roleProblem(query, app.user, me);
      if (problem) throw storeError('E_STORE_DATABASE', problem);
      const [{ there }] = await query<{ there: boolean }>(`select to_regclass('archlens.migration') is not null as there`);
      if (!there) {
        await query('create schema if not exists archlens');
        await query('create table archlens.migration (number integer primary key, name text not null, compatible boolean not null, at timestamptz not null default now())');
      }
      return (await done(query)).at(-1)?.number ?? 0;
    });
    const applied: string[] = [];
    for (const step of steps) {
      await inTurn(async query => {
        if ((await done(query)).some(d => d.number === step.number)) return; // somebody else did it meanwhile
        await query(step.sql);
        await query('insert into archlens.migration (number, name, compatible) values ($1, $2, $3)', [step.number, step.name, step.compatible]);
        applied.push(step.name);
      });
    }
    const to = await inTurn(async query => {
      const allow = async (what: string) => {
        const [{ sql }] = await query<{ sql: string }>(`select format($1, $2::text) as sql`, [what, app.user]);
        await query(sql);
      };
      await allow('revoke all on all tables in schema archlens from %I');
      await allow('grant usage on schema archlens to %I');
      for (const [table, can] of Object.entries(GRANTS)) await allow(`grant ${can} on archlens.${table} to %I`);
      return (await done(query)).at(-1)?.number ?? 0;
    });
    return { from, to, applied };
  } finally { await db.close(); }
}

/** Refuses (E_STORE_SCHEMA) a database this server does not know: an older one, or a newer one that left it behind. */
export async function assertSchema(query: Query): Promise<void> {
  const rows = await query<{ number: number; compatible: boolean }>('select number, compatible from archlens.migration where number >= $1', [SCHEMA_VERSION]);
  if (!rows.some(r => r.number === SCHEMA_VERSION)) throw schemaError();
  if (rows.some(r => r.number > SCHEMA_VERSION && !r.compatible)) throw schemaError('O banco é de uma versão mais nova do archlens; quem administra precisa atualizar o servidor.', 'atualize o servidor: o esquema do banco não aceita esta versão');
}
