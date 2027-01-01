// login-check: the login of the GUI, checked without going in.
import { fail } from '../errors.ts';
import type { Command } from '../command.ts';

const USAGE = 'uso: archlens login-check --config archlens-gui.json [--env-file PATH]';

export const command: Command = {
  name: 'login-check', base: 'none',
  async run({ args, file }) {
    const { config, 'env-file': envFile } = args;
    if (file || typeof config !== 'string' || envFile === true) fail(USAGE);
    // import() takes a URL; its type only takes a string
    const { checkLogin } = await import(new URL('../../../../apps/gui/server/auth/check.ts', import.meta.url) as unknown as string) as typeof import('../../../../apps/gui/server/auth/check.ts');
    const checks = await checkLogin(config, envFile);
    for (const { ok, warn, text } of checks) {
      if (!ok) console.error(`✗ ${text}`);
      else if (warn) console.error(`aviso: ${text}`);
      else console.log(`✓ ${text}`);
    }
    if (!checks.every(c => c.ok)) return 1;
    console.log('O que só um login mostra: se o segredo está certo, se o endereço de retorno foi registrado e se os grupos vêm no token.');
    return 0;
  },
};
