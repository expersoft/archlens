// show: the report of a plan.
import { show as showPlan } from '../../api.ts';
import { loadBase } from '../base.ts';
import { fail, failFrom } from '../errors.ts';
import { atomicWrite, readJson } from '../files.ts';
import type { Plan } from '../../merge.ts';
import type { Command } from '../command.ts';

export const command: Command = {
  name: 'show', base: 'create',
  async run({ args, store }) {
    if (!args._[2]) fail('uso: archlens show <base> <plano.json> [--out f.md] [--json]');
    await loadBase(store);
    let text: string;
    try {
      const data = await showPlan(store, readJson(args._[2]) as Plan, { format: args.json ? 'json' : 'md' });
      text = args.json ? JSON.stringify(data, null, 2) + '\n' : data as string;
    } catch (e) { failFrom(e, 2); }
    if (args.out && args.out !== true) { atomicWrite(args.out, text); console.log(`✓ ${args.out}`); } else process.stdout.write(text);
    return 0;
  },
};
