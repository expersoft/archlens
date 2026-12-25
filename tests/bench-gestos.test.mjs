// Os gestos de mapa e de visão completa do benchmark (P05, ciclo 2) contra um servidor de mentira: o que cada um pede
// (`mode`), o que aceita como resposta e o que faz com uma raiz antiga, que não conhece `mode`.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gravarBase } from '../bench/base.mjs';
import { compararResultados } from '../bench/comparar.mjs';
import { medirConcorrencia, resumirConcorrencia } from '../bench/concorrencia.mjs';
import { gerarModelo } from '../bench/gerar.mjs';
import { orcamentoDe } from '../bench/medir.mjs';
import { executar } from '../bench/run.mjs';
import { GESTOS, GESTOS_MAPA, gestosServidor } from '../bench/servidor.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { alvos, ...modelo } = gerarModelo('pequena');
let tmp;
let caminhoBase;

before(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'archlens-bench-gestos-'));
  caminhoBase = await gravarBase(join(tmp, 'projeto'), modelo, { conector: 'json', nome: 'pequena' });
});
after(() => rmSync(tmp, { recursive: true, force: true }));

// `antiga`: não olha `mode`. `resumo` ('map' ou 'list'): a visão não cabe. `pesada`: em `auto`, o mapa vem antes da completa.
// `erroForce`: o erro que o `force` devolve com status 200, depois dos cabeçalhos.
const SERVIDOR = `
import { appendFileSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
const raiz = join(import.meta.dirname, '../../..');
const c = JSON.parse(readFileSync(join(raiz, 'comportamento.json'), 'utf8'));
const vistos = new Set();
export async function startServer() {
  const http = createServer(async (req, res) => {
    let corpo = '';
    for await (const p of req) corpo += p;
    if (!req.url.endsWith('/view')) return res.end(JSON.stringify(req.url.includes('/find') ? [1, 2] : { elements: [] }));
    const { spec, mode = 'auto' } = JSON.parse(corpo);
    if (!c.antiga && !['auto', 'full', 'force'].includes(mode)) { res.statusCode = 400; return res.end('{"error":"mode"}'); }
    appendFileSync(join(raiz, 'pedidos.jsonl'), JSON.stringify({ title: spec.title, mode }) + '\\n');
    if (mode === 'force' && c.erroForce) return res.end('   ' + JSON.stringify({ error: c.erroForce }));
    const completa = { html: 'x', nodes: ['n'], cached: vistos.has(spec.title) };
    const mapa = { html: 'x', nodes: ['u'], cached: false, summary: { kind: 'map', systems: [1] } };
    const lista = { html: null, nodes: [], cached: false, summary: { kind: 'list', systems: [1] } };
    if (!c.antiga && c.resumo) return res.end(JSON.stringify(c.resumo === 'map' ? mapa : lista));
    if (!c.antiga && c.pesada && mode === 'auto') return res.end(JSON.stringify({ ...mapa, pending: true }));
    vistos.add(spec.title);
    res.end(JSON.stringify(completa));
  });
  await new Promise((ok) => http.listen(0, '127.0.0.1', ok));
  return { url: 'http://127.0.0.1:' + http.address().port, close: () => new Promise((ok) => { http.close(ok); http.closeAllConnections(); }) };
}
`;

