// GUI configuration: a JSON file listing the bases, or a single base given on the command line.
import { readFileSync, realpathSync, statSync } from 'node:fs';
import type { Stats } from 'node:fs';
import { basename, dirname, extname, resolve, sep } from 'node:path';
import { checkAccess, checkAuth } from './auth/config.ts';
import { checkDatabases, connectionOf } from './database/settings.ts';
import { isVariableName, loadEnv } from './envfile.ts';
import { opsPart } from './ops-config.ts';
import type { Access } from './auth/access.ts';
import type { AuthConfig } from './auth/config.ts';
import { checkRepoRules } from './plan/repo-access.ts';
import type { DatabaseRef, Databases } from './database/settings.ts';
import type { Env } from './envfile.ts';
import type { OpsConfig } from './ops-config.ts';
import type { RepoRules } from './plan/repo-access.ts';

/** A base to serve: `id` names it in the routes. `name` comes from the config file unchecked, so it may not be text. */
export type BaseEntry = { id: string; name?: string } & (
  /** `create`: the connector of the base to make when its folder is missing or empty. */
  | { path: string; create?: 'json' | 'markdown'; at?: undefined }
  /** In a database; `create`: makes it there, empty, when the database says there is none. */
  | { at: DatabaseRef; create?: true; path?: undefined });
export interface LlmConfig {
  provider: 'anthropic' | 'openai'; model?: string; endpoint?: string; apiKeyEnv?: string;
  auth?: 'x-api-key' | 'bearer' | 'none' | { header: string };
  headers?: Record<string, string>; headersEnv?: Record<string, string>; query?: Record<string, string>;
  tools?: boolean; effort?: string; maxRounds?: number; maxHistory?: number; timeoutMs?: number;
  /** With login: what each person may spend a day, in tokens. */
  dailyTokens?: number;
}
export interface PlanConfig {
  maxRounds: number; timeoutMs: number; maxTokens: number;
  gitTokenEnv?: string; gitTokenHosts?: string[]; gitHosts?: string[]; gitUser: string;
  cloneTimeoutMs: number; cloneMaxMb: number; allowFileUrls: boolean;
  /** With login: what each base may read with the server's credentials. */
  repositories?: RepoRules;
}
export interface TelemetryConfig { file?: string; questions?: boolean }
/** `logo` and `logoDark`: the real paths of the files. */
export interface BrandConfig { logo: string; logoDark?: string; name?: string }
/** The record of who logged in and wrote; without `file` it goes to the output of the process. */
export interface AuditConfig { file?: string }
/** With login: what each call to the model spent, one line each; read again at the start. */
export interface UsageConfig { file?: string }
type Source = 'cli' | 'file';
/** `llm` brings `llmSource` and `env`, and it or `auth` brings `envFile` (null: no .env file read); `plan` brings `planSource`. */
interface LlmPart { llm?: LlmConfig; llmSource?: Source; env?: Env; envFile?: string | null }
interface PlanPart { plan?: PlanConfig; planSource?: Source }
/** With `databases`, `env` comes too: it has their addresses. */
interface DatabasePart { databases?: Databases; env?: Env; envFile?: string | null }
/** `auth`: false when the login was turned off on purpose, absent when nobody spoke of it. */
interface AuthPart { envFile?: string | null; auth?: AuthConfig | false; access?: Access; audit?: AuditConfig; usage?: UsageConfig; warnings?: string[] }
export interface GuiConfig extends LlmPart, PlanPart, AuthPart, DatabasePart, OpsConfig {
  /** The config file, when there is one. */
  file?: string;
  /** What whoever starts the server should know. */
  warnings?: string[];
  port: number; host?: string; bases: BaseEntry[]; brand?: BrandConfig; telemetry?: TelemetryConfig;
}
export interface ConfigOptions {
  file?: string; base?: string; port?: number; host?: string; envFile?: string; plan?: boolean;
  /** From the command line, checked here like the one of the file. */
  llm?: object;
  /** Turns the login of the file off. */
  noAuth?: boolean;
}
/** An object of the config file: nothing in it is checked yet. */
type Unread = Record<string, unknown>;

export const DEFAULT_PORT = 5180;

