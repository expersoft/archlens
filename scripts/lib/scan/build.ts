// Build files: modules of a multi-module repository (Gradle, Maven, npm workspaces, Go) and the dependencies
// between them. Used for modules when there is no graphify graph, and for the "executable" flag in any case.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Fact } from './index.ts';

interface PackageJson {
  name?: string; bin?: unknown; scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string>;
  workspaces?: string[] | { packages?: string[] };
}
type ModuleDep = Extract<Fact, { kind: 'module-dep' }>;

const EXECUTABLE_GRADLE = /com\.android\.application|plugins\.android\.application|id\s*\(?\s*["']application["']|org\.springframework\.boot|apply\s+plugin:\s*["']application["']/;
const read = (p: string) => (existsSync(p) ? readFileSync(p, 'utf8') : null);

export function gradleModules(text: string): string[] {
  // Comments first, then only the word `include` (not includeBuild) followed by quoted names, possibly across lines.
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const out: string[] = [];
  for (const m of clean.matchAll(/\binclude\s*\(?\s*((?:["'][^"'\n]*["']\s*,?\s*)+)/g)) {
    for (const q of m[1].matchAll(/["']([^"'\n]*)["']/g)) {
      const name = q[1].trim().replace(/^:/, '').replace(/:/g, '/');
      if (name) out.push(name);
    }
  }
  return out;
}

export function buildFacts(path: string, text: string, ctx: { root: string }): Fact[] {
  const facts: Fact[] = [];
  const at = (file: string, line = 1) => ({ file, line });
  if (path.startsWith('settings.gradle')) {
    for (const m of gradleModules(text)) {
      const file = existsSync(join(ctx.root, m, 'build.gradle.kts')) ? `${m}/build.gradle.kts` : `${m}/build.gradle`;
      const bt = read(join(ctx.root, file)) ?? '';
      facts.push({ kind: 'module', name: m, executable: EXECUTABLE_GRADLE.test(bt), at: at(path) });
      const deps = new Map<string, ModuleDep>(); // one fact per target: counts summed, first line kept
      bt.split('\n').forEach((l, i) => {
        for (const d of l.matchAll(/project\(\s*["']:([^"']+)["']\s*\)/g)) {
          const to = d[1].replace(/:/g, '/');
          if (deps.has(to)) deps.get(to)!.count++;
          else deps.set(to, { kind: 'module-dep', from: m, to, count: 1, at: at(file, i + 1) });
        }
      });
      facts.push(...deps.values());
    }
  } else if (path === 'pom.xml') {
    for (const [, m] of text.matchAll(/<module>\s*([^<\s]+)\s*<\/module>/g)) {
      const child = read(join(ctx.root, m, 'pom.xml')) ?? '';
      facts.push({ kind: 'module', name: m, executable: /spring-boot-maven-plugin|maven-shade-plugin|<mainClass>/.test(child), at: at(path) });
    }
  } else if (path === 'package.json') {
    // Not checked: a file of another shape may throw here, and the scan reports it as unreadable.
    const root = JSON.parse(text) as PackageJson;
    const globs = Array.isArray(root.workspaces) ? root.workspaces : root.workspaces?.packages ?? [];
    const dirs = globs.flatMap(g => (g.endsWith('/*')
      ? (existsSync(join(ctx.root, g.slice(0, -2))) ? readdirSync(join(ctx.root, g.slice(0, -2)), { withFileTypes: true }).filter(e => e.isDirectory()).map(e => `${g.slice(0, -2)}/${e.name}`) : [])
      : [g]));
    // Not checked either, and the same holds: a workspace package of another shape may throw.
    const pkgs = dirs.map(d => ({ dir: d, pkg: JSON.parse(read(join(ctx.root, d, 'package.json')) ?? 'null') as PackageJson | null })).filter(x => x.pkg) as { dir: string; pkg: PackageJson }[];
    const byName = new Map(pkgs.map(x => [x.pkg.name, x.dir]));
    for (const { dir, pkg } of pkgs) {
      facts.push({ kind: 'module', name: dir, executable: !!(pkg.bin || pkg.scripts?.start), at: at(`${dir}/package.json`) });
      for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) {
        if (byName.has(dep)) facts.push({ kind: 'module-dep', from: dir, to: byName.get(dep)!, count: 1, at: at(`${dir}/package.json`) });
      }
    }
  } else if (path === 'go.mod') {
    const name = /^module\s+(\S+)/m.exec(text)?.[1]?.split('/').at(-1) ?? 'main';
    facts.push({ kind: 'module', name, executable: existsSync(join(ctx.root, 'main.go')) || existsSync(join(ctx.root, 'cmd')), at: at(path) });
  }
  return facts;
}
