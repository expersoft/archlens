#!/usr/bin/env node
// archlens CLI — model → knowledge base (ARCHITECTURE.md) → C4 / ArchiMate views → animated HTML.
// Here: the command line, the base opened the way the command asks, and the exit code. The commands are in lib/cli/commands/.
import { parseArgs } from './lib/cli/args.ts';
import { openBase, requireRaw } from './lib/cli/base.ts';
import { COMMANDS } from './lib/cli/commands/index.ts';
import { CliError, fail } from './lib/cli/errors.ts';
import { HELP } from './lib/cli/help.ts';
import { loadPreview } from './lib/cli/preview.ts';

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const [cmd, file] = args._;
  if (!cmd || args.help || cmd === 'help') { console.log(HELP); return 0; }
  const command = COMMANDS.find(c => c.name === cmd);
  if (!command) fail(`comando desconhecido "${cmd}"\n\n${HELP}`);
  if (command.base === 'none') return command.run({ args, file });
  if (command.base === 'create') return command.run({ args, file, store: openBase(file, { create: true }) });
  const previewing = command.preview && !!(args.delta || args.plan); // "" (an empty --plan) counts as false
  const store = openBase(file, { create: previewing && file != null });
  if (!command.preview) return command.run({ args, file, store, base: await requireRaw(store) });
  if (!previewing) {
    const base = await requireRaw(store);
    return command.run({ args, file, store, base, preview: null, raw: base.raw });
  }
  const preview = await loadPreview(store, args);
  if (cmd !== 'resolve' && !args.json) console.log(`prévia de ${preview.label}`);
  if (preview.droppedViews.length) {
    const say = cmd === 'resolve' || args.json ? console.warn : console.log;
    say(`  visões afetadas pelo delta (somem ou mudam no apply): ${preview.droppedViews.join(', ')}`);
  }
  return command.run({ args, file, store, base: null, preview, raw: preview.raw });
}

// On success the process ends by itself: "serve" goes on running after its command returns.
main().then(code => { process.exitCode = code; }, (e: Error) => {
  console.error(`archlens: ${e instanceof CliError ? e.message : e.stack || e.message}`);
  process.exit(e instanceof CliError ? e.exitCode : 1);
});
