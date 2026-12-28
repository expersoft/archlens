// validate: the schema, the references, the C4 hierarchy and the ArchiMate rules.
import { validateModel } from '../../validate.ts';
import { printIssues } from '../report.ts';
import type { Command } from '../command.ts';

export const command: Command = {
  name: 'validate', base: 'existing', preview: false,
  async run({ args, base }) {
    const { errors, warnings } = validateModel(base.raw);
    if (args.json) { console.log(JSON.stringify({ ok: !errors.length, errors, warnings }, null, 2)); }
    else {
      printIssues(errors, 'ERRO');
      printIssues(warnings, 'aviso');
      console.log(errors.length ? `✗ ${errors.length} erro(s), ${warnings.length} aviso(s)` : `✓ modelo válido (${warnings.length} aviso(s))`);
    }
    return errors.length ? 2 : 0;
  },
};