export const configError = (message: string) => Object.assign(new Error(message), { code: 'E_GUI_CONFIG' });

/** Where a base in a database is; `id`: its name there when none is given. */
function checkStore(store: unknown, id: string, databases: Databases | undefined, bad: (why: string) => Error): DatabaseRef {
  if (!isObj(store)) throw bad('store deve ser um objeto com kind e database');
  const unknown = Object.keys(store).find(k => !['kind', 'database', 'base'].includes(k));
  if (unknown) throw bad(`store: campo desconhecido "${unknown}"`);
  if (store.kind !== 'postgres') throw bad('store.kind deve ser "postgres"; uma base em pasta ou num gbrain se aponta com path');
  const { database, base = id } = store;
  if (typeof database !== 'string' || !database) throw bad('store.database é obrigatório: o nome de um banco de databases');
  if (!databases || !Object.hasOwn(databases, database)) throw bad(`o banco "${database}" não está em databases`);
  if (typeof base !== 'string' || !base.trim()) throw bad('store.base deve ser texto não vazio');
  return { database, base };
}

/** Each base needs a non-empty string id, and a path or a store; ids are unique. */
function checkBases(list: unknown, file: string, databases?: Databases) {
  if (!Array.isArray(list)) throw configError(`${file}: "bases" deve ser uma lista`);
  const seen = new Set();
  list.forEach((b, i) => {
    const id = b && typeof b === 'object' && typeof b.id === 'string' ? b.id : null;
    const who = `${file}: base ${i + 1}${id ? ` ("${id}")` : ''}`;
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw configError(`${who} deve ser um objeto com id e path`);
    const bad = (why: string) => configError(`${who}: ${why}`);
    if (!id || !id.trim()) throw configError(`${who} precisa de um id (texto não vazio)`);
    if (b.store !== undefined) {
      if (b.path !== undefined) throw bad('diga path ou store, não os dois');
      checkStore(b.store, id, databases, bad);
      if (b.create !== undefined && b.create !== true) throw bad('create deve ser true numa base de banco');
    } else if (typeof b.path !== 'string' || !b.path.trim()) throw configError(`${who} precisa de um path (texto não vazio)`);
    if (b.name !== undefined && typeof b.name !== 'string') throw configError(`${who}: name deve ser texto`);
    if (b.store === undefined && b.create !== undefined && b.create !== 'json' && b.create !== 'markdown') throw configError(`${who}: create deve ser "json" ou "markdown"`);
    if (seen.has(id)) throw configError(`${who}: id repetido`);
    seen.add(id);
  });
}

/** The databases a base uses have their address, and no base is opened twice: two processes would write it at once. */
function checkPlaces(bases: BaseEntry[], databases: Databases, env: Env): string[] {
  const seen = new Map<string, string>();
  for (const { id, at } of bases) {
    if (!at) continue;
    const { host, port, database } = connectionOf(databases, at.database, env);
    const key = JSON.stringify([host, port, database, at.base]);
    const other = seen.get(key);
    if (other !== undefined) throw configError(`as entradas "${other}" e "${id}" apontam para a mesma base do banco`);
    seen.set(key, id);
  }
  const used = new Set(bases.flatMap(b => (b.at ? [b.at.database] : [])));
  return Object.entries(databases).filter(([name, d]) => d.tls === 'off' && used.has(name)).map(([name]) => `o banco "${name}" sem TLS: o que passa entre ele e o servidor não é cifrado`);
}

// `as boolean`: it may give another falsy value, and every use only asks whether it holds
const isObj = (v: unknown): v is Unread => (v && typeof v === 'object' && !Array.isArray(v)) as boolean;
const textMap = (v: unknown) => isObj(v) && Object.values(v).every(x => typeof x === 'string');

