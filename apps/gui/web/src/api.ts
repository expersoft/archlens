export class ApiError extends Error {
  code?: string;
  status: number;
  /** The rest of the error body (e.g. the new draft of a 409 E_GUI_PLAN_CHANGED). */
  extra: Record<string, unknown>;
  constructor(message: string, code: string | undefined, status: number, extra: Record<string, unknown> = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.extra = extra;
  }
}

/** `loading`: the server is still reading it for the first time; what is asked of it waits. */
export type Capability = 'ver' | 'perguntar' | 'planejar' | 'aplicar';
/** `can`: o que a pessoa pode fazer nela (sem login no servidor, tudo). Quem impõe é o servidor; a tela só esconde. */
export interface BaseInfo { id: string; name: string; ok: boolean; loading?: boolean; error?: string; can?: Capability[];
  /** Se aceita planejamento e, se não, por quê. Ausente num servidor anterior. */
  plan?: { ok: boolean; reason?: string };
  /** Since when the server has no contact with it (ISO). With `ok`, it answers from the last reading. */
  lost?: string }
/** Quem entrou. `incomplete`: o provedor não enviou todos os grupos. */
export interface Me { id: string; name: string; email?: string; groups: string[]; incomplete?: boolean }
export interface ViewEntry { key: string; title: string; spec: ViewSpec; saved: boolean }
/** Como o rascunho deixa um elemento: novo, alterado, ou removido e aposentado. */
export type Mark = '+' | '~' | '−';
export interface ElementEntry {
  id: string; name: string; type: string; layer: string; kind?: string | null; parent?: string | null; group?: string | null;
  /** Nome ArchiMate do tipo e nome C4 do tipo (null sem tipo C4), já prontos para mostrar. */
  typeLabel?: string; c4Label?: string | null;
  /** A unidade do elemento (dele ou herdada do pai); null sem nenhuma. */
  unit?: string | null;
  status?: string; external?: boolean;
  /** Uma unidade sem nenhum elemento que as visões mostrem: não há o que abrir. */
  empty?: boolean;
  /** Só no catálogo do rascunho. */
  change?: Mark;
}
export interface Catalog {
  id: string; name: string; views: ViewEntry[]; elements: ElementEntry[];
  /** Por unidade, os ids dos elementos de outras unidades que sustentam algum dela. */
  uses?: Record<string, string[]>;
  /** Perguntas prontas da página inicial, respondidas sem modelo de linguagem. */
  starters?: { title: string; spec: ViewSpec }[];
}
export interface FindHit { id: string; name: string; type: string; kind?: string | null; typeLabel?: string; c4Label?: string | null; score: number; change?: Mark }
export type ViewSpec = { level?: string; [k: string]: unknown };
/** Estado do aninhamento da visão (null: C4 ou sem pai visual). */
export interface NestState { mode: 'edges' | 'nested'; except: string[]; holders: string[]; open: string[] }
/** Aviso estruturado da visão (o `text` é o mesmo de `alerts`). */
export interface AlertInfo { kind: 'size' | 'layout' | 'legibility'; text: string; nodes?: number; minFontPx?: number }
/** Uma unidade do mapa resumido; `spec` é a visão recortada nela (null: "Sem unidade", que não se recorta). */
export interface SummaryUnit { id: string; name: string; count: number; what: 'sistemas' | 'elementos'; spec: ViewSpec | null }
export interface SummarySystem { id: string; name: string; links: number; /** Ids das unidades em que ele aparece; `summary:none` sem nenhuma. */ units: string[]; spec: ViewSpec }
/** O resumo de uma visão que não foi desenhada inteira; `reason`: o desenho parou por isso. */
export interface ViewSummary {
  /** list: não há unidades para um mapa. */
  kind: 'map' | 'list';
  note: string;
  full: { nodes: number; edges: number };
  units: SummaryUnit[];
  /** Só numa visão com foco: a frase que diz o que abre junto com qualquer unidade. */
  along?: string;
  systems: SummarySystem[];
  reason?: 'tempo' | 'memoria';
}
export interface ViewResult {
  /** Null só com `summary.kind` 'list': não há o que desenhar. */
  html: string | null;
  data: unknown;
  alerts: string[];
  alertInfo?: AlertInfo[];
  nodes: unknown;
  layoutStyle?: string;
  ms: { resolve: number; layout: number; render: number };
  spec: ViewSpec;
  title: string;
  nest?: NestState | null;
  cached: boolean;
  /** `html` é o mapa resumido, não a visão. */
  summary?: ViewSummary;
  /** A visão completa ainda está sendo calculada: `mode: 'full'` espera por ela. */
  pending?: boolean;
  /** Só quando pedidos: a tabela da visão e o texto dela. */
  answer?: ViewAnswer; markdown?: string;
}
export interface Action { label: string; spec?: ViewSpec; sub?: Action[]; primary?: boolean; matrix?: boolean; /** O gráfico principal do nó. */ main?: true }
/** O que cruza entre unidades; visões nulas quando não há o que mostrar (em C4, sem sistema nem pessoa). */
export interface Crossing { title: string; archimate: ViewSpec | null; c4: ViewSpec | null }
/** O diagrama de uma pasta da árvore; `open`: a notação que abre. */
export interface FolderView { archimate: ViewSpec | null; c4: ViewSpec | null; open: Notation }
export interface ViewNode {
  name: string; nestedIn?: string | null; typeLabel?: string; c4Label?: string | null; layer?: string; technology?: string | null; description?: string | null;
  role?: string | null; isAnchor?: boolean; distance?: number | null; status?: string; whereFrame?: boolean;
}
/** What a line says, in plain words. */
export interface LineHelp { sentence?: string; title?: string; meaning?: string; reading?: string; impact?: string; c4?: string; derived?: string }
export interface ViewEdge {
  id: string; from: string; to: string; type: string; label?: string | null; technology?: string | null; derived?: boolean;
  help?: LineHelp;
}
export interface ViewData { nodes: Record<string, ViewNode>; edges: ViewEdge[]; /** As unidades emolduradas na visão. */ frames?: Record<string, { name?: string }>; /** Os sistemas C4 desenhados em volta dos que estão dentro deles. */ boundaries?: string[]; /** As relações que cada linha representa e os elementos por onde uma derivada passa, por id. */ stands?: Record<string, { rels: string[]; via: string[] }> }
export interface Ref { id: string; name: string; type?: string }
export interface RelRef extends Ref { label?: string | null; technology?: string | null; sentence?: string }
export interface Card {
  element: { id: string; name: string; type: string; kind?: string | null; layer?: string; typeLabel?: string; c4Label?: string | null; status?: string; technology?: string | null; description?: string | null; aliases?: string[] };
  parent: Ref | null;
  children: Ref[];
  outgoing: Record<string, RelRef[]>;
  incoming: Record<string, RelRef[]>;
  properties?: Record<string, unknown>;
  sources?: { kind?: string; ref?: string; excerpt?: string; date?: string }[];
  rounds?: { id?: string; date?: string; summary?: string; how?: string[]; author?: string }[];
}
export interface ElementDetail { card: Card | null; actions: Action[]; docs?: boolean }

