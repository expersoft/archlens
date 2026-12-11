// Gerador determinístico da base sintética do benchmark (P05). Só devolve o modelo; quem grava é o benchmark.
// A forma segue o uso real: unidades de negócio (agrupamentos), sistemas com containers e componentes,
// camadas ao redor, uma unidade de plataforma com três sistemas centrais que servem metade dos sistemas.

export const FAIXAS = {
  pequena: { sistemas: 50, unidades: 3 },
  media: { sistemas: 200, unidades: 5 },
  grande: { sistemas: 1000, unidades: 10 },
};
/**
 * Visão que nenhum gesto mede, para ser a primeira salva da base leve do nível 2: a GUI abre na primeira landscape
 * salva, e a visão medida não pode ser a inicial (já renderizada, sem tempo, no servidor: o clique cairia no cache).
 * `bu-3` existe em todas as faixas e não está em `alvos.unidades`.
 */
export const VISAO_ABERTURA = { key: 'abertura', title: 'Abertura', notation: 'c4', level: 'landscape', groups: { only: ['bu-3'] } };
export const SEMENTE = 20261210;

const CENTRAIS = [
  { id: 'erp', nome: 'ERP' },
  { id: 'identidade', nome: 'Identidade' },
  { id: 'barramento', nome: 'Barramento' },
];
const DOMINIOS = ['Faturamento', 'Estoque', 'Pedidos', 'Cobrança', 'Logística', 'Cadastro', 'Relatórios', 'Contratos'];
const CRUZAMENTO = 0.15; // fração das relações sistema→sistema comuns que cruzam unidades
const COMUNS_POR_SISTEMA = 2; // relações sistema→sistema comuns por sistema

