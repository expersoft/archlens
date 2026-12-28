// init: a new base, with the store it asks for.
import { basename, dirname, relative, resolve } from 'node:path';
import { initBase } from '../../store/config.ts';
import { fail, failFrom } from '../errors.ts';
import { relPath } from '../files.ts';
import type { Option } from '../args.ts';
import type { Command } from '../command.ts';

export const command: Command = {
  name: 'init', base: 'none',
  async run({ args, file }) {
    const usage = 'uso: archlens init <pasta> --store json|markdown|gbrain [--name N] [--mode git|mcp] [--repo R] [--remote origin] [--branch main] [--server S] [--source-id ID] [--prefix archlens]';
    if (!file || !args.store || args.store === true) fail(usage);
    const dir = resolve(file);
    const opt = (k: Option) => (typeof args[k] === 'string' ? args[k] : undefined);
    const fields = { mode: opt('mode'), remote: opt('remote'), branch: opt('branch'), server: opt('server'), sourceId: opt('source-id'), prefix: opt('prefix') };
    // The manifest keeps `repo` relative to the base folder, so the base and the clone move together.
    const repo = opt('repo') && relative(dir, resolve(opt('repo')!));
    const store = Object.fromEntries(Object.entries({ kind: args.store, ...fields, repo }).filter(([, v]) => v !== undefined));
    const name = opt('name') ?? (basename(dirname(dir)) || 'Arquitetura');
    let path: string;
    try { path = initBase(dir, { name, store, warn: w => console.warn(`  aviso: ${w}`) }); } catch (e) { failFrom(e); }
    console.log(`✓ ${relPath(path)} criado (conector ${args.store}${store.mode ? `, modo ${store.mode}` : ''})`);
    console.log(`  próximo: planeje o conteúdo com a skill archlens-plan e grave com archlens-apply`);
    return 0;
  },
};