const lost = new Set<() => void>();
/** Avisa a cada pedido recusado por falta de sessão. Devolve como parar de avisar. */
export function onSessionLost(fn: () => void): () => void { lost.add(fn); return () => { lost.delete(fn); }; }
const back = new Set<() => void>();
/** Avisa quando a sessão que faltava voltou: hora de refazer o que ela recusou. Devolve como parar de avisar. */
export function onSessionBack(fn: () => void): () => void { back.add(fn); return () => { back.delete(fn); }; }
export const sessionBack = () => { for (const fn of back) fn(); };
export const isSessionLost = (e: unknown) => e instanceof ApiError && e.code === 'E_GUI_LOGIN';
export const isUnreachable = (e: unknown) => e instanceof ApiError && e.code === 'E_GUI_UNREACHABLE';
const stale = new Set<(base: string, since: string | null) => void>();
/** Told at each answer about a base: since when the server has no contact with it, or null. */
export function onStale(fn: (base: string, since: string | null) => void): () => void { stale.add(fn); return () => { stale.delete(fn); }; }
export const sayStale = (base: string, since: string | null) => { for (const fn of stale) fn(base, since); };
/** What the answer to `path` says of the contact; a refusal that does not speak of it says nothing. `body`: its error, or an event of the stream. */
function heardOf(path: string, res: Response, body?: unknown): void {
  const base = /^\/api\/bases\/([^/]+)\//.exec(path)?.[1];
  if (!base) return;
  const { code, since } = (body ?? {}) as { code?: string; since?: string };
  const told = code === 'E_GUI_UNREACHABLE' && since ? since : res.headers?.get('x-archlens-stale') ?? null;
  if (told || (res.ok && !body)) sayStale(decodeURIComponent(base), told);
}
/** O erro de uma resposta recusada; sem sessão, avisa também a tela. */
function refusal(status: number, data: unknown): ApiError {
  const { error, code, ...extra } = (data ?? {}) as { error?: string; code?: string };
  if (status === 401 && code === 'E_GUI_LOGIN') for (const fn of lost) fn();
  return new ApiError(error ?? `HTTP ${status}`, code, status, extra);
}

