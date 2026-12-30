// render.ts is only the entry: the drawing and the page are in scripts/lib/render/, each part in its file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const DIR = new URL('../scripts/lib/render/', import.meta.url);
const read = f => readFileSync(new URL(f, DIR), 'utf8');
const GENERATED = 'client.gen.ts';
const files = readdirSync(DIR, { recursive: true }).filter(f => f.endsWith('.ts') && f !== GENERATED);

test('render.ts só reexporta, e exporta os mesmos nomes de sempre', async () => {
  assert.deepEqual(Object.keys(await import('../scripts/lib/render.ts')).sort(), ['CLIENT_SCRIPT_HASH', 'DIAGRAM_CSP', 'hostData', 'renderHtml', 'viewData']);
  const lines = read('../render.ts').split('\n').filter(l => l && !l.startsWith('//'));
  assert.deepEqual(lines.filter(l => !/^export (type )?\{(?![^}]*\btype\b)[^}]+\} from '\.\/render\/[\w-]+\.ts';$/.test(l)), []);
  const types = lines.filter(l => l.startsWith('export type')).flatMap(l => l.match(/\{([^}]+)\}/)[1].split(',').map(n => n.trim()));
  assert.deepEqual(types.sort(), ['HostData', 'PageSource', 'ViewData', 'ViewDataEdge', 'ViewDataNode']);
});

test('as partes não importam a entrada', () => {
  assert.ok(files.length > 20);
  for (const f of files) assert.doesNotMatch(read(f), /['\"`](\.\.\/)+render\.ts['\"`]/, f);
});

test('nenhum arquivo escrito à mão passa de 400 linhas', () => {
  for (const f of files) assert.ok(read(f).trimEnd().split('\n').length <= 400, f);
});
