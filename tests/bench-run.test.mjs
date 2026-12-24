import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { GESTOS_CLI } from '../bench/cli.mjs';
import { orcamentoDe } from '../bench/medir.mjs';
import { GESTOS_NAVEGADOR } from '../bench/navegador.mjs';
import { executar, lerOpcoes, tabela } from '../bench/run.mjs';
import { GESTOS } from '../bench/servidor.mjs';

// As visões pesadas (paisagem, matriz, editar-aplicar) levam minutos; sem elas a CLI roda na base sem a paisagem salva.
const PESADOS = ['paisagem-mapa', 'paisagem', 'matriz-mapa', 'matriz-central', 'editar-aplicar', 'concorrencia'];
const RAPIDO = { faixas: ['pequena'], niveis: [1], repeticoes: 1, aquecimento: 0, excluir: PESADOS, silencioso: true };
let tmp;
let navegadorSalvo;

// sem Chromium: build e apply não tiram screenshots
before(() => {
  navegadorSalvo = process.env.PLAYWRIGHT_BROWSERS_PATH;
  tmp = mkdtempSync(join(tmpdir(), 'archlens-bench-run-'));
  process.env.PLAYWRIGHT_BROWSERS_PATH = mkdtempSync(join(tmp, 'sem-navegador-'));
});
after(() => {
  if (navegadorSalvo === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH;
  else process.env.PLAYWRIGHT_BROWSERS_PATH = navegadorSalvo;
  rmSync(tmp, { recursive: true, force: true });
});

test('executar grava o resultado: uma execução por conector, com os gestos do servidor e da CLI', async () => {
  const out = join(tmp, 'resultado.json');
  // build e apply da CLI (segundos cada) já têm teste em bench-cli; aqui ficam fora, e a exclusão vale também na CLI
  const excluir = [...PESADOS, 'cli-build', 'cli-apply'];
  const r = await executar({ ...RAPIDO, conectores: ['json', 'markdown'], excluir, out });
  const gravado = JSON.parse(readFileSync(out, 'utf8'));
  assert.deepEqual(gravado, r);
  assert.equal(r.versao, 1);
  assert.ok(r.commit && r.data && r.node);
  assert.equal(r.raiz, '.'); // o arquivo vai para o repositório: sem o caminho da máquina
  assert.ok(r.maquina.cpu && r.maquina.memoriaGb > 0 && r.maquina.so);
  assert.deepEqual(r.execucoes.map((e) => [e.faixa, e.conector, e.nivel]), [['pequena', 'json', 1], ['pequena', 'markdown', 1]]);
  const esperados = [...GESTOS, ...GESTOS_CLI].filter((g) => !excluir.includes(g));
  for (const e of r.execucoes) {
    assert.deepEqual(e.gestos.map((g) => g.gesto), esperados);
    for (const g of e.gestos) {
      assert.ok(!g.frio.erro, `${e.conector} ${g.gesto}: ${g.frio.erro}`);
      if (GESTOS.includes(g.gesto)) assert.ok(g.memoriaMb > 30 && g.memoriaMb <= e.memoriaMb, `${g.gesto}: ${g.memoriaMb} MB`);
      assert.equal(g.passou, g.orcamento === null ? null : g.frio.mediana <= g.orcamento);
    }
    assert.equal(e.concorrencia, undefined);
    assert.deepEqual(e.cli, { base: 'leve', visao: 'contexto-comum' });
  }
  assert.deepEqual(r.opcoes, { repeticoes: 1, aquecimento: 0, limiteMs: 600000, excluir });
});

test('executar com uma raiz sem o archlens termina com todos os gestos em erro, sem lançar', async () => {
  const vazia = mkdtempSync(join(tmp, 'raiz-vazia-'));
  const r = await executar({ ...RAPIDO, conectores: ['json'], raiz: vazia, out: join(tmp, 'vazia.json') });
  assert.equal(r.raiz, basename(vazia));
  assert.ok(!JSON.stringify(r).includes(tmp), 'o resultado não traz caminho absoluto');
  const [e] = r.execucoes;
  assert.equal(e.gestos.length, [...GESTOS, ...GESTOS_CLI].filter((g) => !PESADOS.includes(g)).length);
  for (const g of e.gestos) {
    assert.ok(g.frio.erro, `${g.gesto} deveria ter erro`);
    assert.match(g.frio.erro, /a base não foi gravada com a raiz/, g.gesto);
    assert.equal(g.passou, null);
  }
});

test('o parcial que não pode ser apagado no fim não derruba a medição: o resultado final fica gravado', async () => {
  const vazia = mkdtempSync(join(tmp, 'raiz-parcial-'));
  const out = join(tmp, 'final.json');
  const medicao = executar({ ...RAPIDO, conectores: ['json'], raiz: vazia, out });
  // a conferência do parcial anterior já passou (é síncrona); uma pasta no lugar dele faz o rmSync do fim lançar
  mkdirSync(join(tmp, 'final.parcial.json'));
  const r = await medicao;
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')), r);
  assert.ok(!('parcial' in r));
});

test('nível 2 sem o front construído fica pulado, sem gestos', async () => {
  const vazia = mkdtempSync(join(tmp, 'raiz-sem-front-'));
  const r = await executar({ ...RAPIDO, conectores: ['json'], niveis: [2], raiz: vazia, out: join(tmp, 'n2.json') });
  assert.equal(r.execucoes.length, 1);
  const [e] = r.execucoes;
  assert.deepEqual([e.faixa, e.conector, e.nivel, e.gestos], ['pequena', 'json', 2, []]);
  assert.match(e.pulado, /apps\/gui\/dist/);
  assert.ok(!JSON.stringify(r).includes(tmp), 'o resultado não traz caminho absoluto');
});

test('lerOpcoes: faixas, conectores, níveis, limite e exclusões repetidas', () => {
  const o = lerOpcoes(['--faixa', 'pequena', '--faixa', 'media', '--nivel', '1', '--repeticoes', '3', '--limite', '60000',
    '--excluir', 'paisagem', '--excluir', 'matriz-central', '--raiz', '/r', '--out', 'x.json', '--guardar-base', 'b']);
  assert.deepEqual(o.faixas, ['pequena', 'media']);
  assert.deepEqual(o.niveis, [1]);
  assert.equal(o.conectores, undefined);
  assert.equal(o.repeticoes, 3);
  assert.equal(o.limiteMs, 60000);
  assert.deepEqual(o.excluir, ['paisagem', 'matriz-central']);
  assert.equal(o.raiz, '/r');
  assert.equal(o.out, 'x.json');
  assert.equal(o.guardarBase, 'b');
  assert.throws(() => lerOpcoes(['--faixa', 'enorme']), /faixa/);
  assert.throws(() => lerOpcoes(['--nivel', '3']), /nível/);
  assert.throws(() => lerOpcoes(['--quem']), /opção desconhecida/);
  assert.throws(() => lerOpcoes(['--excluir', 'paisagen']), /gesto desconhecido em --excluir: paisagen/);
  assert.deepEqual(lerOpcoes(['--excluir', 'cli-build', '--excluir', 'concorrencia']).excluir, ['cli-build', 'concorrencia']);
  assert.deepEqual(lerOpcoes(['--excluir', 'media:cli-apply']).excluir, ['media:cli-apply']);
  assert.throws(() => lerOpcoes(['--excluir', 'enorme:cli-apply']), /faixa desconhecida em --excluir: enorme/);
  assert.throws(() => lerOpcoes(['--excluir', 'media:voar']), /gesto desconhecido em --excluir: voar/);
});

test('--excluir faixa:gesto só tira o gesto daquela faixa', async () => {
  const so = [...GESTOS, ...GESTOS_CLI, 'concorrencia'].filter((g) => !['buscar', 'cli-validate'].includes(g));
  const r = await executar({ ...RAPIDO, conectores: ['json'], excluir: [...so, 'pequena:buscar', 'media:cli-validate'], out: join(tmp, 'por-faixa.json') });
  assert.deepEqual(r.execucoes[0].gestos.map((g) => g.gesto), ['cli-validate']);
});

test('CI: o cli-apply é medido na pequena e não na média', () => {
  const yml = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const flags = /BENCH_FLAGS: >-\n((?: {8}--.*\n)+)/.exec(yml)[1].trim().split(/\s+/);
  const o = lerOpcoes(flags);
  assert.deepEqual(o.faixas, ['pequena', 'media']);
  assert.ok(o.excluir.includes('media:cli-apply') && !o.excluir.includes('cli-apply'));
});

test('orcamentoDe: as visões completas que não cabem na faixa e a CLI sem meta não têm orçamento', () => {
  assert.equal(orcamentoDe('paisagem', 'grande'), null);
  assert.equal(orcamentoDe('paisagem', 'pequena'), 10000);
  assert.equal(orcamentoDe('matriz-central', 'media'), null);
  assert.equal(orcamentoDe('cli-build', 'pequena'), null);
  assert.equal(orcamentoDe('abrir', 'grande'), 1000);
});

test('tabela: ok, ESTOUROU, erro, sem orçamento e só servidor', () => {
  const frio = (mediana) => ({ mediana, p95: mediana, n: 1, amostras: [mediana] });
  const texto = tabela({
    execucoes: [
      { faixa: 'pequena', conector: 'json', nivel: 1, gestos: [
        { gesto: 'abrir', frio: frio(500), orcamento: 1000, passou: true },
        { gesto: 'buscar', frio: frio(400), orcamento: 300, passou: false },
        { gesto: 'paisagem', frio: { erro: 'passou de 60000 ms' }, orcamento: 2000, passou: null },
        { gesto: 'cli-validate', frio: frio(370), orcamento: null, passou: null },
        { gesto: 'paisagem-mapa', frio: frio(900), orcamento: 2000, passou: true, apareceu: ['mapa'] },
        { gesto: 'matriz-mapa', naoMedido: 'a raiz medida não conhece o `mode` da visão', orcamento: 2000, passou: null },
      ], memoriaMb: 812, memoriaGesto: 'paisagem-mapa', concorrencia: { ampla: { ms: 300000, veio: 'mapa', motivo: 'tempo' }, pedidos: [
        { gesto: 'buscar', orcamento: 500, n: 10, mediana: 40, p95: 90, pior: 700, fora: 1 },
        { gesto: 'catalogo', orcamento: 500, n: 4, mediana: 600, p95: 900, pior: 900, fora: 3 },
        { gesto: 'unidade', orcamento: 2000, naoMedido: 'a visão ampla terminou antes' },
      ] } },
      { faixa: 'pequena', conector: 'json', nivel: 2, pulado: 'front não construído', gestos: [] },
    ],
  });
  assert.match(texto, /abrir\s+500\s+-\s+1000\s+ok · só servidor/);
  assert.match(texto, /buscar\s+400\s+-\s+300\s+ESTOUROU · só servidor/);
  assert.match(texto, /paisagem\s+-\s+-\s+2000\s+erro: passou de 60000 ms/);
  assert.match(texto, /cli-validate\s+370\s+-\s+-\s+-$/m);
  assert.match(texto, /paisagem-mapa\s+900\s+-\s+2000\s+ok · só servidor · veio mapa/);
  assert.match(texto, /matriz-mapa\s+-\s+-\s+2000\s+não medido: a raiz/);
  assert.match(texto, /ampla 300000 ms, veio mapa \(tempo\)/);
  assert.match(texto, /buscar: mediana 40 ms, pior 700 ms, 1 de 10 fora de 500 ms/);
  assert.match(texto, /pico de memória do servidor: 812 MB \(paisagem-mapa\)/);
  assert.match(texto, /nível 2 pulado: front não construído/);
  assert.match(texto, /unidade: não medido: a visão ampla terminou antes/);
  assert.match(texto, /^2 estouros de orçamento, pelas medianas\. Na concorrência, 4 de 14 pedidos passaram do orçamento\.$/m);
});

test('tabela: estouro no nível 1 de gesto que o nível 2 mediu não conta (vale o nível 2)', () => {
  const frio = (mediana) => ({ mediana, p95: mediana, n: 1, amostras: [mediana] });
  const texto = tabela({
    execucoes: [
      { faixa: 'pequena', conector: 'json', nivel: 1, gestos: [
        { gesto: 'abrir', frio: frio(1500), orcamento: 1000, passou: false },
        { gesto: 'unidade', frio: frio(2500), orcamento: 2000, passou: false },
        { gesto: 'buscar', frio: frio(400), orcamento: 300, passou: false },
      ] },
      { faixa: 'pequena', conector: 'json', nivel: 2, gestos: [
        { gesto: 'abrir', frio: frio(1200), orcamento: 1000, passou: false },
        { gesto: 'unidade', frio: { erro: 'passou de 300000 ms' }, orcamento: 2000, passou: null },
      ] },
    ],
  });
  assert.match(texto, /abrir\s+1500\s+-\s+1000\s+ESTOUROU · vale o nível 2/);
  assert.match(texto, /unidade\s+2500\s+-\s+2000\s+ESTOUROU · só servidor/);
  assert.match(texto, /buscar\s+400\s+-\s+300\s+ESTOUROU · só servidor/);
  // abrir conta uma vez (no nível 2); unidade (o nível 2 deu erro) e buscar contam no nível 1
  assert.match(texto, /3 estouros/);
});

test('os gestos do nível 2: a página inicial, o panorama a partir dela, as visões e a árvore', () => {
  assert.deepEqual(GESTOS_NAVEGADOR, ['abrir', 'panorama', 'panorama-completo', 'visao-comum', 'visao-central', 'unidade', 'interseccao', 'arvore-abrir', 'arvore-filtrar']);
});

test('paisagem não é gesto do nível 2 (panorama a mede fria), mas segue excluível e conta no nível 1', () => {
  assert.ok(!GESTOS_NAVEGADOR.includes('paisagem'));
  assert.ok(GESTOS.includes('paisagem'));
  assert.deepEqual(lerOpcoes(['--excluir', 'paisagem', '--raiz', '/r']).excluir, ['paisagem']);
  const frio = (mediana) => ({ mediana, p95: mediana, n: 1, amostras: [mediana] });
  const texto = tabela({
    execucoes: [
      { faixa: 'media', conector: 'json', nivel: 1, gestos: [{ gesto: 'paisagem', frio: frio(60000), orcamento: 2000, passou: false }] },
      { faixa: 'media', conector: 'json', nivel: 2, gestos: [{ gesto: 'abrir', frio: frio(500), orcamento: 1000, passou: true }] },
    ],
  });
  assert.match(texto, /paisagem\s+60000\s+-\s+2000\s+ESTOUROU · só servidor/);
  assert.match(texto, /1 estouro de orçamento/);
});