async function call<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(path, body === undefined ? undefined : {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  let data: unknown = null;
  try { data = await res.json(); } catch { /* corpo não JSON */ }
  if (signal?.aborted) throw new DOMException('pedido cancelado', 'AbortError');
  heardOf(path, res, res.ok ? undefined : data);
  if (!res.ok) throw refusal(res.status, data);
  return data as T;
}

const b = (base: string) => `/api/bases/${encodeURIComponent(base)}`;

/** Há login no servidor, e quem entrou (null: ninguém). */
export const getMe = () => call<{ login: false } | { login: true; user: Me | null }>('/auth/me');
/** Encerra a sessão; `url`: aonde ir depois (a saída do provedor, quando há). */
export const logout = () => call<{ url: string }>('/auth/logout', {});
export const getBases = () => call<BaseInfo[]>('/api/bases');
export const getCatalog = (base: string) => call<Catalog>(`${b(base)}/catalog`);
/** `ends`: whoever a relationship may have at its end, more of them than the common search lists. */
export const find = (base: string, q: string, ends = false) => call<FindHit[]>(`${b(base)}/find?q=${encodeURIComponent(q)}${ends ? '&ends=1' : ''}`);
/**
 * `full` espera a visão completa; `force` a calcula com o limite longo, sem olhar o tamanho. O `force` responde 200 antes
 * de calcular: a falha vem no corpo, e uma conexão que cai no meio deixa o corpo cortado.
 */
export async function getView(base: string, spec: ViewSpec, { mode, signal, answer }: { mode?: 'full' | 'force'; signal?: AbortSignal; answer?: boolean } = {}): Promise<ViewResult> {
  const r = await call<(ViewResult & { error?: string; code?: string }) | null>(`${b(base)}/view`, { spec, mode, answer }, signal);
  if (!r) throw new ApiError('o servidor não terminou a resposta', undefined, 200);
  if (r.error) throw new ApiError(r.error, r.code, 200);
  return r;
}
export const getElement = (base: string, id: string) => call<ElementDetail>(`${b(base)}/elements/${encodeURIComponent(id)}`);
export const getDoc = (base: string, id: string) => call<{ text: string | null }>(`${b(base)}/elements/${encodeURIComponent(id)}/doc`);
/** Só as ações (menu de contexto, cliques duplos, gráficos do cartão), sem o cartão. */
/** `current`: a visão na tela ou, sem visão, só a notação a manter. */
const over = (current?: ViewSpec | Notation) => (typeof current === 'string' ? { notation: current } : current ? { spec: current } : undefined);
export const getActions = (base: string, id: string, current?: ViewSpec | Notation) =>
  call<{ actions: Action[] }>(`${b(base)}/elements/${encodeURIComponent(id)}/actions`, over(current));
export const flip = (base: string, spec: ViewSpec) => call<{ spec: ViewSpec }>(`${b(base)}/flip`, { spec });

export const getCrossing = (base: string, units: string[]) => call<Crossing>(`${b(base)}/crossing`, { units });

export type FolderAsk = { title: string; ids: string[]; around: boolean; near?: string; notation?: Notation };
export const getFolder = (base: string, folder: FolderAsk) =>
  call<FolderView>(`${b(base)}/folder`, folder);

/** O limite do dia de quem está na sessão; ausente quando o servidor não limita. `resetAt`: quando a conta recomeça. */
export interface Quota { limit: number; used: number; resetAt: string }
/** O que uma recusa diz do limite. */
export const quotaIn = (e: unknown) => (e instanceof ApiError ? e.extra.quota as Quota | undefined : undefined);
export interface Info { quota?: Quota; brand?: { name?: string; logo: string; logoDark?: string }
  ask: { enabled: false; reason?: string } | { enabled: true; provider: string; model: string; mode: 'tools' | 'json'; /** Perguntas anteriores enviadas junto (llm.maxHistory). */ maxHistory?: number }
  plan?: { enabled: false; reason?: string } | { enabled: true; /** Se a conversa aceita pedidos de mudança; `reason` diz por que não. */ chat?: boolean; reason?: string; maxRounds: number; timeoutMs: number } }
export const getInfo = () => call<Info>('/api/info');

export interface AskOption { id: string; name: string; typeLabel?: string; c4Label?: string | null; type?: string }
export type AskResult =
  | { kind: 'view'; spec: ViewSpec; title?: string; answer?: boolean; warning?: string }
  | { kind: 'element'; id: string; warning?: string }
  | { kind: 'clarify'; question?: string; options: AskOption[]; warning?: string }
  | { kind: 'none'; warning?: string };
export interface AnswerRow { name: string; type: string; kind?: string | null; status?: string | null; technology?: string | null }
export interface MatrixRow { name: string; typeLabel?: string; layerLabel?: string; role?: string; distance?: number | null; path: { via: string; name: string }[]; shown?: boolean }
export interface ViewAnswer {
  title: string; spec: ViewSpec;
  sections: { label: string; rows: AnswerRow[] }[];
  edges: { from: string; to: string; type: string; sentence: string }[];
  matrix?: MatrixRow[];
  notes: string[];
}
export interface AskRequest {
  question: string;
  context?: { spec?: ViewSpec; nodes?: string[]; selected?: string };
  chosen?: string;
  history?: { question: string; title?: string }[];
}
/** `cacheWrite` falta nas conversas guardadas por versões anteriores. */
export interface Usage { input: number; output: number; cacheRead: number; cacheWrite?: number }
/** Last event of a call; `usage` is what the provider reported, summed over the rounds. */
export interface CallMetrics { total: number; usage?: Usage; [k: string]: unknown }
export type AskEvent =
  | { type: 'stage'; stage: string }
  | { type: 'tool'; name: string; ok: boolean; ms: number }
  | { type: 'result'; result: AskResult; view?: ViewResult; answer?: ViewAnswer; markdown?: string }
  | { type: 'error'; error: string; code?: string }
  | { type: 'done'; metrics: CallMetrics; quota?: Quota };

/** POST que responde em NDJSON: um evento por linha. Abortar o sinal fecha a conexão (e o servidor para o agente). */
async function stream<E>(path: string, body: unknown, onEvent: (e: E) => void, signal: AbortSignal): Promise<void> {
  const res = await fetch(path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal,
  });
  if (!res.ok) {
    let data: unknown = null;
    try { data = await res.json(); } catch { /* corpo não JSON */ }
    heardOf(path, res, data);
    throw refusal(res.status, data);
  }
  heardOf(path, res);
  if (!res.body) throw new ApiError('resposta sem corpo', undefined, res.status);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const flush = (line: string) => {
    if (!line.trim()) return;
    const e = JSON.parse(line) as E & { type?: string };
    if (e.type === 'error') heardOf(path, res, e);
    onEvent(e);
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) { flush(buf.slice(0, i)); buf = buf.slice(i + 1); }
  }
  flush(buf + dec.decode());
}

