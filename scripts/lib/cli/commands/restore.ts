// restore: a copy made by "backup" back in the folder of a base.
import { restoreBase } from '../../backup.ts';
import { fail, failFrom } from '../errors.ts';
import { relPath } from '../files.ts';
import type { Restored } from '../../backup.ts';
import type { Command } from '../command.ts';

export const command: Command = {
  name: 'restore', base: 'none',
  async run({ args }) {
    const [, copy, dest] = args._;
    if (!copy || !dest) fail('uso: archlens restore <cópia> <pasta da base> [--replace]');
    let r: Restored;
    try { r = await restoreBase(copy, dest, { replace: !!args.replace }); } catch (e) { failFrom(e); }
    console.log(`✓ ${relPath(r.path)} restaurada (versão ${r.version.slice(0, 12)})`);
    if (r.previous) console.log(`  a base de antes ficou em ${relPath(r.previous)}`);
    if (r.changed) console.error('aviso: alguém gravou na base durante a restauração e ela não está igual à cópia; restaure de novo sem ninguém editando');
    return 0;
  },
};
