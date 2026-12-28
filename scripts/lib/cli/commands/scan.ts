// scan: the inventory of a repository, or a delta from it.
import { c4KindOf, normalizeModel } from '../../model.ts';
import { scanSource } from '../../scan/index.ts';
import { formatSummary, summarize } from '../../scan/summary.ts';
import { toDelta } from '../../scan/to-delta.ts';
import { openStore, resolveBase } from '../../store/index.ts';
import { CliError, fail, failFrom } from '../errors.ts';
import { atomicWrite, readInventory, relPath } from '../files.ts';
import type { CodedError } from '../../coded-error.ts';
import type { Model } from '../../model.ts';
import type { Inventory } from '../../scan/index.ts';
import type { Option } from '../args.ts';
import type { Command } from '../command.ts';

export const command: Command = {
  name: 'scan', base: 'none',
  async run({ args, file }) {
    const usage = 'uso: archlens scan <pasta|url-git> [--ref r] [--base b] [--out inventario.json] [--json] [--helm-render]\n'
      + '      archlens scan <pasta|url-git> --as system|service [--system <id>] [--id <id>] --delta d.json [--from inventario.json]';
    const val = (k: Option) => (args[k] && args[k] !== true ? args[k] : undefined);
    if (!file && !val('from')) fail(usage);
    let base: Model | null = null;
    const newBase = (at?: string | null) => console.warn(at
      ? `  aviso: nenhuma base encontrada; o delta será para uma base nova: a base será criada em ${relPath(at)} pelo primeiro "apply".`
      : '  aviso: nenhuma base encontrada; o delta será para uma base nova. Use --base para apontar a base existente.');
    try {
      // --base may name a base the first merge will create (missing or empty folder); scan only reads it
      const st = openStore(resolveBase(val('base'), { create: !!val('base') }));
      const loaded = await st.read() ?? { raw: null };
      base = loaded.raw ? normalizeModel(loaded.raw) : null;
      if (!base) newBase(val('base') ? st.locator.path : null);
    } catch (e) {
      if (e instanceof CliError) throw e;
      if (val('base') || (e as CodedError).code === 'E_STORE_FORMAT') failFrom(e);
      newBase();
    }
    if (args.delta) {
      const role = val('as');
      if (!['system', 'service'].includes(role!)) fail('E_SCAN_ROLE: informe o papel do repositório com --as system|service (rode sem --delta para ver a sugestão)');
      if (role === 'service' && !val('system')) fail('E_SCAN_ROLE: com --as service, informe o sistema com --system <id>');
      const kindOf = (x: string) => (base?.elements.get(x) ? c4KindOf(base, base.elements.get(x)!) : null);
      if (base && role === 'service' && !base.elements.has(val('system')!)) console.warn(`  nota: o sistema ${val('system')} não existe na base e será criado pelo delta`);
      if (base && val('system') && base.elements.has(val('system')!) && kindOf(val('system')!) !== 'softwareSystem') fail(`E_SCAN_TARGET: "${val('system')}" não é um software system`);
      if (base && val('id') && base.elements.has(val('id')!) && kindOf(val('id')!) !== (role === 'system' ? 'softwareSystem' : 'container')) {
        fail(`E_SCAN_TARGET: "${val('id')}" na base não é um ${role === 'system' ? 'software system' : 'container'}`);
      }
    }
    let inv: Inventory;
    try { inv = val('from') ? readInventory(val('from')!) : scanSource(file!, { ref: val('ref'), helmRender: !!args['helm-render'] }); } catch (e) { failFrom(e); }
    if (val('out')) atomicWrite(val('out')!, JSON.stringify(inv, null, 2) + '\n');
    if (!args.delta) {
      const s = summarize(inv, base);
      console.log(args.json ? JSON.stringify(s, null, 2) : formatSummary(s));
      return 0;
    }
    if (args.delta === true) fail(usage);
    const delta = toDelta(inv, { role: val('as') as 'system' | 'service', system: val('system'), id: val('id'), base });
    atomicWrite(args.delta, JSON.stringify(delta, null, 2) + '\n');
    console.log(`✓ delta em ${args.delta}: ${delta.model!.elements!.length} elemento(s), ${delta.model!.relationships!.length} relação(ões)${delta.ops ? `, ${delta.ops.length} sugestão(ões) de retired para confirmar` : ''}`);
    console.log(`  próximo passo: archlens plan <base> ${args.delta} --out plano.json`);
    return 0;
  },
};
