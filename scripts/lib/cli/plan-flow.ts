// plan and merge --plan, and how the refusals of the api are told.
import { answersOf, plan as planOf } from '../api.ts';
import { formatPlanReport } from '../merge-report.ts';
import { mergeError } from '../merge.ts';
import { loadBase } from './base.ts';
import { CliError, fail, failFrom } from './errors.ts';
import { atomicWrite, readJson } from './files.ts';
import { printIssues } from './report.ts';
import type { CodedError } from '../coded-error.ts';
import type { Delta } from '../formats.ts';
import type { Answers, Plan } from '../merge.ts';
import type { OpenedStore } from '../store/index.ts';
import type { Finding } from '../validate.ts';
import type { Args } from './args.ts';

/** How the messages name the base and the plan of the command line. */
export interface Names { base: string; plan: string }

/** key → resolution of the answered items of an earlier plan (for plan --answers). */
function answersFrom(old: Plan, delta?: Delta): { answers: Answers; delta: Delta; otherDelta: boolean } {
  let res: ReturnType<typeof answersOf>;
  try { res = answersOf(old, delta); } catch (e) {
    if (e instanceof CliError || (e as CodedError).code !== 'E_PLAN_SCHEMA') throw e;
    throw mergeError('E_PLAN_SCHEMA', '--answers precisa de um plano do archlens (gerado por "archlens plan")');
  }
  if (res.otherDelta) console.warn('  aviso: o plano de --answers foi gerado com outro delta; confira as respostas pré-preenchidas');
  return res;
}

/** The api's messages name their arguments as <base>, <plano> and <novo>; say the real ones. */
export function withArgs(msg: string, { base, plan }: Names): string {
  const novo = plan.replace(/\.json$/i, '') + '-2.json';
  return msg.replaceAll('<base>', base).replaceAll('<plano>', plan).replaceAll('<novo>', novo);
}

/** A refusal that lists errors: of the model or of the delta. */
export type Refusal = CodedError & { errors?: (Pick<Finding, 'code' | 'message'> & Partial<Finding>)[] };
/** Exits with the api's refusal (code 2), its model errors listed first. */
export function failApi(e: unknown, names: Names): never {
  if (e instanceof CliError) throw e;
  if ((e as Refusal).errors) printIssues((e as Refusal).errors!.map(x => ({ path: '$', hint: '', ...x })), 'ERRO');
  fail(withArgs((e as Error).message, names), 2);
}

/**
 * plan / merge --plan: the plan of a delta (or, with --answers and no delta, of the delta of the earlier plan) against the
 * base, written to `out`. Returns the plan and the exit code, 2 when it is blocked.
 */
export async function planCommand(store: OpenedStore, deltaPath: string | undefined, args: Args, out: string, names?: Names): Promise<{ plan: Plan; exitCode: number } | null> {
  await loadBase(store); // a base that cannot be read is reported before the arguments
  let planned: Plan;
  try {
    const old = args.answers && args.answers !== true ? readJson(args.answers) as Plan : null;
    const delta = deltaPath ? readJson(deltaPath) as Delta : undefined;
    const given = old ? answersFrom(old, delta) : null;
    if (!given && !delta) return null;
    planned = (await planOf(store, given?.delta ?? delta!, { answers: given?.answers })).plan;
  } catch (e) { failFrom(e, 2); }
  atomicWrite(out, JSON.stringify(planned, null, 2) + '\n');
  if (args.json) console.log(JSON.stringify(planned, null, 2));
  else console.log(`${formatPlanReport(planned)}\n\n✓ plano em ${out}`);
  return { plan: planned, exitCode: planned.blocked ? 2 : 0 };
}
