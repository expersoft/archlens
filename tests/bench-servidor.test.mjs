import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setOutputs } from './helpers.mjs';
import { gerarModelo } from '../bench/gerar.mjs';
import { gravarBase } from '../bench/base.mjs';
import { medir } from '../bench/medir.mjs';
import { conferirVisao, GESTOS, gestosServidor } from '../bench/servidor.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { alvos, ...modelo } = gerarModelo('pequena');
let tmp;
let caminhoBase;
let baseLeve;
let navegadorSalvo;

// Sem Chromium: o rebuild do apply não tira screenshots no npm test.
before(async () => {
  navegadorSalvo = process.env.PLAYWRIGHT_BROWSERS_PATH;
  tmp = mkdtempSync(join(tmpdir(), 'archlens-bench-servidor-'));
  process.env.PLAYWRIGHT_BROWSERS_PATH = mkdtempSync(join(tmp, 'sem-navegador-'));
  caminhoBase = await gravarBase(join(tmp, 'projeto'), { alvos, ...modelo }, { conector: 'json', nome: 'pequena' });
  // o apply regenera todas as visões salvas: sem a paisagem, editar-aplicar cabe no npm test
  const leves = new Set(['contexto-comum', `unidade-${alvos.unidades[0]}`, 'interseccao']);
  baseLeve = await gravarBase(join(tmp, 'leve'), { ...modelo, visoes: modelo.visoes.filter((v) => leves.has(v.key)) }, { conector: 'json', nome: 'pequena' });
});
after(() => {
  if (navegadorSalvo === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH;
  else process.env.PLAYWRIGHT_BROWSERS_PATH = navegadorSalvo;
  rmSync(tmp, { recursive: true, force: true });
});

test('medir devolve mediana e p95, e transforma exceção e estouro em erro', async () => {
  const r = await medir(async () => {}, { repeticoes: 3, aquecimento: 0 });
  assert.equal(r.n, 3);
  assert.equal(r.amostras.length, 3);
  assert.ok(r.mediana >= 0 && r.p95 >= r.mediana);
  assert.match((await medir(async () => { throw new Error('x'); }, { repeticoes: 1, aquecimento: 0 })).erro, /x/);
  assert.ok((await medir(() => new Promise((ok) => setTimeout(ok, 50)), { repeticoes: 1, aquecimento: 0, limiteMs: 10 })).erro);
});

test('medir chama a limpeza devolvida pela rodada fora do tempo', async () => {
  let limpezas = 0;
  const r = await medir(async () => () => new Promise((ok) => setTimeout(() => { limpezas++; ok(); }, 30)), { repeticoes: 2, aquecimento: 1 });
  assert.equal(limpezas, 3);
  assert.ok(r.mediana < 30, `a limpeza entrou no tempo: ${r.mediana}`);
});

// Na faixa pequena a paisagem, a matriz de impacto e o apply com todas as visões salvas levam minutos (layout ELK):
// o teste padrão mede os gestos rápidos; ARCHLENS_BENCH_LENTO=1 roda também o conjunto completo.
test('gestos do servidor: frio sem cache, quente com cache, recorte menor que a visão sem recorte', async () => {
  const rapidos = ['abrir', 'buscar', 'visao-comum', 'unidade', 'aplicacao-unidade', 'interseccao'];
  const gestos = await gestosServidor({ caminhoBase, raiz: ROOT, faixa: 'pequena', alvos, repeticoes: 1, aquecimento: 0, gestos: rapidos });
  assert.deepEqual(gestos.map((g) => g.gesto), rapidos);
  for (const g of gestos) assert.ok(!g.frio.erro, `${g.gesto}: ${g.frio.erro}`);
  for (const g of gestos.slice(2)) assert.ok(g.quente && !g.quente.erro, `${g.gesto} quente: ${g.quente?.erro}`);
  assert.equal(gestos[0].orcamento, 1000);
  assert.equal(gestos[1].orcamento, 300);
  assert.equal(gestos[3].orcamento, 2000);
});

test('editar-aplicar: tempo total e das etapas; views só na base que mantém os diagramas', async () => {
  const comDiagramas = join(tmp, 'leve-diagramas');
  cpSync(baseLeve, comDiagramas, { recursive: true });
  setOutputs(comDiagramas, ['diagrams']);
  const [g, gravar] = await gestosServidor({ caminhoBase: baseLeve, raiz: ROOT, faixa: 'pequena', alvos, repeticoes: 1, aquecimento: 0, gestos: ['editar-aplicar'] });
  assert.equal(g.gesto, 'editar-aplicar');
  assert.ok(!g.frio.erro, g.frio.erro);
  assert.equal(g.orcamento, 60000);
  assert.deepEqual(g.visoes, { mapa: 0, falhou: 0 });
  assert.deepEqual([gravar.gesto, gravar.orcamento, gravar.frio.n], ['editar-gravar', 2000, 1]);
  assert.ok(gravar.frio.mediana < g.frio.mediana);
  assert.ok(Math.abs(gravar.frio.mediana - g.passos.check - g.passos.write) < 1);
  assert.deepEqual(Object.keys(g.passos), ['check', 'write']);
  assert.ok(g.passos.check >= 0 && g.passos.write >= 0);
  const [com] = await gestosServidor({ caminhoBase: comDiagramas, raiz: ROOT, faixa: 'pequena', alvos, repeticoes: 1, aquecimento: 0, gestos: ['editar-aplicar'] });
  assert.ok(com.passos.views >= 0, com.frio.erro);
});

test('gesto desconhecido é recusado', async () => {
  await assert.rejects(gestosServidor({ caminhoBase, raiz: ROOT, faixa: 'pequena', alvos, gestos: ['voar'] }), /voar/);
});

test('gestos do servidor: todos presentes, na ordem (lento)', { skip: !process.env.ARCHLENS_BENCH_LENTO && 'defina ARCHLENS_BENCH_LENTO=1' }, async () => {
  const gestos = await gestosServidor({ caminhoBase, raiz: ROOT, faixa: 'pequena', alvos, repeticoes: 1, aquecimento: 0 });
  assert.deepEqual(gestos.map((g) => g.gesto), [...GESTOS, 'editar-gravar']);
  assert.deepEqual(GESTOS, ['abrir', 'buscar', 'visao-comum', 'visao-central', 'unidade', 'aplicacao-mapa', 'aplicacao-unidade', 'interseccao', 'paisagem-mapa', 'paisagem', 'matriz-mapa', 'matriz-central', 'editar-aplicar']);
  for (const g of gestos) assert.ok(!g.frio.erro, `${g.gesto}: ${g.frio.erro}`);
  const porGesto = Object.fromEntries(gestos.map((g) => [g.gesto, g]));
  assert.equal(porGesto.paisagem.orcamento, 10000);
  assert.equal(porGesto['matriz-central'].orcamento, 20000);
  assert.deepEqual(porGesto['paisagem-mapa'].apareceu, ['mapa']);
  assert.ok(porGesto['editar-aplicar'].passos.write >= 0);
});

test('conferência recusa visão vazia e recorte ignorado', () => {
  const visao = (n) => ({ nodes: Array.from({ length: n }, (_, i) => `n${i}`) });
  assert.match(conferirVisao('paisagem', visao(0), null), /sem nós/);
  assert.match(conferirVisao('unidade', visao(10), 10), /recorte/);
  assert.match(conferirVisao('interseccao', visao(12), visao(10)), /recorte/);
  assert.equal(conferirVisao('unidade', visao(4), 10), null);
  assert.equal(conferirVisao('visao-comum', visao(3), null), null);
});
