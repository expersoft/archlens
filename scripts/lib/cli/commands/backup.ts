// backup: a copy of a base, or of every base of the GUI (--config).
import { backupBase } from '../../backup.ts';
import { fail, failFrom } from '../errors.ts';
import { relPath } from '../files.ts';
import { fromGui } from '../gui.ts';
import type { BackupCopy } from '../../backup.ts';
import type { Command } from '../command.ts';
import type { GuiConfig } from '../../../../apps/gui/server/config.ts';
import type * as Databases from '../../../../apps/gui/server/database/commands.ts';
import type * as Copy from '../../../../apps/gui/server/database/copy.ts';
import type * as Config from '../../../../apps/gui/server/config.ts';

const USAGE = 'uso: archlens backup <base> --out <pasta> [--id ID] [--keep N] [--json]\n     archlens backup --config archlens-gui.json --out <pasta> [--base ID] [--if-changed] [--env-file PATH] [--keep N] [--json]';

export const command: Command = {
  name: 'backup', base: 'none',
  async run({ args, file }) {
    const text = (v: string | true | undefined) => (typeof v === 'string' ? v : undefined);
    const out = text(args.out), config = text(args.config), id = text(args.id), only = text(args.base), envFile = text(args['env-file']);
    if (!out || (file ? args.config !== undefined : !config) || (args.id !== undefined && (!id || config)) || (!config && (args.base ?? args['if-changed'] ?? args['env-file']) !== undefined) || args.base === true || args['env-file'] === true) fail(USAGE);
    const keep = args.keep === undefined ? undefined : Number(args.keep);
    if (keep !== undefined && (args.keep === true || !Number.isInteger(keep) || keep < 1)) fail('--keep aceita um inteiro a partir de 1');
    const told = ({ path, info, removed, renewed }: BackupCopy & { removed: string[]; renewed?: true }) =>
      console.log(`✓ ${relPath(path)} (base "${info.id}", versão ${info.version.slice(0, 12)})${renewed ? '; nada mudou: só a data é nova' : ''}${removed.length ? `; ${removed.length} cópia(s) antiga(s) apagada(s)` : ''}`);
    if (file) {
      let copy: Awaited<ReturnType<typeof backupBase>>;
      try { copy = await backupBase(file, out, { id, keep }); } catch (e) { failFrom(e); }
      if (args.json) console.log(JSON.stringify(copy)); else told(copy);
      return 0;
    }
    const { loadConfig } = await fromGui<typeof Config>('config.ts');
    let bases: GuiConfig['bases'];
    try { bases = loadConfig({ file: config, envFile, noAuth: true }).bases; } catch (e) { failFrom(e); } // the login and its secrets have no part in this
    if (!bases.length) fail(`${config} não tem bases`);
    if (only !== undefined) bases = bases.filter(b => b.id === only);
    if (!bases.length) fail(`a base "${only}" não está em ${config}`);
    /** A base of a database: its driver is only loaded when there is one. */
    const fromDatabase = async (b: { id: string; at: { database: string; base: string } }) => {
      const { openNamed } = await fromGui<typeof Databases>('database/commands.ts');
      const { backupOut } = await fromGui<typeof Copy>('database/copy.ts');
      const db = openNamed(config!, b.at.database, envFile);
      try { return await backupOut({ db, name: b.at.database, base: b.at.base, out, id: b.id, keep, ifChanged: !!args['if-changed'] }); } finally { await db.close(); }
    };
    const copies: BackupCopy[] = [];
    let failed = false;
    for (const b of bases) {
      try {
        const copy = b.path === undefined ? await fromDatabase(b) : await backupBase(b.path, out, { id: b.id, keep });
        copies.push(copy);
        if (!args.json) told(copy);
      } catch (e) {
        if ((e as { code?: string }).code === 'E_BACKUP_REMOTE') { console.error(`aviso: a base "${b.id}" está num gbrain e não entra na cópia; quem a guarda é o repositório dela`); continue; }
        failed = true;
        console.error(`✗ base "${b.id}": ${(e as Error).message}`);
      }
    }
    if (args.json) console.log(JSON.stringify(copies));
    return failed ? 1 : 0;
  },
};
