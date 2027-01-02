// db: the databases of the GUI, for who runs them: migrate makes or updates the schema; check says what is not right.
import { fail, failFrom } from '../errors.ts';
import { fromGui } from '../gui.ts';
import type { Command } from '../command.ts';
import type * as Databases from '../../../../apps/gui/server/database/commands.ts';

const USAGE = 'uso: archlens db migrate|check --config archlens-gui.json [--env-file PATH]';

export const command: Command = {
  name: 'db', base: 'none',
  async run({ args, file }) {
    const { config, 'env-file': envFile } = args;
    if ((file !== 'migrate' && file !== 'check') || typeof config !== 'string' || envFile === true) fail(USAGE);
    const { checkAll, migrateAll } = await fromGui<typeof Databases>('database/commands.ts');
    try {
      if (file === 'migrate') {
        for await (const { database, from, to, applied } of migrateAll(config, envFile)) {
          console.log(`✓ ${database}: esquema ${!applied.length ? 'em dia' : from ? `atualizado da versão ${from}` : 'criado'} (versão ${to})`);
        }
        return 0;
      }
      let ok = true;
      for await (const check of checkAll(config, envFile)) {
        ok &&= check.ok;
        if (!check.ok) console.error(`✗ ${check.text}`);
        else if (check.warn) console.error(`aviso: ${check.text}`);
        else console.log(`✓ ${check.text}`);
      }
      return ok ? 0 : 1;
    } catch (e) { failFrom(e); }
  },
};
