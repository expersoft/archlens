// backup: a copy of a base, or of every base of the GUI (--config).
import { backupBase } from '../../backup.ts';
import { fail, failFrom } from '../errors.ts';
import { relPath } from '../files.ts';
import type { BackupCopy } from '../../backup.ts';
import type { Command } from '../command.ts';

const USAGE = 'uso: archlens backup <base> --out <pasta> [--id ID] [--keep N] [--json]\n     archlens backup --config archlens-gui.json --out <pasta> [--keep N] [--json]';

export const command: Command = {
  name: 'backup', base: 'none',
  async run({ args, file }) {
    const text = (v: string | true | undefined) => (typeof v === 'string' ? v : undefined);
    const out = text(args.out), config = text(args.config), id = text(args.id);
    if (!out || (file ? args.config !== undefined : !config) || (args.id !== undefined && (!id || config))) fail(USAGE);
    const keep = args.keep === undefined ? undefined : Number(args.keep);
    if (keep !== undefined && (args.keep === true || !Number.isInteger(keep) || keep < 1)) fail('--keep aceita um inteiro a partir de 1');
    const told = ({ path, info, removed }: BackupCopy & { removed: string[] }) =>
      console.log(`✓ ${relPath(path)} (base "${info.id}", versão ${info.version.slice(0, 12)})${removed.length ? `; ${removed.length} cópia(s) antiga(s) apagada(s)` : ''}`);
    if (file) {
      let copy: Awaited<ReturnType<typeof backupBase>>;
      try { copy = await backupBase(file, out, { id, keep }); } catch (e) { failFrom(e); }
      if (args.json) console.log(JSON.stringify(copy)); else told(copy);
      return 0;
    }
    // import() takes a URL; its type only takes a string
    const { loadConfig } = await import(new URL('../../../../apps/gui/server/config.ts', import.meta.url) as unknown as string) as typeof import('../../../../apps/gui/server/config.ts');
    let bases: { id: string; path: string }[];
    try { bases = loadConfig({ file: config, noAuth: true }).bases.flatMap(b => (b.path === undefined ? [] : [b])); } catch (e) { failFrom(e); } // the login and its secrets have no part in this
    if (!bases.length) fail(`${config} não tem bases`);
    const copies: BackupCopy[] = [];
    let failed = false;
    for (const b of bases) {
      try {
        const copy = await backupBase(b.path, out, { id: b.id, keep });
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
