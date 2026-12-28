// layout.ts is the entry, the choice of the ArchiMate style and the measures of a drawing: each engine is in scripts/lib/layout/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const DIR = new URL('../scripts/lib/layout/', import.meta.url);
const read = f => readFileSync(new URL(f, DIR), 'utf8');
const files = readdirSync(DIR).filter(f => f.endsWith('.ts'));

test('layout.ts exporta os mesmos nomes de sempre', async () => {
  assert.deepEqual(Object.keys(await import('../scripts/lib/layout.ts')).sort(), ['AM_STYLES', 'C4_FAST', 'FONT', 'MAX_ROUTING', 'MIN_FONT', 'MIN_SCREEN_PX',
    'frameChipWidth', 'isLargeC4', 'layoutQuality', 'layoutView', 'legibility', 'wrap']);
  const types = [...read('../layout.ts').matchAll(/^export type \{([^}]+)\}/gm)].flatMap(m => m[1].split(',').map(n => n.trim()));
  assert.deepEqual(types.sort(), ['AmStyle', 'Band', 'Box', 'Drawable', 'LaidBoundary', 'LaidEdge', 'LaidFrame', 'LaidNode', 'LaidView', 'LayoutQuality', 'Point']);
});

test('as partes não importam a entrada', () => {
  assert.ok(files.length > 8);
  for (const f of files) assert.doesNotMatch(read(f), /['"`]\.\.\/layout\.ts['"`]/, f);
});

test('as partes não se importam em círculo (import type não conta: o Node o apaga)', () => {
  const uses = f => [...read(f).matchAll(/^import (?!type\b).*'\.\/([\w-]+\.ts)'/gm)].map(m => m[1]);
  const visit = (f, path) => {
    assert.ok(!path.includes(f), [...path, f].join(' → '));
    for (const g of uses(f)) visit(g, [...path, f]);
  };
  assert.ok(files.flatMap(uses).length > 10);
  for (const f of files) visit(f, []);
});

test('só elk.ts carrega o ELK', () => {
  assert.deepEqual(files.filter(f => read(f).includes('elk.bundled')), ['elk.ts']);
  assert.ok(!read('../layout.ts').includes('elk.bundled'));
});

test('nenhum arquivo escrito à mão passa de 400 linhas', () => {
  for (const f of [...files, '../layout.ts']) assert.ok(read(f).trimEnd().split('\n').length <= 400, f);
});
