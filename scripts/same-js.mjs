#!/usr/bin/env node
// npm run same-js [-- <ref>]: proves that the JavaScript of the core and of the server of the GUI is the one of `ref` (origin/next by default) where
// this branch left it, whatever
// types, comments and line breaks came in. For the PRs that give types to them; a file that was .mjs in
// `ref` is compared too, apart from the extension in its imports. Exit 1 lists the files that differ.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const OPTIONS = { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, removeComments: true, verbatimModuleSyntax: true };

/** The code as a list: kind of each node, in order, with its number of children and, at the leaves, the text. */
function shape(source) {
  const js = ts.transpileModule(source, { compilerOptions: OPTIONS }).outputText;
  const file = ts.createSourceFile('x.js', js, ts.ScriptTarget.ESNext, true, ts.ScriptKind.JS);
  const out = [];
  const emptyExport = n => ts.isExportDeclaration(n) && !n.moduleSpecifier && n.exportClause?.elements?.length === 0;
  // `(a?.b).c` throws where `a?.b.c` gives undefined: there the parentheses end the chain, and `(a?.b as B).c` leaves them
  const endsChain = node => ts.isOptionalChain(node.expression) && node.parent.expression === node
    && (ts.isPropertyAccessExpression(node.parent) || ts.isElementAccessExpression(node.parent) || ts.isCallExpression(node.parent));
  const visit = node => {
    // elsewhere the tree keeps the grouping, so the parentheses add nothing; `export {}` is what is left of a type-only import
    if (ts.isParenthesizedExpression(node) && !endsChain(node)) return visit(node.expression);
    if (emptyExport(node)) return undefined;
    // a type on the single parameter of an arrow asks for the parentheses in `(x) =>`
    const parens = ts.isArrowFunction(node) ? [ts.SyntaxKind.OpenParenToken, ts.SyntaxKind.CloseParenToken] : [];
    const children = node.getChildren(file).filter(c => c.kind !== ts.SyntaxKind.JSDoc && !parens.includes(c.kind));
    out.push(node.kind);
    if (children.length) { children.forEach(visit); out.push('/'); } else out.push(node.getText(file));
    return undefined;
  };
  visit(file);
  return out;
}

/** @param {string} a @param {string} b TypeScript or JavaScript sources */
export function sameJs(a, b) {
  const x = shape(a), y = shape(b);
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

/** `source`, of `file`, with the relative paths to a .mjs that is now a .ts pointing at the .ts. */
function withNewPaths(source, file) {
  return source.replace(/(?<=['"])(\.{1,2}\/[^'"\n]+)\.mjs(?=['"])/g, (all, path) => {
    const at = join(dirname(file), path);
    return !existsSync(`${at}.mjs`) && existsSync(`${at}.ts`) ? `${path}.ts` : all;
  });
}

function main(name) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 26 });
  const ref = git('merge-base', 'HEAD', name).trim(); // what came into `name` after this branch is not of this branch
  const isCore = f => f === 'scripts/cli.ts' || (/^(scripts\/lib|apps\/gui\/server)\//.test(f) && f.endsWith('.ts'));
  const list = text => text.split('\n').filter(isCore);
  const before = new Set(list(git('ls-tree', '-r', '--name-only', ref)));
  const now = new Set(list(git('ls-files', '--cached', '--others', '--exclude-standard')).filter(f => existsSync(f)));
  const old = new Map([...before].map(f => [f, f]));
  for (const f of git('ls-tree', '-r', '--name-only', ref, 'scripts/lib', 'apps/gui/server').split('\n')) {
    const renamed = f.replace(/(?<!\.test)\.mjs$/, '.ts');
    if (renamed !== f && !before.has(renamed)) old.set(renamed, f);
  }
  const both = [...now].filter(f => old.has(f));
  const differ = both.filter(f => !sameJs(withNewPaths(git('show', `${ref}:${old.get(f)}`), f), readFileSync(f, 'utf8')));
  for (const f of now) if (!old.has(f)) console.log(`  novo: ${f}`);
  for (const [f, was] of old) if (!now.has(f) && !existsSync(was)) console.log(`  apagado: ${was}`);
  for (const f of differ) console.log(`  difere: ${f}`);
  console.log(differ.length ? `✗ ${differ.length} de ${both.length} arquivos rodam outro JavaScript que o de ${name}` : `✓ ${both.length} arquivos com o mesmo JavaScript de ${name}`);
  return differ.length ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.chdir(fileURLToPath(new URL('..', import.meta.url)));
  process.exitCode = main(process.argv[2] ?? 'origin/next');
}