/** A pergunta como fluxo NDJSON. */
export const ask = (base: string, body: AskRequest, onEvent: (e: AskEvent) => void, signal: AbortSignal) =>
  stream<AskEvent>(`${b(base)}/ask`, body, onEvent, signal);

/** O rascunho é opaco para a web (só `base.id`, `plan` e `repo` são lidos). */
export type Draft = Record<string, unknown>;
/** Valor de uma propriedade de nó. */
export type PropValue = string | number | boolean | string[];
/**
 * Uma edição feita na tela: as propriedades do nó (todas as editadas; `null` remove a chave da base), a
 * documentação, desfazer as edições do nó, ou responder um aviso de conflito com o chat.
 */
export type ScreenEdit =
  | { op: 'properties'; id: string; properties: Record<string, PropValue | null> }
  | { op: 'doc'; id: string; text: string }
  | { op: 'create'; names: string[]; type: string; tags?: string[]; parent?: string; group?: string; description?: string; distinct?: boolean }
  | { op: 'rename'; id: string; name?: string; description?: string; distinct?: boolean }
  | { op: 'status'; id: string; status: EditStatus }
  | { op: 'remove'; id: string }
  /** Sem `field`, tudo o que a tela mudou do elemento; com, só ele (ver PreviewChange.undo). */
  | { op: 'undo'; id: string; field?: string }
  | { op: 'answer'; key: string; resolution: string }
  | { op: 'link'; from: string; to: string; type: string; accessType?: AccessType; description?: string; technology?: string }
  | { op: 'unlink'; rels: LinkRef[] }
  | { op: 'undo-link'; rel: LinkRef }
  | { op: 'resolve'; id: string; field: string; choice: 'mine' | 'theirs' };
