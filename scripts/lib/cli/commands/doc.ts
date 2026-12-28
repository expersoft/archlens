// doc: the ARCHITECTURE.md, generated again.
import { validateModel } from '../../validate.ts';
import { assertWritable, writeDoc } from '../base.ts';
import { fail } from '../errors.ts';
import { relPath } from '../files.ts';
import { printIssues } from '../report.ts';
import type { Command } from '../command.ts';

export const command: Command = {
  name: 'doc', base: 'existing', preview: false,
  async run({ args, store, base }) {
    await assertWritable(store);
    const { errors } = validateModel(base.raw);
    if (errors.length) { printIssues(errors, 'ERRO'); fail('corrija os erros antes de gerar o documento', 2); }
    const out = writeDoc(store, base, args.out && args.out !== true ? args.out : undefined);
    console.log(`✓ ${relPath(out)}`);
    return 0;
  },
};
