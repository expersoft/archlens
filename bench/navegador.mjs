// Gestos da GUI ponta a ponta (P05, nível 2): Chromium real contra o front construído, servidor da `raiz` em processo.
// `buscar` e `editar-aplicar` ficam só no nível 1 (só servidor). O frio é um servidor e uma página novos por repetição.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { orcamentoDe, picoMemoriaMb, resumir } from './medir.mjs';
import { conheceMode, iniciarServidor, SEM_MODE } from './servidor.mjs';

/** Os gestos do nível 2, na ordem em que são medidos. `abrir` vai até a primeira coisa útil; `abrir-completo`, até a visão completa. */
export const GESTOS_NAVEGADOR = ['abrir', 'abrir-completo', 'visao-comum', 'visao-central', 'unidade', 'interseccao'];
// A paisagem não é um gesto à parte: a visão inicial da GUI numa base real é a paisagem inteira, então `abrir-completo` na
// base completa já a mede fria; clicar nela depois cairia no cache do servidor.

// Limite de cada espera; o `--limite` do executor não muda este. Para o `vigia` (ver `medir`), cada trecho conta como uma espera: abrir até
// o primeiro diagrama, a aba Visões, e o clique até a visão aparecer.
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

/**
 * O que a tela mostra: 'diagrama', 'mapa' ou 'lista' (null: nada ainda). `calculando`: a visão completa ainda vem; `parado`: não
 * vem mais. Quem diz se é mapa é o próprio documento do quadro, porque a barra do resumo muda antes dele. O front antigo só
 * mostra diagramas.
 */
async function naTela(pagina) {
  const { nota, lista } = await pagina.evaluate(() => ({
    nota: document.querySelector('.summary-bar .summary-note')?.textContent ?? null,
    lista: !!document.querySelector('.system-list li'),
  }));
  const resumo = nota !== null && !nota.startsWith('Visão completa desenhada');
  const calculando = resumo && nota.includes('está sendo desenhada');
  const estado = { calculando, parado: resumo && !calculando };
  if (lista) return { veio: 'lista', ...estado };
  const q = await quadro(pagina);
  const veio = q ? await q.evaluate(() => {
    const dados = document.getElementById('archlens-data');
    if (!dados || !document.querySelector('[data-node]')) return null;
    return JSON.parse(dados.textContent).views[0].summary ? 'mapa' : 'diagrama';
  }) : null;
  return { veio, ...estado };
}

/** Quanto tempo a tela precisa ficar num resumo parado para valer como resposta: entre uma visão e outra ele aparece por instantes. */
const PARADO_MS = 300;

/** Espera `pronta()`; se a tela para num resumo (e `naVisao()` diz que é o da visão pedida), falha dizendo qual. */
async function esperarVisao(pagina, gesto, descricao, limiteMs, pronta, naVisao = async () => true) {
  let desde = null;
  let parou = null;
  await esperar(async () => {
    if (await pronta()) return true;
    const { veio, parado } = await naTela(pagina);
    if (!veio || !parado || !(await naVisao())) desde = null;
    else {
      desde ??= performance.now();
      if (performance.now() - desde > PARADO_MS) parou = veio;
    }
    return parou;
  }, descricao, limiteMs);
  if (parou) throw new Error(`${gesto}: a visão completa não saiu: veio ${parou}`);
}

const quadro = async (pagina) => (await pagina.locator(IFRAME).elementHandle())?.contentFrame();

const botao = (pagina, titulo) => pagina.locator('.explorer .views .vt > span:first-child').getByText(titulo, { exact: true });
/** O botão da visão aberta na aba Visões, se é a de `titulo`. */
const aberta = (pagina, titulo) => pagina.locator('.explorer .views button[aria-current="page"] .vt > span:first-child').getByText(titulo, { exact: true }).count();

