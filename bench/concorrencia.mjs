// Pedidos concorrentes à GUI (P05): uma visão ampla em curso ("Desenhar tudo", `mode: 'force'`) e, enquanto ela não termina,
// pedidos leves em sequência. O tempo de cada pedido é contado do envio.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ORCAMENTO_SOB_CARGA, orcamentoDe, picoMemoriaMb, resumir } from './medir.mjs';
import { iniciarServidor, oQueVeio } from './servidor.mjs';

const BASE = 'bench';
const JSON_HEADERS = { 'content-type': 'application/json' };
const DEZ_MINUTOS = 600000;
/** Pausa entre as sequências de pedidos: sem ela, o próprio teste seria a carga. */
const PAUSA_MS = 100;
/** Os pedidos, na ordem em que são feitos, com o orçamento de cada um. */
const ORCAMENTOS = { catalogo: ORCAMENTO_SOB_CARGA, buscar: ORCAMENTO_SOB_CARGA, 'visao-comum': ORCAMENTO_SOB_CARGA, unidade: orcamentoDe('unidade') };
const SEM_CARGA = 'a visão ampla terminou antes de haver um pedido destes';

/** Um pedido ao servidor, abortado ao passar de `limiteMs`; status diferente de 200 vira exceção. */
async function pedir(url, caminho, corpo, limiteMs) {
  const signal = AbortSignal.timeout(limiteMs);
  let res;
  let texto;
  try {
    res = await fetch(`${url}/api/bases/${BASE}/${caminho}`, { signal, ...(corpo === undefined ? {} : { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(corpo) }) });
    texto = await res.text();
  } catch (e) {
    if (signal.aborted) throw new Error(`${caminho}: passou de ${limiteMs} ms`);
    throw e;
  }
  if (res.status !== 200) throw new Error(`${caminho}: HTTP ${res.status} ${texto.slice(0, 200)}`);
  const r = JSON.parse(texto);
  // em `force`, os cabeçalhos (e o status 200) saem antes do cálculo: o erro tardio vem no corpo
  if (r.error) throw new Error(`${caminho}: ${r.error}`);
  return r;
}

/**
 * Dispara a visão salva `visaoAmpla` com `mode: 'force'` (título novo, fria) e, sem esperar, a sequência catalogo, buscar,
 * visao-comum e unidade (frias), repetida até a ampla terminar: nenhum pedido é feito depois disso, porque já não haveria carga.
 * Os três primeiros são os pedidos leves do orçamento sob carga; a unidade tem cálculo próprio e fica com o orçamento dela. `limiteMs` limita a espera pela ampla (que vira
 * `{ erro }` ao passar dele), a duração do laço e cada pedido. Para o `vigia` (ver `medir`), a medição toda é uma rodada
 * com o dobro de `limiteMs`: um limite para a ampla e o laço e outro para a última sequência de pedidos, que pode
 * começar logo antes de o primeiro vencer.
 * `ampla.veio` diz se saiu o diagrama ou, passados os 5 min do `force`, o mapa (com o `motivo`).
 * @returns {Promise<{ memoriaMb: number, ampla: { ms: number, veio: string, motivo?: string } | { erro: string }, pedidos: Array<{ gesto: string, ms: number, orcamento: number, passou: boolean, erro?: string }> }>}
 */
export async function medirConcorrencia({ caminhoBase, raiz, alvos, visaoAmpla = 'paisagem', limiteMs = DEZ_MINUTOS, vigia }) {
  const { openStore, resolveBase } = await import(pathToFileURL(join(raiz, 'scripts/lib/store/index.mjs')).href);
  const salvas = new Map(openStore(resolveBase(caminhoBase)).read().raw.views.map(({ key, ...spec }) => [key, spec]));
  const salva = (key) => {
    const spec = salvas.get(key);
    if (!spec) throw new Error(`a base não tem a visão salva "${key}"`);
    return spec;
  };
  const specAmpla = salva(visaoAmpla);
  const unidade = salva(`unidade-${alvos.unidades[0]}`);
  const comum = salva('contexto-comum');
  const srv = await iniciarServidor(caminhoBase, raiz);
  try {
    let terminou = false;
    await vigia?.inicio(2 * limiteMs, 'concorrência: o dobro do limite');
    const t0 = performance.now();
    const pedidoAmplo = pedir(srv.url, 'view', { spec: { ...specAmpla, title: 'bench-ampla' }, mode: 'force' }, limiteMs).then(
      (r) => ({ ms: performance.now() - t0, veio: oQueVeio(r), ...(r.summary?.reason ? { motivo: r.summary.reason } : {}) }),
      (e) => ({ erro: e.message }),
    ).finally(() => { terminou = true; });

    const pedidos = [];
    const registrar = async (gesto, enviar) => {
      if (terminou) return;
      const orcamento = ORCAMENTOS[gesto];
      const t = performance.now();
      let erro;
      try {
        await enviar();
      } catch (e) {
        erro = e.message;
      }
      const ms = performance.now() - t;
      pedidos.push({ gesto, ms, orcamento, passou: !erro && ms <= orcamento, ...(erro ? { erro } : {}) });
    };
    for (let i = 0; i === 0 || (!terminou && performance.now() - t0 < limiteMs); i++) {
      await registrar('catalogo', () => pedir(srv.url, 'catalog', undefined, limiteMs));
      await registrar('buscar', () => pedir(srv.url, `find?q=${encodeURIComponent(alvos.termoBusca)}`, undefined, limiteMs));
      await registrar('visao-comum', () => pedir(srv.url, 'view', { spec: { ...comum, title: `bench-comum-${i}` } }, limiteMs));
      await registrar('unidade', () => pedir(srv.url, 'view', { spec: { ...unidade, title: `bench-unidade-${i}` } }, limiteMs));
      if (!terminou) await new Promise((ok) => setTimeout(ok, PAUSA_MS));
    }
    const ampla = await pedidoAmplo;
    await vigia?.fim();
    return { memoriaMb: picoMemoriaMb(), ampla, pedidos };
  } finally {
    await srv.close();
  }
}

/** O resultado de `medirConcorrencia` com os pedidos resumidos por gesto: numa ampla de 5 min são milhares. O que não foi pedido sob carga sai com `naoMedido`. */
export function resumirConcorrencia({ pedidos, ...resto }) {
  const porGesto = Object.entries(ORCAMENTOS).map(([gesto, orcamento]) => {
    const meus = pedidos.filter((p) => p.gesto === gesto);
    if (!meus.length) return { gesto, orcamento, naoMedido: SEM_CARGA };
    const { mediana, p95, n, amostras } = resumir(meus.map((p) => p.ms));
    const erros = [...new Set(meus.flatMap((p) => p.erro ?? []))];
    return { gesto, orcamento, n, mediana, p95, pior: Math.max(...amostras), fora: meus.filter((p) => !p.passou).length, ...(erros.length ? { erros } : {}) };
  });
  return { ...resto, pedidos: porGesto };
}