export type AccessType = 'read' | 'write' | 'readwrite';
/** A relationship as the server names it; `id` only when it is in the base. It goes back as it came. */
export interface LinkRef { id?: string; from: string; to: string; type: string; description?: string; technology?: string; accessType?: AccessType }
/** `rare`: accepted, with a reservation. */
export interface LinkChoice { type: string; accessType?: AccessType; from: string; to: string; phrase: string; sentence: string; impact: string; rare?: true }
/** What may link two elements, over the draft. `now`: what already does; `inside`: the one that is inside the other. */
export interface LinkOptions {
  from: OtherElement; to: OtherElement; phrases: LinkChoice[]; more: LinkChoice[];
  now: { sentence: string; type: string; from: string; to: string }[]; inside: 'from' | 'to' | null; refused?: string;
}
/** `leaving`: it is on its way out already; `locked`: why it cannot be excluded. */
export interface LineRel { ref: LinkRef; sentence: string; origin: 'base' | ChangeOrigin | 'ambos'; leaving?: true; locked?: string }
/** `links`: how many relationships each end has, with the draft. */
export interface LineRels { rels: LineRel[]; links: Record<string, { name: string; n: number }> }
export type EditStatus = 'draft' | 'planned' | 'active' | 'deprecated' | 'retired';
/** O que o chat ou a tela toca; de uma relação, `id` é a ponta de fora e `name` as duas. */
export interface Touch { id: string; name: string; what: 'create' | 'change' | 'link' }
export type ScreenConflict =
  /** O chat propõe, para um campo editado na tela, outro valor; espera a resposta do usuário. */
  | { kind?: undefined; id: string; field: string; mine: PropValue | null; theirs: PropValue | null }
  /** A tela excluiu e o chat mexe ali; o chat exclui e a tela mexeu ali. */
  | { kind: 'removed-here' | 'removed-there'; id: string; field: string; touches: Touch[] }
  /** O nome (ou o identificador) de um elemento criado passou a ser de outro. */
  | { kind: 'taken'; id: string; field: string; name: string; by: { id: string; name: string }; sameId: boolean }
  /** O lugar de um elemento criado sumiu. */
  | { kind: 'orphan'; id: string; field: string; name: string; missing: string }
  /** De uma ligação da tela (`name`: as duas pontas): o chat propõe a excluída; os dois a criaram com outro texto; ela não cabe mais na base. */
  | { kind: 'link-removed'; id: string; field: string; name: string }
  | { kind: 'link-differs'; id: string; field: string; name: string; part: 'description' | 'technology' | 'accessType'; mine: string; theirs: string }
  | { kind: 'link-refused'; id: string; field: string; name: string; why: string };
