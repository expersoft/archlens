#!/usr/bin/env node
// Compara dois resultados do `bench/run.mjs` (base e PR) pela mediana fria de cada gesto.
// Uso: node bench/comparar.mjs base.json pr.json   (sai com 1 se houver regressão; com 2 se um resultado é ilegível ou parcial)
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';

const chave = (e, gesto) => `${e.faixa}|${e.conector}|${e.nivel}|${gesto}`;
const ehCli = (gesto) => gesto.startsWith('cli-');

/** Indexa os gestos de um resultado por (faixa, conector, nível, gesto), guardando a execução de origem. */
function indexar(resultado) {
  const mapa = new Map();
  for (const exec of resultado?.execucoes ?? []) {
    for (const g of exec.gestos ?? []) mapa.set(chave(exec, g.gesto), { exec, g });
  }
  return mapa;
}

const medianaFria = (g) => (g?.frio && !('erro' in g.frio) && Number.isFinite(g.frio.mediana) ? g.frio.mediana : null);

/**
 * Compara a mediana fria de cada (faixa, conector, nível, gesto) presente nos dois resultados.
 * - `regressoes`: piora acima de `limite` (relativa), exceto se os dois lados ficam abaixo de `pisoMs`; e o gesto
 *   que tem mediana na base e deu erro no PR (`variacao: Infinity`, `prMs: null`, com o `erro`);
 * - `ausentes`: gesto que falta num lado, ou deu erro na base (`lado` é o lado onde falta; erro nos dois lados gera os dois);
 * - `incomparaveis`: gesto `cli-*` medido com outra variante da CLI (base e visão) em cada lado.
 */
export function compararResultados(base, pr, { limite = 0.25, pisoMs = 50 } = {}) {
  const regressoes = [];
  const ausentes = [];
  const incomparaveis = [];
  let comparados = 0;
  const lados = { base: indexar(base), pr: indexar(pr) };
  const chaves = new Set([...lados.base.keys(), ...lados.pr.keys()]);
  for (const k of chaves) {
    const b = lados.base.get(k);
    const p = lados.pr.get(k);
    const ref = (b ?? p).exec;
    const gesto = (b ?? p).g.gesto;
    const id = { faixa: ref.faixa, conector: ref.conector, nivel: ref.nivel, gesto };
    if (b && p && ehCli(gesto) && !isDeepStrictEqual(b.exec.cli, p.exec.cli)) {
      incomparaveis.push({ ...id, motivo: `variante da CLI diferente (base ${JSON.stringify(b.exec.cli)}, PR ${JSON.stringify(p.exec.cli)})` });
      continue;
    }
    const mb = medianaFria(b?.g);
    const mp = medianaFria(p?.g);
    // a base mediu e o PR deu erro (estourou o limite, a rota passou a falhar): a pior regressão, não uma ausência
    if (mb !== null && mp === null && p) {
      regressoes.push({ ...id, baseMs: mb, prMs: null, variacao: Infinity, erro: p.g.frio?.erro ?? 'sem mediana fria no PR' });
      continue;
    }
    if (mb === null) ausentes.push({ ...id, lado: 'base' });
    if (mp === null) ausentes.push({ ...id, lado: 'pr' });
    if (mb === null || mp === null) continue;
    comparados++;
    if (mb < pisoMs && mp < pisoMs) continue;
    const variacao = mb > 0 ? (mp - mb) / mb : mp > 0 ? Infinity : 0;
    if (variacao > limite) regressoes.push({ ...id, baseMs: mb, prMs: mp, variacao });
  }
  return { regressoes, ausentes, incomparaveis, comparados };
}

const rotulo = (x) => `${x.faixa}/${x.conector} n${x.nivel} ${x.gesto}`;
const pct = (v) => (Number.isFinite(v) ? `+${(v * 100).toFixed(0)}%` : '+inf');

