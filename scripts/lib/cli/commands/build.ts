// build: the document and the diagrams of the base.
import { buildDiagrams } from '../../build.ts';
import { normalizeModel } from '../../model.ts';
import { validateModel } from '../../validate.ts';
import { assertWritable, writeDoc } from '../base.ts';
import { deliver, deliverOpts } from '../delivery.ts';
import { fail } from '../errors.ts';
import { relPath } from '../files.ts';
import { specsOf } from '../preview.ts';
import { printCheck, printIssues } from '../report.ts';
import type { Command } from '../command.ts';

export const command: Command = {
  name: 'build', base: 'existing', preview: true,
  async run({ args, store, base, preview, raw }) {
    const model = normalizeModel(raw);
    if (!preview) {
      await assertWritable(store);
      const { errors } = validateModel(raw);
      if (errors.length) { printIssues(errors, 'ERRO'); fail('corrija os erros do modelo', 2); }
      console.log(`✓ ${relPath(writeDoc(store, { raw, notes: base?.notes, docs: base?.docs }))}`);
    }
    if (!preview) console.log('… Regerando as visões salvas');
    return await deliver(buildDiagrams(store, { raw, docs: base?.docs }, { onCheck: printCheck, dir: args['out-dir'] && args['out-dir'] !== true ? args['out-dir'] : undefined,
      name: args.name && args.name !== true ? args.name : undefined, specs: specsOf({ args, preview }, model), ...deliverOpts(args, preview) }), args);
  },
};