export interface OtherElement { id: string; name: string; type: string }
/** Um nome que não foi aceito. `alias`: é um nome antigo de `of`; `alike`: igual (`same`) ou parecido, a pessoa decide. */
export interface Held { name: string; why: 'alias' | 'alike'; same: boolean; of: OtherElement }
export interface EditResult {
  draft: Draft; warning?: string; opsHash: string | null; screenConflicts: ScreenConflict[];
  created?: string[]; held?: Held[]; /** Ligar de novo o que se tinha excluído: a de antes voltou. */ restored?: true; /** Mesmo nome, outro tipo: só para informar. */ also?: OtherElement[];
}
/** O que excluir ou aposentar um elemento leva junto. */
export interface Impact {
  elements: OtherElement[];
  relationships: { id: string; type: string; from: string; to: string; fromName: string; toName: string }[];
  /** Os que ficam sem unidade. */
  members: { id: string; name: string }[];
  views: { key: string; title: string; action: 'remove' | 'trim' | 'hide' }[];
  /** Por que não dá, com a mensagem que a edição daria. */
  refused?: string;
}
/** `label` em inglês, como no registro; `kind`: o papel no C4 naquele lugar. */
/** `icon`: the ArchiMate symbol, in SVG, in a box of 28 by 20. */
export interface PaletteType { type: string; label: string; layer: string; icon: string; tags?: string[]; kind: string | null }
export interface Palette { types: PaletteType[]; unit: PaletteType; inside: { softwareSystem: PaletteType[]; container: PaletteType[] } }
/** Origem de uma mudança no Delta. */
export type ChangeOrigin = 'tela' | 'chat';
export interface PlanItem { n: number; key: string; question: string; options: string[]; recommendation: string; reason?: string }
export type PlanReply =
  | { kind: 'text'; text: string; warning?: string }
  | { kind: 'decision'; item: PlanItem; warning?: string }
  | { kind: 'question'; question: string; warning?: string }
  | { kind: 'notes'; overview: string; notes: string; warning?: string }
  | { kind: 'view'; spec: ViewSpec; title: string; text?: string; answer: boolean; warning?: string }
  | { kind: 'element'; id: string; name: string; text?: string; warning?: string }
  | { kind: 'clarify'; question: string; options: AskOption[]; warning?: string }
  | { kind: 'none'; warning?: string };
/** Um repositório anexado por URL git (o servidor clona; credencial só pelo ambiente do servidor). */
export interface RepoAttach { url: string; ref?: string }
export interface AppliedRound { summary: string; added: string[]; changed: string[]; removed: string[] }
export interface PlanRequest {
  draft?: Draft;
  message?: string;
  attach?: RepoAttach;
  answer?: { key: string; resolution: string };
  /** O que a tela mostra, e a opção escolhida num "qual deles?". */
  screen?: AskRequest['context'] & { showing?: 'base' | 'draft' };
  chosen?: string;
  /** A rodada recém-aplicada (do changelog), para o rascunho das notas. */
  applied?: AppliedRound;
  /** Só os turnos anteriores; o texto atual vai em `message`. */
  history: { role: 'user' | 'assistant'; text: string }[];
}
/** With a view that answers, `result` brings its table; `pending`: how many of its nodes and relationships are not in the base yet. */
export type PlanEvent =
  | { type: 'stage'; stage: string }
  | { type: 'tool'; name: string; ok: boolean; ms: number }
  | { type: 'result'; draft: Draft; reply: PlanReply; previews: ViewSpec[]; opsHash?: string | null; screenConflicts?: ScreenConflict[]; answer?: ViewAnswer; markdown?: string; pending?: number }
  | { type: 'error'; error: string; code?: string; draft: Draft; previews: ViewSpec[]; warning?: string }
  | { type: 'done'; metrics: CallMetrics; quota?: Quota };

export const planTurn = (base: string, body: PlanRequest, onEvent: (e: PlanEvent) => void, signal: AbortSignal) =>
  stream<PlanEvent>(`${b(base)}/plan`, body, onEvent, signal);
/** Valida o rascunho no servidor e o replaneja contra a base atual. */
export const planOpen = (base: string, draft: Draft) =>
  call<{ draft: Draft; warning?: string; opsHash?: string | null; screenConflicts?: ScreenConflict[] }>(`${b(base)}/plan/open`, { draft });
/**
 * Põe uma edição da tela no rascunho e o replaneja; 400 com a mensagem do servidor quando a edição é recusada. Sem
 * rascunho (null), o servidor começa um novo (a primeira edição).
 */
export const planEdit = (base: string, draft: Draft | null, edit: ScreenEdit) =>
  call<EditResult>(`${b(base)}/plan/edit`, { draft, edit });
