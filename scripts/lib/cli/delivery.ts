// The drawing of render, deliver and build.
import { renderViews } from '../build.ts';
import { printIssues, printWarnings, reportDelivery } from './report.ts';
import { CliError, failFrom } from './errors.ts';
import { openFile } from './files.ts';
import type { CodedError } from '../coded-error.ts';
import type { BuildError, Delivery, RenderOptions, RenderedViews } from '../build.ts';
import type { RawModel } from '../formats.ts';
import type { SpecInput } from '../view-ir.ts';
import type { Docs } from '../node-doc.ts';
import type { Args } from './args.ts';
import type { BuildPreview } from './preview.ts';

/** Awaits a rendering of build.ts; on its refusals, prints what came before and exits with code 2. */
async function rendered<T>(promise: Promise<T>): Promise<T> {
  try { return await promise; } catch (e) {
    if (e instanceof CliError || !(e as CodedError).code?.startsWith('E_BUILD_')) throw e;
    printWarnings((e as BuildError).warnings ?? []);
    if ((e as BuildError).errors) printIssues((e as BuildError).errors!, 'ERRO');
    failFrom(e, 2);
  }
}

export async function buildHtml(raw: RawModel, specs: SpecInput[], opts: RenderOptions): Promise<RenderedViews> {
  const res = await rendered(renderViews(raw, specs, opts));
  printWarnings(res.warnings);
  return res;
}

/** The options of deliverHtml / buildDiagrams from the command line (--title, --shots, --strict, --full). */
export const deliverOpts = (args: Args, preview: BuildPreview | null, docs?: Docs) => ({ title: typeof args.title === 'string' ? args.title : undefined, preview, docs: preview ? undefined : docs, shots: args.shots && args.shots !== true ? args.shots : true, strict: !!args.strict, full: !!args.full });

/** Prints a delivery (rendering lines, quality table, result) and returns the exit code: 1 when a view was left out, 3 with quality
 *  problems; exits 3 when --strict refused it. */
export async function deliver(delivery: Promise<Delivery>, args: Args): Promise<number> {
  const res = await rendered(delivery);
  reportDelivery(res);
  if (args.open) openFile(res.out);
  return res.failed.length ? 1 : res.problems ? 3 : 0;
}
