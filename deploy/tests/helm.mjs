// Helm for the tests of this folder: what the chart makes of a set of values, without a cluster.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const CHART = join(ROOT, 'deploy/helm/archlens');
const { loadAll, load } = createRequire(join(ROOT, 'package.json'))('js-yaml');
export const yaml = load;

/** The same as the workflow asks for with HELM_REQUIRED: there, a missing helm is a failure, not a skip. */
export const noHelm = !process.env.HELM_REQUIRED && spawnSync('helm', ['version']).status !== 0 && 'sem helm';

export const helm = (...args) => {
  const r = spawnSync('helm', args, { encoding: 'utf8', maxBuffer: 1 << 26 });
  return { code: r.status, out: r.stdout ?? '', err: `${r.stderr ?? ''}${r.error ?? ''}` };
};
export function valuesFile(values) {
  const file = join(mkdtempSync(join(tmpdir(), 'archlens-chart-')), 'values.yaml');
  writeFileSync(file, typeof values === 'string' ? values : JSON.stringify(values));
  return file;
}
/** The manifests, by kind and name; throws with what helm said. */
export function render(values, ...args) {
  const r = helm('template', 'archlens', CHART, '--namespace', 'arq', '-f', valuesFile(values), ...args);
  if (r.code !== 0) throw new Error(r.err);
  const all = loadAll(r.out).filter(Boolean);
  const of = kind => all.filter(m => m.kind === kind);
  return { text: r.out, all, of, one: (kind, name) => { const found = of(kind).filter(m => !name || m.metadata.name === name); if (found.length !== 1) throw new Error(`${found.length} ${kind} ${name ?? ''}`); return found[0]; } };
}
