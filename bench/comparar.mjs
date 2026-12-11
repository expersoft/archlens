#!/usr/bin/env node
// Compara dois resultados do `bench/run.mjs` (base e PR) pela mediana fria de cada gesto.
// Uso: node bench/comparar.mjs base.json pr.json   (sai com 1 se houver regressão)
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
 * - `regressoes`: piora acima de `limite` (relativa), exceto se os dois lados ficam abaixo de `pisoMs`;
 * - `ausentes`: gesto que falta ou deu erro em um lado (`lado` é o lado onde falta; erro nos dois lados gera os dois);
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
    const id = { faixa: ref.faixa, conector: ref.conector, gesto };
    if (b && p && ehCli(gesto) && !isDeepStrictEqual(b.exec.cli, p.exec.cli)) {
      incomparaveis.push({ ...id, motivo: `variante da CLI diferente (base ${JSON.stringify(b.exec.cli)}, PR ${JSON.stringify(p.exec.cli)})` });
      continue;
    }
    const mb = medianaFria(b?.g);
    const mp = medianaFria(p?.g);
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

const pct = (v) => (Number.isFinite(v) ? `+${(v * 100).toFixed(0)}%` : '+inf');

function imprimir(base, pr, out) {
  if (!isDeepStrictEqual(base.opcoes, pr.opcoes)) {
    console.log(`AVISO: as opções das duas rodadas diferem (base ${JSON.stringify(base.opcoes)}, PR ${JSON.stringify(pr.opcoes)}); a comparação pode não ser justa.`);
  }
  console.log(`Gestos comparados: ${out.comparados}`);
  for (const x of out.regressoes) {
    console.log(`REGRESSÃO ${x.faixa}/${x.conector} ${x.gesto}: ${x.baseMs.toFixed(0)} ms -> ${x.prMs.toFixed(0)} ms (${pct(x.variacao)})`);
  }
  const porGesto = new Map();
  for (const a of out.ausentes) {
    const k = `${a.faixa}/${a.conector} ${a.gesto}`;
    porGesto.set(k, [...(porGesto.get(k) ?? []), a.lado]);
  }
  for (const [k, lados] of porGesto) {
    console.log(lados.length === 2 ? `Ausente (erro nos dois lados) ${k}` : `Ausente (só num lado: falta ou erro na ${lados[0] === 'base' ? 'base' : 'PR'}) ${k}`);
  }
  for (const x of out.incomparaveis) console.log(`Incomparável ${x.faixa}/${x.conector} ${x.gesto}: ${x.motivo}`);
  console.log(out.regressoes.length ? `${out.regressoes.length} regressão(ões) acima de 25%.` : 'Sem regressões acima de 25%.');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [arqBase, arqPr] = process.argv.slice(2);
  if (!arqBase || !arqPr) {
    console.error('Uso: node bench/comparar.mjs base.json pr.json');
    process.exit(2);
  }
  const base = JSON.parse(readFileSync(arqBase, 'utf8'));
  const pr = JSON.parse(readFileSync(arqPr, 'utf8'));
  const out = compararResultados(base, pr);
  imprimir(base, pr, out);
  process.exit(out.regressoes.length ? 1 : 0);
}