/** The `llm` block: provider, model, auth and limits checked; the API key itself is never a field. */
function checkLlm(llm: unknown): LlmConfig {
  if (!isObj(llm)) throw configError('llm deve ser um objeto');
  const bad = (what: string) => { throw configError(`llm: ${what}`); };
  if (!['anthropic', 'openai'].includes(llm.provider as string)) bad('provider deve ser "anthropic" ou "openai"');
  if (llm.provider === 'openai' && (typeof llm.model !== 'string' || !llm.model)) bad('o provedor openai exige model');
  if (llm.model !== undefined && typeof llm.model !== 'string') bad('model deve ser texto');
  if (llm.endpoint !== undefined && typeof llm.endpoint !== 'string') bad('endpoint deve ser texto');
  if (llm.apiKeyEnv !== undefined && typeof llm.apiKeyEnv !== 'string') bad('apiKeyEnv deve ser texto');
  const a = llm.auth;
  if (a !== undefined && !['x-api-key', 'bearer', 'none'].includes(a as string) && !(isObj(a) && typeof a.header === 'string' && a.header)) {
    bad('auth deve ser "x-api-key", "bearer", "none" ou { header }');
  }
  for (const k of ['headers', 'headersEnv', 'query']) if (llm[k] !== undefined && !textMap(llm[k])) bad(`${k} deve ser um objeto de textos`);
  if (llm.apiKeyEnv !== undefined && !isVariableName(llm.apiKeyEnv)) bad('apiKeyEnv deve ser o nome de uma variável de ambiente, nunca o valor');
  if (!Object.values(llm.headersEnv ?? {}).every(isVariableName)) bad('headersEnv deve trazer o nome de variáveis de ambiente, nunca os valores');
  if (llm.tools !== undefined && typeof llm.tools !== 'boolean') bad('tools deve ser verdadeiro ou falso');
  if (llm.effort !== undefined && (typeof llm.effort !== 'string' || !llm.effort)) bad('effort deve ser texto (ex.: "low", "medium", "high")');
  if (llm.maxRounds !== undefined && !(Number.isInteger(llm.maxRounds) && (llm.maxRounds as number) >= 1 && (llm.maxRounds as number) <= 10)) bad('maxRounds deve ser um inteiro de 1 a 10');
  if (llm.maxHistory !== undefined && !(Number.isInteger(llm.maxHistory) && (llm.maxHistory as number) >= 0 && (llm.maxHistory as number) <= 50)) bad('maxHistory deve ser um inteiro de 0 a 50');
  if (llm.timeoutMs !== undefined && !(Number.isInteger(llm.timeoutMs) && (llm.timeoutMs as number) >= 1000 && (llm.timeoutMs as number) <= 300000)) bad('timeoutMs deve ser um inteiro de 1000 a 300000');
  if (llm.dailyTokens !== undefined && !(Number.isInteger(llm.dailyTokens) && (llm.dailyTokens as number) >= 1)) bad('dailyTokens deve ser um inteiro positivo');
  return llm as unknown as LlmConfig; // every field was checked above
}

const HOSTNAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
const inRange = (v: unknown, lo: number, hi: number) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;

