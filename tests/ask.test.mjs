import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { themeColors, relationshipInverses, buildReference } from '../scripts/gen-ask.mjs';
import { ELEMENT_TYPES, RELATIONSHIP_TYPES } from '../scripts/lib/registry.ts';

test('themeColors reads the light theme only', () => {
  const css = ':root{--biz:#fff5a8;--biz-s:#a89a2c;}\n@media (prefers-color-scheme: dark){:root{--biz:#5a5220;}}';
  assert.deepEqual(themeColors(css), { biz: '#fff5a8', 'biz-s': '#a89a2c' });
});

test('relationshipInverses covers every relationship type', () => {
  const inv = relationshipInverses();
  assert.deepEqual(Object.keys(inv).sort(), Object.keys(RELATIONSHIP_TYPES).sort());
  assert.equal(inv.serving, 'served_by');
  assert.equal(inv.triggering, 'triggered_by');
});

test('REFERENCE lists every element and relationship type, colors and support direction', () => {
  const md = buildReference();
  for (const t of Object.keys(ELEMENT_TYPES)) assert.match(md, new RegExp(`\\| \`${t}\` \\|`));
  for (const t of Object.keys(RELATIONSHIP_TYPES)) assert.match(md, new RegExp(`\\| \`${t}\` \\|`));
  for (const c of ['#fff5a8', '#a89a2c', '#b6eef6', '#cbe8b9', '#1168bd', '#3f86d0', '#8cc0f2', '#8791a1']) assert.ok(md.includes(c), c);
  assert.match(md, /\| `access` \|[^\n]*destino → origem/);
  assert.match(md, /\| `serving` \|[^\n]*origem → destino/);
  assert.match(md, /classDef business fill:#fff5a8,stroke:#a89a2c/);
  assert.match(md, /UpdateElementStyle\(/);
  assert.match(md, /\| foco \/ âncora \| — \| `#18202c` \|/);
  assert.match(md, /classDef anchor stroke:#18202c,stroke-width:4px/);
  assert.match(md, /UpdateElementStyle\(<id da âncora>, \$borderColor="#18202c"\)/);
});

test('os textos escritos à mão só usam cores que a REFERENCE tem', () => {
  const colors = text => new Set((text.match(/#[0-9a-f]{6}\b/gi) ?? []).map(c => c.toLowerCase()));
  const known = colors(buildReference());
  for (const f of ['INSTRUCTIONS', 'RULES', 'EXAMPLES']) {
    const used = colors(readFileSync(new URL(`../portable/archlens-ask/${f}.md`, import.meta.url), 'utf8'));
    assert.deepEqual([...used].filter(c => !known.has(c)), [], f);
  }
});

test('buildGabarito runs the CLI query for each question with a query', async () => {
  const { buildGabarito } = await import('../scripts/gen-ask.mjs');
  const g = buildGabarito([
    { id: 'a', pergunta: 'x', element: 'loja.pedidos' },
    { id: 'b', pergunta: 'y', esperado: 'pergunta qual' },
  ]);
  assert.deepEqual([...g.keys()], ['portable/archlens-ask/eval/gabarito/a.json']);
  const a = JSON.parse(g.get('portable/archlens-ask/eval/gabarito/a.json'));
  assert.equal(a.element.id, 'loja.pedidos');
});

const viewsMd = () => readFileSync(new URL('../references/views.md', import.meta.url), 'utf8');

test('coverageTerms has viewpoints, C4 levels and spec fields', async () => {
  const { coverageTerms } = await import('../scripts/gen-ask.mjs');
  const t = coverageTerms(viewsMd());
  for (const x of ['impact', 'product-support', 'landscape', 'dynamic', 'anchor', 'granularity', 'nesting', 'focus']) assert.ok(t.includes(x), x);
  assert.ok(!t.includes('bands-flow'));
});

test('checkCoverage reports size and missing terms', async () => {
  const { coverageTerms, checkCoverage, INSTRUCTIONS_LIMIT } = await import('../scripts/gen-ask.mjs');
  const md = viewsMd();
  const ok = coverageTerms(md).map(x => `\`${x}\``).join(' ');
  assert.deepEqual(checkCoverage({ instructions: 'x', rules: ok, viewsMd: md }), []);
  const problems = checkCoverage({ instructions: 'x'.repeat(INSTRUCTIONS_LIMIT + 1), rules: ok.replace('`anchor`', ''), viewsMd: md });
  assert.equal(problems.length, 2);
  assert.match(problems.join('\n'), /anchor/);
});

test('buildGabarito marks derived edges with the hidden elements they pass through', async () => {
  const { buildGabarito } = await import('../scripts/gen-ask.mjs');
  const spec = { notation: 'archimate', viewpoint: 'layered', anchor: 'bp-checkout', traverse: { mode: 'supporters' }, granularity: 'container' };
  const g = JSON.parse(buildGabarito([{ id: 'd', pergunta: 'x', spec }]).get('portable/archlens-ask/eval/gabarito/d.json'));
  const derived = g.edges.find(e => e.from === 'loja.cache' && e.to === 'loja.pedidos');
  assert.equal(derived.derived, true);
  assert.deepEqual(derived.via, ['Carrinho Service']);
  assert.equal(g.edges.find(e => e.from === 'as-checkout' && e.to === 'bp-checkout').derived, false);
});

test('buildGabarito queries the base a question names', async () => {
  const { buildGabarito } = await import('../scripts/gen-ask.mjs');
  const g = buildGabarito([{ id: 't', pergunta: 'x', base: 'examples/telemedicina/architecture', element: 'pep' }]);
  assert.equal(JSON.parse(g.get('portable/archlens-ask/eval/gabarito/t.json')).element.id, 'pep');
});

test('the card of the package reads the documentation of a node after the archlens block', () => {
  const rules = readFileSync(new URL('../portable/archlens-ask/RULES.md', import.meta.url), 'utf8');
  const card = rules.slice(rules.indexOf('**Cartão do elemento**'));
  assert.match(card.slice(0, card.indexOf('## 8.')), /documentação[\s\S]*<!-- archlens:end -->/i);
  assert.match(buildReference(), /texto depois de `<!-- archlens:end -->`/);
  assert.match(readFileSync(new URL('../portable/archlens-ask/EXAMPLES.md', import.meta.url), 'utf8'), /> ## Documentação/);
});
