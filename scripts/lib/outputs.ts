// The saved outputs of a base: the document (ARCHITECTURE.md) and the diagrams (diagrams/architecture.html). The option
// `outputs` of archlens.json names the ones each write keeps up to date; without it they come out only when asked.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { MANIFEST, readJson } from './store/folder.ts';
import { storeError } from './store/errors.ts';

export type OutputName = 'document' | 'diagrams';
export const OUTPUT_NAMES: readonly OutputName[] = ['document', 'diagrams'];

/** The outputs archlens.json of `dir` keeps up to date, in OUTPUT_NAMES order; [] without the manifest or the option. Throws E_STORE_CONFIG. */
export function readOutputs(dir: string): OutputName[] {
  const path = join(dir, MANIFEST);
  const outputs = existsSync(path) ? (readJson(path) as { outputs?: unknown } | null)?.outputs : undefined;
  if (outputs === undefined) return [];
  const bad = (why: string) => storeError('E_STORE_CONFIG', `"outputs" em ${MANIFEST}: ${why}; use uma lista com "document" e/ou "diagrams"`);
  if (!Array.isArray(outputs)) throw bad(`deve ser uma lista (recebido ${JSON.stringify(outputs)})`);
  const unknown = outputs.filter(o => !OUTPUT_NAMES.includes(o));
  if (unknown.length) throw bad(`valor desconhecido ${unknown.map(o => JSON.stringify(o)).join(', ')}`);
  return OUTPUT_NAMES.filter(o => outputs.includes(o));
}
