// Gestos da GUI medidos no servidor em processo (P05, nível 1): sem navegador, pelas rotas HTTP locais.
// `raiz` é o repositório medido: o servidor, o núcleo e o rascunho vêm dele, para o CI medir também o commit-base.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mediana, medir, ORCAMENTOS } from './medir.mjs';

const BASE = 'bench';
const JSON_HEADERS = { 'content-type': 'application/json' };
const RECORTES = new Set(['unidade', 'aplicacao-unidade', 'interseccao']);

/** Os gestos do nível 1, na ordem em que são medidos (editar-aplicar por último, porque muda a base). */
export const GESTOS = ['abrir', 'buscar', 'visao-comum', 'visao-central', 'unidade', 'aplicacao-unidade', 'interseccao', 'paisagem', 'matriz-central', 'editar-aplicar'];

const importar = (raiz, caminho) => import(pathToFileURL(join(raiz, caminho)).href);

/**
 * Sobe o servidor da GUI de `raiz` sobre uma base, com um LLM de mentira que nunca é chamado (editar e aplicar não
 * falam com o LLM). `staticDir` serve o front construído (nível 2).
 * @returns {Promise<{ url: string, close: () => Promise<void> }>}
 */
export async function iniciarServidor(caminhoBase, raiz, { staticDir } = {}) {
  const { startServer } = await importar(raiz, 'apps/gui/server/index.mjs');
  const { scripted } = await importar(raiz, 'apps/gui/server/ask/scripted.mjs');
  const config = {
    port: 0, host: '127.0.0.1', bases: [{ id: BASE, path: caminhoBase }], llm: { provider: 'anthropic' },
    plan: { maxRounds: 8, timeoutMs: 20000, maxTokens: 100000 },
  };
  const srv = await startServer({ config, provider: scripted([]), ...(staticDir ? { staticDir } : {}) });
  return { url: srv.url, close: () => srv.close() };
}

/** Resposta JSON de uma rota; status diferente de 200 vira exceção com a mensagem do servidor. */
async function pedir(url, caminho, corpo) {
  const res = await fetch(`${url}/api/bases/${BASE}/${caminho}`, corpo === undefined ? {} : { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(corpo) });
  const texto = await res.text();
  if (res.status !== 200) throw new Error(`${caminho}: HTTP ${res.status} ${texto.slice(0, 300)}`);
  return JSON.parse(texto);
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
  const { openStore, resolveBase } = await importar(raiz, 'scripts/lib/store/index.mjs');
  const { normalizeModel } = await importar(raiz, 'scripts/lib/model.mjs');
  const { resolveView } = await importar(raiz, 'scripts/lib/query.mjs');
  const model = normalizeModel(openStore(resolveBase(caminhoBase)).read().raw);
  return Object.fromEntries(Object.entries(specs).map(([k, spec]) => [k, resolveView(model, spec).nodes.length]));
}

/** Eventos NDJSON de uma resposta em fluxo, cada um com o instante em que chegou. */
async function eventos(res) {
  const out = [];
  const decoder = new TextDecoder();
  let buf = '';
  for await (const pedaco of res.body) {
    buf += decoder.decode(pedaco, { stream: true });
    let i = buf.indexOf('\n');
    while (i >= 0) {
      const linha = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (linha) out.push({ ...JSON.parse(linha), em: performance.now() });
      i = buf.indexOf('\n');
    }
  }
  if (buf.trim()) out.push({ ...JSON.parse(buf), em: performance.now() });
  return out;
}

/** Tempo de cada etapa do apply: `check` do envio ao fim da conferência; `write` e `views` do início ao fim. */
function tempoDasEtapas(evs, enviado) {
  const quando = (step, state) => evs.find((e) => e.type === 'step' && e.step === step && e.state === state)?.em;
  const etapa = (step) => {
    const fim = quando(step, 'done');
    const inicio = quando(step, 'start') ?? (step === 'check' ? enviado : undefined);
    if (fim === undefined || inicio === undefined) throw new Error(`apply sem a etapa ${step}`);
    return fim - inicio;
  };
  return { check: etapa('check'), write: etapa('write'), views: etapa('views') };
}

/**
 * Mede os gestos da GUI no servidor em processo, na ordem de `GESTOS`. `gestos` restringe a medição a alguns deles
 * (o teste rápido usa isso; o benchmark mede todos).
 * @param {{ caminhoBase: string, raiz: string, faixa: string, alvos: object, repeticoes?: number, aquecimento?: number, limiteMs?: number, gestos?: string[] }} opcoes
 * @returns {Promise<Array<{ gesto: string, frio: object, quente?: object, orcamento: number|null, passos?: object }>>}
 */
