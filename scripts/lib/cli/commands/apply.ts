// apply: a final plan into the base; on a gbrain base in MCP mode, by requests to the agent.
import { join } from 'node:path';
import { apply as applyPlanTo, isFinal } from '../../api.ts';
import { finishConvertToMcp, pendingConvertToMcp } from '../../store/convert.ts';
import { afterApply, applyCommand, authorArg } from '../apply-flow.ts';
import { assertWritable, loadBase, outputsToKeep } from '../base.ts';
import { fail, failFrom } from '../errors.ts';
import { readJson, relPath } from '../files.ts';
import { failApi } from '../plan-flow.ts';
import { afterConvert, handOver, remoteApply } from '../receipts.ts';
import type { RawChangelogEntry } from '../../formats.ts';
import type { Plan } from '../../merge.ts';
import type { Converted } from '../../store/convert.ts';
import type { RemoteResponse } from '../../store/gbrain-mcp.ts';
import type { OpenedStore } from '../../store/index.ts';
import type { Command } from '../command.ts';

export const command: Command = {
  name: 'apply', base: 'create',
  async run({ args, file, store }) {
    const usage = 'uso: archlens apply <base> <plano.json> [--author "Nome"] [--read-check resposta.json…]   (o plano precisa estar final: archlens plan)\n'
      + '  base gbrain no modo mcp: archlens apply <base> --receipts resposta.json… | --resume [id] | --undo [id]';
    const names = { base: file ?? relPath(store.locator.path), plan: args._[2] ?? '<plano>' };
    const flow = (['receipts', 'resume', 'undo'] as const).find(k => args[k] !== undefined);
    if (flow && args.author !== undefined) fail('--author vale ao gravar o plano; este apply já tem o seu');
    const author = authorArg(args);
    // A convert to the MCP gbrain in flight: its receipts, resume and undo run on the connector it asked for.
    const pend = flow && !store.remote ? pendingConvertToMcp(store.locator) : null;
    if (flow || args['read-check'] !== undefined) {
      if (!store.remote && !pend) fail(`E_STORE_UNSUPPORTED: ${store.describe()} não é uma base gbrain no modo mcp; --read-check, --receipts, --resume e --undo só valem para ela`);
      if (args.out === true || ((flow === 'receipts' || !flow) && args[flow ?? 'read-check'] === true)) fail(usage);
    }
    await loadBase(store);
    if (pend) {
      // Not a whole store, only what the requests use; with `convert`, remoteApply never reads the base.
      await remoteApply({ remote: pend.connector.remote, describe: pend.connector.describe, locator: store.locator } as OpenedStore, flow!, args, names, {
        convert: true,
        committed: async () => {
          let done: Converted;
          try { done = await finishConvertToMcp(store.locator); } catch (e) { failFrom(e, 2); }
          await afterConvert(store.locator, done);
        },
      });
      return 0;
    }
    if (flow) { await remoteApply(store, flow, args, names); return 0; }
    if (!args._[2]) fail(usage);
    const plan = readJson(args._[2]) as Plan;
    if (!store.remote) { await applyCommand(store, plan, names, author); return 0; }
    await assertWritable(store);
    if (isFinal(plan) && plan.ops?.length) outputsToKeep(store);
    // an option without a value was refused above
    const readCheck = args['read-check'] ? [args['read-check'] as string, ...args._.slice(3)].map(readJson) as RemoteResponse[] : undefined;
    let res: Awaited<ReturnType<typeof applyPlanTo>>;
    try { res = await applyPlanTo(store, plan, { readCheck, author }); } catch (e) { failApi(e, names); }
    if (!res.request) { if (!res.entry) console.log('= nada mudou; a base não foi regravada'); else await afterApply(store, res as typeof res & { entry: RawChangelogEntry }); return 0; }
    handOver(store, res.request, args, res.request.step === 'read-check'
      ? `archlens apply ${names.base} ${names.plan} --read-check <resposta.json>${author ? ` --author ${JSON.stringify(author.name)}` : ''}` : `archlens apply ${names.base} --receipts <resposta.json>`);
    if (res.apply) console.log(`  registro do apply: ${relPath(join(store.locator.path, '.archlens', 'applies', `${res.apply}.json`))} (rodada ${res.entry?.id ?? '-'})`);
    return 0;
  },
};