/** The `plan` block (`true` or an object): defaults filled, ranges checked. Returns null when off. */
function checkPlan(plan: unknown, baseIds: string[]): PlanConfig | null {
  if (plan === undefined || plan === false) return null;
  if (plan !== true && !isObj(plan)) throw configError('plan deve ser verdadeiro ou um objeto');
  const p: { [K in keyof PlanConfig]?: unknown } = plan === true ? {} : plan;
  const bad = (what: string) => { throw configError(`plan: ${what}`); };
  if (p.maxRounds !== undefined && !inRange(p.maxRounds, 1, 100)) bad('maxRounds deve ser um inteiro de 1 a 100');
  if (p.timeoutMs !== undefined && !inRange(p.timeoutMs, 10000, 1800000)) bad('timeoutMs deve ser um inteiro de 10000 a 1800000');
  if (p.maxTokens !== undefined && !(Number.isInteger(p.maxTokens) && (p.maxTokens as number) >= 1)) bad('maxTokens deve ser um inteiro positivo');
  if (p.gitTokenEnv !== undefined && !isVariableName(p.gitTokenEnv)) bad('gitTokenEnv deve ser texto (nome da variável de ambiente, nunca o valor)');
  if (p.gitUser !== undefined && (typeof p.gitUser !== 'string' || !p.gitUser.trim())) bad('gitUser deve ser texto não vazio');
  if (p.cloneTimeoutMs !== undefined && !inRange(p.cloneTimeoutMs, 1000, 1800000)) bad('cloneTimeoutMs deve ser um inteiro de 1000 a 1800000');
  if (p.cloneMaxMb !== undefined && !inRange(p.cloneMaxMb, 1, 10000)) bad('cloneMaxMb deve ser um inteiro de 1 a 10000');
  // The token goes only to these hosts (never to whatever host a GUI user names).
  if (p.gitTokenHosts !== undefined && !(Array.isArray(p.gitTokenHosts) && p.gitTokenHosts.length && p.gitTokenHosts.every(h => typeof h === 'string' && HOSTNAME.test(h)))) {
    bad('gitTokenHosts deve ser uma lista de nomes de host (minúsculos, sem esquema), como ["github.com"]');
  }
  if (p.gitTokenEnv !== undefined && p.gitTokenHosts === undefined) throw configError('plan.gitTokenHosts é obrigatório com plan.gitTokenEnv');
  // Clone allowlist: with it, only these hosts are cloned, and a listed host may be on the server's own network.
  if (p.gitHosts !== undefined && !(Array.isArray(p.gitHosts) && p.gitHosts.length && p.gitHosts.every(h => typeof h === 'string' && HOSTNAME.test(h)))) {
    bad('gitHosts deve ser uma lista de nomes de host (minúsculos, sem esquema), como ["github.com", "git.interno"]');
  }
  if (p.gitHosts !== undefined && ((p.gitTokenHosts ?? []) as string[]).some(h => !(p.gitHosts as string[]).includes(h))) throw configError('plan.gitTokenHosts deve estar contido em plan.gitHosts');
  if (p.repositories !== undefined) { const wrong = checkRepoRules(p.repositories, baseIds); if (wrong) bad(`repositories: ${wrong}`); }
  if (p.allowFileUrls !== undefined && typeof p.allowFileUrls !== 'boolean') bad('allowFileUrls deve ser verdadeiro ou falso');
  return {
    maxRounds: p.maxRounds ?? 40, timeoutMs: p.timeoutMs ?? 600000, maxTokens: p.maxTokens ?? 400000,
    ...(p.gitTokenEnv !== undefined ? { gitTokenEnv: p.gitTokenEnv, gitTokenHosts: p.gitTokenHosts } : {}),
    gitUser: p.gitUser ?? 'x-access-token', cloneTimeoutMs: p.cloneTimeoutMs ?? 120000, cloneMaxMb: p.cloneMaxMb ?? 200,
    allowFileUrls: p.allowFileUrls ?? false,
    ...(p.gitHosts !== undefined ? { gitHosts: p.gitHosts } : {}),
    ...(p.repositories !== undefined ? { repositories: p.repositories } : {}),
  } as PlanConfig; // every field was checked above
}

/** The plan part: `plan` + where it came from, only when planning is on. */
function planPart(plan: unknown, source: Source, baseIds: string[] = []): PlanPart {
  const checked = checkPlan(plan, baseIds);
  return checked ? { plan: checked, planSource: source } : {};
}

function checkTelemetry(t: unknown, dir: string): TelemetryConfig {
  if (!isObj(t)) throw configError('telemetry deve ser um objeto');
  if (t.file !== undefined && (typeof t.file !== 'string' || !t.file)) throw configError('telemetry.file deve ser texto');
  if (t.questions !== undefined && typeof t.questions !== 'boolean') throw configError('telemetry.questions deve ser verdadeiro ou falso');
  return { ...(t.file ? { file: resolve(dir, t.file) } : {}), ...(t.questions !== undefined ? { questions: t.questions } : {}) };
}

function checkFileOnly(key: 'audit' | 'usage', a: unknown, dir: string): { file?: string } {
  if (!isObj(a)) throw configError(`${key} deve ser um objeto`);
  if (a.file !== undefined && (typeof a.file !== 'string' || !a.file)) throw configError(`${key}.file deve ser texto`);
  return a.file ? { file: resolve(dir, a.file as string) } : {};
}

const LOGO_EXT = new Set(['.svg', '.png', '.webp']);
export const LOGO_MAX = 1024 * 1024;