/** mulberry32: gerador pseudoaleatório com semente. */
function criarRng(semente) {
  let a = semente >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Um sistema com 3 containers, 2 componentes e as camadas em volta; devolve elementos e relações internas. */
function criarSistema(id, nome, grupo) {
  const c4 = (kind) => ({ kind });
  const elemento = (sufixo, type, nomeFilho, extra = {}) => ({ id: `${id}.${sufixo}`, type, name: `${nome} ${nomeFilho}`, ...extra });
  const filho = (sufixo, type, nomeFilho, kind, pai = id) => elemento(sufixo, type, nomeFilho, { parent: pai, c4: c4(kind) });
  const solto = (sufixo, type, nomeFilho, extra) => elemento(sufixo, type, nomeFilho, { group: grupo, ...extra });
  const elementos = [
    { id, type: 'application-component', name: nome, group: grupo, c4: c4('softwareSystem') },
    filho('c0', 'application-component', 'API', 'container'),
    filho('c1', 'application-component', 'Web', 'container'),
    filho('c2', 'application-component', 'Worker', 'container'),
    filho('k0', 'application-component', 'Regras', 'component', `${id}.c0`),
    filho('k1', 'application-component', 'Integração', 'component', `${id}.c2`),
    solto('as', 'application-service', 'Serviço de aplicação'),
    solto('bs', 'business-service', 'Serviço de negócio'),
    solto('proc', 'business-process', 'Processo'),
    solto('bo', 'business-object', 'Objeto de negócio'),
    solto('do', 'data-object', 'Objeto de dados'),
    solto('ator', 'business-actor', 'Operador', { c4: c4('person') }),
    solto('no', 'node', 'Servidor'),
    solto('ss', 'system-software', 'Banco de dados'),
  ];
  const i = (s) => `${id}.${s}`;
  const triplas = [
    [i('c0'), 'realization', i('as')], [i('k0'), 'realization', i('as')],
    [i('as'), 'serving', i('proc')], [i('proc'), 'realization', i('bs')], [i('proc'), 'access', i('bo')],
    [i('ator'), 'assignment', i('proc')], [i('k0'), 'access', i('do')], [i('do'), 'realization', i('bo')],
    [i('ss'), 'serving', i('c0')], [i('no'), 'serving', id],
    [i('c0'), 'serving', i('c1')], [i('c1'), 'serving', i('k0')], [i('k1'), 'serving', i('c2')],
    [id, 'serving', i('ator')],
  ];
  return { elementos, triplas };
}

const unir = (...ids) => ids.join('>');

/** @returns {{ elementos: object[], relacoes: object[], visoes: object[], alvos: object, delta: object }} */
export function gerarModelo(faixa, semente = SEMENTE) {
  const perfil = FAIXAS[faixa];
  if (!perfil) throw new Error(`faixa desconhecida: ${faixa}`);
  const rng = criarRng(semente);
  const grupos = Array.from({ length: perfil.unidades }, (_, n) => `bu-${n + 1}`);
  const elementos = [
    ...grupos.map((id, n) => ({ id, type: 'grouping', name: `Unidade de negócio ${n + 1}`, description: `Unidade de negócio ${n + 1} da empresa sintética.` })),
    { id: 'plataforma', type: 'grouping', name: 'Plataforma', description: 'Sistemas centrais compartilhados por todas as unidades.' },
  ];
  const triplas = [];
  const sistemas = []; // { id, grupo }
  const adicionar = (id, nome, grupo) => {
    const s = criarSistema(id, nome, grupo);
    elementos.push(...s.elementos);
    triplas.push(...s.triplas);
  };
  for (const c of CENTRAIS) adicionar(c.id, c.nome, 'plataforma');
  for (let n = 0; n < perfil.sistemas; n++) {
    const grupo = grupos[n % grupos.length];
    const id = `sis-${n}`;
    adicionar(id, `${DOMINIOS[n % DOMINIOS.length]} ${n}`, grupo);
    sistemas.push({ id, grupo });
  }

  const vistas = new Set(triplas.map(([a, , b]) => unir(a, 'serving', b)));
  const servir = (de, para) => {
    const chave = unir(de, 'serving', para);
    if (de === para || vistas.has(chave)) return false;
    vistas.add(chave);
    triplas.push([de, 'serving', para]);
    return true;
  };
  const porGrupo = Object.fromEntries(grupos.map((g) => [g, sistemas.filter((s) => s.grupo === g)]));
  const sortear = (lista) => lista[Math.floor(rng() * lista.length)];

  // relações comuns entre sistemas: a maioria dentro da unidade
  for (const s of sistemas) {
    for (let k = 0; k < COMUNS_POR_SISTEMA; k++) {
      const cruza = rng() < CRUZAMENTO && grupos.length > 1;
      const lista = cruza ? sistemas.filter((o) => o.grupo !== s.grupo) : porGrupo[s.grupo];
      servir(s.id, sortear(lista).id);
    }
  }
  // cada central serve cerca de metade dos sistemas, e ao menos um de cada unidade
  for (const c of CENTRAIS) {
    for (const s of sistemas) if (rng() < 0.5) servir(c.id, s.id);
    for (const g of grupos) servir(c.id, porGrupo[g][0].id);
  }

  const relacoes = triplas.map(([from, type, to], n) => ({ id: `r-${n + 1}`, type, from, to }));

  const comum = sistemas[0].id;
  const alvos = {
    sistemaComum: comum,
    sistemaCentral: CENTRAIS[0].id,
    unidades: [grupos[0], grupos[1]],
    termoBusca: DOMINIOS[0],
    noEdicao: `${comum}.c0`,
  };
  const terceiro = sistemas[Math.min(5, sistemas.length - 1)].id;

  // relação nova do delta: dois sistemas da mesma unidade ainda sem relação
  const doGrupo = porGrupo[grupos[0]];
  let par = null;
  for (const a of doGrupo) {
    const b = doGrupo.find((o) => o !== a && !vistas.has(unir(a.id, 'serving', o.id)));
    if (b) { par = [a.id, b.id]; break; }
  }
  const delta = {
    'archlens-delta': '1.0',
    source: { kind: 'prompt', ref: 'bench' },
    summary: 'Edição do benchmark: renomeia um nó e acrescenta uma relação.',
    model: { elements: [], relationships: [{ from: par[0], to: par[1], type: 'archimate:serving' }] },
    ops: [{ op: 'rename', id: alvos.noEdicao, name: 'Nó renomeado pelo benchmark' }],
  };

  const visoes = [
    { key: 'paisagem', title: 'Paisagem', notation: 'c4', level: 'landscape' },
    ...grupos.flatMap((g) => [
      { key: `unidade-${g}`, title: `Unidade ${g}`, notation: 'c4', level: 'landscape', groups: { only: [g] } },
      { key: `aplicacao-${g}`, title: `Aplicação ${g}`, notation: 'archimate', viewpoint: 'application', groups: { only: [g] } },
    ]),
    { key: 'interseccao', title: 'Intersecção', notation: 'c4', level: 'landscape', groups: { only: alvos.unidades, crossOnly: true } },
    { key: 'contexto-comum', title: 'Contexto do sistema comum', notation: 'c4', level: 'context', scope: alvos.sistemaComum },
    { key: 'contexto-central', title: 'Contexto do sistema central', notation: 'c4', level: 'context', scope: alvos.sistemaCentral },
    { key: 'contexto-extra', title: 'Contexto de um terceiro sistema', notation: 'c4', level: 'context', scope: terceiro },
  ];
  return { elementos, relacoes, visoes, alvos, delta };
}
