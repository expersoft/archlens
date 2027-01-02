// store: convert: the base in another store; copy: a copy of it in a database of the GUI, or from one (../store-copy.ts).
import { join, relative, resolve } from 'node:path';
import { convertFolder, convertToGbrain } from '../../store/convert.ts';
import { openStore, resolveBase } from '../../store/index.ts';
import { outputsToKeep } from '../base.ts';
import { fail, failFrom } from '../errors.ts';
import { atomicWrite, relPath } from '../files.ts';
import { afterConvert } from '../receipts.ts';
import { storeCopy } from '../store-copy.ts';
import type { ConvertRequested, Converted } from '../../store/convert.ts';
import type { Option } from '../args.ts';
import type { Command } from '../command.ts';

export const command: Command = {
  name: 'store', base: 'none',
  async run({ args, file }) {
    const usage = 'uso: archlens store convert <base> --to markdown|json [--force] | --to gbrain --mode git --repo R [--remote origin] [--branch main] [--prefix archlens]\n'
      + '  | --to gbrain --mode mcp --server S [--source-id ID] [--prefix archlens]   (o agente faz as gravações; veja "archlens remote <base> check --server S")\n'
      + '     archlens store copy …   (entre uma pasta e um banco da GUI)';
    if (file === 'copy') return storeCopy(args);
    if (file !== 'convert' || !args.to || args.to === true) fail(usage);
    const target = args._[2];
    let loc: ReturnType<typeof resolveBase>;
    try { loc = resolveBase(target); } catch (e) { failFrom(e); }
    if (loc.kind !== 'folder' || !loc.exists) fail(`E_STORE_CONVERT: ${target ?? '.'} não é uma pasta de base (migre bases antigas com "archlens migrate")`);
    outputsToKeep(openStore(loc)); // before anything is written
    let res: Converted & Partial<Pick<ConvertRequested, 'request' | 'apply' | 'connector'>>;
    try {
      if (args.to === 'gbrain') {
        const opt = (k: Option) => (typeof args[k] === 'string' ? args[k] : undefined);
        // The manifest keeps `repo` relative to the base folder, so the base and the clone move together.
        const repo = opt('repo') && relative(loc.path, resolve(opt('repo')!));
        const store = Object.fromEntries(Object.entries({ kind: 'gbrain', mode: opt('mode'), remote: opt('remote'), branch: opt('branch'), prefix: opt('prefix'), repo, server: opt('server'), sourceId: opt('source-id') }).filter(([, v]) => v !== undefined));
        res = await convertToGbrain(loc, store) as typeof res; // with `request` there is nothing of Converted beyond the pages
        if (res.request) {
          // MCP mode: the agent makes the writes; the folder changes with the last receipt.
          const out = typeof args.out === 'string' ? args.out : res.connector!.remote.requestPath(res.request);
          atomicWrite(out, JSON.stringify(res.request, null, 2) + '\n');
          console.log(`✓ pedido "apply" em ${relPath(out)}: ${res.request.calls.length} chamada(s) ao MCP do gbrain, ${res.pages} página(s) (só criação; o prefixo precisa estar vazio)`);
          console.log(`  próximo: faça as chamadas na ordem e grave o resultado bruto de cada uma em { "archlens-remote": "1.0", "request": "${res.request.id}", "results": [...] }; `
            + `depois rode "archlens apply ${target ?? '.'} --receipts <resposta.json>" (a pasta local só muda com o último recibo)`);
          console.log(`  registro: ${relPath(join(loc.path, '.archlens', 'applies', `${res.apply}.json`))}`);
          return 0;
        }
        for (const w of res.warnings!) console.warn(`  aviso: ${w}`);
      } else res = await convertFolder(loc, String(args.to), { force: args.force === true });
    } catch (e) { failFrom(e); }
    await afterConvert(loc, res);
    return 0;
  },
};
