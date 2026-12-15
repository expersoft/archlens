// Gestos da GUI ponta a ponta (P05, nível 2): Chromium real contra o front construído, servidor da `raiz` em processo.
// `buscar` e `editar-aplicar` ficam só no nível 1 (só servidor). O frio é um servidor e uma página novos por repetição.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { orcamentoDe, resumir } from './medir.mjs';
import { iniciarServidor } from './servidor.mjs';

/** Os gestos do nível 2, na ordem em que são medidos. */
export const GESTOS_NAVEGADOR = ['abrir', 'visao-comum', 'visao-central', 'unidade', 'interseccao'];
// A paisagem não é um gesto à parte: a visão inicial da GUI numa base real é a paisagem inteira, então `abrir` na base
// completa já a mede fria; clicar nela depois cairia no cache do servidor.

// Limite de cada espera; o `--limite` do executor não muda este. A paisagem (visão inicial de `abrir` na base completa)
// a frio leva mais de 1 min na faixa pequena. Para o `vigia` (ver `medir`), cada trecho conta como uma espera: abrir até
// o primeiro diagrama, o Explorador, e o clique até a visão aparecer.
const LIMITE_MS = 300000;
const IFRAME = 'iframe[title="Diagrama"]';
const importar = (raiz, caminho) => import(pathToFileURL(join(raiz, caminho)).href);
const dorme = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** Espera `condicao()` ser verdadeira, sondando a cada 5 ms, até `limiteMs`. */
async function esperar(condicao, descricao, limiteMs) {
  const fim = performance.now() + limiteMs;
  for (;;) {
    if (await condicao().catch(() => false)) return;
    if (performance.now() > fim) throw new Error(`passou de ${limiteMs} ms esperando ${descricao}`);
    await dorme(5);
  }
}

const quadro = async (pagina) => (await pagina.locator(IFRAME).elementHandle())?.contentFrame();

/** Espera o diagrama trazer o nó `id`. */
async function esperarNo(pagina, id, limiteMs) {
  await esperar(async () => {
    const q = await quadro(pagina);
    return q ? q.evaluate((n) => !!document.querySelector(`[data-node="${CSS.escape(n)}"]`), id) : false;
  }, `o nó ${id}`, limiteMs);
}

const botao = (pagina, titulo) => pagina.locator('.explorer .views .vt > span:first-child').getByText(titulo, { exact: true });

/** O elemento que só aparece na visão: o alvo das de contexto e da unidade; na intersecção, o primeiro nó dela. */
async function noDaVisao(gesto, spec, alvos, caminhoBase, raiz) {
  if (gesto === 'visao-comum' || gesto === 'unidade') return alvos.sistemaComum;
  if (gesto === 'visao-central') return alvos.sistemaCentral;
  const { openStore, resolveBase } = await importar(raiz, 'scripts/lib/store/index.mjs');
  const { normalizeModel } = await importar(raiz, 'scripts/lib/model.mjs');
  const { resolveView } = await importar(raiz, 'scripts/lib/query.mjs');
  const model = normalizeModel(openStore(resolveBase(caminhoBase)).read().raw);
  const [primeiro] = resolveView(model, spec).nodes;
  if (!primeiro) throw new Error(`${gesto}: a visão não tem nós`);
  return primeiro.id;
}

