// Gestos da GUI ponta a ponta (P05, nível 2): Chromium real contra o front construído, servidor da `raiz` em processo.
// `buscar` e `editar-aplicar` ficam só no nível 1 (só servidor). O frio é um servidor e uma página novos por repetição.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { orcamentoDe, picoMemoriaMb, resumir } from './medir.mjs';
import { conheceMode, iniciarServidor, SEM_MODE } from './servidor.mjs';

/**
 * Os gestos do nível 2, na ordem em que são medidos. `abrir` vai até a página inicial utilizável; `panorama` vai do clique
 * nela até o diagrama, o mapa ou a lista, e `panorama-completo`, até o diagrama completo. `arvore-abrir` abre a pasta
 * "Sistemas" e `arvore-filtrar` vai da última tecla do filtro até a lista.
 */
export const GESTOS_NAVEGADOR = ['abrir', 'panorama', 'panorama-completo', 'visao-comum', 'visao-central', 'unidade', 'interseccao', 'arvore-abrir', 'arvore-filtrar'];
// A paisagem não é um gesto à parte: o panorama da empresa numa base real é a paisagem inteira, então `panorama-completo` na
// base completa já a mede fria; clicar nela depois cairia no cache do servidor.

const DO_PANORAMA = new Set(['panorama', 'panorama-completo']);
const DA_ARVORE = new Set(['arvore-abrir', 'arvore-filtrar']);
export const SEM_INICIO = 'esta raiz não tem a página inicial';
export const SEM_ARVORE = 'esta raiz não tem a árvore da arquitetura';

// Limite de cada espera; o `--limite` do executor não muda este. Para o `vigia` (ver `medir`), cada trecho conta como uma espera: abrir até
// a primeira tela, o que prepara o gesto, e o gesto medido.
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

/** Do clique na visão `titulo` da lista até o diagrama dela trazer o nó `alvo`. */
async function prepararVisao(pagina, { gesto, titulo, alvo, limiteMs, vigia, panorama, temInicio }) {
  // o panorama abre antes, fora do tempo, como a visão inicial das raízes antigas: o cálculo dele não disputa a máquina
  // com o da visão medida, e o servidor já leu a base
  if (temInicio) await panorama.click();
  await esperar(async () => (await naTela(pagina)).veio, 'o diagrama, o mapa ou a lista', limiteMs);
  await vigia?.inicio(limiteMs);
  await esperar(async () => !(await naTela(pagina)).calculando, 'a visão inicial', limiteMs);
  // nas raízes antigas a lista de visões ficava no Explorador
  const visoes = pagina.getByRole('button', { name: 'Visões', exact: true });
  await ((await visoes.count()) ? visoes : pagina.getByRole('button', { name: 'Explorador' })).click();
  // se a medida é a visão que já está na tela (no cache do servidor), o clique mediria o cache: é erro da base, não se mede
  if (await aberta(pagina, titulo)) {
    throw new Error(`${gesto}: a visão medida é a inicial da GUI (já renderizada no servidor); a base precisa abrir noutra visão salva`);
  }
  return {
    agir: () => botao(pagina, titulo).click(),
    pronto: () => esperarNo(pagina, alvo, titulo, gesto, limiteMs),
  };
}

/** A árvore à vista, com a pasta "Sistemas" ou o filtro prontos para o gesto medido. */
async function prepararArvore(pagina, { gesto, filtro, limiteMs }) {
  if (!(await pagina.locator('.arch-tree').isVisible())) {
    await pagina.getByRole('button', { name: 'Árvore da arquitetura', exact: true }).click();
  }
  const sistemas = pagina.locator('.at-row').filter({ has: pagina.locator('.at-label', { hasText: /^Sistemas$/ }) });
  await sistemas.waitFor();
  if (gesto === 'arvore-abrir') {
    if (await sistemas.getAttribute('aria-expanded') !== 'false') throw new Error(`${gesto}: a pasta "Sistemas" não começa fechada`);
    return {
      agir: () => sistemas.click(),
      // nada no terceiro nível está aberto antes: as linhas dele são as dos sistemas
      pronto: () => esperar(() => pagina.evaluate(() => !!document.querySelector('.at-row[aria-level="3"]')), 'as linhas da pasta "Sistemas"', limiteMs),
    };
  }
  const campo = pagina.getByRole('searchbox', { name: 'Filtrar a árvore' });
  await campo.pressSequentially(filtro.slice(0, -1));
  return {
    agir: () => campo.press(filtro.at(-1)),
    pronto: () => esperar(() => pagina.evaluate((q) => {
      const nomes = [...document.querySelectorAll('.at-row .at-label')].map((e) => e.textContent.toLowerCase());
      return nomes.length > 0 && nomes.every((n) => n.includes(q));
    }, filtro.toLowerCase()), 'a lista filtrada', limiteMs),
  };
}

