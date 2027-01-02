// What "archlens db" does: the schema brought up to date, and what can be known of a database without opening a base.
import { loadDatabases } from '../config.ts';
import { openDatabase } from './connect.ts';
import { assertSchema, GRANTS, migrate, oldServer, roleProblem } from './schema.ts';
import { connectionOf } from './settings.ts';
import type { Env } from '../envfile.ts';
import type { Database, Query } from './connect.ts';
import type { DatabaseError } from './errors.ts';
import type { Migrated } from './schema.ts';
import type { Databases } from './settings.ts';

export { oldServer } from './schema.ts';
/** What was checked, for people, and what to do when it is not right; never an address or a user. */
export interface DbCheck { ok: boolean; text: string; warn?: true }

/** The databases of the config file `file`; nothing else of it is looked at, as where these run there may be no logo, nor the secrets of the login. */
function databasesOf(file: string, envFile?: string): { databases: Databases; env: Env } {
  const { databases, env } = loadDatabases(file, envFile);
  if (!databases || !Object.keys(databases).length) throw new Error(`${file} não tem bancos em "databases"`);
  return { databases, env };
}

/** The database `name` of the config file. */
export function openNamed(file: string, name: string, envFile?: string): Database {
  const { databases, env } = databasesOf(file, envFile);
  if (!Object.hasOwn(databases, name)) throw new Error(`o banco "${name}" não está em "databases" de ${file}; há: ${Object.keys(databases).join(', ')}`);
  return openDatabase(connectionOf(databases, name, env), { name });
}

/** Every database of the file, one after the other. */
export async function* migrateAll(file: string, envFile?: string): AsyncGenerator<Migrated & { database: string }> {
  const { databases, env } = databasesOf(file, envFile);
  for (const name of Object.keys(databases)) {
    const admin = connectionOf(databases, name, env, 'admin');
    yield { database: name, ...await migrate(admin, connectionOf(databases, name, env), { name }) };
  }
}

const WHY: Record<string, string> = {
  '28P01': 'o usuário ou a senha foi recusado', '28000': 'o usuário ou a senha foi recusado, ou o servidor não aceita esta conexão (pg_hba.conf)', '3D000': 'esse banco não existe no servidor',
  '42501': 'o usuário não pode entrar nesse banco', '53300': 'o servidor está sem conexões livres',
};
function contactProblem(e: DatabaseError): string {
  const { sqlstate: code, message } = e;
  if (e.code !== 'E_STORE_UNREACHABLE') return message;
  if (!code) return 'o banco não respondeu: confira o endereço, a rede do servidor e se o PostgreSQL aceita TLS (ou use "tls": "off" numa rede interna)';
  if (WHY[code]) return `o banco recusou a conexão: ${WHY[code]} (${code})`;
  if (/CERT|SIGNED|ALTNAME|ISSUER/.test(code)) return `o certificado do banco não confere (${code}): aponte em "caFile" o certificado da autoridade`;
  return /^(E[A-Z]+|08...|57P0.)$/.test(code) ? `o banco não respondeu (${code}): confira o endereço, a porta e a rede do servidor` : message;
}

/** As the user of the application: what the server will be able to do. */
async function* checksOf(query: Query): AsyncGenerator<DbCheck> {
  const [{ version }] = await query<{ version: number }>(`select current_setting('server_version_num')::int as version`);
  const old = oldServer(version);
  yield old ? { ok: false, text: old } : { ok: true, text: `PostgreSQL ${Math.floor(version / 10_000)}` };
  const power = await roleProblem(query);
  if (power) { yield { ok: false, text: power }; return; }
  try { await assertSchema(query); } catch (e) {
    const { message, admin } = e as DatabaseError;
    yield { ok: false, text: `${message.replace(/^E_\w+: /, '')} ${admin ?? ''}`.trim() };
    return;
  }
  const [{ at }] = await query<{ at: number }>('select max(number) as at from archlens.migration');
  yield { ok: true, text: `esquema em dia (versão ${at})` };
  const missing: string[] = [];
  for (const [table, can] of Object.entries(GRANTS)) for (const what of can.split(', ')) {
    const [{ has }] = await query<{ has: boolean }>('select has_table_privilege($1, $2) as has', [`archlens.${table}`, what]);
    if (!has) missing.push(`${table} (${what})`);
  }
  yield missing.length ? { ok: false, text: `falta permissão em ${missing.join(', ')}; rode "archlens db migrate --config …"` } : { ok: true, text: 'permissões do usuário da aplicação' };
  const open = await query<{ name: string }>(`select relname as name from pg_class where relnamespace = 'archlens'::regnamespace and relkind in ('r', 'p') and relname <> 'migration' and not (relrowsecurity and relforcerowsecurity) order by 1`);
  yield open.length ? { ok: false, text: `o isolamento entre organizações está desligado em ${open.map(o => o.name).join(', ')}; alguém mudou o esquema à mão` } : { ok: true, text: 'isolamento entre organizações' };
}

/** Every check of every database of the file. */
export async function* checkAll(file: string, envFile?: string): AsyncGenerator<DbCheck> {
  const { databases, env } = databasesOf(file, envFile);
  for (const name of Object.keys(databases)) {
    const said = (c: DbCheck): DbCheck => ({ ...c, text: `${name}: ${c.text}` });
    const at = connectionOf(databases, name, env);
    const db = openDatabase(at, { name });
    try {
      await db.withOrg('default', 'read', async () => {});
      yield said({ ok: true, text: at.tls ? 'o banco respondeu, com TLS e o certificado conferido' : 'o banco respondeu' });
      if (!at.tls) yield said({ ok: true, warn: true, text: 'a conexão é sem TLS: o que passa entre o banco e o servidor não é cifrado' });
      const found = await db.withOrg('default', 'read', async query => { const all: DbCheck[] = []; for await (const c of checksOf(query)) all.push(c); return all; });
      for (const c of found) yield said(c);
    } catch (e) { yield said({ ok: false, text: contactProblem(e as DatabaseError) }); } finally { await db.close(); }
  }
}
