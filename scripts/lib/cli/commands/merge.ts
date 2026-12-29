// merge: the shortcuts of plan and apply.
import { finalize } from '../../api.ts';
import { applyCommand, authorArg } from '../apply-flow.ts';
import { assertWritable, loadBase } from '../base.ts';
import { fail } from '../errors.ts';
import { readJson, relPath } from '../files.ts';
import { failApi, planCommand, withArgs } from '../plan-flow.ts';
import type { FinalPlan } from '../../api.ts';
import type { Plan } from '../../merge.ts';
import type { Command } from '../command.ts';

export const command: Command = {
  name: 'merge', base: 'create',
  async run({ args, file, store }) {
    const usage = 'uso: archlens merge <base> <delta.json> --plan <plano.json> [--answers <plano-anterior.json>]  |  archlens merge <base> --apply <plano.json>\n'
      + '  <base>: a pasta architecture/ ou o ARCHITECTURE.md (se não existir, a base é criada em architecture/)';
    if (args.plan && args.plan !== true) {
      const planned = args._[2] ? await planCommand(store, args._[2], args, args.plan) : null;
      if (!planned) fail(usage);
      return planned.exitCode;
    } else if (args.apply && args.apply !== true) {
      const author = authorArg(args);
      const names = { base: file ?? relPath(store.locator.path), plan: args.apply };
      // On the MCP gbrain the agent makes the writes, request by request: only "archlens apply" carries them.
      if (store.remote) {
        fail(`E_STORE_UNSUPPORTED: ${store.describe()} é uma base gbrain no modo mcp: "merge --apply" não grava por pedidos ao agente; nada foi gravado. `
          + `Rode "archlens remote ${names.base} pull", feche o plano com "archlens plan ${names.base} --answers ${names.plan} --out ${withArgs('<novo>', names)}" se ele estiver aberto, `
          + `e grave com "archlens apply ${names.base} ${names.plan}" (ou o plano novo)`, 2);
      }
      await loadBase(store);
      await assertWritable(store);
      const plan = readJson(args.apply) as Plan;
      let final: FinalPlan;
      try {
        const before = await store.version(); // a plan without storeVersion is pinned to the version it was closed against
        ({ plan: final } = await finalize(store, plan));
        if (!('storeVersion' in final)) final = { ...final, storeVersion: before };
      } catch (e) { failApi(e, names); }
      await applyCommand(store, final, names, author);
    } else fail(usage);
    return 0;
  },
};
