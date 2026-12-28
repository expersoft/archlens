// plan: a delta against the base, written as a plan. Never writes the base.
import { fail } from '../errors.ts';
import { relPath } from '../files.ts';
import { planCommand, withArgs } from '../plan-flow.ts';
import type { Command } from '../command.ts';

export const command: Command = {
  name: 'plan', base: 'create',
  async run({ args, file, store }) {
    const usage = 'uso: archlens plan <base> <delta.json> --out <plano.json> [--answers <plano-anterior.json>] [--json]\n'
      + '  sem <delta.json>, --answers reaproveita o delta do plano anterior';
    if (!args.out || args.out === true) fail(usage);
    const names = { base: file ?? relPath(store.locator.path), plan: args.out };
    const planned = await planCommand(store, args._[2], args, args.out, names);
    if (!planned) fail(usage);
    if (args.json || planned.plan.blocked) return planned.exitCode;
    const next = planned.plan.state === 'final'
      ? `archlens apply ${names.base} ${args.out}`
      : `responda os itens pendentes em ${args.out} (campo "resolution") e rode: archlens plan ${names.base} --answers ${args.out} --out ${withArgs('<novo>', names)}`;
    console.log(`  próximo passo: ${next}`);
    return planned.exitCode;
  },
};