/** Espera o diagrama completo da visão `titulo` trazer o nó `id`. */
const esperarNo = (pagina, id, titulo, gesto, limiteMs) => esperarVisao(pagina, gesto, `o nó ${id}`, limiteMs, async () => {
  const q = await quadro(pagina);
  return q ? q.evaluate((n) => !!document.querySelector(`[data-node="${CSS.escape(n)}"]`), id) : false;
}, () => aberta(pagina, titulo));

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
async function medirGesto(gesto, { browser, staticDir, caminhoBase, raiz, alvos, repeticoes, spec, sonda, limiteMs, vigia }) {
  const alvo = gesto.startsWith('abrir') ? null : await noDaVisao(gesto, spec, alvos, caminhoBase, raiz);
  const titulo = spec?.title ?? spec?.key;
  const amostras = [];
  const apareceu = new Set();
  const abrir = gesto === 'abrir' || gesto === 'abrir-completo';
  for (let i = 0; i < repeticoes; i++) {
    let srv;
    let pagina;
    try {
      srv = await iniciarServidor(caminhoBase, raiz, { staticDir });
      if (gesto === 'abrir-completo' && i === 0 && !(await conheceMode(srv.url, sonda))) return { naoMedido: SEM_MODE };
      pagina = await browser.newPage({ viewport: { width: 1600, height: 900 } });
      pagina.setDefaultTimeout(limiteMs);
      await vigia?.inicio(limiteMs);
      const t0 = performance.now();
      await pagina.goto(srv.url, { waitUntil: 'commit' });
      let veio = null;
      // a GUI abre na página inicial, e o panorama fica a um clique; nas raízes antigas ela abria nele
      const panorama = pagina.getByRole('button', { name: 'Panorama da empresa', exact: true });
      await panorama.or(pagina.locator(`${IFRAME}, .system-list li`)).first().waitFor();
      if (await panorama.count()) await panorama.click();
      await esperar(async () => { ({ veio } = await naTela(pagina)); return veio; }, 'o diagrama, o mapa ou a lista', limiteMs);
      if (gesto === 'abrir-completo') {
        await esperarVisao(pagina, gesto, 'a visão completa', limiteMs, async () => (await naTela(pagina)).veio === 'diagrama');
        veio = 'diagrama';
      }
      if (abrir) {
        amostras.push(performance.now() - t0);
        apareceu.add(veio);
        await vigia?.fim();
        continue;
      }
      await vigia?.inicio(limiteMs);
      // a visão inicial termina antes do clique: o cálculo dela não disputa a máquina com o da visão medida
      await esperar(async () => !(await naTela(pagina)).calculando, 'a visão inicial', limiteMs);
      // a visão inicial já está na tela (renderizada sem tempo, no cache do servidor) e a aba Visões abre fora do tempo;
      // se a medida é a inicial, o clique mediria o cache: é erro da base, não se mede
      // nas raízes antigas a lista de visões ficava no Explorador
      const visoes = pagina.getByRole('button', { name: 'Visões', exact: true });
      await ((await visoes.count()) ? visoes : pagina.getByRole('button', { name: 'Explorador' })).click();
      if (await aberta(pagina, titulo)) {
        throw new Error(`${gesto}: a visão medida é a inicial da GUI (já renderizada no servidor); a base precisa abrir noutra visão salva`);
      }
      await vigia?.inicio(limiteMs);
      const inicio = performance.now();
      await botao(pagina, titulo).click();
      await esperarNo(pagina, alvo, titulo, gesto, limiteMs);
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
  return { frio: resumir(amostras), ...(abrir ? { apareceu: [...apareceu] } : {}) };
}

/**
 * Mede os gestos da GUI no Chromium contra o front construído de `raiz` (`apps/gui/dist`). Sem `playwright-core`,
 * sem Chromium ou sem o build, devolve `{ pulado }` sem lançar. `gestos` restringe a medição (o teste usa uma base leve);
 * vazio, só confere se o nível 2 rodaria (devolve `{ pulado }` ou `[]`, sem ler a base). `faixa` escolhe o orçamento;
 * `limiteMs` é o limite de cada espera (só os testes mudam) e `vigia` é avisado de cada uma.
 * @param {{ caminhoBase: string, raiz: string, faixa?: string, alvos: object, repeticoes?: number, gestos?: string[], limiteMs?: number, vigia?: object }} opcoes
 * `abrir` e `abrir-completo` dizem o que `apareceu`; contra uma raiz que não conhece `mode`, `abrir-completo` vem `naoMedido`.
 * @returns {Promise<{ pulado: string } | Array<{ gesto: string, frio?: object, orcamento: number|null, apareceu?: string[], naoMedido?: string, memoriaMb: number }>>}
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
      const { key: _, ...sonda } = salvas.get('contexto-comum') ?? {};
      const contexto = { sonda, browser, staticDir, caminhoBase, raiz, alvos, repeticoes, spec: salvas.get(chaveDe[gesto]), limiteMs, vigia };
      let medida;
      try {
        if (!gesto.startsWith('abrir') && !contexto.spec) throw new Error(`a base não tem a visão salva "${chaveDe[gesto]}"`);
        medida = await medirGesto(gesto, contexto);
      } catch (e) {
        medida = { frio: { erro: e?.message ?? String(e) } };
      }
      resultados.push({ gesto, ...medida, orcamento: orcamentoDe(gesto, faixa, 2), memoriaMb: picoMemoriaMb() });
    }
    return resultados;
  } finally {
    await browser.close();
  }
}