export async function gestosServidor({ caminhoBase, raiz, faixa, alvos, repeticoes = 5, aquecimento = 1, limiteMs, gestos = GESTOS }) {
  const desconhecido = gestos.find((g) => !GESTOS.includes(g));
  if (desconhecido) throw new Error(`gesto desconhecido: ${desconhecido}`);
  const mede = new Set(gestos);
  const opcoes = { repeticoes, aquecimento, ...(limiteMs ? { limiteMs } : {}) };
  const resultados = [];
  const orcamento = (gesto) => ORCAMENTOS[gesto] ?? null;

  // abrir: servidor (e registro da base) do zero mais o catálogo; fechar fica fora do tempo
  if (mede.has('abrir')) {
    resultados.push({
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

  const { openStore, resolveBase } = await importar(raiz, 'scripts/lib/store/index.mjs');
  const salvas = new Map(openStore(resolveBase(caminhoBase)).read().raw.views.map(({ key, ...spec }) => [key, spec]));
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
  const visoes = GESTOS.filter((g) => specDe[g] && mede.has(g)).map((g) => [g, specDe[g]()]);
  // referência de cada recorte: a mesma visão sem `groups`, resolvida sem layout
  const semRecorte = ({ groups: _, ...spec }) => spec;
  const ref = await referencias(caminhoBase, raiz, Object.fromEntries(visoes.filter(([g]) => RECORTES.has(g)).map(([g, spec]) => [g, semRecorte(spec)])));

  const srv = await iniciarServidor(caminhoBase, raiz);
  try {
    if (mede.has('buscar')) {
      resultados.push({
        gesto: 'buscar',
        frio: await medir(async () => {
          const achados = await pedir(srv.url, `find?q=${encodeURIComponent(alvos.termoBusca)}`);
          if (!Array.isArray(achados) || achados.length < 2) throw new Error(`a busca por "${alvos.termoBusca}" trouxe ${achados?.length ?? 0} elementos`);
        }, opcoes),
        orcamento: orcamento('buscar'),
      });
    }

    for (const [gesto, spec] of visoes) {
      const visao = async (s, cached) => {
        const r = await pedir(srv.url, 'view', { spec: s });
        if (r.cached !== cached) throw new Error(`${gesto}: esperava cached ${cached}, veio ${r.cached}`);
        const problema = conferirVisao(gesto, r, ref[gesto]);
        if (problema) throw new Error(problema);
      };
      const comTitulo = (i) => ({ ...spec, title: `bench-${i}` });
      // frio: um título novo em cada rodada tira a visão do cache; quente: o título da primeira rodada, já em cache
      const frio = await medir((i) => visao(comTitulo(i), false), opcoes);
      const quente = frio.erro ? { erro: 'sem medição fria' } : await medir(() => visao(comTitulo(0), true), opcoes);
      const semOrcamento = gesto === 'matriz-central' || (gesto === 'paisagem' && faixa === 'grande');
      resultados.push({ gesto, frio, quente, orcamento: semOrcamento ? null : orcamento(gesto) });
    }

    if (mede.has('editar-aplicar')) resultados.push(await editarAplicar(srv.url, raiz, alvos, opcoes));
  } finally {
    await srv.close();
  }
  return resultados;
}

/** editar-aplicar: edita uma propriedade no rascunho e aplica em fluxo até o result; guarda o tempo de cada etapa. */
async function editarAplicar(url, raiz, alvos, opcoes) {
  const { newDraft } = await importar(raiz, 'apps/gui/server/plan/draft.mjs');
  const passos = [];
  const frio = await medir(async (i) => {
    const edit = { op: 'properties', id: alvos.noEdicao, properties: { bench: String(i) } };
    const { draft, opsHash } = await pedir(url, 'plan/edit', { draft: newDraft({ id: BASE, version: '' }), edit });
    if (!opsHash) throw new Error('a edição não deu um plano final');
    const enviado = performance.now();
    const res = await fetch(`${url}/api/bases/${BASE}/plan/apply`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ draft, confirm: opsHash, stream: true }) });
    if (res.status !== 200) throw new Error(`plan/apply: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
    const evs = await eventos(res);
    const erro = evs.find((e) => e.type === 'error');
    if (erro) throw new Error(`plan/apply: ${erro.error}`);
    if (!evs.some((e) => e.type === 'result')) throw new Error('plan/apply terminou sem result');
    passos.push(tempoDasEtapas(evs, enviado));
  }, opcoes);
  const medidos = passos.slice(opcoes.aquecimento);
  const medianaDe = (k) => Math.round(mediana(medidos.map((p) => p[k])) * 10) / 10;
  return {
    gesto: 'editar-aplicar',
    frio,
    orcamento: ORCAMENTOS['editar-aplicar'],
    ...(frio.erro ? {} : { passos: { check: medianaDe('check'), write: medianaDe('write'), views: medianaDe('views') } }),
  };
}
