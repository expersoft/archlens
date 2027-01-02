// A PostgreSQL for the tests: the one of ARCHLENS_TEST_PG (the address of a superuser), or one made for this process with the
// programs of this machine. Each test gets a database of its own, with the two roles of the guide.
import { spawn, spawnSync } from 'node:child_process';
import { chownSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { migrate } from './database/schema.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { Connection } from './database/settings.ts';

const PASSWORD = 'senha-de-teste';
const required = process.env.ARCHLENS_TEST_PG_REQUIRED === '1';
type Server = Pick<Connection, 'host' | 'port' | 'user'> & { password: string };
export interface TestDatabase {
  app: Connection; admin: Connection;
  url(role: 'app' | 'admin'): string;
  /** As a superuser: nothing is hidden, nothing is refused. */
  sql(text: string, values?: unknown[]): Promise<Record<string, unknown>[]>;
}

export const freePort = () => new Promise<number>((done, fail) => {
  const s = createServer().once('error', fail).listen(0, '127.0.0.1', () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); });
});
const answers = (port: number) => new Promise<boolean>(done => {
  const s = connect(port, '127.0.0.1', () => { s.destroy(); done(true); }).once('error', () => done(false));
});
/** `ready`: what else to wait for; PostgreSQL opens the port before it takes anyone in. */
async function up(port: number, what: string, ready = () => true) {
  for (let n = 0; n < 200; n++) { if (await answers(port) && ready()) return; await new Promise(r => setTimeout(r, 50)); }
  throw new Error(`${what} não subiu`);
}

/** Neither program runs as root: then it is the user "postgres" of the package. */
const owner = (() => {
  if (process.getuid?.() !== 0) return {};
  const id = (flag: string) => Number(spawnSync('id', [flag, 'postgres'], { encoding: 'utf8' }).stdout);
  return { uid: id('-u'), gid: id('-g') };
})();
const ending: (() => void)[] = [];
process.once('exit', () => { for (const end of ending.reverse()) end(); });
function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-pg-'));
  if (owner.uid) chownSync(dir, owner.uid, owner.gid!);
  ending.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function cluster(): Promise<Server | null> {
  const given = process.env.ARCHLENS_TEST_PG;
  if (given === 'off') return null;
  if (given) { const u = new URL(given); return { host: u.hostname, port: Number(u.port || 5432), user: decodeURIComponent(u.username), password: decodeURIComponent(u.password) }; }
  const versions = '/usr/lib/postgresql';
  const bin = (existsSync(versions) ? readdirSync(versions) : []).filter(v => Number(v) >= 16).sort().map(v => join(versions, v, 'bin')).at(-1);
  if (!bin) return null;
  const dir = folder(), data = join(dir, 'data'), secret = join(dir, 'senha');
  writeFileSync(secret, PASSWORD, { mode: 0o644 });
  const made = spawnSync(join(bin, 'initdb'), ['-D', data, '-U', 'postgres', '-A', 'scram-sha-256', '--pwfile', secret, '-E', 'UTF8', '--locale', 'C', '--no-sync'], { ...owner, encoding: 'utf8', cwd: dir });
  if (made.status !== 0) throw new Error(`initdb: ${made.stderr}`);
  const port = await freePort();
  const server = spawn(join(bin, 'postgres'), ['-D', data, '-p', String(port), '-c', 'listen_addresses=127.0.0.1', '-c', `unix_socket_directories=${dir}`, '-c', 'fsync=off', '-c', 'max_connections=60'], { ...owner, cwd: dir, stdio: 'ignore' });
  server.unref();
  ending.push(() => server.kill('SIGQUIT'));
  const pid = join(data, 'postmaster.pid');
  await up(port, 'o PostgreSQL', () => existsSync(pid) && /^ready\s*$/m.test(readFileSync(pid, 'utf8')));
  return { host: '127.0.0.1', port, user: 'postgres', password: PASSWORD };
}

/** A PgBouncer in transaction mode before `server`. */
async function bouncer(server: Server): Promise<number | null> {
  const bin = ['/usr/sbin/pgbouncer', '/usr/bin/pgbouncer'].find(existsSync);
  if (!bin) return null;
  const dir = folder(), port = await freePort();
  writeFileSync(join(dir, 'users'), `"${server.user}" "${server.password}"\n`);
  writeFileSync(join(dir, 'ini'), `[databases]\n* = host=${server.host} port=${server.port} auth_user=${server.user}\n[pgbouncer]\nlisten_addr = 127.0.0.1\nlisten_port = ${port}\nunix_socket_dir =\nauth_type = scram-sha-256\nauth_file = ${join(dir, 'users')}\npool_mode = transaction\n`);
  const child = spawn(bin, [join(dir, 'ini')], { ...owner, cwd: dir, stdio: 'ignore' });
  child.unref();
  ending.push(() => child.kill('SIGKILL'));
  await up(port, 'o PgBouncer');
  return port;
}

let server: Promise<Server | null> | undefined;
let pooler: Promise<number | null> | undefined;
let made = 0;

/** null, and the test skipped, where there is none; a failure with ARCHLENS_TEST_PG_REQUIRED=1. `migrated`: false leaves it without the schema. */
export async function testDatabase(t: TestContext, { migrated = true, through = 'direct' }: { migrated?: boolean; through?: 'direct' | 'pgbouncer' } = {}): Promise<TestDatabase | null> {
  const s = await (server ??= cluster());
  const port = s && through === 'pgbouncer' ? await (pooler ??= bouncer(s)) : s?.port;
  if (!s || !port) {
    const why = s ? 'sem PgBouncer: instale o pacote pgbouncer' : 'sem PostgreSQL: defina ARCHLENS_TEST_PG ou instale os binários';
    if (required) throw new Error(why);
    t.skip(why);
    return null;
  }
  const id = `t${process.pid}_${++made}`;
  const [app, admin] = ['app', 'admin'].map(role => ({ host: s.host, port: s.port, database: id, user: `${role}_${id}`, password: PASSWORD, tls: false as const }));
  app.port = port;
  const run = async (database: string, text: string, values?: unknown[]) => {
    const client = new pg.Client({ ...s, database, ssl: false });
    client.on('error', () => {});
    await client.connect();
    try { return (await client.query(text, values)).rows; } finally { await client.end(); }
  };
  await run('postgres', `create role ${admin.user} login password '${PASSWORD}'`);
  await run('postgres', `create role ${app.user} login password '${PASSWORD}'`);
  await run('postgres', `create database ${id} owner ${admin.user}`);
  t.after(async () => {
    await run('postgres', `drop database if exists ${id} with (force)`);
    await run('postgres', `drop role if exists ${app.user}`);
    await run('postgres', `drop role if exists ${admin.user}`);
  });
  if (migrated) await migrate(admin, app);
  const url = (role: 'app' | 'admin') => { const c = role === 'app' ? app : admin; return `postgres://${c.user}:${c.password}@${c.host}:${c.port}/${c.database}`; };
  return { app, admin, url, sql: (text, values) => run(id, text, values) };
}