export const planImpact = (base: string, draft: Draft | null, id: string, action: 'remove' | 'retired') => call<Impact>(`${b(base)}/plan/impact`, { draft, id, action });
export const planLink = (base: string, draft: Draft | null, from: string, to: string) => call<LinkOptions>(`${b(base)}/plan/link`, { draft, from, to });
/** The relationships behind a line of a view, and those along `path`, the elements a derived one goes through. */
export const planLine = (base: string, draft: Draft | null, rels: string[], path?: string[]) => call<LineRels>(`${b(base)}/plan/line`, { draft, rels, path });
export const getPalette = (base: string) => call<Palette>(`${b(base)}/plan/palette`);
/** Um nó como o rascunho o deixa: o cartão sobre a prévia e a documentação (a do rascunho, senão a da base). */
export interface PlanElement {
  card: Card;
  /** Documentação para mostrar (wikilinks como nomes); null sem documentação. */
  doc: string | null;
  /** A mesma documentação como escrita, com os wikilinks: o texto que o editor carrega. */
  docRaw: string | null;
  /** A base guarda documentação (markdown ou gbrain). */
  docs: boolean;
  /** O rascunho remove o nó. */
  removed: boolean;
}
/** Sem rascunho (null), o nó como na base. */
export const planElement = (base: string, draft: Draft | null, id: string) => call<PlanElement>(`${b(base)}/plan/element`, { draft, id });

export interface PreviewView { key: string; title: string; html?: string | null; viewData?: unknown; kind: 'change' | 'saved' | 'asked'; error?: string; spec: ViewSpec; alertInfo?: AlertInfo[]; summary?: ViewSummary }
/** `field` é `properties.<k>` para cada chave de propriedade que muda ('—' quando ausente). */
export interface PreviewField { field: string; before: string; after: string; origin: ChangeOrigin }
export interface PreviewChange {
  sign: '+' | '~' | '−'; kind: 'element' | 'relationship' | 'doc'; id: string; name: string;
  /** Element type label, or the relationship type. */
  type?: string; description?: string; fields?: PreviewField[];
  /** O que a tela pode desfazer dele, um a um (o `field` de undo). */
  undo?: string[];
  /** O elemento cuja exclusão o leva junto. */
  with?: string;
  /** A relationship's ends (ids). */
  ends?: string[];
  /** The relationship, when the screen can take the change back (`undo-link`). */
  link?: LinkRef;
  /** A doc's line diff, whole: ' ' is a line kept. */
  diff?: { sign: ' ' | '-' | '+'; line: string }[];
  /** A doc's lines added and removed. */
  lines?: { added: number; removed: number };
  /** Who made it: the screen, the chat, or both (a doc is only 'tela' or 'chat'). */
  origin: ChangeOrigin | 'ambos';
}
export interface PreviewQuestion { key: string; question: string; options: string[]; assumed: string | null }
export interface PlanPreviewResult {
  views: PreviewView[];
  skipped: { key: string; error: string }[];
  /** As visões salvas que mostram algo do que muda; `error`: por que não se resolve com o rascunho. */
  affected?: { key: string; title: string; spec: ViewSpec; error?: string }[];
  summary: string;
  changes: PreviewChange[];
  questions: PreviewQuestion[];
  /** Plan report (markdown); null while the draft has no plan. */
  report: string | null;
  /** Hash of the final plan's ops (what apply must be confirmed with); null while the plan is not final. */
  opsHash?: string | null;
  /** Chat × screen conflicts still to answer (they block the apply like an open question). */
  screenConflicts?: ScreenConflict[];
  warning?: string;
}
/** Draws the draft: the default views, or exactly `specs` (drawn with the delta applied). */
export type Notation = 'archimate' | 'c4';
/** `notation` picks the notation of the change view (the server picks one if absent). Aborting `signal` stops the server. */
export const planPreview = (base: string, draft: Draft, specs?: ViewSpec[], notation?: Notation, signal?: AbortSignal) =>
  call<PlanPreviewResult>(`${b(base)}/plan/preview`, { draft, ...(specs ? { specs } : {}), ...(notation ? { notation } : {}) }, signal);
/** Context-menu actions and notation flip over the preview (the base as the draft leaves it). */
export const planActions = (base: string, draft: Draft, id: string, current?: ViewSpec | Notation) =>
  call<{ actions: Action[] }>(`${b(base)}/plan/actions`, { draft, id, ...over(current) });
