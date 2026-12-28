// query: a view or an element, as markdown or JSON.
import { query as queryBase } from '../../api.ts';
import { fail, failFrom } from '../errors.ts';
import { atomicWrite, loadSpecs } from '../files.ts';
import type { RawRelationship } from '../../formats.ts';
import type { Command } from '../command.ts';

export const command: Command = {
  name: 'query', base: 'existing', preview: false,
  async run({ args, store }) {
    const format = args.format === 'json' ? 'json' : args.format && args.format !== 'md' ? fail('--format aceita md ou json') : 'md';
    if (args.doc && typeof args.element !== 'string') fail('--doc lê a documentação de um nó: use com --element <id>');
    if (args.doc && args.format) fail('--doc imprime o texto como está na página: não use com --format');
    let text: string;
    try {
      const spec = loadSpecs(args.spec);
      const depth = args.depth === undefined ? 1 : Number(args.depth);
      if (!Number.isInteger(depth) || depth < 1) fail('--depth aceita um número inteiro (1 ou mais)');
      const via = typeof args.via === 'string' ? args.via.split(',').map(t => t.trim()).filter(Boolean) as RawRelationship['type'][] : undefined; // not checked: an unknown type matches no relationship
      const res = await queryBase(store, { view: args.view === true ? undefined : args.view, spec: spec.length ? spec : undefined,
        element: typeof args.element === 'string' ? args.element : undefined, depth, via, format, doc: !!args.doc });
      text = format === 'json' ? JSON.stringify(res, null, 2) + '\n' : args.doc && res ? `${res}\n` : res as string;
    } catch (e) { failFrom(e); }
    if (args.doc && !text) { console.warn(`  "${args.element}" não tem documentação`); return 0; }
    if (args.out && args.out !== true) { atomicWrite(args.out, text); console.log(`✓ ${args.out}`); } else process.stdout.write(text);
    return 0;
  },
};
