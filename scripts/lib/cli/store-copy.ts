// store copy: a whole base from a folder to a database of the GUI, and back.
import { createInterface } from 'node:readline/promises';
import { fail, failFrom } from './errors.ts';
import { relPath } from './files.ts';
import { fromGui } from './gui.ts';
import type { Args } from './args.ts';
import type * as Databases from '../../../apps/gui/server/database/commands.ts';
import type * as Copy from '../../../apps/gui/server/database/copy.ts';

const USAGE = 'uso: archlens store copy <pasta> --to <banco>/<base> --config archlens-gui.json [--dry-run] [--replace [--yes]] | --verify\n'
  + '     archlens store copy --from <banco>/<base> <pasta nova> --as json|markdown --config archlens-gui.json [--dry-run] [--force]';
const WHAT: Record<string, string> = { element: 'elemento', relationship: 'relação', view: 'visão', doc: 'documentação de', note: 'nota', round: 'rodada do histórico nº' };
const SHOWN = 20;

const of = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const told = ({ elements, relationships, views, rounds, docs }: Copy.Counts) =>
  [of(elements, 'elemento', 'elementos'), of(relationships, 'relação', 'relações'), of(views, 'visão', 'visões'), of(rounds, 'rodada', 'rodadas'), of(docs, 'documentação', 'documentações')].join(', ');
const short = (version: string) => version.replace(/^sha256:/, '').slice(0, 12);
/** The folders files are in, or their names; of notes/, one more level. */
function placesOf(files: string[]): string {
  const places = [...new Set(files.map(f => { const at = f.split('/'); const deep = at[0] === 'notes' && at.length > 2 ? 2 : 1; return at.length > deep ? `${at.slice(0, deep).join('/')}/` : f; }))];
  return places.slice(0, 5).join(', ') + (places.length > 5 ? ` e mais ${places.length - 5}` : '');
}
const nameOf = (ref: string) => {
  const at = ref.indexOf(':');
  if (at < 0) return 'nome ou formato da base';
  const [kind, id] = [ref.slice(0, at), ref.slice(at + 1)];
  return `${WHAT[kind]} ${kind === 'round' ? Number(id) + 1 : id}`;
};

/** Whether somebody typed the name of the base that is about to be replaced. */
async function typed(base: string, there: Copy.Counts): Promise<boolean> {
  if (!process.stdin.isTTY) fail(`a base "${base}" tem conteúdo (${told(there)}); para trocá-lo sem perguntar, acrescente --yes`);
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  try { return (await ask.question(`A base "${base}" tem ${told(there)}, e tudo isso será trocado. Digite o nome dela para continuar: `)).trim() === base; } finally { ask.close(); }
}

export async function storeCopy(args: Args): Promise<number> {
  const { to, from, as, config, 'env-file': envFile } = args;
  const folder = args._[2];
  const place = to ?? from;
  const slash = typeof place === 'string' ? place.indexOf('/') : -1;
  const [replace, dryRun, verify, force] = [!!args.replace, !!args['dry-run'], !!args.verify, !!args.force];
  const inward = to !== undefined;
  if (!folder || typeof place !== 'string' || (inward && from !== undefined) || slash < 1 || slash === place.length - 1 || typeof config !== 'string' || envFile === true
    || (inward ? as !== undefined || force || (verify && (replace || dryRun)) : (as !== 'json' && as !== 'markdown') || replace || verify)) fail(USAGE);
  const name = place.slice(0, slash), base = place.slice(slash + 1);
  const { openNamed } = await fromGui<typeof Databases>('database/commands.ts');
  const { compare, copyIn, copyOut } = await fromGui<typeof Copy>('database/copy.ts');
  try {
    const db = openNamed(config, name, envFile);
    const there = { db, name, base };
    try {
      if (verify) {
        const different = await compare({ source: folder, ...there });
        if (!different.length) { console.log(`✓ a pasta e a base "${base}" do banco são iguais`); return 0; }
        console.error(`✗ a pasta e a base "${base}" do banco diferem em ${of(different.length, 'item', 'itens')}:\n${different.slice(0, SHOWN).map(ref => `  ${nameOf(ref)}`).join('\n')}${different.length > SHOWN ? `\n  e mais ${different.length - SHOWN}` : ''}`);
        return 1;
      }
      const done = inward
        ? await copyIn({ source: folder, ...there, replace, dryRun, ...(args.yes ? {} : { confirm: (now: Copy.Counts) => typed(base, now) }) })
        : await copyOut({ ...there, dest: folder, as: as as 'json' | 'markdown', dryRun, force });
      console.log(`✓ ${base}: ${told(done.counts)}`);
      console.log(`✓ conferido: ${inward ? 'o banco' : 'a pasta'} devolve a mesma base (versão ${short(done.version)})`);
      if (done.outside.length) console.log(`  ${done.outside.length === 1 ? 'ficou' : 'ficaram'} na origem: ${of(done.outside.length, 'arquivo que não é', 'arquivos que não são')} da base (${placesOf(done.outside)})`);
      if (done.replaced) console.log(`  no lugar de: ${told(done.replaced)}`);
      if (dryRun) { console.log('ensaio: nada foi gravado'); return 0; }
      if (inward) console.log(`\nAtenção: ${relPath(folder)} continua funcionando para a CLI e as skills, mas não é mais a base oficial.\nO que for editado nela não chega ao banco. Arquive a pasta quando confirmar que está tudo certo.`);
      return 0;
    } finally { await db.close(); }
  } catch (e) { failFrom(e); }
}