export const planFlip = (base: string, draft: Draft, spec: ViewSpec) => call<{ spec: ViewSpec }>(`${b(base)}/plan/flip`, { draft, spec });
/** O que as rotas da base respondem, sobre a base como o rascunho a deixa; o que ele remove vem junto, marcado. */
export const planCatalog = (base: string, draft: Draft) => call<Catalog>(`${b(base)}/plan/catalog`, { draft });
export const planView = (base: string, draft: Draft, spec: ViewSpec, { signal, answer }: { signal?: AbortSignal; answer?: boolean } = {}) =>
  call<ViewResult>(`${b(base)}/plan/view`, { draft, spec, answer }, signal);
export const planFind = (base: string, draft: Draft, q: string, ends = false) => call<FindHit[]>(`${b(base)}/plan/find`, { draft, q, ...(ends ? { ends } : {}) });
export const planFolder = (base: string, draft: Draft, folder: FolderAsk) => call<FolderView>(`${b(base)}/plan/folder`, { draft, ...folder });
export const planCrossing = (base: string, draft: Draft, units: string[]) => call<Crossing>(`${b(base)}/plan/crossing`, { draft, units });

export interface QualityResult { key: string; viewport: string; fill: number | null; minFontPx: number | null; issues: string[] }
/** Uma visão salva que não saiu inteira na página regerada. */
export interface BuiltView { key: string; title: string; reason?: string; [k: string]: unknown }
/** A saved file that is behind the base; `name`: relative to the folder that holds it; `revision` null when the file does not say. */
export interface Behind { output: 'document' | 'diagrams'; name: string; revision: number | null }
export interface PlanApplyResult {
  /** Null when the plan changed nothing. */
  entry: Record<string, unknown> | null;
  /** The regenerated document; null when the base does not keep it, `{ error }` when it was not regenerated (the base was written). */
  doc: string | { error: string } | null;
  build: { available: boolean; problems: number; results: QualityResult[]; reason?: string; error?: string; code?: string;
    /** Views drawn as the summary map, and views left out of the page. */
    summarized?: BuiltView[]; failed?: BuiltView[] } | null;
  /** The saved files this left behind. */
  behind: Behind[];
  /** Where the text of removed nodes went, relative to the base. */
  preserved: string[];
  notesDraftNeeded: boolean;
  /** The commit made, in a gbrain base in git mode. */
  commit?: string;
}
/** A step of the apply: checking the plan, writing the base and, when the base keeps them, the document and the saved views. */
export type ApplyStepId = 'check' | 'write' | 'doc' | 'views';
/**
 * The apply as a stream: each step starting and ending (with a detail), the checks of the saved views (k of n), and
 * the result; or an error, saying whether the base was already written.
 */
export type ApplyEvent =
  | { type: 'step'; step: ApplyStepId; state: 'start' | 'done'; detail?: string }
  | { type: 'check'; done: number; total: number; key: string; viewport?: string }
  | ({ type: 'result' } & PlanApplyResult)
  | { type: 'error'; error: string; code?: string; written: boolean; /** Of a base out of reach. */ since?: string };
/** Writes the confirmed plan telling its steps; a refusal before the stream (409, 400) is thrown. */
export const planApplyStream = (base: string, draft: Draft, confirm: string, onEvent: (e: ApplyEvent) => void, signal: AbortSignal) =>
  stream<ApplyEvent>(`${b(base)}/plan/apply`, { draft, confirm, stream: true }, onEvent, signal);
/** Writes the approved interpretation notes. */
export const planNotes = (base: string, notes: { overview?: string; notes?: string }) => call<Pick<PlanApplyResult, 'doc' | 'behind'>>(`${b(base)}/plan/notes`, notes);
/** The steps of `planRefresh` and its result; a file that failed is told in the result, and stays in `behind`. */
export type RefreshEvent = Extract<ApplyEvent, { type: 'step' | 'check' }>
  | ({ type: 'result' } & Pick<PlanApplyResult, 'doc' | 'build' | 'behind'>)
  | { type: 'error'; error: string; code?: string };
/** Brings the saved document and diagrams that exist up to date with the base. */
export const planRefresh = (base: string, onEvent: (e: RefreshEvent) => void, signal: AbortSignal) =>
  stream<RefreshEvent>(`${b(base)}/plan/outputs`, {}, onEvent, signal);
