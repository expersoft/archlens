// Gestos da GUI medidos no servidor em processo (P05, nível 1): sem navegador, pelas rotas HTTP locais.
// `raiz` é o repositório medido: o servidor, o núcleo e o rascunho vêm dele, para o CI medir também o commit-base.
import { once } from 'node:events';
import { request } from 'node:http';
import { join } from 'node:path';
import { mediana, medir, orcamentoDe, picoMemoriaMb, resumir } from './medir.mjs';
import { importarNucleo, importarServidor } from './modulo.mjs';

const BASE = 'bench';
const JSON_HEADERS = { 'content-type': 'application/json' };
const RECORTES = new Set(['unidade', 'aplicacao-unidade', 'interseccao']);

/** Gesto de mapa → o da visão completa: o de mapa mede a primeira resposta (`mode: 'auto'`), seja mapa, lista ou diagrama. */
const COMPLETA_DE = { 'aplicacao-mapa': 'aplicacao-unidade', 'paisagem-mapa': 'paisagem', 'matriz-mapa': 'matriz-central' };
export const GESTOS_MAPA = Object.keys(COMPLETA_DE);

/** Os gestos do nível 1, na ordem em que são medidos (editar-aplicar por último, porque muda a base). */
export const GESTOS = ['abrir', 'buscar', 'visao-comum', 'visao-central', 'unidade', 'aplicacao-mapa', 'aplicacao-unidade', 'interseccao',
  'paisagem-mapa', 'paisagem', 'matriz-mapa', 'matriz-central', 'editar-aplicar'];

export const SEM_MODE = 'a raiz medida não conhece o `mode` da visão';

/**
 * Sobe o servidor da GUI de `raiz` sobre uma base, com um LLM de mentira que nunca é chamado (editar e aplicar não
 * falam com o LLM). `staticDir` serve o front construído (nível 2).
 * @returns {Promise<{ url: string, close: () => Promise<void> }>}
 */
export async function iniciarServidor(caminhoBase, raiz, { staticDir } = {}) {
  const { startServer } = await importarServidor(raiz, 'index');
  const { scripted } = await importarServidor(raiz, 'ask/scripted');
  const config = {
    port: 0, host: '127.0.0.1', bases: [{ id: BASE, path: caminhoBase }], llm: { provider: 'anthropic' },
    plan: { maxRounds: 8, timeoutMs: 20000, maxTokens: 100000 },
  };
  const srv = await startServer({ config, provider: scripted([]), ...(staticDir ? { staticDir } : {}) });
  await srv.ready; // numa raiz antiga não existe: lá o servidor só responde com as bases carregadas
  return { url: srv.url, close: () => srv.close() };
}

/** Resposta JSON de uma rota; status diferente de 200 vira exceção com a mensagem do servidor. */
async function pedir(url, caminho, corpo) {
  const res = await fetch(`${url}/api/bases/${BASE}/${caminho}`, corpo === undefined ? {} : { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(corpo) });
  const texto = await res.text();
  if (res.status !== 200) throw new Error(`${caminho}: HTTP ${res.status} ${texto.slice(0, 300)}`);
  return JSON.parse(texto);
}

/**
 * Se o servidor conhece o `mode` de `POST /view`: um valor que não existe é recusado. O antigo ignora o campo e desenha a
 * `spec`, que por isso deve ser leve.
 */
export async function conheceMode(url, spec) {
  const res = await fetch(`${url}/api/bases/${BASE}/view`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ spec, mode: 'sonda' }) });
  await res.text();
  return res.status === 400;
}

/** O que a resposta de uma visão mostra: 'diagrama', 'mapa' ou 'lista'. */
export function oQueVeio(r) {
  if (!r.summary) return 'diagrama';
  return r.summary.kind === 'list' ? 'lista' : 'mapa';
}

const nosDe = (v) => (typeof v === 'number' ? v : Array.isArray(v?.nodes) ? v.nodes.length : null);

/**
 * Confere uma visão medida: não pode vir sem nós, e um recorte (`unidade`, `aplicacao-unidade`, `interseccao`) tem de
 * ter menos nós que a `referencia` (a mesma visão sem recorte: resposta da rota ou número de nós).
 * @returns {string | null} a mensagem do problema, ou null
 */
