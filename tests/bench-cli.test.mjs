import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gerarModelo } from '../bench/gerar.mjs';
import { gravarBase } from '../bench/base.mjs';
import { gestosCli } from '../bench/cli.mjs';
import { medirConcorrencia } from '../bench/concorrencia.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { alvos, ...modelo } = gerarModelo('pequena');
let tmp;
let baseLeve;
let navegadorSalvo;

// Base só com visões leves (a paisagem leva minutos no layout ELK) e sem Chromium: build e apply não tiram screenshots.
before(async () => {
  navegadorSalvo = process.env.PLAYWRIGHT_BROWSERS_PATH;
  tmp = mkdtempSync(join(tmpdir(), 'archlens-bench-cli-'));
  process.env.PLAYWRIGHT_BROWSERS_PATH = mkdtempSync(join(tmp, 'sem-navegador-'));
  const leves = new Set(['contexto-comum', `unidade-${alvos.unidades[0]}`, 'interseccao']);
  baseLeve = await gravarBase(join(tmp, 'leve'), { ...modelo, visoes: modelo.visoes.filter((v) => leves.has(v.key)) }, { conector: 'json', nome: 'pequena' });
});
after(() => {
  if (navegadorSalvo === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH;
  else process.env.PLAYWRIGHT_BROWSERS_PATH = navegadorSalvo;
  rmSync(tmp, { recursive: true, force: true });
});

test('gestos da CLI: todos presentes e sem erro na faixa pequena', async () => {
  const g = await gestosCli({ caminhoBase: baseLeve, raiz: ROOT, repeticoes: 1, aquecimento: 0, visao: 'contexto-comum' });
  assert.deepEqual(g.map((x) => x.gesto), ['cli-validate', 'cli-resolve', 'cli-render', 'cli-build', 'cli-plan', 'cli-apply']);
  for (const x of g) {
    assert.ok(!x.frio.erro, `${x.gesto}: ${x.frio.erro}`);
    assert.equal(x.orcamento, null);
    assert.equal(x.mapas, ['cli-render', 'cli-build'].includes(x.gesto) ? 0 : undefined, x.gesto);
  }
});

test('comando que falha vira erro, não exceção', async () => {
  const vazia = mkdtempSync(join(tmp, 'sem-cli-'));
  const g = await gestosCli({ caminhoBase: baseLeve, raiz: vazia, repeticoes: 1, aquecimento: 0, visao: 'contexto-comum' });
  assert.equal(g.length, 6);
  for (const x of g) assert.ok(x.frio.erro, `${x.gesto} deveria ter erro`);
});

test('concorrência devolve pedidos com orçamento e passou', async () => {
  const r = await medirConcorrencia({ caminhoBase: baseLeve, raiz: ROOT, alvos, visaoAmpla: 'interseccao' });
  assert.ok(!r.ampla.erro, r.ampla.erro);
  assert.ok(r.ampla.ms >= 0);
  assert.equal(r.ampla.veio, 'diagrama');
  assert.ok(r.memoriaMb > 30);
  // a intersecção é rápida: só vêm os pedidos feitos antes de ela terminar
  assert.ok(r.pedidos.length >= 1);
  assert.deepEqual(r.pedidos.slice(0, 4).map((p) => p.gesto), ['catalogo', 'buscar', 'visao-comum', 'unidade'].slice(0, r.pedidos.length));
  for (const p of r.pedidos) assert.equal(p.passou, p.ms <= p.orcamento);
});

test('concorrência com limite: a visão ampla que passa do limite vira erro e o laço para', async () => {
  const r = await medirConcorrencia({ caminhoBase: baseLeve, raiz: ROOT, alvos, visaoAmpla: 'interseccao', limiteMs: 1 });
  assert.match(r.ampla.erro, /passou de 1 ms/);
  assert.ok(r.pedidos.length <= 4, 'nada é pedido depois dela');
});

test('gestosCli mede só os gestos pedidos', async () => {
  const g = await gestosCli({ caminhoBase: baseLeve, raiz: ROOT, repeticoes: 1, aquecimento: 0, visao: 'contexto-comum', gestos: ['cli-validate', 'cli-apply'] });
  assert.deepEqual(g.map((x) => x.gesto), ['cli-validate', 'cli-apply']);
  for (const x of g) assert.ok(!x.frio.erro, `${x.gesto}: ${x.frio.erro}`);
});
