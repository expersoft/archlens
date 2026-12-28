// The views to draw, and the model with a delta applied (--delta, --plan).
import { basename } from 'node:path';
import { preview as previewOf } from '../api.ts';
import { previewSummary } from '../preview.ts';
import { suggestViews } from '../suggest.ts';
import { loadBase } from './base.ts';
import { CliError, fail, failFrom } from './errors.ts';
import { loadSpecs, readJson } from './files.ts';
import { printIssues } from './report.ts';
import type { Delta, ViewSpec } from '../formats.ts';
import type { Plan } from '../merge.ts';
import type { Model } from '../model.ts';
import type { PlanPreview } from '../preview.ts';
import type { OpenedStore } from '../store/index.ts';
import type { SpecInput } from '../view-ir.ts';
import type { Args } from './args.ts';
import type { Refusal } from './plan-flow.ts';

export type BuildPreview = PlanPreview & { label: string; name: string };

/** In a preview, `defined` is the preview's view list (base views stay selectable even if the delta drops them). */
function selectSpecs(model: Model, args: Args, defined: ViewSpec[] = model.views): SpecInput[] {
  let specs: SpecInput[] = [];
  if (args.view && args.view !== true) {
    for (const k of String(args.view).split(',')) {
      const v = defined.find(x => x.key === k) ?? suggestViews(model).find(x => x.key === k);
      if (!v) fail(`visão "${k}" não existe (veja "archlens views")`);
      specs.push(v);
    }
  }
  specs.push(...loadSpecs(args.spec));
  if (args.suggested) specs.push(...suggestViews(model).filter(s => !defined.some(v => v.key === s.key)));
  if (!specs.length) specs = defined.length ? defined : suggestViews(model);
  if (!specs.length) fail('nenhuma visão definida nem sugerida');
  return specs;
}

/** The views the command line selects: of the preview, when there is one. */
export const specsOf = ({ args, preview }: { args: Args; preview: BuildPreview | null }, model: Model) => selectSpecs(model, args, preview ? preview.views : model.views);

/** Preview mode (--delta / --plan): the model with the delta applied, never written; exits on bad input. */
export async function loadPreview(store: OpenedStore, args: Args): Promise<BuildPreview> {
  if (args.delta && args.plan) fail('use --delta ou --plan, não os dois');
  const input = (args.delta ?? args.plan)!; // main only gets here with one of the two
  if (input === true) fail('informe o arquivo: --delta <delta.json> ou --plan <plano.json>');
  await loadBase(store);
  const doc = readJson(input);
  let p: BuildPreview;
  try {
    const res = await previewOf(store, args.delta ? { delta: doc as Delta } : { plan: doc as Plan });
    if (res.warning) console.warn(`  aviso: ${res.warning}`);
    p = res.preview as BuildPreview; // label and name come below
  } catch (e) {
    if (e instanceof CliError) throw e;
    if ((e as Refusal).errors) printIssues((e as Refusal).errors!.map(x => ({ path: '$', hint: '', ...x })), 'ERRO');
    failFrom(e, 2);
  }
  p.label = `${basename(input)} · ${previewSummary(p)}`;
  p.name = `${basename(input).replace(/\.json$/i, '')}-preview`;
  return p;
}