export function conferirVisao(gesto, resposta, referencia) {
  const nos = nosDe(resposta);
  if (!nos) return `${gesto}: visão sem nós`;
  if (!RECORTES.has(gesto)) return null;
  const ref = nosDe(referencia);
  if (ref === null) return `${gesto}: sem referência para conferir o recorte`;
  if (nos >= ref) return `${gesto}: o recorte tem ${nos} nós e a visão sem recorte ${ref}; recorte ignorado`;
  return null;
}

/** Número de nós de cada visão, resolvida pelo núcleo de `raiz` sem layout. */
async function referencias(caminhoBase, raiz, specs) {
  if (!Object.keys(specs).length) return {};
  const { openStore, resolveBase } = await importarNucleo(raiz, 'store/index');
  const { normalizeModel } = await importarNucleo(raiz, 'model');
  const { resolveView } = await importarNucleo(raiz, 'query');
  const model = normalizeModel((await openStore(resolveBase(caminhoBase)).read()).raw);
  return Object.fromEntries(Object.entries(specs).map(([k, spec]) => [k, resolveView(model, spec).nodes.length]));
}

/**
 * POST com a resposta em fluxo, por node:http: o `fetch` do Node desiste depois de 5 min sem dados, e numa base grande o apply
 * passa mais que isso sem mandar nada. Quem limita a rodada é o `limiteMs`.
 */
async function postarFluxo(url, corpo) {
  const req = request(url, { method: 'POST', headers: JSON_HEADERS });
  req.end(JSON.stringify(corpo));
  const [res] = await once(req, 'response');
  return res;
}

/** Eventos NDJSON de uma resposta em fluxo, cada um com o instante em que chegou; `aoChegar` recebe a lista a cada um. */
async function eventos(res, aoChegar = () => {}) {
  const out = [];
  const guardar = (linha) => {
    if (!linha) return; // o sinal de que o servidor continua trabalhando
    out.push({ ...JSON.parse(linha), em: performance.now() });
    aoChegar(out);
  };
  const decoder = new TextDecoder();
  let buf = '';
  for await (const pedaco of res) {
    buf += decoder.decode(pedaco, { stream: true });
    let i = buf.indexOf('\n');
    while (i >= 0) {
      const linha = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (linha) guardar(linha);
      i = buf.indexOf('\n');
    }
  }
  if (buf.trim()) guardar(buf);
  return out;
}

/** Tempo das `etapas` do apply: `check` do envio ao fim da conferência; as outras do início ao fim. */
function tempoDasEtapas(evs, enviado, etapas) {
  const quando = (step, state) => evs.find((e) => e.type === 'step' && e.step === step && e.state === state)?.em;
  const etapa = (step) => {
    const fim = quando(step, 'done');
    const inicio = quando(step, 'start') ?? (step === 'check' ? enviado : undefined);
    if (fim === undefined || inicio === undefined) throw new Error(`apply sem a etapa ${step}`);
    return fim - inicio;
  };
  return Object.fromEntries(etapas.map((e) => [e, etapa(e)]));
}

/**
 * Mede os gestos da GUI no servidor em processo, na ordem de `GESTOS`. `gestos` restringe a medição a alguns deles
 * (o teste rápido usa isso; o benchmark mede todos).
 * @param {{ caminhoBase: string, raiz: string, faixa: string, alvos: object, repeticoes?: number, aquecimento?: number, limiteMs?: number, gestos?: string[], vigia?: object }} opcoes `vigia`: ver `medir`
 * Cada resultado traz o pico de memória do processo até ali (`memoriaMb`), que inclui o servidor e os workers dele. Um
 * gesto de mapa diz o que `apareceu` e, numa raiz que não conhece `mode`, vem com `naoMedido` no lugar de `frio`.
 * editar-aplicar devolve também `editar-gravar`, o tempo até a base estar gravada.
 * @returns {Promise<Array<{ gesto: string, frio?: object, quente?: object, orcamento: number|null, passos?: object, apareceu?: string[], naoMedido?: string, memoriaMb: number }>>}
 */
