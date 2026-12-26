// Repository scan: walk the files, hand each recognised one to its extractor, collect the facts (inventory).
import { readFileSync, rmSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { spawnSync } from 'node:child_process';
import { listFiles, detect } from './walk.ts';
import { readYaml } from './yaml.ts';
import { repoInfo, repoName, normalizeRepoUrl, isGitUrl, cloneShallow, assertFolder, remoteUrl } from './git.ts';
import { composeFacts } from './compose.ts';
import { k8sFacts } from './k8s.ts';
import { helmChartFacts, helmValuesFacts } from './helm.ts';
import { terraformFacts } from './terraform.ts';
import { openapiFacts } from './openapi.ts';
import { asyncapiFacts } from './asyncapi.ts';
import { graphifyFacts } from './graphify.ts';
import { buildFacts } from './build.ts';
import type { Engine } from './infra.ts';
import type { CloudCategory } from './terraform.ts';
import type { FileType } from './walk.ts';
import type { SourceDoc } from './yaml.ts';

/**
 * One thing the scan read, and where. What comes from a manifest (names, titles, images) is what the file has there:
 * nothing checks that it is a text. A malformed file can also leave a flow without `label`, or an env-ref without `var`.
 */
export type Fact = { at: { file: string; line: number } } & (
  | { kind: 'service'; name: string; image?: string; build?: string; ports: string[] }
  | { kind: 'workload'; kindK8s: string; name: string; image?: string }
  | { kind: 'chart'; name: string; dependencies: string[] }
  | { kind: 'infra-image'; service: string } & Engine
  | { kind: 'depends-on'; from: string; to: string }
  | { kind: 'env-ref'; from: string; var: string; host: string }
  | { kind: 'k8s-service'; name: string; selector: Record<string, unknown> }
  | { kind: 'ingress'; host: string; service: string }
  | { kind: 'cloud-resource'; type: string; name: string; category: CloudCategory; attrs: Record<string, string | number | boolean> }
  | { kind: 'tf-ref'; from: string; to: string }
  | { kind: 'module'; name: string; executable: boolean }
  | { kind: 'module-dep'; from: string; to: string; count: number }
  | { kind: 'api'; title: string; version: string; servers: string[]; operations: number; tags: string[] }
  | { kind: 'channel'; name: string; action: 'publish' | 'subscribe'; message?: string }
  | { kind: 'flow'; label: string; participants: string[]; confidence: 'alta' | 'média' | 'baixa' }
  | { kind: 'domain-concept'; label: string; module: string | null; degree: number }
  | { kind: 'community'; name: string; size: number }
  | { kind: 'graph-stale'; builtAt: string; commit: string }
  | { kind: 'warning'; message: string }
  | { kind: 'unreadable'; error: string });
/** The readers, which count the files each one recognised. */
type Reader = 'compose' | 'k8s' | 'helm' | 'terraform' | 'openapi' | 'asyncapi' | 'graphify' | 'build';
export type FileCounts = Record<Reader | 'ignored', number>;
/** `url` is missing for a folder without an "origin"; `commit` is null outside git. */
export interface Repo { url?: string; path: string; name: string; commit: string | null; dirty: boolean; scannedAt: string }
/** What a scan found; `skipped`: recognised files it did not read. */
export interface Inventory { 'archlens-inventory': '1.0'; repo: Repo; files: FileCounts; skipped: { path: string; reason: string }[]; facts: Fact[] }
interface ScanContext { root: string; commit: string | null; helmRender: boolean; chartNames: Map<string, string> }

const MAX = 2 * 1024 * 1024, MAX_GRAPH = 64 * 1024 * 1024;
// a .json/.yaml named after an API contract is reported when it cannot be read; other generic ones stay ignored
const contractNamed = (path: string) => /openapi|swagger|asyncapi/i.test(basename(path));
// recognised without reading: typed by name (compose, Chart.yaml, .tf, build file, graph), or a contract-named yaml/json
const recognised = (type: FileType | null, path: string) => !!type && ((type !== 'yaml' && type !== 'json') || contractNamed(path));
// the reader's calendar day (not UTC): a scan late in the evening is still dated today
const isoToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** One file → { kind: inventory file counter | null, facts }. Content-typed YAML/JSON is decided here. */
function extract(type: FileType, path: string, text: string, ctx: ScanContext): { kind: Reader | null; facts: Fact[] } {
  if (type === 'compose') return { kind: 'compose', facts: composeFacts(path, text) };
  if (type === 'helm-chart') {
    const facts = helmChartFacts(path, text);
    ctx.chartNames.set(dirname(path), facts[0].name);
    return { kind: 'helm', facts };
  }
  if (type === 'helm-values') return { kind: 'helm', facts: helmValuesFacts(path, text, ctx.chartNames.get(dirname(path)) ?? 'chart') };
  if (type === 'graphify') return { kind: 'graphify', facts: graphifyFacts(path, text, ctx) };
  if (type === 'build') return { kind: 'build', facts: buildFacts(path, text, ctx) };
  if (type === 'terraform') return { kind: 'terraform', facts: terraformFacts(path, text) };
  if (type === 'yaml' || type === 'json') {
    let docs: SourceDoc[];
    if (type === 'json') {
      try {
        docs = [{ data: JSON.parse(text), lineOf: () => 1 }];
      } catch (e) {
        if (contractNamed(path)) throw e;
        return { kind: null, facts: [] };
      }
    } else {
      docs = readYaml(text);
    }
    const first = (docs[0]?.data ?? {}) as { openapi?: unknown; swagger?: unknown; asyncapi?: unknown };
    if (first.openapi || first.swagger) return { kind: 'openapi', facts: openapiFacts(path, docs[0]) };
    if (first.asyncapi) return { kind: 'asyncapi', facts: asyncapiFacts(path, docs[0]) };
    // Not checked: only whether the two keys are there matters here; k8sFacts reads the rest.
    if (type === 'yaml' && docs.some(d => (d.data as { apiVersion?: unknown } | null)?.apiVersion && (d.data as { kind?: unknown } | null)?.kind)) return { kind: 'k8s', facts: k8sFacts(path, docs) };
    return { kind: null, facts: [] };
  }
  return { kind: null, facts: [] };
}

/** --helm-render: `helm template <chart>` for each chart, read as k8s manifests; without helm, one warning fact. */
function renderCharts(root: string, chartDirs: string[], files: FileCounts): Fact[] {
  const facts: Fact[] = [];
  for (const d of chartDirs) {
    const file = `${d === '.' ? '' : `${d}/`}templates (helm template)`;
    const r = spawnSync('helm', ['template', join(root, d)], { encoding: 'utf8', timeout: 60000, maxBuffer: MAX_GRAPH });
    if ((r.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return [{ kind: 'warning', message: 'helm não encontrado: --helm-render ignorado', at: { file: '.', line: 1 } }];
    if (r.error || r.status !== 0) {
      const why = r.error ? r.error.message : (r.stderr || '').trim().split('\n').at(-1);
      facts.push({ kind: 'unreadable', error: `helm template falhou: ${why}`, at: { file, line: 1 } });
      continue;
    }
    try {
      facts.push(...k8sFacts(file, readYaml(r.stdout)).map(f => ({ ...f, at: { file, line: 1 } })));
      files.helm++;
    } catch (e) {
      facts.push({ kind: 'unreadable', error: String((e as Error).message).split('\n')[0], at: { file, line: 1 } });
    }
  }
  return facts;
}

export function scanDir(root: string, { url, today = isoToday(), helmRender = false }: { url?: string; today?: string; helmRender?: boolean } = {}): Inventory {
  const info = repoInfo(root);
  // identity: the url given, else the "origin" remote of a local clone, else (no url) the absolute path
  const id = url ?? (info.commit ? remoteUrl(root) : null);
  const ctx: ScanContext = { root, commit: info.commit, helmRender, chartNames: new Map() };
  const files: FileCounts = { compose: 0, k8s: 0, helm: 0, terraform: 0, openapi: 0, asyncapi: 0, graphify: 0, build: 0, ignored: 0 };
  const facts: Fact[] = [];
  const { files: all, inTests } = listFiles(root);
  // recognised files that were not read (test folder, size): listed so the summary can show them
  const skipped: Inventory['skipped'] = [];
  for (const f of inTests) {
    if (recognised(detect(f.path, new Set()), f.path)) skipped.push({ path: f.path, reason: 'pasta de teste' });
    else files.ignored++;
  }
  const chartDirs = new Set(all.filter(f => f.path.endsWith('Chart.yaml')).map(f => dirname(f.path)));
  // Helm templates are Go templates, not YAML: never parsed as manifests (--helm-render renders them instead)
  const inTemplates = (p: string) => [...chartDirs].some(d => p.startsWith(d === '.' ? 'templates/' : `${d}/templates/`));

  // Pre-read Chart.yaml files to populate ctx.chartNames before processing values files
  for (const f of all) {
    if (f.path.endsWith('Chart.yaml') && f.size <= MAX) {
      try {
        const text = readFileSync(f.abs, 'utf8');
        const chartFacts = helmChartFacts(f.path, text);
        ctx.chartNames.set(dirname(f.path), chartFacts[0].name);
      } catch {
        // Chart.yaml parse errors will be reported as unreadable in the main loop
      }
    }
  }

  for (const f of all) {
    const type = inTemplates(f.path) ? null : detect(f.path, chartDirs);
    if (!type) { files.ignored++; continue; }
    if (f.size > (type === 'graphify' ? MAX_GRAPH : MAX)) {
      if (!recognised(type, f.path)) { files.ignored++; continue; }
      skipped.push({ path: f.path, reason: 'grande demais' });
      facts.push({ kind: 'unreadable', error: `arquivo grande demais (${(f.size / 1048576).toFixed(1)} MB)`, at: { file: f.path, line: 1 } });
      continue;
    }
    try {
      const out = extract(type, f.path, readFileSync(f.abs, 'utf8'), ctx);
      if (!out.kind) { files.ignored++; continue; }
      files[out.kind]++;
      facts.push(...out.facts);
    } catch (e) {
      facts.push({ kind: 'unreadable', error: String((e as Error).message).split('\n')[0], at: { file: f.path, line: 1 } });
    }
  }

  if (helmRender) facts.push(...renderCharts(root, [...chartDirs].sort(), files));

  // Post-pass: filter tf-refs to only those between emitted resources
  const emittedResources = new Set(facts.filter(f => f.kind === 'cloud-resource').map(f => `${f.type}.${f.name}`));
  const filteredFacts = facts.filter(f => {
    if (f.kind === 'tf-ref') {
      return emittedResources.has(f.from) && emittedResources.has(f.to);
    }
    return true;
  });

  return {
    'archlens-inventory': '1.0',
    repo: { ...(id ? { url: normalizeRepoUrl(id) } : {}), path: root, name: repoName(id ?? root), commit: info.commit, dirty: info.dirty, scannedAt: today },
    files, skipped, facts: filteredFacts,
  };
}

/** A local folder or a git url (shallow clone in a temp folder, removed afterwards). */
export function scanSource(target: string, { ref, today, helmRender }: { ref?: string; today?: string; helmRender?: boolean } = {}): Inventory {
  if (!isGitUrl(target)) return scanDir(assertFolder(target), { today, helmRender });
  const dir = cloneShallow(target, { ref });
  try {
    const inv = scanDir(dir, { url: target, today, helmRender });
    return { ...inv, repo: { ...inv.repo, path: normalizeRepoUrl(target) } }; // the temp folder is gone afterwards
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