function raizFalsa(comportamento) {
  const raiz = mkdtempSync(join(tmp, 'raiz-'));
  mkdirSync(join(raiz, 'apps/gui/server/ask'), { recursive: true });
  for (const nome of ['scripts', 'references', 'schemas', 'package.json', 'node_modules']) {
    if (existsSync(join(ROOT, nome))) symlinkSync(join(ROOT, nome), join(raiz, nome));
  }
  writeFileSync(join(raiz, 'apps/gui/server/index.mjs'), SERVIDOR);
  writeFileSync(join(raiz, 'apps/gui/server/ask/scripted.mjs'), 'export const scripted = () => null;\n');
  writeFileSync(join(raiz, 'comportamento.json'), JSON.stringify(comportamento));
  return raiz;
}
const pedidos = (raiz) => readFileSync(join(raiz, 'pedidos.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const medirGestos = (raiz, gestos, extra = {}) => gestosServidor({ caminhoBase, raiz, faixa: 'pequena', alvos, repeticoes: 2, aquecimento: 0, gestos, ...extra });

test('visão completa: pede mode full; se volta o mapa ou a lista, é erro que diz o que veio', async () => {
  const boa = raizFalsa({ pesada: true });
  const [g] = await medirGestos(boa, ['paisagem']);
  assert.equal(g.frio.n, 2, g.frio.erro);
  assert.equal(g.quente.n, 2, g.quente.erro);
  assert.deepEqual([...new Set(pedidos(boa).map((p) => p.mode))], ['full']);

  const [mapa] = await medirGestos(raizFalsa({ resumo: 'map' }), ['paisagem']);
  assert.equal(mapa.frio.erro, 'paisagem: a visão completa não saiu (não cabe): veio mapa');
  const [lista] = await medirGestos(raizFalsa({ resumo: 'list' }), ['matriz-central']);
  assert.match(lista.frio.erro, /veio lista/);
});

test('gestos de mapa: a primeira resposta de auto, com o que apareceu; a completa termina antes da rodada seguinte', async () => {
  const raiz = raizFalsa({ pesada: true });
  const [g] = await medirGestos(raiz, ['paisagem-mapa']);
  assert.equal(g.frio.n, 2, g.frio.erro);
  assert.deepEqual(g.apareceu, ['mapa']);
  assert.equal(g.quente, undefined);
  // a sonda do `mode` é recusada antes de anotar; cada rodada pede auto e, fora do tempo, espera a completa
  assert.deepEqual(pedidos(raiz).map((p) => [p.title, p.mode]), [['bench-0', 'auto'], ['bench-0', 'full'], ['bench-1', 'auto'], ['bench-1', 'full']]);

  assert.deepEqual((await medirGestos(raizFalsa({ resumo: 'list' }), ['matriz-mapa']))[0].apareceu, ['lista']);
  assert.deepEqual((await medirGestos(raizFalsa({}), ['aplicacao-mapa']))[0].apareceu, ['diagrama']);
});

test('raiz antiga: os gestos de mapa saem como não medidos; os outros seguem comparáveis e a comparação não acusa nada', async () => {
  const antiga = raizFalsa({ antiga: true });
  const [mapa, completa] = await medirGestos(antiga, ['paisagem-mapa', 'paisagem']);
  assert.deepEqual([mapa.gesto, mapa.frio], ['paisagem-mapa', undefined]);
  assert.match(mapa.naoMedido, /mode/);
  assert.ok(!completa.frio.erro, completa.frio.erro);

  const excluir = [...GESTOS.filter((g) => g !== 'paisagem-mapa' && g !== 'buscar'), 'cli-validate', 'cli-resolve', 'cli-render', 'cli-build', 'cli-plan', 'cli-apply', 'concorrencia'];
  const rodar = (raiz, nome) => executar({ faixas: ['pequena'], conectores: ['json'], niveis: [1], repeticoes: 1, aquecimento: 0, excluir, raiz, out: join(tmp, nome), silencioso: true });
  const base = await rodar(antiga, 'base.json');
  const pr = await rodar(raizFalsa({ pesada: true }), 'pr.json');
  assert.equal(base.execucoes[0].gestos.at(-1).passou, null);
  const out = compararResultados(base, pr);
  // o tempo do buscar é real e pode oscilar; o que se confere é que o gesto não medido não vira regressão
  assert.deepEqual(out.regressoes.filter((x) => x.gesto !== 'buscar'), []);
  assert.equal(out.comparados, 1);
  assert.deepEqual(out.ausentes.map((a) => [a.gesto, a.lado]), [['paisagem-mapa', 'base']]);
});

test('concorrência: a ampla é um force; o erro que vem com status 200 é erro dela; o resumo é por gesto', async () => {
  const raiz = raizFalsa({ erroForce: 'faltou memória' });
  const r = await medirConcorrencia({ caminhoBase, raiz, alvos });
  assert.match(r.ampla.erro, /faltou memória/);
  assert.equal(pedidos(raiz).find((p) => p.title === 'bench-ampla').mode, 'force');
  assert.deepEqual(Object.fromEntries(resumirConcorrencia(r).pedidos.map((p) => [p.gesto, p.orcamento])), { catalogo: 500, buscar: 500, 'visao-comum': 500, unidade: 2000 });

  const pedido = (gesto, ms, passou, erro) => ({ gesto, ms, orcamento: 500, passou, ...(erro ? { erro } : {}) });
  const { ampla, pedidos: resumo } = resumirConcorrencia({ ampla: { ms: 9 }, pedidos: [pedido('buscar', 10, true), pedido('buscar', 700, false), pedido('buscar', 30, false, 'x')] });
  assert.deepEqual(ampla, { ms: 9 });
  assert.deepEqual(resumo.filter((p) => !p.naoMedido), [{ gesto: 'buscar', orcamento: 500, n: 3, mediana: 30, p95: 700, pior: 700, fora: 2, erros: ['x'] }]);
});

test('orçamentos do ciclo 2, por faixa e nível', () => {
  const de = (gesto, nivel) => ['pequena', 'media', 'grande'].map((f) => orcamentoDe(gesto, f, nivel));
  assert.deepEqual(de('abrir', 1), [1000, 1000, 1000]);
  assert.deepEqual(de('abrir', 2), [1000, 1000, 1000]);
  assert.deepEqual(de('panorama', 2), [2000, 2000, 5000]);
  assert.deepEqual(de('panorama-completo', 2), [10000, null, null]);
  assert.deepEqual(de('arvore-abrir', 2), [null, null, 200]);
  assert.deepEqual(de('arvore-filtrar', 2), [null, null, 200]);
  assert.deepEqual(de('paisagem-mapa'), [2000, 2000, 5000]);
  assert.deepEqual(de('paisagem'), [10000, null, null]);
  assert.deepEqual(de('visao-central'), [2000, 5000, 2000]);
  assert.deepEqual(de('matriz-mapa'), [2000, 5000, 10000]);
  assert.deepEqual(de('matriz-central'), [20000, null, null]);
  assert.deepEqual(de('aplicacao-unidade'), [2000, 2000, 15000]);
  assert.deepEqual(de('aplicacao-mapa'), [null, null, 5000]);
  assert.deepEqual(de('editar-gravar'), [2000, 2000, 2000]);
  assert.deepEqual(de('editar-aplicar'), [60000, null, null]);
  assert.deepEqual(de('cli-apply'), [null, 15000, null]);
  assert.deepEqual(GESTOS_MAPA, ['aplicacao-mapa', 'paisagem-mapa', 'matriz-mapa']);
});
