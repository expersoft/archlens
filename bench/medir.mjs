// Medição com repetições do benchmark (P05): mediana e p95 em ms, com aquecimento e limite por rodada.

/** Orçamento de cada gesto, em ms (spec do P05). Quem não tem orçamento numa faixa recebe `null` no resultado. */
export const ORCAMENTOS = {
  abrir: 1000,
  buscar: 300,
  'visao-comum': 2000,
  'visao-central': 2000,
  unidade: 2000,
  'aplicacao-unidade': 2000,
  interseccao: 2000,
  paisagem: 2000,
  'editar-aplicar': 2000,
};

/** Orçamento de um gesto numa faixa: a matriz de impacto não tem; a paisagem inteira não tem na grande. */
export function orcamentoDe(gesto, faixa) {
  if (gesto === 'matriz-central' || (gesto === 'paisagem' && faixa === 'grande')) return null;
  return ORCAMENTOS[gesto] ?? null;
}

const arred = (ms) => Math.round(ms * 10) / 10;

/** Percentil `p` (0 a 1) de uma lista já ordenada, pelo posto mais próximo. */
function percentil(ordenada, p) {
  return ordenada[Math.min(ordenada.length - 1, Math.max(0, Math.ceil(p * ordenada.length) - 1))];
}

/** A mediana de uma lista de números (ou null, se vazia). */
export function mediana(valores) {
  if (!valores.length) return null;
  const v = [...valores].sort((a, b) => a - b);
  const meio = v.length >> 1;
  return v.length % 2 ? v[meio] : (v[meio - 1] + v[meio]) / 2;
}

/**
 * Resumo de amostras em ms: mediana e p95 arredondados, `n` e as amostras (arredondadas).
 * @returns {{ mediana: number, p95: number, n: number, amostras: number[] }}
 */
export function resumir(amostras) {
  const dados = amostras.map(arred);
  const ordenada = [...dados].sort((a, b) => a - b);
  return { mediana: arred(mediana(ordenada)), p95: percentil(ordenada, 0.95), n: dados.length, amostras: dados };
}

/** Uma rodada com o relógio; devolve o tempo e a limpeza que a rodada devolveu (se devolveu). */
async function cronometrar(rodar, i, limiteMs) {
  let timer;
  const estouro = new Promise((_, falha) => {
    timer = setTimeout(() => falha(new Error(`passou de ${limiteMs} ms`)), limiteMs);
  });
  const t0 = performance.now();
  const rodada = Promise.resolve().then(() => rodar(i));
  const comoLimpeza = (v) => (typeof v === 'function' ? v : null);
  let limpar;
  try {
    limpar = comoLimpeza(await Promise.race([rodada, estouro]));
  } catch (e) {
    // estourou com a rodada ainda em curso: quando ela terminar, fecha o que abriu
    rodada.then((v) => comoLimpeza(v)?.(), () => {});
    throw e;
  } finally {
    clearTimeout(timer);
  }
  const ms = performance.now() - t0;
  // o servidor roda neste processo: um trabalho síncrono longo atrasa o timer, então o tempo também é conferido (quem
  // interrompe a rodada presa é o processo de fora, ver bench/isolado.mjs)
  if (ms > limiteMs) {
    if (limpar) await limpar();
    throw new Error(`passou de ${limiteMs} ms (${Math.round(ms)} ms)`);
  }
  return { ms, limpar };
}

/**
 * Roda `rodar(i)` `aquecimento` vezes sem medir e `repeticoes` vezes medindo. `i` cresce de 0 em todas as rodadas
 * (aquecimento incluído), para cada uma poder usar uma chave nova. Se `rodar` devolve uma função, ela é chamada depois
 * de parar o relógio (fechar o que a rodada abriu). Exceção ou estouro de `limiteMs` numa rodada viram `{ erro }`.
 * `vigia` (opcional) é avisado do início (com o limite) e do fim (com o erro, se houve) de cada rodada, fora do relógio.
 * @returns {Promise<{ mediana: number, p95: number, n: number, amostras: number[] } | { erro: string }>}
 */
export async function medir(rodar, { repeticoes = 5, aquecimento = 1, limiteMs = 600000, vigia } = {}) {
  const amostras = [];
  try {
    for (let i = 0; i < aquecimento + repeticoes; i++) {
      await vigia?.inicio(limiteMs);
      let rodada;
      try {
        rodada = await cronometrar(rodar, i, limiteMs);
      } catch (e) {
        await vigia?.fim(e?.message ?? String(e));
        throw e;
      }
      await vigia?.fim();
      const { ms, limpar } = rodada;
      if (limpar) await limpar();
      if (i >= aquecimento) amostras.push(arred(ms));
    }
  } catch (e) {
    return { erro: e?.message ?? String(e) };
  }
  return resumir(amostras);
}