export async function gestosServidor({ caminhoBase, raiz, faixa, alvos, repeticoes = 5, aquecimento = 1, limiteMs, gestos = GESTOS, vigia }) {
  const desconhecido = gestos.find((g) => !GESTOS.includes(g));
  if (desconhecido) throw new Error(`gesto desconhecido: ${desconhecido}`);
  const mede = new Set(gestos);
  const opcoes = { repeticoes, aquecimento, vigia, ...(limiteMs ? { limiteMs } : {}) };
  const resultados = [];
  const anotar = (r) => resultados.push({ ...r, memoriaMb: picoMemoriaMb() });
  const orcamento = (gesto) => orcamentoDe(gesto, faixa);

  // abrir: servidor (e registro da base) do zero mais o catálogo; fechar fica fora do tempo
  if (mede.has('abrir')) {
    anotar({
      gesto: 'abrir',
      frio: await medir(async () => {
        const srv = await iniciarServidor(caminhoBase, raiz);
        try {
          const cat = await pedir(srv.url, 'catalog');
          if (!cat?.elements) throw new Error('catálogo sem elementos');
        } catch (e) {
          await srv.close();
          throw e;
        }
        return () => srv.close();
      }, opcoes),
      orcamento: orcamento('abrir'),
    });
  }

  const { openStore, resolveBase } = await importarNucleo(raiz, 'store/index');
  const salvas = new Map((await openStore(resolveBase(caminhoBase)).read()).raw.views.map(({ key, ...spec }) => [key, spec]));
  const salva = (key) => {
    const spec = salvas.get(key);
    if (!spec) throw new Error(`a base não tem a visão salva "${key}"`);
    return spec;
  };
  const [unidade] = alvos.unidades;
  const specDe = {
    'visao-comum': () => salva('contexto-comum'),
    'visao-central': () => salva('contexto-central'),
    unidade: () => salva(`unidade-${unidade}`),
    'aplicacao-unidade': () => salva(`aplicacao-${unidade}`),
    interseccao: () => salva('interseccao'),
    paisagem: () => salva('paisagem'),
    'matriz-central': () => ({ notation: 'archimate', viewpoint: 'impact', anchor: alvos.sistemaCentral }),
  };
  const visoes = GESTOS.filter((g) => (specDe[g] || COMPLETA_DE[g]) && mede.has(g)).map((g) => [g, specDe[COMPLETA_DE[g] ?? g]()]);
  // referência de cada recorte: a mesma visão sem `groups`, resolvida sem layout
  const semRecorte = ({ groups: _, ...spec }) => spec;
  const ref = await referencias(caminhoBase, raiz, Object.fromEntries(visoes.filter(([g]) => RECORTES.has(g)).map(([g, spec]) => [g, semRecorte(spec)])));

  const srv = await iniciarServidor(caminhoBase, raiz);
  try {
    if (mede.has('buscar')) {
      anotar({
        gesto: 'buscar',
        frio: await medir(async () => {
          const achados = await pedir(srv.url, `find?q=${encodeURIComponent(alvos.termoBusca)}`);
          if (!Array.isArray(achados) || achados.length < 2) throw new Error(`a busca por "${alvos.termoBusca}" trouxe ${achados?.length ?? 0} elementos`);
        }, opcoes),
        orcamento: orcamento('buscar'),
      });
    }

    let comMode;
    for (const [gesto, spec] of visoes) {
      if (COMPLETA_DE[gesto]) {
        comMode ??= await conheceMode(srv.url, salva('contexto-comum'));
        anotar(comMode ? await primeiraResposta(srv.url, gesto, spec, opcoes, orcamento(gesto)) : { gesto, naoMedido: SEM_MODE, orcamento: orcamento(gesto) });
        continue;
      }
      const visao = async (s, cached) => {
        const r = await pedir(srv.url, 'view', { spec: s, mode: 'full' });
        if (r.summary) throw new Error(`${gesto}: a visão completa não saiu (${r.summary.reason ?? 'não cabe'}): veio ${oQueVeio(r)}`);
        if (r.cached !== cached) throw new Error(`${gesto}: esperava cached ${cached}, veio ${r.cached}`);
        const problema = conferirVisao(gesto, r, ref[gesto]);
        if (problema) throw new Error(problema);
      };
      const comTitulo = (i) => ({ ...spec, title: `bench-${i}` });
      // frio: um título novo em cada rodada tira a visão do cache; quente: o título da primeira rodada, já em cache
      const frio = await medir((i) => visao(comTitulo(i), false), opcoes);
      const quente = frio.erro ? { erro: 'sem medição fria' } : await medir(() => visao(comTitulo(0), true), opcoes);
      anotar({ gesto, frio, quente, orcamento: orcamento(gesto) });
    }

    if (mede.has('editar-aplicar')) for (const r of await editarAplicar(srv.url, raiz, faixa, alvos, opcoes)) anotar(r);
  } finally {
    await srv.close();
  }
  return resultados;
}

