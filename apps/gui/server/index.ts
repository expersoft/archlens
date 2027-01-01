#!/usr/bin/env node
// Entry point. Importing this module only exposes the API; the CLI runs when the file is executed directly:
//   node apps/gui/server/index.ts [--config gui.json | --base <dir>] [--port N] [--host H] [--no-auth]
import { parseArgs } from 'node:util';
import { dirname, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadConfig } from './config.ts';
import { startServer } from './app.ts';
import { log, setLogFormat } from './log.ts';
import { printStartup, startupLines } from './startup.ts';

export { startServer, loadConfig, log, printStartup, setLogFormat, startupLines };
/** Where the built front lives (apps/gui/dist). */
export const DIST_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../dist');

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { config: { type: 'string' }, base: { type: 'string' }, port: { type: 'string' }, host: { type: 'string' }, 'no-auth': { type: 'boolean' } } });
  try {
    const config = loadConfig({ file: values.config, base: values.base, host: values.host, port: values.port ? Number(values.port) : undefined, noAuth: values['no-auth'] });
    setLogFormat(config.log?.format ?? 'text');
    const srv = await startServer({ config, staticDir: existsSync(DIST_DIR) ? DIST_DIR : undefined });
    printStartup({ config, srv });
  } catch (e) {
    if (!(e as { code?: string }).code) throw e;
    console.error(`archlens GUI: ${(e as Error).message}`);
    process.exit(1);
  }
}
