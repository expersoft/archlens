// The "auth" and "access" blocks of the config file. The file names the variables of the secrets; the values come from the
// environment, or the .env, and never go into a message.
import { isVariableName, shownName } from '../envfile.ts';
import { CAPABILITIES } from './access.ts';
import type { Access, Role } from './access.ts';
import type { Env } from '../envfile.ts';

export interface AuthConfig {
  issuer: string; clientId: string; clientSecret: string; sessionKey: string;
  /** Only the origin (no path, no slash at the end): what people open. */
  publicUrl: string;
  scopes: string; groupsClaim: string; sessionHours: number; logoutUrl?: string;
}

const FIELDS = ['issuer', 'clientId', 'clientSecretEnv', 'sessionKeyEnv', 'publicUrl', 'scopes', 'groupsClaim', 'sessionHours', 'logoutUrl'];
const KEY_BYTES = 32;
/** The secrets of deploy/compose/exemplo: anybody can read them, and the key alone lets one sign a session as anyone. */
const EXAMPLE = new Set(['segredo-de-exemplo', 'chave-de-exemplo-com-mais-de-32-bytes']);
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);

const configError = (message: string) => Object.assign(new Error(message), { code: 'E_GUI_CONFIG' });
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/** http only on this machine: anywhere else the code, the token and the cookie would travel in the clear. */
export const isLocalUrl = (u: URL): boolean => LOCAL.has(u.hostname);
function urlOf(v: unknown): URL | null {
  if (!isText(v)) return null;
  try {
    const u = new URL(v);
    return (u.protocol === 'https:' || (u.protocol === 'http:' && isLocalUrl(u))) && !u.username && !u.password ? u : null;
  } catch { return null; }
}

export function checkAuth(raw: unknown, env: Env): AuthConfig {
  const bad = (what: string): never => { throw configError(`auth: ${what}`); };
  if (!isObj(raw)) throw configError('auth deve ser um objeto, ou false para desligar o login');
  const unknown = Object.keys(raw).find(k => !FIELDS.includes(k));
  if (unknown) bad(`campo desconhecido "${unknown}"`);
  const unfilled = Object.entries(raw).find(([, v]) => typeof v === 'string' && /<[^>]+>/.test(v)); // the blocks of deploy/login
  if (unfilled) bad(`${unfilled[0]} ainda tem o texto a trocar: ${/<[^>]+>/.exec(unfilled[1] as string)![0]}`);
  const { issuer, clientId, publicUrl, scopes = 'openid profile email', groupsClaim = 'groups', sessionHours = 8, logoutUrl } = raw;
  if (!urlOf(issuer)) bad('issuer deve ser o endereço https:// do emissor (http:// só em localhost)');
  if (!isText(clientId)) bad('clientId é obrigatório');
  const site = urlOf(publicUrl);
  if (site?.pathname !== '/' || site.search || site.hash) bad('publicUrl deve ser o endereço que as pessoas abrem, https:// (http:// só em localhost) e sem caminho');
  if (!isText(scopes) || !scopes.split(/\s+/).includes('openid')) bad('scopes deve ser um texto que inclua "openid"');
  if (!isText(groupsClaim)) bad('groupsClaim deve ser o nome do campo do token com os grupos');
  if (!(Number.isInteger(sessionHours) && (sessionHours as number) >= 1 && (sessionHours as number) <= 24)) bad('sessionHours deve ser um inteiro de 1 a 24');
  if (logoutUrl !== undefined && !urlOf(logoutUrl)) bad('logoutUrl deve ser um endereço https:// completo');
  const secret = (field: 'clientSecretEnv' | 'sessionKeyEnv') => {
    const name = raw[field];
    if (!isText(name)) return bad(`${field} é obrigatório: o nome da variável de ambiente, nunca o valor`);
    if (!isVariableName(name)) return bad(`${field} deve ser o nome de uma variável de ambiente, nunca o valor`);
    const value = env[name] || bad(`${field}: a variável ${shownName(name) ?? 'citada ali'} não está no ambiente nem no .env`);
    if (EXAMPLE.has(value) && !isLocalUrl(site!) && !site!.hostname.endsWith('.localhost')) bad(`${field}: a variável ${name} está com o segredo do exemplo, que é público`);
    return value;
  };
  const clientSecret = secret('clientSecretEnv');
  const sessionKey = secret('sessionKeyEnv');
  if (Buffer.byteLength(sessionKey) < KEY_BYTES) bad(`sessionKeyEnv: a chave em ${raw.sessionKeyEnv} tem menos de ${KEY_BYTES} bytes; gere uma com: openssl rand -base64 32`);
  return {
    issuer: issuer as string, clientId: clientId as string, clientSecret, sessionKey, publicUrl: site!.origin,
    scopes: scopes as string, groupsClaim: groupsClaim as string, sessionHours: sessionHours as number,
    ...(logoutUrl === undefined ? {} : { logoutUrl: logoutUrl as string }),
  };
}

/** `unreachable`: the bases nobody can open. */
export function checkAccess(raw: unknown, baseIds: string[]): { access: Access; unreachable: string[] } {
  if (!isObj(raw)) throw configError('access deve ser um objeto: base → grupo → papel');
  for (const [base, groups] of Object.entries(raw)) {
    if (base !== '*' && !baseIds.includes(base)) throw configError(`access: a base "${base}" não está em "bases"`);
    if (!isObj(groups)) throw configError(`access: "${base}" deve ser um objeto: grupo → papel`);
    for (const [group, role] of Object.entries(groups)) {
      if (typeof role !== 'string' || !Object.hasOwn(CAPABILITIES, role)) {
        throw configError(`access: papel desconhecido "${String(role)}" para "${group}" em "${base}" (use ${(Object.keys(CAPABILITIES) as Role[]).join(', ')})`);
      }
    }
  }
  const access = raw as Access; // every role was checked above
  const open = (id: string) => Object.hasOwn(access, id) && Object.keys(access[id]).length > 0;
  return { access, unreachable: open('*') ? [] : baseIds.filter(id => !open(id)) };
}
