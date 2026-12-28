// views: the views of the base, and suggestions.
import { normalizeModel } from '../../model.ts';
import { suggestViews } from '../../suggest.ts';
import type { Command } from '../command.ts';

export const command: Command = {
  name: 'views', base: 'existing', preview: true,
  async run({ args, preview, raw }) {
    const model = normalizeModel(raw);
    const defined = preview ? preview.views : model.views;
    const suggested = suggestViews(model).filter(s => !defined.some(v => v.key === s.key));
    if (args.json) { console.log(JSON.stringify({ defined, suggested }, null, 2)); return 0; }
    console.log('Visões definidas:');
    for (const v of defined) console.log(`  ${v.key.padEnd(34)} ${v.notation.padEnd(9)} ${v.level ?? v.viewpoint ?? ''} ${v.scope ?? v.anchor ?? ''}`);
    if (!defined.length) console.log('  (nenhuma)');
    console.log('\nSugestões (use --view <key> em render/deliver, ou copie para "views"):');
    for (const s of suggested) console.log(`  ${s.key.padEnd(34)} ${s.notation.padEnd(9)} ${s.why}`);
    return 0;
  },
};
