// The databases of the config file, and the connection that comes out of each: the address is in a variable, and it is taken
// apart here, as one given whole to the driver could turn the check of the certificate off. Knows nothing of the driver.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isVariableName, shownName } from '../envfile.ts';
import type { Env } from '../envfile.ts';

export interface DatabaseSettings {
  urlEnv: string;
  /** Only the commands "archlens db" read it. */
  adminUrlEnv?: string;
  /** The certificate of the authority, read. */
  ca?: string;
  tls: 'verify' | 'off';
}
export type Databases = Record<string, DatabaseSettings>;
/** Where a base without a folder is: the name of its database in `databases`, and its own there. */
export interface DatabaseRef { database: string; base: string }
/** What the driver gets; never printed. */
export interface Connection { host: string; port: number; database: string; user: string; password?: string; tls: false | { ca?: string } }

const configError = (message: string) => Object.assign(new Error(message), { code: 'E_GUI_CONFIG' });
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const FIELDS = ['urlEnv', 'adminUrlEnv', 'caFile', 'tls'];
/** The ones that do not leave this machine. */
const LOCAL = new Set(['localhost', '127.0.0.1', '::1']);

/** The `databases` block; `dir`: the folder of the config file. */
export function checkDatabases(raw: unknown, dir: string): Databases {
  if (!isObj(raw)) throw configError('databases deve ser um objeto, com um nome para cada banco');
  return Object.fromEntries(Object.entries(raw).map(([name, d]): [string, DatabaseSettings] => {
    const bad = (why: string) => configError(`databases.${name}: ${why}`);
    if (!name || name.includes('/')) throw configError('databases: o nome de um banco não pode ser vazio nem ter barra');
    if (!isObj(d)) throw bad('deve ser um objeto com urlEnv');
    const unknown = Object.keys(d).find(k => !FIELDS.includes(k));
    if (unknown) throw bad(`campo desconhecido "${unknown}"`);
    if (d.urlEnv === undefined) throw bad('urlEnv é obrigatório: o nome da variável de ambiente com o endereço');
    for (const k of ['urlEnv', 'adminUrlEnv'] as const) if (d[k] !== undefined && !isVariableName(d[k])) throw bad(`${k} deve ser o nome de uma variável de ambiente, nunca o endereço`);
    if (d.tls !== undefined && d.tls !== 'off') throw bad('tls só aceita "off"; sem ele, o certificado é conferido');
    let ca: string | undefined;
    if (d.caFile !== undefined) {
      if (typeof d.caFile !== 'string' || !d.caFile) throw bad('caFile deve ser o caminho de um arquivo');
      if (d.tls === 'off') throw bad('caFile e "tls": "off" não andam juntos');
      try { ca = readFileSync(resolve(dir, d.caFile), 'utf8'); } catch { throw bad('não consegui ler o arquivo de caFile'); }
    }
    return [name, { urlEnv: d.urlEnv as string, ...(d.adminUrlEnv ? { adminUrlEnv: d.adminUrlEnv as string } : {}), ...(ca === undefined ? {} : { ca }), tls: d.tls === 'off' ? 'off' : 'verify' }];
  }));
}

/** The connection of the database `name`, from its variable in `env`. Refuses (E_GUI_CONFIG) by the name of the variable, never by what is in it. */
export function connectionOf(databases: Databases, name: string, env: Env, role: 'app' | 'admin' = 'app'): Connection {
  const settings = databases[name];
  const variable = role === 'app' ? settings.urlEnv : settings.adminUrlEnv;
  if (!variable) throw configError(`databases.${name}: falta adminUrlEnv, o nome da variável com o endereço de administração`);
  const shown = shownName(variable) ?? `citada em databases.${name}`;
  const url = env[variable];
  if (!url) throw configError(`a variável ${shown} não está definida: ela traz o endereço do banco "${name}"`);
  const bad = (why: string) => configError(`a variável ${shown} (banco "${name}") ${why}`);
  let user: string, password: string, database: string, host: string, port: number;
  let params: URLSearchParams;
  try {
    // without a host the address is of a socket, which URL does not read
    const at = new URL(url.replace(/^(postgres(?:ql)?:\/\/(?:[^@/?]*@)?)(?=[/?])/, '$1socket.invalid'));
    if (!/^postgres(ql)?:$/.test(at.protocol)) throw new Error();
    [user, password, database] = [at.username, at.password, at.pathname.slice(1)].map(decodeURIComponent);
    host = at.hostname === 'socket.invalid' ? '' : decodeURIComponent(at.hostname).replace(/^\[(.*)\]$/, '$1');
    port = Number(at.port || 5432);
    params = at.searchParams;
  } catch { throw bad('não traz um endereço válido, como postgres://usuario:senha@servidor:5432/banco'); }
  const keys = [...params.keys()];
  if (keys.some(k => k.startsWith('ssl'))) throw bad(`traz parâmetros de TLS no endereço; TLS se diz em databases.${name}, com "caFile" ou "tls": "off"`);
  if (keys.some(k => k !== 'host') || keys.length > 1) throw bad('traz parâmetros que o archlens não usa; deixe só servidor, porta, banco, usuário e senha');
  const socket = params.get('host');
  if (socket !== null && (host || !socket.startsWith('/'))) throw bad('só aceita "host" como parâmetro para a pasta de um socket local');
  host = socket ?? host;
  if (!host || !user || !database) throw bad('precisa de servidor, usuário e banco, como postgres://usuario:senha@servidor:5432/banco');
  const local = host.startsWith('/') || LOCAL.has(host);
  const tls = settings.tls === 'off' || (local && settings.ca === undefined) ? false : settings.ca === undefined ? {} : { ca: settings.ca };
  return { host, port, database, user, ...(password ? { password } : {}), tls };
}