/** Gesto de mapa: a primeira resposta de `auto`, fria. A completa que ficou em cálculo termina antes da rodada seguinte, fora do tempo. */
async function primeiraResposta(url, gesto, spec, opcoes, orcamento) {
  const apareceu = new Set();
  const frio = await medir(async (i) => {
    const pedido = { ...spec, title: `bench-${i}` };
    const r = await pedir(url, 'view', { spec: pedido, mode: 'auto' });
    if (r.cached) throw new Error(`${gesto}: a primeira resposta veio do cache`);
    if (!(r.summary?.kind === 'list' ? r.summary.systems : r.nodes)?.length) throw new Error(`${gesto}: ${oQueVeio(r)} sem nada`);
    apareceu.add(oQueVeio(r));
    // se a completa falha, quem diz é o gesto dela
    if (r.pending) return () => pedir(url, 'view', { spec: pedido, mode: 'full' }).catch(() => {});
  }, opcoes);
  return { gesto, frio, orcamento, apareceu: [...apareceu] };
}

/**
 * editar-aplicar: edita uma propriedade no rascunho e aplica em fluxo até o result; guarda o tempo de cada etapa e quantas
 * visões salvas viraram mapa ou falharam. editar-gravar: da confirmação até a base gravada; é anotado na hora, e enviado a
 * `vigia.parcial`, para não se perder se o resto falha ou o processo é morto.
 */
async function editarAplicar(url, raiz, faixa, alvos, opcoes) {
  const { newDraft } = await importarServidor(raiz, 'plan/draft');
  const passos = [];
  const gravacoes = []; // { i, ms }: uma por rodada que chegou a gravar
  const gravar = (erro) => {
    const medidas = gravacoes.filter((g) => g.i >= opcoes.aquecimento);
    const usadas = medidas.length ? medidas : gravacoes;
    return {
      gesto: 'editar-gravar',
      frio: usadas.length ? resumir(usadas.map((g) => g.ms)) : { erro },
      ...(usadas.length && !medidas.length ? { soAquecimento: true } : {}),
      orcamento: orcamentoDe('editar-gravar', faixa),
    };
  };
  let visoes;
  const frio = await medir(async (i) => {
    const edit = { op: 'properties', id: alvos.noEdicao, properties: { bench: String(i) } };
    const { draft, opsHash } = await pedir(url, 'plan/edit', { draft: newDraft({ id: BASE, version: '' }), edit });
    if (!opsHash) throw new Error('a edição não deu um plano final');
    const enviado = performance.now();
    const res = await postarFluxo(`${url}/api/bases/${BASE}/plan/apply`, { draft, confirm: opsHash, stream: true });
    if (res.statusCode !== 200) throw new Error(`plan/apply: HTTP ${res.statusCode} ${Buffer.concat(await res.toArray()).toString().slice(0, 300)}`);
    const gravou = (e) => e.type === 'step' && e.step === 'write' && e.state === 'done';
    const evs = await eventos(res, (ate) => {
      if (!gravou(ate.at(-1))) return;
      const { check, write } = tempoDasEtapas(ate, enviado, ['check', 'write']);
      gravacoes.push({ i, ms: check + write });
      opcoes.vigia?.parcial?.(gravar());
    });
    const erro = evs.find((e) => e.type === 'error');
    if (erro) throw new Error(`plan/apply: ${erro.error}`);
    const fim = evs.find((e) => e.type === 'result');
    if (!fim) throw new Error('plan/apply terminou sem result');
    visoes = { mapa: fim.build?.summarized?.length ?? 0, falhou: fim.build?.failed?.length ?? 0 };
    // as visões só entram na base que as mantém em dia (e, antes disso, em toda base)
    passos.push(tempoDasEtapas(evs, enviado, ['check', 'write', ...(evs.some((e) => e.step === 'views') ? ['views'] : [])]));
  }, opcoes);
  const medidos = passos.slice(opcoes.aquecimento);
  const medianaDe = (k) => Math.round(mediana(medidos.map((p) => p[k])) * 10) / 10;
  const total = {
    gesto: 'editar-aplicar',
    frio,
    orcamento: orcamentoDe('editar-aplicar', faixa),
    ...(frio.erro ? {} : { passos: Object.fromEntries(Object.keys(medidos[0]).map((k) => [k, medianaDe(k)])), visoes }),
  };
  return [total, gravar(frio.erro)];
}
