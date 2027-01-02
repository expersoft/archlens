// The blocks of the config file for who runs the server. The environment wins over the file, so that an image brings its own.
import { resolve, sep } from 'node:path';
import type { LogFormat } from './log.ts';

/** Where the server copies the bases to, how often, and how many copies of each one stay. */
export interface BackupConfig { dir: string; everyHours: number; keep: number }
export interface OpsConfig {
  backup?: BackupConfig;
  log?: { format: LogFormat };
  /** The port with the health and the metrics; absent: none. */
  internal?: { port: number; host: string };
}
const INTERNAL_PORT = 9464;

const configError = (message: string) => Object.assign(new Error(message), { code: 'E_GUI_CONFIG' });

/** The block `name`, an object with only `fields`. */
function block(raw: unknown, name: string, fields: string[]): Record<string, unknown> {
  if (raw === undefined) return {};
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw configError(`${name} deve ser um objeto`);
  const unknown = Object.keys(raw).find(k => !fields.includes(k));
  if (unknown) throw configError(`${name}: campo desconhecido "${unknown}"`);
  return raw as Record<string, unknown>;
}

function internalPart(raw: unknown): OpsConfig {
  const given = block(raw, 'internal', ['port', 'host']);
  const fromEnv = process.env.ARCHLENS_INTERNAL_PORT || undefined;
  if (raw === undefined && !fromEnv) return {}; // an address alone turns nothing on
  const port = fromEnv ? Number(fromEnv) : given.port ?? INTERNAL_PORT;
  if (!Number.isInteger(port) || (port as number) < 0 || (port as number) > 65535) throw configError(`${fromEnv ? 'ARCHLENS_INTERNAL_PORT' : 'internal.port'} deve ser um inteiro de 0 a 65535`);
  const host = (process.env.ARCHLENS_INTERNAL_HOST || undefined) ?? given.host ?? '127.0.0.1';
  if (typeof host !== 'string' || !host) throw configError('internal.host deve ser texto não vazio');
  return { internal: { port: port as number, host } };
}

function backupPart(raw: unknown, dir: string, bases: { id: string; path?: string }[]): OpsConfig {
  if (raw === undefined) return {};
  const given = block(raw, 'backup', ['dir', 'everyHours', 'keep']);
  if (typeof given.dir !== 'string' || !given.dir) throw configError('backup.dir é obrigatório: a pasta das cópias');
  const number = (key: 'everyHours' | 'keep', otherwise: number, max: number) => {
    const v = given[key] ?? otherwise;
    if (!Number.isInteger(v) || (v as number) < 1 || (v as number) > max) throw configError(`backup.${key} deve ser um inteiro de 1 a ${max}`);
    return v as number;
  };
  const to = resolve(dir, given.dir);
  const inside = bases.find(b => b.path && `${to}${sep}`.startsWith(`${b.path}${sep}`));
  if (inside) throw configError(`backup.dir não pode ficar dentro da base "${inside.id}"`);
  return { backup: { dir: to, everyHours: number('everyHours', 24, 168), keep: number('keep', 14, 1000) } };
}

/** `dir`: the folder of the config file. */
export function opsPart(raw: { log?: unknown; internal?: unknown; backup?: unknown } = {}, dir = '.', bases: { id: string; path?: string }[] = []): OpsConfig {
  const { format: inFile } = block(raw.log, 'log', ['format']);
  const fromEnv = process.env.ARCHLENS_LOG_FORMAT || undefined;
  const format = fromEnv ?? inFile;
  if (format !== undefined && format !== 'text' && format !== 'json') throw configError(`${fromEnv ? 'ARCHLENS_LOG_FORMAT' : 'log.format'} deve ser "text" ou "json"`);
  return { ...(format === undefined ? {} : { log: { format } }), ...internalPart(raw.internal), ...backupPart(raw.backup, dir, bases) };
}
