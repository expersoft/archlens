#!/usr/bin/env node
// npm run same-js [-- <ref>]: proves that the JavaScript of the core is the one of `ref` (origin/next by default), whatever
// types, comments and line breaks came in. For the PRs that give types to the core; exit 1 lists the files that differ.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const OPTIONS = { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, removeComments: true, verbatimModuleSyntax: true };

/** The code as a list: kind of each node, in order, with its number of children and, at the leaves, the text. */
function shape(source) {
  const js = ts.transpileModule(source, { compilerOptions: OPTIONS }).outputText;
  const file = ts.createSourceFile('x.js', js, ts.ScriptTarget.ESNext, true, ts.ScriptKind.JS);
  const out = [];
  const emptyExport = n => ts.isExportDeclaration(n) && !n.moduleSpecifier && n.exportClause?.elements?.length === 0;
  const visit = node => {
    // the tree keeps the grouping, so the parentheses add nothing; `export {}` is what is left of a type-only import
    if (ts.isParenthesizedExpression(node)) return visit(node.expression);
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

function main(ref) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 26 });
  const isCore = f => f === 'scripts/cli.ts' || (f.startsWith('scripts/lib/') && f.endsWith('.ts'));
  const list = text => text.split('\n').filter(isCore);
  const before = new Set(list(git('ls-tree', '-r', '--name-only', ref)));
  const now = new Set(list(git('ls-files', '--cached', '--others', '--exclude-standard')));
  const both = [...now].filter(f => before.has(f));
  const differ = both.filter(f => !sameJs(git('show', `${ref}:${f}`), readFileSync(f, 'utf8')));
  for (const f of now) if (!before.has(f)) console.log(`  novo: ${f}`);
  for (const f of before) if (!now.has(f)) console.log(`  apagado: ${f}`);
  for (const f of differ) console.log(`  difere: ${f}`);
  console.log(differ.length ? `✗ ${differ.length} de ${both.length} arquivos rodam outro JavaScript que o de ${ref}` : `✓ ${both.length} arquivos com o mesmo JavaScript de ${ref}`);
  return differ.length ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.chdir(fileURLToPath(new URL('..', import.meta.url)));
  process.exitCode = main(process.argv[2] ?? 'origin/next');
}