/** The `brand` block: company logo (and an optional dark-theme one) inside the config file's folder; absolute paths out. */
function checkBrand(brand: unknown, dir: string): BrandConfig {
  if (!isObj(brand)) throw configError('brand deve ser um objeto');
  if (brand.name !== undefined && (typeof brand.name !== 'string' || !brand.name.trim())) throw configError('brand.name deve ser texto não vazio');
  const one = (key: 'logo' | 'logoDark', required: boolean) => {
    const v = brand[key];
    if (v === undefined && !required) return undefined;
    if (typeof v !== 'string' || !v.trim()) throw configError(required ? `brand.${key} é obrigatório` : `brand.${key}, se informado, precisa ser um caminho`);
    const lexical = resolve(dir, v);
    const inside = (p: string, root: string) => p.startsWith(root.endsWith(sep) ? root : root + sep);
    if (!inside(lexical, resolve(dir))) throw configError(`brand.${key} precisa ficar dentro da pasta do archlens-gui.json`);
    const abs = lexical;
    if (!LOGO_EXT.has(extname(abs).toLowerCase())) throw configError(`brand.${key}: use .svg, .png ou .webp`);
    let real: string, st: Stats;
    try { real = realpathSync(abs); st = statSync(real); } catch { throw configError(`brand.${key}: arquivo não encontrado: ${abs}`); }
    if (!st.isFile()) throw configError(`brand.${key}: arquivo não encontrado: ${abs}`);
    // A link inside the folder must not lead out of it.
    if (!inside(real, realpathSync(dir))) throw configError(`brand.${key} precisa ficar dentro da pasta do archlens-gui.json`);
    // The route's content type comes from the real file: a link named .svg to a .txt or .html is refused too.
    if (!LOGO_EXT.has(extname(real).toLowerCase())) throw configError(`brand.${key}: use .svg, .png ou .webp`);
    if (st.size > LOGO_MAX) throw configError(`brand.${key} passa de 1 MB`);
    return real;
  };
  const logo = one('logo', true)!; // required: never undefined
  const logoDark = one('logoDark', false);
  return { logo, ...(logoDark ? { logoDark } : {}), ...(brand.name ? { name: brand.name } : {}) };
}

/**
 * The LLM part: `llm` + the environment for the provider (process env over the .env file). Without `llm` nothing is
 * read: the text search is opt-in.
 */
function llmPart(llm: unknown, envFile: string | undefined, dir: string, source: Source): LlmPart {
  if (!llm) return {};
  const { env, file } = loadEnv({ envFile, dir });
  return { llm: checkLlm(llm), llmSource: source, env, envFile: file };
}

/** The login and who opens each base: both, or none; and the record of it. */
function authPart({ auth, access, audit, usage }: Unread, dailyTokens: number | undefined, noAuth: boolean | undefined, bases: BaseEntry[], envFile: string | undefined, dir: string): AuthPart {
  if (noAuth) return { auth: false };
  if (auth === undefined || auth === false) {
    if (access !== undefined) throw configError('access precisa do login: configure "auth"');
    if (audit !== undefined) throw configError('audit precisa do login: configure "auth"');
    if (usage !== undefined) throw configError('usage precisa do login: configure "auth"');
    if (dailyTokens !== undefined) throw configError('llm.dailyTokens precisa do login: configure "auth"');
    return auth === false ? { auth } : {};
  }
  if (access === undefined) throw configError('auth sem "access": diga que grupos abrem cada base');
  const { env, file } = loadEnv({ envFile, dir });
  const checked = checkAuth(auth, env);
  const { access: rules, unreachable } = checkAccess(access, bases.map(b => b.id));
  const spending = usage !== undefined ? checkFileOnly('usage', usage, dir) : undefined;
  return {
    envFile: file, auth: checked, access: rules, ...(audit !== undefined ? { audit: checkFileOnly('audit', audit, dir) } : {}), ...(spending ? { usage: spending } : {}),
    warnings: [
      ...unreachable.map(id => `ninguém tem acesso à base "${id}" (access)`),
      ...(dailyTokens && !spending?.file ? ['o limite por pessoa recomeça do zero quando o servidor reinicia; para guardar a conta, defina usage.file'] : []),
    ],
  };
}

