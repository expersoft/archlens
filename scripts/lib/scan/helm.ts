// Helm: Chart.yaml (name, dependencies — known engines become infrastructure) and values (image, ingress, env).
import { readYaml } from './yaml.ts';
import { infraOf, hostOf } from './infra.ts';
import type { Fact } from './index.ts';

type ChartFact = Extract<Fact, { kind: 'chart' }>;
interface ChartYaml { name?: string; dependencies?: { name?: string }[] }
interface ValuesYaml {
  image?: { repository?: string; tag?: string | number }; ingress?: { hosts?: (string | { host?: string } | null)[] };
  env?: { name: string; value?: unknown }[] | Record<string, unknown>;
}

export function helmChartFacts(path: string, text: string): [ChartFact, ...Fact[]] {
  const [doc] = readYaml(text);
  // Not checked: a file of another shape may throw here, and the scan reports it as unreadable.
  const c = (doc?.data ?? {}) as ChartYaml;
  const deps = (c.dependencies ?? []).map(d => d.name).filter(Boolean) as string[];
  const facts: [ChartFact, ...Fact[]] = [{ kind: 'chart', name: c.name ?? '?', dependencies: deps, at: { file: path, line: doc?.lineOf('name') ?? 1 } }];
  for (const [i, d] of deps.entries()) {
    const infra = infraOf(d);
    if (infra) facts.push({ kind: 'infra-image', service: d, ...infra, at: { file: path, line: doc.lineOf('dependencies', i) } });
  }
  return facts;
}

export function helmValuesFacts(path: string, text: string, chartName: string): Fact[] {
  const [doc] = readYaml(text);
  // Not checked: a file of another shape may throw here, and the scan reports it as unreadable.
  const v = (doc?.data ?? {}) as ValuesYaml;
  const facts: Fact[] = [];
  const repo = v.image?.repository;
  if (repo) {
    const image = v.image!.tag ? `${repo}:${v.image!.tag}` : repo;
    const at = { file: path, line: doc.lineOf('image', 'repository') };
    const infra = infraOf(image);
    facts.push(infra ? { kind: 'infra-image', service: chartName, ...infra, at } : { kind: 'workload', kindK8s: 'HelmValues', name: chartName, image, at });
  }
  for (const [i, h] of (v.ingress?.hosts ?? []).entries()) {
    const host = typeof h === 'string' ? h : h?.host;
    if (host) facts.push({ kind: 'ingress', host, service: chartName, at: { file: path, line: doc.lineOf('ingress', 'hosts', i) } });
  }
  const env = Array.isArray(v.env) ? Object.fromEntries(v.env.map(e => [e.name, e.value])) : (v.env ?? {});
  for (const [k, val] of Object.entries(env)) {
    const host = hostOf(val);
    if (host && host !== chartName) facts.push({ kind: 'env-ref', from: chartName, var: k, host, at: { file: path, line: doc.lineOf('env', k) } });
  }
  return facts;
}
