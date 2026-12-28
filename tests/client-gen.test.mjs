// The script of the diagram is written in modules (scripts/lib/render/client) and goes into the page as one generated text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { asModule, bundleClient, sameText } from '../scripts/gen-client.mjs';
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

test('o resto do núcleo não vai para a página, como quer que o import esteja escrito', async () => {
  for (const code of ['import { GLOSSARY } from "../../explain.ts";\nconsole.log(GLOSSARY);', "import {\n  GLOSSARY,\n} from '../../explain.ts';\nconsole.log(GLOSSARY);", "export * from '../../icons.ts';\nimport '../../icons.ts';"]) {
    await assert.rejects(bundleClient(code), /scripts\/lib\/(explain|icons)\.ts.*import type/s, code);
  }
  await bundleClient("import type { ViewData } from '../../render.ts';\nimport { escH } from './dom.ts';\nconsole.log(escH('x') as unknown as ViewData);");
});

test('o arquivo gerado com quebra de linha do Windows continua em dia', () => {
  assert.ok(sameText('a\r\nb\r\n', 'a\nb\n'));
  assert.ok(!sameText('a\nb\n', 'a\nc\n'));
});

test('só main.ts toca na página ao carregar: as outras partes se testam sozinhas', async () => {
  assert.ok(modules.length > 10);
  for (const f of modules.filter(f => f !== 'main.ts')) await import(new URL(f, DIR)); // there is no document here
});
