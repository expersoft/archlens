// Pedidos concorrentes à GUI (P05): uma visão ampla em curso e, enquanto ela não termina, pedidos leves em sequência.
// Cada pedido responde dentro do orçamento do seu gesto, contado do envio.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ORCAMENTOS } from './medir.mjs';
import { iniciarServidor } from './servidor.mjs';

const BASE = 'bench';
const JSON_HEADERS = { 'content-type': 'application/json' };
const DEZ_MINUTOS = 600000;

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
  return JSON.parse(texto);
}

/**
 * Dispara a visão salva `visaoAmpla` (título novo, fria) e, sem esperar, a sequência catalogo, buscar e unidade (fria),
 * repetida até a ampla terminar (ao menos uma rodada completa). `limiteMs` limita a espera pela ampla (que vira
 * `{ erro }` ao passar dele), a duração do laço e cada pedido. Para o `vigia` (ver `medir`), a medição toda é uma rodada
 * com o dobro de `limiteMs`: um limite para a ampla e o laço e outro para a última sequência de pedidos, que pode
 * começar logo antes de o primeiro vencer.
 * @returns {Promise<{ ampla: { ms: number } | { erro: string }, pedidos: Array<{ gesto: string, ms: number, orcamento: number, passou: boolean, erro?: string }> }>}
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
  const srv = await iniciarServidor(caminhoBase, raiz);
  try {
    let terminou = false;
    await vigia?.inicio(2 * limiteMs, 'concorrência: o dobro do limite');
    const t0 = performance.now();
    const pedidoAmplo = pedir(srv.url, 'view', { spec: { ...specAmpla, title: 'bench-ampla' } }, limiteMs).then(
      () => ({ ms: performance.now() - t0 }),
      (e) => ({ erro: e.message }),
    ).finally(() => { terminou = true; });

    const pedidos = [];
    const registrar = async (gesto, orcamento, enviar) => {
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
      await registrar('catalogo', ORCAMENTOS.abrir, () => pedir(srv.url, 'catalog', undefined, limiteMs));
      await registrar('buscar', ORCAMENTOS.buscar, () => pedir(srv.url, `find?q=${encodeURIComponent(alvos.termoBusca)}`, undefined, limiteMs));
      await registrar('unidade', ORCAMENTOS.unidade, () => pedir(srv.url, 'view', { spec: { ...unidade, title: `bench-unidade-${i}` } }, limiteMs));
    }
    const ampla = await pedidoAmplo;
    await vigia?.fim();
    return { ampla, pedidos };
  } finally {
    await srv.close();
  }
}
