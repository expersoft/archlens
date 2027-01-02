// The command line, read into options.
import { fail } from './errors.ts';

/** The options some command reads. parseArgs keeps the others too, and nothing looks at them. */
export type Option = 'answers' | 'apply' | 'as' | 'author' | 'base' | 'branch' | 'config' | 'delta' | 'depth' | 'doc' | 'dry-run' | 'element' | 'endpoint' | 'env-file' | 'force'
  | 'format' | 'from' | 'full' | 'helm-render' | 'help' | 'host' | 'id' | 'if-changed' | 'ingest' | 'json' | 'keep' | 'llm' | 'mode' | 'model' | 'name' | 'no-auth' | 'open' | 'out'
  | 'out-dir' | 'plan' | 'port' | 'prefix' | 'read-check' | 'receipts' | 'ref' | 'remote' | 'replace' | 'repo' | 'resume' | 'server' | 'shots' | 'source-id'
  | 'spec' | 'store' | 'strict' | 'suggested' | 'system' | 'title' | 'to' | 'undo' | 'verify' | 'via' | 'view' | 'yes';
/** The command line: `_` has the command and its arguments; an option without a value is true. */
export type Args = { _: string[] } & { [K in Option]?: string | true };

/** The ones that never take a value: what comes after them is an argument of the command. */
const FLAGS: ReadonlySet<string> = new Set(['dry-run', 'force', 'if-changed', 'no-auth', 'open', 'replace', 'verify', 'yes']);

export function parseArgs(argv: string[]): Args {
  const args: Args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      if (k === '_') fail('opção desconhecida "--_"'); // args._ is the list of arguments
      const next = argv[i + 1];
      if (FLAGS.has(k) || next === undefined || next.startsWith('--')) args[k as Option] = true; else { args[k as Option] = next; i++; }
    } else args._.push(a);
  }
  return args;
}
