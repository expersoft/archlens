// render: the animated HTML.
import { normalizeModel } from '../../model.ts';
import { buildHtml } from '../delivery.ts';
import { fail } from '../errors.ts';
import { atomicWrite, openFile } from '../files.ts';
import { specsOf } from '../preview.ts';
import type { Command } from '../command.ts';

export const command: Command = {
  name: 'render', base: 'existing', preview: true,
  async run({ args, base, preview, raw }) {
    const model = normalizeModel(raw);
    if (!args.out || args.out === true) fail('informe --out arquivo.html');
    const { html, failed } = await buildHtml(raw, specsOf({ args, preview }, model), { title: typeof args.title === 'string' ? args.title : undefined, preview, docs: preview ? undefined : base!.docs, full: !!args.full });
    atomicWrite(args.out, html);
    console.log(`✓ ${args.out}`);
    if (args.open) openFile(args.out);
    return failed.length ? 1 : 0;
  },
};
