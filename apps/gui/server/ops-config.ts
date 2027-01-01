// The blocks of the config file for who runs the server. The environment wins over the file, so that an image brings its own.
import type { LogFormat } from './log.ts';

export interface OpsConfig { log?: { format: LogFormat } }

const configError = (message: string) => Object.assign(new Error(message), { code: 'E_GUI_CONFIG' });

/** The block `name`, an object with only `fields`. */
function block(raw: unknown, name: string, fields: string[]): Record<string, unknown> {
  if (raw === undefined) return {};
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw configError(`${name} deve ser um objeto`);
  const unknown = Object.keys(raw).find(k => !fields.includes(k));
  if (unknown) throw configError(`${name}: campo desconhecido "${unknown}"`);
  return raw as Record<string, unknown>;
}

export function opsPart(raw: { log?: unknown } = {}): OpsConfig {
  const { format: inFile } = block(raw.log, 'log', ['format']);
  const fromEnv = process.env.ARCHLENS_LOG_FORMAT || undefined;
  const format = fromEnv ?? inFile;
  if (format !== undefined && format !== 'text' && format !== 'json') throw configError(`${fromEnv ? 'ARCHLENS_LOG_FORMAT' : 'log.format'} deve ser "text" ou "json"`);
  return format === undefined ? {} : { log: { format } };
}
