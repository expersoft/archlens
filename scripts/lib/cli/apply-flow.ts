// apply and merge --apply: the write, and what follows it.
import { join } from 'node:path';
import { isFinal } from '../api.ts';
import { applyAndDocument, writeDocument } from '../apply-flow.ts';
import { buildDiagrams } from '../build.ts';
import { authorName } from '../author.ts';
import { behindAfter, readOutputs } from '../outputs.ts';
import { assertWritable, loadBase, outputsToKeep } from './base.ts';
import { CliError, fail, failFrom } from './errors.ts';
import { relPath } from './files.ts';
import { failApi } from './plan-flow.ts';
import { printBehind, printCheck, printWarnings, reportDelivery, updateCommand } from './report.ts';
import type { Author } from '../author.ts';
import type { ApplyStep } from '../apply-flow.ts';
import type { BuildError } from '../build.ts';
import type { CodedError } from '../coded-error.ts';
import type { RawChangelogEntry } from '../formats.ts';
import type { Plan } from '../merge.ts';
import type { OutputName } from '../outputs.ts';
import type { OpenedStore } from '../store/index.ts';
import type { MaybeEmpty } from '../store/ops.ts';
import type { Args } from './args.ts';
import type { Names } from './plan-flow.ts';

/**
 * The outputs a base just written keeps up to date, generated again: which were (`fresh`), and what to say of the ones that
 * failed, since the write stands. `doc`/`docError`: what the write already made of the document.
 */
export async function refreshKept(store: OpenedStore, saved: MaybeEmpty, res: { outputs?: OutputName[]; doc?: string | null; docError?: unknown } = {}): Promise<{ fresh: OutputName[]; failed: string[] }> {
  const fresh: OutputName[] = [];
  const failed: string[] = [];
  const attempt = async (output: OutputName, what: string, make: () => unknown) => {
    try { await make(); fresh.push(output); } catch (err) {
      if (err instanceof CliError) throw err;
      printWarnings((err as BuildError).warnings ?? []);
      failed.push(`a base foi gravada, mas ${what}: ${(err as Error).message}; rode "${updateCommand(store, [output])}"`);
    }
  };
  let kept: OutputName[] = [];
  try { kept = res.outputs ?? readOutputs(store.locator.path); } catch (err) { failed.push(`a base foi gravada, mas nenhum arquivo foi gerado: ${(err as Error).message}`); }
  if (kept.includes('document')) {
    await attempt('document', 'o ARCHITECTURE.md não foi gerado', () => {
      if (res.docError) throw res.docError;
      const doc = res.doc ?? writeDocument(store, saved.raw!, saved.notes, { docs: saved.docs });
      console.log(`✓ ${relPath(doc)}`);
    });
  }
  if (kept.includes('diagrams')) {
    await attempt('diagrams', 'os diagramas não foram gerados', async () => {
      console.log('… Regerando as visões salvas');
      reportDelivery(await buildDiagrams(store, { raw: saved.raw!, docs: saved.docs }, { onCheck: printCheck }));
    });
  }
  return { fresh, failed };
}

/**
 * What follows a write by apply / merge --apply: the revision, the preserved texts, the outputs the base keeps up to date, the
 * saved files left behind and the suggested commit. An output that fails is told apart from the write, which stands (exit 1).
 */
export async function afterApply(store: OpenedStore, res: { entry: RawChangelogEntry; preserved: string[]; outputs?: OutputName[]; doc?: string | null; docError?: unknown }): Promise<void> {
  const saved = await loadBase(store); // what is on disk (a split model regroups items by file)
  const e = res.entry;
  const st = Object.keys(e.status ?? {}).length; // a plan edited by hand may have lost its lists
  const count = (list?: string[]) => list?.length ?? 0;
  console.log(`✓ ${store.describe()} (revisão ${saved.raw!.changelog!.length}, rodada ${e.id}): +${count(e.added)} ~${count(e.changed)} −${count(e.removed)}${e.docs?.length ? ` doc ${e.docs.length}` : ''}${st ? `, ${st} mudança(s) de status` : ''}`);
  for (const rel of res.preserved) console.log(`  texto da página removida guardado em ${relPath(join(store.locator.path, rel))}`);
  const { fresh, failed } = await refreshKept(store, saved, res);
  printBehind(store, behindAfter(store, fresh));
  const files = [relPath(store.locator.path), ...(fresh.includes('document') ? [relPath(store.locator.docPath!)] : [])];
  console.log(`  commit sugerido: git add ${files.join(' ')} && git commit -m ${JSON.stringify(`docs(arquitetura): ${e.summary}`)}`);
  if (failed.length) fail(failed.join('\narchlens: '));
}

/** Who made the change, from --author; undefined without the option. An email is refused: the base would keep it. */
export function authorArg(args: Args): Author | undefined {
  if (args.author === undefined) return undefined;
  const name = authorName(args.author);
  if (!name) fail('--author pede um nome');
  if (/[<>]|^\S+@\S+$/.test(name)) fail('--author leva só o nome, sem o email: ele ficaria gravado na base');
  return { name };
}

/** Writes a final plan through the connector and reports it; the kept outputs are only touched when something changed. */
export async function applyCommand(store: OpenedStore, plan: Plan, names: Names, author?: Author): Promise<void> {
  if (store.remote) fail(`E_STORE_UNSUPPORTED: ${store.describe()} é uma base gbrain no modo mcp; grave com "archlens apply ${names.base} ${names.plan}"`, 2); // the writes go by requests
  await loadBase(store);
  await assertWritable(store);
  if (isFinal(plan) && plan.ops?.length) outputsToKeep(store); // before anything is written
  let res: Awaited<ReturnType<typeof applyAndDocument>>;
  // the lines come out when a step finishes; the core's check against the base runs inside applyPlan, before the write
  const onStep = ({ step, state, detail }: ApplyStep) => {
    if (state !== 'done') return;
    if (step === 'write') {
      console.log('✓ Conferindo o plano com a base atual');
      console.log(`✓ Gravando a base${detail ? ` (${detail})` : ''}`);
    } else if (step === 'doc') console.log('✓ Gerando o ARCHITECTURE.md');
  };
  try { res = await applyAndDocument(store, plan, { onStep, author }); } catch (e) { if ((e as CodedError).code === 'E_STORE_DOC_FOREIGN') failFrom(e); failApi(e, names); }
  if (!res.entry) { console.log('= nada mudou; a base não foi regravada'); return; }
  await afterApply(store, res);
}