function imprimir(base, pr, out) {
  if (!isDeepStrictEqual(base.opcoes, pr.opcoes)) {
    console.log(`AVISO: as opções das duas rodadas diferem (base ${JSON.stringify(base.opcoes)}, PR ${JSON.stringify(pr.opcoes)}); a comparação pode não ser justa.`);
  }
  console.log(`Gestos comparados: ${out.comparados}`);
  for (const x of out.regressoes) {
    const depois = x.prMs === null ? `erro no PR: ${x.erro}` : `${x.prMs.toFixed(0)} ms (${pct(x.variacao)})`;
    console.log(`REGRESSÃO ${rotulo(x)}: ${x.baseMs.toFixed(0)} ms -> ${depois}`);
  }
  const porGesto = new Map();
  for (const a of out.ausentes) {
    const k = rotulo(a);
    porGesto.set(k, [...(porGesto.get(k) ?? []), a.lado]);
  }
  for (const [k, lados] of porGesto) {
    console.log(lados.length === 2 ? `Ausente (erro nos dois lados) ${k}` : `Ausente (só num lado: falta ou erro na ${lados[0] === 'base' ? 'base' : 'PR'}) ${k}`);
  }
  for (const x of out.incomparaveis) console.log(`Incomparável ${rotulo(x)}: ${x.motivo}`);
  console.log(out.regressoes.length ? `${out.regressoes.length} regressão(ões) acima de 25%.` : 'Sem regressões acima de 25%.');
}

const idRegressao = (x) => `${x.faixa}|${x.conector}|${x.nivel}|${x.gesto}`;

/**
 * Cruza as regressões de duas comparações independentes (a primeira e a re-medição):
 * `confirmadas` regridem nas duas (com as duas variações); `naoConfirmadas` só na primeira.
 */
export function confirmarRegressoes(primeira, segunda) {
  const nasegunda = new Map(segunda.regressoes.map((x) => [idRegressao(x), x]));
  const confirmadas = [];
  const naoConfirmadas = [];
  for (const x of primeira.regressoes) {
    const y = nasegunda.get(idRegressao(x));
    if (y) confirmadas.push({ ...x, variacao2: y.variacao, baseMs2: y.baseMs, prMs2: y.prMs });
    else naoConfirmadas.push(x);
  }
  return { confirmadas, naoConfirmadas };
}

function ler(arquivo) {
  let dados;
  try {
    dados = JSON.parse(readFileSync(arquivo, 'utf8'));
  } catch (e) {
    console.error(`Não foi possível ler o resultado ${arquivo}: ${e.message}`);
    process.exit(2);
  }
  if (dados === null || typeof dados !== 'object' || Array.isArray(dados)) {
    console.error(`Não foi possível ler o resultado ${arquivo}: o JSON não é um objeto de resultado do bench/run.mjs`);
    process.exit(2);
  }
  if (dados.parcial) {
    console.error(`O resultado ${arquivo} é parcial (a medição foi interrompida antes do fim): meça de novo antes de comparar`);
    process.exit(2);
  }
  return dados;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--confirmar');
  const confirmar = i >= 0 ? args.splice(i, 3).slice(1) : null;
  const [arqBase, arqPr] = args;
  if (!arqBase || !arqPr || (i >= 0 && (confirmar.length < 2 || confirmar.some((a) => !a || a.startsWith('--'))))) {
    console.error('Uso: node bench/comparar.mjs base.json pr.json [--confirmar base2.json pr2.json]');
    process.exit(2);
  }
  const base = ler(arqBase);
  const pr = ler(arqPr);
  const out = compararResultados(base, pr);
  imprimir(base, pr, out);
  if (out.comparados === 0) {
    console.log('ERRO: nenhum gesto foi comparado (resultados vazios ou sem gestos em comum); o job está quebrado.');
    process.exit(1);
  }
  if (!confirmar) process.exit(out.regressoes.length ? 1 : 0);

  const base2 = ler(confirmar[0]);
  const pr2 = ler(confirmar[1]);
  const out2 = compararResultados(base2, pr2);
  console.log('\nRe-medição:');
  imprimir(base2, pr2, out2);
  if (out2.comparados === 0) {
    console.log('ERRO: a re-medição não comparou nenhum gesto; o job está quebrado.');
    process.exit(1);
  }
  const { confirmadas, naoConfirmadas } = confirmarRegressoes(out, out2);
  for (const x of naoConfirmadas) console.log(`Regressão não confirmada ${rotulo(x)}: ${pct(x.variacao)} na primeira medição, sem regressão na re-medição`);
  for (const x of confirmadas) console.log(`REGRESSÃO CONFIRMADA ${rotulo(x)}: ${pct(x.variacao)} e ${pct(x.variacao2)}`);
  console.log(confirmadas.length ? `${confirmadas.length} regressão(ões) confirmada(s) nas duas medições.` : 'Nenhuma regressão confirmada.');
  process.exit(confirmadas.length ? 1 : 0);
}
