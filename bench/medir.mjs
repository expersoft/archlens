// Medição com repetições do benchmark (P05): mediana e p95 em ms, com aquecimento e limite por rodada.
import { readFileSync } from 'node:fs';

/**
 * Orçamento de cada gesto, em ms (specs do P05, ciclos 1 e 2): um número para todas as faixas ou um por faixa. Sem
 * orçamento, o gesto recebe `null` no resultado.
 */
const ORCAMENTOS = {
  abrir: 1000,
  buscar: 300,
  'visao-comum': 2000,
  'visao-central': { pequena: 2000, media: 5000, grande: 2000 },
  unidade: 2000,
  'aplicacao-unidade': { pequena: 2000, media: 2000, grande: 15000 },
  'aplicacao-mapa': { grande: 5000 },
  interseccao: 2000,
  paisagem: { pequena: 10000 },
  'paisagem-mapa': { pequena: 2000, media: 2000, grande: 5000 },
  'matriz-central': { pequena: 20000 },
  'matriz-mapa': { pequena: 2000, media: 5000, grande: 10000 },
  'editar-aplicar': { pequena: 60000 },
  'editar-gravar': 2000,
  'cli-apply': { media: 15000 },
};
/** No navegador (nível 2), `abrir` vai até a página inicial utilizável (mesmo 1 s do nível 1), e há os gestos da tela. */
const ORCAMENTOS_NAVEGADOR = {
  ...ORCAMENTOS,
  panorama: { pequena: 2000, media: 2000, grande: 5000 },
  'panorama-completo': { pequena: 10000 },
  'arvore-abrir': { grande: 200 },
  'arvore-filtrar': { grande: 200 },
};
/** Pedido leve enquanto uma visão pesada é calculada (bench/concorrencia.mjs). */
export const ORCAMENTO_SOB_CARGA = 500;

/** Orçamento de um gesto numa faixa e num nível, ou null. */
export function orcamentoDe(gesto, faixa, nivel = 1) {
  const o = (nivel === 2 ? ORCAMENTOS_NAVEGADOR : ORCAMENTOS)[gesto] ?? null;
  return o === null || typeof o === 'number' ? o : o[faixa] ?? null;
}

/**
 * Pico de memória deste processo em MB, com as threads dele (os workers da GUI). No Linux vem do `VmHWM`, porque o `maxRSS`
 * de um filho pode começar no valor de quem o criou.
 */
export function picoMemoriaMb() {
  let kb;
  try {
    kb = Number(/^VmHWM:\s+(\d+)/m.exec(readFileSync('/proc/self/status', 'utf8'))[1]);
  } catch {
    kb = process.resourceUsage().maxRSS;
  }
  return Math.round(kb / 1024);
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
