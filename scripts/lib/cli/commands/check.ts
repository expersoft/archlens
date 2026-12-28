// check: the base is valid and the files saved from it are up to date (CI, pre-commit).
import { outputStates } from '../../outputs.ts';
import { MANIFEST } from '../../store/index.ts';
import { validateModel } from '../../validate.ts';
import { assertWritable } from '../base.ts';
import { relPath } from '../files.ts';
import { printIssues, revisionName, updateCommand } from '../report.ts';
import type { CodedError } from '../../coded-error.ts';
import type { OutputState } from '../../outputs.ts';
import type { Snapshot } from '../../store/ops.ts';
import type { Command } from '../command.ts';

export const command: Command = {
  name: 'check', base: 'existing', preview: false,
  async run({ args, store, base }) {
    await assertWritable(store);
    const { errors } = validateModel(base.raw);
    let states: OutputState[] = [];
    try { if (!errors.length) states = outputStates(store, base as Snapshot); } catch (e) {
      if ((e as CodedError).code !== 'E_STORE_CONFIG') throw e;
      errors.push({ code: 'E_STORE_CONFIG', path: MANIFEST, message: (e as Error).message, hint: 'corrija a opção ou tire-a' });
    }
    const behind = states.filter(s => !s.current);
    const stale = behind.some(s => s.kept);
    if (args.json) {
      console.log(JSON.stringify({ ok: !errors.length && !stale, errors, stale,
        behind: behind.map(({ output, path, revision, kept, missing }) => ({ output, path: relPath(path), revision, kept, missing })) }, null, 2));
    } else {
      printIssues(errors, 'ERRO');
      for (const s of behind) {
        const run = `rode "${updateCommand(store, [s.output])}"`;
        const what = s.missing ? `${relPath(s.path)} não existe: ${run}` : `${relPath(s.path)} desatualizado (${revisionName(s)}): ${run} (a base mudou depois dele, ou ${s.output === 'document' ? 'ele foi editado à mão' : 'ele não tem todas as visões salvas'})`;
        console.log(s.kept ? `✗ ${what}` : `  aviso: ${what}; a base não o mantém em dia ("outputs" em ${MANIFEST})`);
      }
      for (const s of states) if (s.current) console.log(`✓ ${relPath(s.path)} em dia com ${store.describe()}`);
      if (!errors.length && !states.length) console.log(`✓ ${store.describe()} válida; nenhum arquivo salvo`);
    }
    return errors.length || stale ? 1 : 0;
  },
};