const envFileOf = (cfg: Unread, dir: string, given?: string): string | undefined => {
  if (cfg.envFile !== undefined && typeof cfg.envFile !== 'string') throw configError('envFile deve ser texto');
  return given ? resolve(given) : cfg.envFile ? resolve(dir, cfg.envFile) : undefined;
};

/** Only the databases of the config file, and the variables with their addresses. */
export function loadDatabases(file: string, envFile?: string): { databases?: Databases; env: Env } {
  const abs = resolve(file), dir = dirname(abs);
  const cfg = JSON.parse(readFileSync(abs, 'utf8')) as Unread;
  return { ...(cfg.databases === undefined ? {} : { databases: checkDatabases(cfg.databases, dir) }), env: loadEnv({ envFile: envFileOf(cfg, dir, envFile), dir }).env };
}

/** The configuration, from `file` or from the options of the command line, which win over it. */
export function loadConfig({ file, base, port, host, llm, envFile, plan, noAuth }: ConfigOptions = {}): GuiConfig {
  if (file) {
    const abs = resolve(file);
    const dir = dirname(abs);
    const cfg = JSON.parse(readFileSync(abs, 'utf8')) as Unread;
    const databases = cfg.databases === undefined ? undefined : checkDatabases(cfg.databases, dir);
    checkBases(cfg.bases ?? [], file, databases);
    const bases = ((cfg.bases ?? []) as { id: string; name?: string; path?: string; store?: unknown; create?: unknown }[]).map(b => ({
      id: b.id,
      ...(b.name ? { name: b.name } : {}),
      ...(b.store ? { at: checkStore(b.store, b.id, databases, configError) } : { path: resolve(dir, b.path!) }),
      ...(b.create ? { create: b.create } : {}),
    }) as BaseEntry); // checked above
    const ids = bases.map(b => b.id);
    if (cfg.port !== undefined && !inRange(cfg.port, 0, 65535)) throw configError('port deve ser um inteiro de 0 a 65535');
    if (cfg.host !== undefined && typeof cfg.host !== 'string') throw configError('host deve ser texto');
    const h = host ?? cfg.host;
    const ef = envFileOf(cfg, dir, envFile);
    // --llm takes the place of the block of the file, but not of the limit it sets
    const fileDaily = isObj(cfg.llm) && cfg.llm.dailyTokens !== undefined ? { dailyTokens: cfg.llm.dailyTokens } : {};
    const llmCfg = llmPart(llm ? { ...llm, ...fileDaily } : cfg.llm, ef, dir, llm ? 'cli' : 'file');
    if (noAuth) delete llmCfg.llm?.dailyTokens; // nobody to count it for
    const login = authPart(cfg, llmCfg.llm?.dailyTokens, noAuth, bases, ef, dir);
    const own = databases && loadEnv({ envFile: ef, dir });
    const warnings = [...(login.warnings ?? []), ...(own ? checkPlaces(bases, databases, own.env) : [])];
    return {
      file: abs,
      port: port ?? (cfg.port as number | undefined) ?? DEFAULT_PORT, ...(h ? { host: h } : {}), bases,
      ...llmCfg,
      ...login,
      ...(own ? { databases, env: own.env, envFile: own.file } : {}),
      ...(login.warnings || warnings.length ? { warnings } : {}),
      ...(plan ? planPart(isObj(cfg.plan) ? cfg.plan : true, 'cli', ids) : planPart(cfg.plan, 'file', ids)),
      ...(cfg.brand !== undefined ? { brand: checkBrand(cfg.brand, dir) } : {}),
      ...(cfg.telemetry !== undefined ? { telemetry: checkTelemetry(cfg.telemetry, dir) } : {}),
      ...opsPart(cfg, dir, bases),
    };
  }
  const common = { ...opsPart(), port: port ?? DEFAULT_PORT, ...(host ? { host } : {}), ...(noAuth ? { auth: false as const } : {}) };
  const llmCfg = llmPart(llm, envFile ? resolve(envFile) : undefined, process.cwd(), 'cli');
  const planCfg = planPart(plan ? true : undefined, 'cli');
  if (base) {
    const abs = resolve(base);
    return { ...common, bases: [{ id: basename(abs), path: abs }], ...llmCfg, ...planCfg };
  }
  return { ...common, bases: [], ...llmCfg, ...planCfg };
}