/** Um gesto, `repeticoes` vezes, cada uma com servidor e página novos; qualquer falha vira exceção (e o que abriu fecha). */
async function medirGesto(gesto, { browser, staticDir, caminhoBase, raiz, alvos, repeticoes, spec, limiteMs, vigia }) {
  const alvo = gesto === 'abrir' ? null : await noDaVisao(gesto, spec, alvos, caminhoBase, raiz);
  const titulo = spec?.title ?? spec?.key;
  const amostras = [];
  for (let i = 0; i < repeticoes; i++) {
    let srv;
    let pagina;
    try {
      srv = await iniciarServidor(caminhoBase, raiz, { staticDir });
      pagina = await browser.newPage({ viewport: { width: 1600, height: 900 } });
      pagina.setDefaultTimeout(limiteMs);
      await vigia?.inicio(limiteMs);
      const t0 = performance.now();
      await pagina.goto(srv.url, { waitUntil: 'commit' });
      await pagina.frameLocator(IFRAME).locator('[data-node]').first().waitFor();
      if (gesto === 'abrir') {
        amostras.push(performance.now() - t0);
        await vigia?.fim();
        continue;
      }
      await vigia?.inicio(limiteMs);
      // a visão inicial já está na tela (renderizada sem tempo, no cache do servidor) e o Explorador abre fora do tempo;
      // se a medida é a inicial, o clique mediria o cache: é erro da base, não se mede
      await pagina.getByRole('button', { name: 'Explorador' }).click();
      if (await pagina.locator('.explorer .views button[aria-current="page"] .vt > span:first-child').getByText(titulo, { exact: true }).count()) {
        throw new Error(`${gesto}: a visão medida é a inicial da GUI (já renderizada no servidor); a base precisa abrir noutra visão salva`);
      }
      await vigia?.inicio(limiteMs);
      const inicio = performance.now();
      await botao(pagina, titulo).click();
      await esperarNo(pagina, alvo, limiteMs);
      amostras.push(performance.now() - inicio);
      await vigia?.fim();
    } catch (e) {
      await vigia?.fim(e?.message ?? String(e));
      throw e;
    } finally {
      await pagina?.close().catch(() => {});
      await srv?.close();
    }
  }
  return resumir(amostras);
}

/**
 * Mede os gestos da GUI no Chromium contra o front construído de `raiz` (`apps/gui/dist`). Sem `playwright-core`,
 * sem Chromium ou sem o build, devolve `{ pulado }` sem lançar. `gestos` restringe a medição (o teste usa uma base leve);
 * vazio, só confere se o nível 2 rodaria (devolve `{ pulado }` ou `[]`, sem ler a base). `faixa` escolhe o orçamento;
 * `limiteMs` é o limite de cada espera (só os testes mudam) e `vigia` é avisado de cada uma.
 * @param {{ caminhoBase: string, raiz: string, faixa?: string, alvos: object, repeticoes?: number, gestos?: string[], limiteMs?: number, vigia?: object }} opcoes
 * @returns {Promise<{ pulado: string } | Array<{ gesto: string, frio: object, orcamento: number|null }>>}
 */
export async function gestosNavegador({ caminhoBase, raiz, faixa, alvos, repeticoes = 3, gestos = GESTOS_NAVEGADOR, limiteMs = LIMITE_MS, vigia }) {
  const desconhecido = gestos.find((g) => !GESTOS_NAVEGADOR.includes(g));
  if (desconhecido) throw new Error(`gesto desconhecido: ${desconhecido}`);
  const staticDir = join(raiz, 'apps/gui/dist');
  if (!existsSync(join(staticDir, 'index.html'))) return { pulado: `front não construído em ${staticDir}; rode "npm --prefix apps/gui run build"` };
  let browser;
  try {
    const { chromium } = await import('playwright-core');
    browser = await chromium.launch();
  } catch (e) {
    return { pulado: `Chromium indisponível (${String(e.message).split('\n')[0]}); rode "npx playwright install chromium"` };
  }

  try {
    if (!gestos.length) return [];
    const { openStore, resolveBase } = await importar(raiz, 'scripts/lib/store/index.mjs');
    const salvas = new Map(openStore(resolveBase(caminhoBase)).read().raw.views.map((v) => [v.key, v]));
    const [unidade] = alvos.unidades;
    const chaveDe = { 'visao-comum': 'contexto-comum', 'visao-central': 'contexto-central', unidade: `unidade-${unidade}`, interseccao: 'interseccao' };
    const resultados = [];

    for (const gesto of GESTOS_NAVEGADOR.filter((g) => gestos.includes(g))) {
      const contexto = { browser, staticDir, caminhoBase, raiz, alvos, repeticoes, spec: salvas.get(chaveDe[gesto]), limiteMs, vigia };
      let frio;
      try {
        if (gesto !== 'abrir' && !contexto.spec) throw new Error(`a base não tem a visão salva "${chaveDe[gesto]}"`);
        frio = await medirGesto(gesto, contexto);
      } catch (e) {
        frio = { erro: e?.message ?? String(e) };
      }
      resultados.push({ gesto, frio, orcamento: orcamentoDe(gesto, faixa) });
    }
    return resultados;
  } finally {
    await browser.close();
  }
}
