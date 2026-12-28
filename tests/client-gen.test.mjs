// The script of the diagram is written in modules (scripts/lib/render/client) and goes into the page as one generated text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { asModule, bundleClient } from '../scripts/gen-client.mjs';
import { CLIENT } from '../scripts/lib/render/client.gen.ts';

const DIR = new URL('../scripts/lib/render/client/', import.meta.url);
const modules = readdirSync(DIR).filter(f => f.endsWith('.ts'));

test('o texto gerado volta igual: barra, crase, ${ e acento', async () => {
  const js = 'const a = `x${1}\\n\\\\`; // ação "✓" \u2028\n';
  assert.equal((await import(`data:text/javascript,${encodeURIComponent(asModule(js))}`)).CLIENT, js);
});

test('recusa o que fecharia a tag do script', () => {
  for (const bad of ['"</script>"', '"</SCRIPT "', '"<!--"']) assert.throws(() => asModule(bad), /<script>/, bad);
});

test('client.gen.ts está em dia com client/', async () => {
  assert.ok(CLIENT === await bundleClient(), 'rode "npm run client"');
});

test('os módulos do cliente só importam valores uns dos outros: o resto do núcleo não vai para a página', () => {
  for (const f of modules) {
    const text = readFileSync(new URL(f, DIR), 'utf8');
    for (const [line, from] of text.matchAll(/^(?:import|export)\b[^'\n]*from '([^']+)'.*$/gm)) if (!from.startsWith('./')) assert.match(line, /^import type /, f);
    assert.doesNotMatch(text, /\bimport\(|^import '/m, f);
  }
});

test('só main.ts toca na página ao carregar: as outras partes se testam sozinhas', async () => {
  assert.ok(modules.length > 10);
  for (const f of modules.filter(f => f !== 'main.ts')) await import(new URL(f, DIR)); // there is no document here
});
