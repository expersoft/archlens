// deliver: the animated HTML with screenshots and quality checks.
import { deliverHtml } from '../../build.ts';
import { normalizeModel } from '../../model.ts';
import { deliver, deliverOpts } from '../delivery.ts';
import { fail } from '../errors.ts';
import { specsOf } from '../preview.ts';
import type { Command } from '../command.ts';

export const command: Command = {
  name: 'deliver', base: 'existing', preview: true,
  async run({ args, base, preview, raw }) {
    const model = normalizeModel(raw);
    if (!args.out || args.out === true) fail('informe --out arquivo.html');
    return await deliver(deliverHtml(raw, specsOf({ args, preview }, model), args.out, deliverOpts(args, preview, base?.docs)), args);
  },
};
