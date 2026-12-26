// scripts/same-js.mjs: giving types to a file must not change the JavaScript that runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sameJs } from '../scripts/same-js.mjs';

const SAME = {
  'parâmetro, retorno e variável com tipo': ['export const f = (a, b) => a; let x;', 'export const f = (a: string, b?: number): string => a; let x: any;'],
  'as, ! e parênteses que só o tipo pedia': ['export const c = b.c;', 'export const c = (b as { c: number }).c!;'],
  'parêntese do parâmetro único de uma seta': ['const f = x => x.a;', 'const f = (x: { a: number }) => x.a;'],
  'as numa cadeia de ?. que já terminava ali': ['const x = a?.b ?? c; f(a?.b);', 'const x = (a?.b as B) ?? c; f((a?.b) as B);'],
  '! no meio da cadeia de ?.': ['a?.b.c;', 'a?.b!.c;'],
  'as const e satisfies': ['export const o = { x: 1 };', 'export const o = { x: 1 } as const satisfies Record<string, number>;'],
  'import type e export type a mais': ['const a = 1;', "import type { T } from './t.ts';\nexport type U = T;\nconst a = 1;"],
  'comentário e quebra de linha': ['export function f({ a, b }) { return a; }', '// novo\nexport function f(\n  { a, b }: P, // dois\n) {\n  return a;\n}'],
};
const DIFFERENT = {
  'condição': ['if (a) b();', 'if (a != null) b();'],
  'espaço dentro de string': ["const a = 'a  b';", "const a = 'a b';"],
  'texto de template': ['const a = `a ${b}  c`;', 'const a = `a ${b} c`;'],
  'expressão regular': ['const a = /a  b/;', 'const a = /a b/;'],
  '?. a mais': ['a.b;', 'a?.b;'],
  '?? em vez de ||': ['a || b;', 'a ?? b;'],
  'let em vez de const': ['const a = 1;', 'let a = 1;'],
  'operador unário': ['a = !b;', 'a = -b;'],
  'ordem dos imports': ["import './a.ts';\nimport './b.ts';", "import './b.ts';\nimport './a.ts';"],
  'parênteses que encerram a cadeia de ?.': ['a?.b.c;', '(a?.b as B).c;'],
  'cadeia encerrada antes de índice': ['a?.b[0];', '(a?.b)[0];'],
  'cadeia encerrada antes de chamada': ['a?.b();', '(a?.b)();'],
  'parênteses que mudam a conta': ['a = (b + c) * d;', 'a = b + c * d;'],
  'argumento a mais': ['f(a);', 'f(a, b);'],
  'async': ['const f = () => a;', 'const f = async () => a;'],
};

for (const [name, [a, b]] of Object.entries(SAME)) test(`igual: ${name}`, () => assert.equal(sameJs(a, b), true));
for (const [name, [a, b]] of Object.entries(DIFFERENT)) test(`diferente: ${name}`, () => assert.equal(sameJs(a, b), false));