/** Um gesto, `repeticoes` vezes, cada uma com servidor e página novos; qualquer falha vira exceção (e o que abriu fecha). */
async function medirGesto(gesto, { browser, staticDir, caminhoBase, raiz, alvos, repeticoes, spec, sonda, limiteMs, vigia }) {
  const deVisao = gesto !== 'abrir' && !DO_PANORAMA.has(gesto) && !DA_ARVORE.has(gesto);
  const alvo = deVisao ? await noDaVisao(gesto, spec, alvos, caminhoBase, raiz) : null;
  const titulo = spec?.title ?? spec?.key;
  // o número depois do termo faz a última tecla mudar a lista
  const filtro = `${alvos.termoBusca} 8`;
  const amostras = [];
  const apareceu = new Set();
  for (let i = 0; i < repeticoes; i++) {
    let srv;
    let pagina;
    try {
      srv = await iniciarServidor(caminhoBase, raiz, { staticDir });
      pagina = await browser.newPage({ viewport: { width: 1600, height: 900 } });
      pagina.setDefaultTimeout(limiteMs);
      await vigia?.inicio(limiteMs);
      let veio = null;
      let t0 = performance.now();
      await pagina.goto(srv.url, { waitUntil: 'commit' });
      // a GUI abre na página inicial; as raízes antigas abriam direto na visão inicial
      const h1Inicio = pagina.locator('.home h1');
      await h1Inicio.or(pagina.locator(`${IFRAME}, .system-list li`)).first().waitFor();
      const temInicio = await h1Inicio.count() > 0;
      const panorama = pagina.getByRole('button', { name: 'Panorama da empresa', exact: true });
      let semMedida = null;
      if (DA_ARVORE.has(gesto) && !(await pagina.getByRole('button', { name: 'Árvore da arquitetura', exact: true }).count())) semMedida = SEM_ARVORE;
      else if (DO_PANORAMA.has(gesto) && !temInicio) semMedida = SEM_INICIO;
      else if (gesto === 'panorama-completo' && i === 0 && !(await conheceMode(srv.url, sonda))) semMedida = SEM_MODE;
      if (semMedida) {
        await vigia?.fim();
        return { naoMedido: semMedida };
      }
      if (temInicio) {
        // utilizável: o título, as colunas e o "Panorama da empresa" que aceita o clique
        await pagina.locator('.home-doors').waitFor();
        await panorama.click({ trial: true });
        veio = 'inicio';
      } else if (gesto === 'abrir') {
        await esperar(async () => { ({ veio } = await naTela(pagina)); return veio; }, 'o diagrama, o mapa ou a lista', limiteMs);
      }
      if (gesto !== 'abrir') {
        await vigia?.inicio(limiteMs);
        let passo;
        if (deVisao) passo = await prepararVisao(pagina, { gesto, titulo, alvo, limiteMs, vigia, panorama, temInicio });
        else if (DA_ARVORE.has(gesto)) passo = await prepararArvore(pagina, { gesto, filtro, limiteMs });
        else {
          passo = {
            agir: () => panorama.click(),
            pronto: async () => {
              await esperar(async () => { ({ veio } = await naTela(pagina)); return veio; }, 'o diagrama, o mapa ou a lista', limiteMs);
              if (gesto === 'panorama') return;
              await esperarVisao(pagina, gesto, 'a visão completa', limiteMs, async () => (await naTela(pagina)).veio === 'diagrama');
              veio = 'diagrama';
            },
          };
        }
        await vigia?.inicio(limiteMs);
        t0 = performance.now();
        await passo.agir();
        await passo.pronto();
      }
      amostras.push(performance.now() - t0);
      if (gesto === 'abrir' || DO_PANORAMA.has(gesto)) apareceu.add(veio);
      await vigia?.fim();
    } catch (e) {
      await vigia?.fim(e?.message ?? String(e));
      throw e;
    } finally {
      await pagina?.close().catch(() => {});
      await srv?.close();
    }
  }
  return { frio: resumir(amostras), ...(apareceu.size ? { apareceu: [...apareceu] } : {}) };
}

/**
 * Mede os gestos da GUI no Chromium contra o front construído de `raiz` (`apps/gui/dist`). Sem `playwright-core`,
 * sem Chromium ou sem o build, devolve `{ pulado }` sem lançar. `gestos` restringe a medição (o teste usa uma base leve);
 * vazio, só confere se o nível 2 rodaria (devolve `{ pulado }` ou `[]`, sem ler a base). `faixa` escolhe o orçamento;
 * `limiteMs` é o limite de cada espera (só os testes mudam) e `vigia` é avisado de cada uma.
 * @param {{ caminhoBase: string, raiz: string, faixa?: string, alvos: object, repeticoes?: number, gestos?: string[], limiteMs?: number, vigia?: object }} opcoes
 * `abrir`, `panorama` e `panorama-completo` dizem o que `apareceu` (`inicio`, `diagrama`, `mapa` ou `lista`). Vem `naoMedido`,
 * com o motivo: contra uma raiz sem página inicial, os do panorama; sem árvore, os da árvore; e, contra uma que não
 * conhece `mode`, o `panorama-completo`.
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
        if (chaveDe[gesto] && !contexto.spec) throw new Error(`a base não tem a visão salva "${chaveDe[gesto]}"`);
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
