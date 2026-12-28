// extract: the canonical model as JSON.
import { atomicWrite } from '../files.ts';
import type { Command } from '../command.ts';

export const command: Command = {
  name: 'extract', base: 'existing', preview: false,
  async run({ args, base }) {
    const text = JSON.stringify(base.raw, null, 2) + '\n';
    if (args.out && args.out !== true) { atomicWrite(args.out, text); console.log(`✓ ${args.out}`); } else process.stdout.write(text);
    return 0;
  },
};
