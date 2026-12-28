// resolve: the view IR of the selected views.
import { normalizeModel } from '../../model.ts';
import { annotateView } from '../../preview.ts';
import { resolveView } from '../../query.ts';
import { failFrom } from '../errors.ts';
import { specsOf } from '../preview.ts';
import type { Command } from '../command.ts';

export const command: Command = {
  name: 'resolve', base: 'existing', preview: true,
  async run({ args, preview, raw }) {
    const model = normalizeModel(raw);
    const specs = specsOf({ args, preview }, model);
    let out: ReturnType<typeof resolveView>[];
    try {
      out = specs.map(s => { const v = resolveView(model, s, preview ? { keep: preview.keep } : {}); return preview ? annotateView(v, preview) : v; });
    } catch (e) { failFrom(e); }
    console.log(JSON.stringify(out.length === 1 ? out[0] : out, null, 2));
    return 0;
  },
};
