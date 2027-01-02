// HTTP server of the GUI: JSON API over the base registry, plus optional static files.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, resolve, sep, extname } from 'node:path';
import { queryOn, resolveFilled, viewAnswer, formatViewAnswer, plainWikilinks } from '../../../scripts/lib/index.ts';
import { createBaseRegistry, unknownBase } from './bases.ts';
import { catalog, ENDS_MAX, findElements, labelsOf } from './catalog.ts';
import { createViews, MODES } from './views.ts';
import { createViewPool } from './view-pool.ts';
import { actionsFor, crossing, currentOf, flipSpec, folderView } from './navigation.ts';
import { createProvider, NO_USAGE } from './ask/providers.ts';
import { DEFAULT_MAX_HISTORY } from './ask/context.ts';
import { runAsk } from './ask/agent.ts';
import { ALL_CAPABILITIES, capabilitiesOf, createAuthorizer, opensAny } from './auth/access.ts';
import { createIssuer } from './auth/issuer.ts';
import { createAuthRoutes } from './auth/routes.ts';
import { createAudit } from './auth/audit.ts';
import { createUsageMeter } from './usage.ts';
import { metered } from './ask/metered.ts';
import { scheduleBackups } from './backup-schedule.ts';
import { startInternal } from './internal.ts';
import { counted, createMetrics, INTERNAL_ERROR, measured } from './metrics.ts';
import { createSessions } from './auth/session.ts';
import { createTelemetry, summarize } from './ask/telemetry.ts';
import { PLAN_MCP, planRoutes } from './plan/routes.ts';
import { answerOf } from './plan/after.ts';
import { configError, LOGO_MAX } from './config.ts';
import { SAFE_HEADERS } from './headers.ts';
import { log, logsJson } from './log.ts';
import { KEEP_ALIVE_MS, openLines } from './ndjson.ts';
import { hideMachinePaths } from './redact.ts';
import { newRequestId, NO_ROUTE, requests, routeName } from './request-context.ts';
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { CodedError, ElementCard, SpecInput, ViewAnswer } from '../../../scripts/lib/index.ts';
import type { AgentMetrics } from './ask/agent.ts';
import type { AskRequest } from './ask/context.ts';
import type { Provider } from './ask/providers.ts';
import type { AskResult } from './ask/tools.ts';
import type { Telemetry } from './ask/telemetry.ts';
import type { Audit } from './auth/audit.ts';
import type { Quota, UsageKind, UsageMeter } from './usage.ts';
import type { MeteredLlm } from './ask/metered.ts';
import type { Registry } from './bases.ts';
import type { Internal } from './internal.ts';
import type { Metrics } from './metrics.ts';
import type { Capability, User } from './auth/access.ts';
import type { GuiConfig } from './config.ts';
import type { FolderRequest, Notation } from './navigation.ts';
import type { Body, HttpError, Need, PlanRoutesOptions, Route } from './plan/routes.ts';
import type { ViewPool } from './view-pool.ts';
import type { ViewMode, ViewResult } from './views.ts';

export interface ServerOptions {
  /** With login: where the record goes, instead of what the config says. */
  audit?: Audit;
  /** With login: who counts what each person spends, instead of what the config says. */
  usage?: UsageMeter;
  /** What counts; with the internal port on, one is made here. */
  metrics?: Metrics;
  /** Without it, only what `registry` and `provider` bring works. */
  config?: GuiConfig; staticDir?: string; registry?: Registry; provider?: Provider | null; baseWorker?: URL; pool?: ViewPool; viewWaitMs?: number;
  /** See KEEP_ALIVE_MS. */
  keepAliveMs?: number;
}
export interface GuiServer {
  url: string; address: string; telemetry: Telemetry; provider: Provider | null;
  /** What people open: `url`, but with login the address of the config. */
  publicUrl: string;
  /** The API, as data: what each route asks of who calls it. */
  routes: readonly { method: string; path: RegExp; need: Need }[];
  /** Why nobody answers questions, and why nobody takes requests for changes; null: somebody does, or nobody asked for it. */
  askOff: string | null; planChatOff: string | null;
  /** Every base loaded, or with its error. The server answers before: what is asked of a base that is loading waits for it. */
  ready: Promise<void>;
  /** The port for who runs the server; null: off. */
  internal: Internal | null;
  /** Not ready from the first moment; the internal port closes last, after `after` too. */
  close(after?: Promise<unknown>): Promise<void>;
}
/** The last event of a search. */
interface ResultEvent { type: 'result'; result: AskResult; view?: ViewResult; answer?: ViewAnswer; markdown?: string }

const BODY_LIMIT = 1024 * 1024;
const QUESTION_MAX = 2000;
const STREAMED = Symbol('streamed');
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.ico': 'image/x-icon', '.webp': 'image/webp',
};

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/** Hostname part of a Host header, lowercased (keeps the brackets of an IPv6 literal). */
function hostnameOf(header: string | undefined): string {
  const h = String(header ?? '').trim().toLowerCase();
  if (h.startsWith('[')) { const end = h.indexOf(']'); return end < 0 ? h : h.slice(0, end + 1); }
  const colon = h.indexOf(':');
  return colon < 0 ? h : h.slice(0, colon);
}

/**
 * With login (`site`: the public address), only the name people open is served.
 * DNS rebinding guard: a page on another name that resolves to this machine must not read the API.
 * Bound to all interfaces (0.0.0.0 or ::, team mode behind a proxy) any Host is accepted.
 */
function hostAllowed(header: string | undefined, configured: string, site?: string): boolean {
  if (site) {
    const { hostname } = new URL(site);
    return hostnameOf(header) === hostname || (LOCAL_HOSTS.has(hostname) && LOCAL_HOSTS.has(hostnameOf(header)));
  }
  if (configured === '0.0.0.0' || configured === '::') return true;
  const h = hostnameOf(header);
  if (LOCAL_HOSTS.has(h)) return true;
  const c = String(configured ?? '').toLowerCase();
  return !!c && (h === c || h === `[${c}]`);
}

const isObject = (v: unknown): v is Body => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v: unknown) => typeof v === 'string';

/** What goes with a question: all of it optional, null included, but each of its type, or it never reaches the model. */
function checkAsked({ context, history, chosen }: Body): void {
  const ok = (v: unknown, test: (v: unknown) => boolean) => v == null || test(v);
  if (!ok(context, c => isObject(c) && ok(c.spec, isObject) && ok(c.nodes, n => Array.isArray(n) && n.every(isText)) && ok(c.selected, isText))) {
    throw httpError(400, 'context deve ser { spec?, nodes?, selected? }');
  }
  if (!ok(history, h => Array.isArray(h) && h.every(x => isObject(x) && isText(x.question) && ok(x.title, isText)))) {
    throw httpError(400, 'history deve ser uma lista de { question, title? }');
  }
  if (!ok(chosen, isText)) throw httpError(400, 'chosen deve ser o id de um elemento');
}

/**
 * What an error says to the client: `{ error, code? }`. An archlens error (code E_*) or an http one carries a message
 * written for people; absolute paths in it are cut to the file name. Anything else, system errors (ENOENT, EACCES…)
 * included, is unexpected: it goes to the server log only. Of a base out of reach, also since when.
 */
export function clientError(e: unknown): { error: string; code?: string; since?: string } {
  const { status, code } = (e ?? {}) as Partial<HttpError>;
  const ours = /^E_/.test(code ?? '');
  if (ours) requests.getStore()?.onError(code!);
  if (status || ours) return { error: hideMachinePaths((e as HttpError).message ?? String(e)), ...((e as HttpError).code ? { code: (e as HttpError).code } : {}), ...(code === 'E_GUI_UNREACHABLE' ? (e as { extra?: { since?: string } }).extra : {}) };
  requests.getStore()?.onError(INTERNAL_ERROR);
  const id = requests.getStore()?.id;
  log.error(id ? `archlens: erro interno (código ${id}):` : 'archlens: erro interno:', { error: e });
  return { error: `erro interno do servidor${id ? `; informe o código ${id} a quem administra` : ''}` };
}

// What stopped a drawing is not the request's fault.
const DRAW_STATUS: Record<string, number> = { E_VIEW_TIMEOUT: 500, E_VIEW_MEMORY: 500, E_VIEW_CRASH: 500, E_VIEW_CANCELLED: 503 };

const httpError = (status: number, message: string, code?: string): HttpError => Object.assign(new Error(message), { status, ...(code ? { code } : {}) });

// CSRF guard for every POST: a cross-site page can send text/plain without a preflight and spend the user's LLM quota.
// `site`: the public address, when the config has one; else the page is on the host the request names.
function checkPostOrigin(req: IncomingMessage, site?: string): void {
  if (!/^application\/json\s*(;|$)/i.test(req.headers['content-type'] ?? '')) {
    throw httpError(415, 'envie o corpo como application/json', 'E_GUI_CONTENT_TYPE');
  }
  const { origin } = req.headers;
  let cross = req.headers['sec-fetch-site'] === 'cross-site';
  if (origin && !cross) {
    try { cross = site ? new URL(origin).origin !== site : new URL(origin).host.toLowerCase() !== String(req.headers.host ?? '').toLowerCase(); } catch { cross = true; }
  }
  if (cross) throw httpError(403, 'origem não permitida', 'E_GUI_ORIGIN');
}

function send(res: ServerResponse, status: number, body: unknown, headers: OutgoingHttpHeaders = {}): void {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': buf.length, ...SAFE_HEADERS, ...headers });
  res.end(buf);
}

/** Aborts when the client leaves before the answer. On res, not req: req 'close' also fires once the request body is read. */
function abortOnClose(res: ServerResponse): AbortController {
  const ctl = new AbortController();
  const left = () => { if (!res.writableEnded) ctl.abort(); };
  if (res.destroyed) left(); else res.on('close', left); // it may have left while the base was checked
  return ctl;
}

/**
 * The JSON of `work()`, with the headers sent now and a space (which JSON ignores before the value) at each interval until it
 * ends. The status is already 200 by then: an error goes in the body, in the usual form.
 */
async function sendKeepingAlive(res: ServerResponse, work: () => Promise<unknown>, idleMs: number) {
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', ...SAFE_HEADERS });
  res.flushHeaders();
  const beat = setInterval(() => res.write(' '), idleMs);
  let body: unknown;
  try { body = await work(); } catch (e) { body = clientError(e); } finally { clearInterval(beat); }
  res.end(JSON.stringify(body));
  return STREAMED;
}

/** Any JSON, null included; see readObject. */
function readJson(req: IncomingMessage, limit = BODY_LIMIT): Promise<unknown> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = [];
    let size = 0, over = false;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) over = true; else chunks.push(c);
    });
    req.on('error', reject);
    req.on('end', () => {
      if (over) return reject(httpError(413, `corpo da requisição acima de ${Math.round(limit / 1048576 * 10) / 10} MB`));
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) return resolveBody({});
      try { resolveBody(JSON.parse(text)); } catch { reject(httpError(400, 'JSON inválido no corpo da requisição')); }
    });
  });
}

/** The body of a route that takes an object; another JSON (null, a list) is a 400. */
async function readObject(req: IncomingMessage): Promise<Body> {
  const body = await readJson(req);
  if (!isObject(body)) throw httpError(400, 'o corpo deve ser um objeto JSON');
  return body;
}

async function serveStatic(res: ServerResponse, staticDir: string, pathname: string): Promise<void> {
  const base = resolve(staticDir);
  let rel: string;
  try { rel = decodeURIComponent(pathname); } catch { rel = '/'; }
  const target = resolve(join(base, rel));
  let file = join(base, 'index.html');
  if (target === base || target.startsWith(base + sep)) {
    try { if ((await stat(target)).isFile()) file = target; } catch { /* fall back to index.html */ }
  }
  try {
    const data = await readFile(file);
    send(res, 200, data, { 'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream' });
  } catch {
    send(res, 404, { error: 'não encontrado' });
  }
}

/** The version of archlens, which is in the package.json of the root. */
const versionOf = (): string => (JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as { version: string }).version;

/** `pool`: the worker pool of the views (created here by default; the server closes it). `viewWaitMs`: see WAIT_MS in views.ts. `baseWorker`: see createBaseHost. */
export async function startServer({ config, staticDir, registry, provider, baseWorker, pool = createViewPool(), viewWaitMs, audit: givenAudit, usage: givenUsage, metrics, keepAliveMs = KEEP_ALIVE_MS }: ServerOptions = {}): Promise<GuiServer> {
  // Throws E_GUI_CONFIG (no key) before anything listens; a test/e2e provider replaces the configured one.
  // A missing key for an `llm` from the config file only turns the search off (`askOff`): the diagrams stay usable.
  let askOff: string | null = null;
  if (!provider && config?.llm) {
    try { provider = createProvider(config.llm, { env: config.env ?? {} }); } catch (e) {
      // `--plan` on the command line makes a missing key fatal even when the llm comes from the file.
      if (!((e as { missing?: boolean }).missing && config.llmSource === 'file') || (config.plan && config.planSource === 'cli')) throw e;
      provider = null;
      askOff = (e as Error).message;
    }
  }
  provider ??= null;
  if (config?.internal) metrics ??= await createMetrics({ version: versionOf(), bases: () => registry!.list() });
  if (provider && metrics) provider = measured(provider, metrics);
  const host = config?.host ?? '127.0.0.1';
  // Whoever reaches the port would read the bases, spend the LLM and write: open to the network, that takes a login, or a word.
  if (!LOCAL_HOSTS.has(host) && !config?.auth && config?.auth !== false) {
    throw configError(`o servidor escutaria em ${host} sem login: qualquer um na rede leria as bases. Configure "auth" e "access" (docs/login.md) ou, com um proxy com login na frente, use --no-auth ("auth": false no arquivo)`);
  }
  // Editing on screen takes no LLM; asking for changes in the conversation takes one with tools, or `planChatOff` says why not.
  const planOn = !!config?.plan;
  let planChatOff: string | null = null;
  if (planOn) {
    if (!provider) planChatOff = askOff ?? 'nenhum modelo de linguagem configurado (llm)';
    else if (!provider.tools) planChatOff = 'pedir mudanças pela conversa exige um modelo com ferramentas (llm.tools)';
  }
  const views = createViews({ pool, waitMs: viewWaitMs });
  // The logos are read once (size and place were checked at config load): later changes to the files do not matter.
  const logos: Record<string, Buffer> = {};
  if (config?.brand) {
    const readLogo = async (key: 'logo' | 'logoDark') => {
      const file = config.brand![key]!;
      let data: Buffer;
      try { data = await readFile(file); } catch (e) { throw configError(`brand.${key}: não foi possível ler ${file} (${(e as CodedError).code ?? (e as CodedError).message})`); }
      if (data.length > LOGO_MAX) throw configError(`brand.${key} passa de 1 MB`); // it may have grown since the config was loaded
      return data;
    };
    logos.logo = await readLogo('logo');
    if (config.brand.logoDark) logos['logo-dark'] = await readLogo('logoDark');
  }
  const logoType: Record<string, string | undefined> = { logo: config?.brand?.logo, 'logo-dark': config?.brand?.logoDark };
  const telemetry = createTelemetry(config?.telemetry ?? {});
  const spending = config?.llm?.dailyTokens || config?.usage;
  const meter = config?.auth ? givenUsage ?? (spending ? await createUsageMeter({ file: config.usage?.file, dailyTokens: config.llm?.dailyTokens }) : undefined) : undefined;
  // Last, as it starts reading the bases: nothing above has to end it when it throws.
  const ownRegistry = !registry;
  registry ??= createBaseRegistry(config!, { worker: baseWorker });
  registry.onPark(id => pool.forget(id));

  // The question as an NDJSON stream: agent events, then result (or error), then done. A closed connection aborts.
  async function ask(req: IncomingMessage, res: ServerResponse, b: string) {
    if (!provider) throw httpError(503, `busca em texto desligada: ${askOff ?? 'suba com --llm anthropic'}`, 'E_GUI_ASK_OFF');
    const body = await readObject(req);
    const question = typeof body.question === 'string' ? body.question.trim() : '';
    if (!question) throw httpError(400, 'informe a pergunta em {question}');
    if (question.length > QUESTION_MAX) throw httpError(400, `a pergunta passa de ${QUESTION_MAX} caracteres`);
    checkAsked(body);
    const llm = llmOf(req, b, 'ask');
    llm.check();
    const ctl = abortOnClose(res);
    const ctx = await registry!.context(b);
    const { write, end } = openLines(res, keepAliveMs);
    const t0 = Date.now();
    const mode = provider.tools ? 'tools' : 'json';
    let metrics: AgentMetrics & { render?: number } = { total: 0, llm: 0, tools: 0, rounds: 0, calls: 0, mode, usage: NO_USAGE };
    let outcome: string = 'error', render = 0;
    try {
      const out = await runAsk(ctx, { ...body, question } as AskRequest, {
        provider: llm.provider, stop: llm.stop, draw: pool.draw, signal: ctl.signal, emit: write, maxRounds: config?.llm?.maxRounds, maxHistory: config?.llm?.maxHistory, timeoutMs: config?.llm?.timeoutMs,
      });
      metrics = out.metrics;
      const { result } = out;
      const ev: ResultEvent = { type: 'result', result };
      if (result.kind === 'view') {
        const spec = result.title ? { ...result.spec, title: result.title as string } : result.spec;
        const r0 = Date.now();
        ev.view = await views.view(ctx, spec, { signal: ctl.signal });
        render = Date.now() - r0;
        if (result.answer) {
          ev.answer = viewAnswer(ctx.model, result.spec);
          ev.markdown = formatViewAnswer(ev.answer);
        }
      }
      outcome = result.kind;
      write(ev);
    } catch (e) {
      metrics = { ...((e as { metrics?: AgentMetrics }).metrics ?? metrics), total: Date.now() - t0 };
      if ((e as CodedError).code !== 'E_LLM_ABORT' || !ctl.signal.aborted) write({ type: 'error', ...clientError(e) });
    }
    metrics = { ...metrics, render };
    write({ type: 'done', metrics, ...llm.quota() });
    if (!ctl.signal.aborted) {
      telemetry.record({
        at: new Date().toISOString(), base: b, provider: provider.name, model: provider.model, mode, outcome,
        ms: { total: metrics.total, llm: metrics.llm, tools: metrics.tools, render }, rounds: metrics.rounds, calls: metrics.calls,
        cacheRead: metrics.usage?.cacheRead ?? 0, question,
      });
    }
    end();
    return STREAMED;
  }

  const auth = config?.auth || null;
  const recorded = auth ? givenAudit ?? createAudit(config?.audit) : undefined;
  const audit = metrics ? counted(recorded, metrics) : recorded;
  const authorizer = auth && createAuthorizer(config?.access ?? {});
  /** Who sent each request under way; nobody without login, when everything is allowed. */
  const whoOf = new WeakMap<IncomingMessage, User>();
  /** Whether the base takes a plan. */
  const planOf = (base: string): { ok: boolean; reason?: string } => {
    if (!planOn) return { ok: false };
    return registry.storeOf(base)?.mcp ? { ok: false, reason: PLAN_MCP } : { ok: true };
  };
  const canIn = (user: User | undefined, base: string): readonly Capability[] => (!authorizer ? ALL_CAPABILITIES : user ? capabilitiesOf(authorizer, user, base) : []);
  const quotaOf = (req: IncomingMessage): { quota?: Quota } => {
    const user = whoOf.get(req);
    const quota = user && meter?.quotaOf(user);
    return quota ? { quota } : {};
  };
  function llmOf(req: IncomingMessage, base: string, kind: UsageKind | (() => UsageKind)): MeteredLlm {
    const user = whoOf.get(req);
    const reached = () => { const { quota } = quotaOf(req); return quota && quota.used >= quota.limit ? quota : undefined; };
    return {
      provider: user && meter ? metered(provider!, (usage, estimated) => meter.record({ user, base, kind: typeof kind === 'function' ? kind() : kind, usage, estimated })) : provider!,
      check() {
        const quota = reached();
        if (quota) throw Object.assign(httpError(429, `você atingiu o limite de uso de hoje (${quota.limit} tokens); ele volta à meia-noite UTC`, 'E_GUI_QUOTA'), { extra: { quota } });
      },
      stop: () => (reached() ? 'limite de uso de hoje' : undefined),
      quota: () => quotaOf(req),
    };
  }
  /** Throws unless `user` may use the route on `base`. */
  const authorize = (need: Need, user: User, base: string): void => {
    if (need === 'entrar') return;
    if (need === 'sem-login') throw httpError(403, 'não disponível num servidor com login', 'E_GUI_FORBIDDEN');
    const can = canIn(user, base);
    const denied = (result: string) => audit!.record({ event: 'denied', user, base, action: need, result });
    if (!can.length) {
      if (registry.list().some(b => b.id === base)) denied('E_GUI_BASE');
      throw unknownBase(base); // the same answer as for a base that does not exist
    }
    if (can.includes(need)) return;
    denied('E_GUI_FORBIDDEN');
    throw httpError(403, `você não tem permissão para ${need} nesta base`, 'E_GUI_FORBIDDEN');
  };

  const routes: Route[] = [
    ['GET', /^\/api\/info$/, 'entrar', async req => ({
      ...quotaOf(req),
      ask: provider ? { enabled: true, provider: provider.name, model: provider.model, mode: provider.tools ? 'tools' : 'json', maxHistory: config?.llm?.maxHistory ?? DEFAULT_MAX_HISTORY } : { enabled: false, ...(askOff ? { reason: askOff } : {}) },
      ...(config?.brand ? { brand: { ...(config.brand.name ? { name: config.brand.name } : {}), logo: '/api/brand/logo', ...(config.brand.logoDark ? { logoDark: '/api/brand/logo-dark' } : {}) } } : {}),
      plan: planOn ? { enabled: true, chat: !planChatOff, ...(planChatOff ? { reason: planChatOff } : {}), maxRounds: config!.plan!.maxRounds, timeoutMs: config!.plan!.timeoutMs } : { enabled: false },
    })],
    ['GET', /^\/api\/brand\/(logo|logo-dark)$/, 'entrar', async (_req, [which], _url, res) => {
      const data = logos[which];
      if (!data) throw httpError(404, 'sem logo configurado');
      send(res, 200, data, {
        'content-type': TYPES[extname(logoType[which]!).toLowerCase()], 'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'", 'cache-control': 'no-cache',
      });
      return STREAMED;
    }],
    ['GET', /^\/api\/telemetry$/, 'sem-login', async () => summarize(telemetry.recent())],
    ['POST', /^\/api\/bases\/([^/]+)\/ask$/, 'perguntar', (req, [b], _url, res) => ask(req, res, b)],
    ...(planOn ? planRoutes({ registry, provider, chatOff: planChatOff, config, telemetry, audit, pool, h: { readJson, abortOnClose, httpError, clientError, STREAMED, openLines: (res: ServerResponse) => openLines(res, keepAliveMs), userOf: req => whoOf.get(req), llmOf } } as PlanRoutesOptions) : []),
    ['GET', /^\/api\/bases$/, 'entrar', async req => registry.list().map(b => {
      const can = canIn(whoOf.get(req), b.id);
      return { ...b, can, ...(b.ok && can.includes('planejar') ? { plan: planOf(b.id) } : {}) };
    }).filter(b => b.can.length)],
    ['GET', /^\/api\/bases\/([^/]+)\/catalog$/, 'ver', async (_req, [b]) => catalog(await registry.context(b))],
    ['GET', /^\/api\/bases\/([^/]+)\/find$/, 'ver', async (_req, [b], url) =>
      url.searchParams.has('ends')
        ? findElements(await registry.context(b), url.searchParams.get('q') ?? '', ENDS_MAX, true)
        : findElements(await registry.context(b), url.searchParams.get('q') ?? '')],
    ['POST', /^\/api\/bases\/([^/]+)\/view$/, 'ver', async (req, [b], _url, res) => {
      const { signal } = abortOnClose(res);
      const { spec, mode = 'auto', answer } = await readObject(req) as { spec?: SpecInput; mode?: ViewMode; answer?: unknown };
      if (!spec || typeof spec !== 'object' || Array.isArray(spec)) throw httpError(400, 'informe {spec} no corpo');
      if (!MODES.includes(mode)) throw httpError(400, `mode deve ser ${MODES.join(', ')}`);
      const ctx = await registry.context(b);
      if (mode !== 'force') {
        const drawn = await views.view(ctx, spec, { mode, signal });
        if (answer !== true) return drawn;
        const { answer: table, markdown } = answerOf({ ctx }, spec);
        return { ...drawn, answer: table, markdown };
      }
      resolveFilled(ctx.model, spec); // a refused spec is still a 400
      return sendKeepingAlive(res, () => views.view(ctx, spec, { mode, signal }), keepAliveMs);
    }],
    ['GET', /^\/api\/bases\/([^/]+)\/elements\/([^/]+)$/, 'ver', async (_req, [b, id]) => {
      const ctx = await registry.context(b);
      const card = queryOn({ raw: ctx.raw }, { element: id, format: 'json' }) as ElementCard;
      const el = ctx.model.elements.get(id);
      if (card?.element && el) Object.assign(card.element, labelsOf(ctx, el));
      return { card, actions: actionsFor(ctx, id), docs: ctx.store.supportsDocs };
    }],
    // The documentation of a node, only when its tab opens: the current text, not the one of the snapshot in memory.
    ['GET', /^\/api\/bases\/([^/]+)\/elements\/([^/]+)\/doc$/, 'ver', async (_req, [b, id]) => {
      const ctx = await registry.context(b);
      if (!ctx.model.elements.has(id)) throw httpError(400, `"${id}" não existe na base`, 'E_UNKNOWN_REF');
      const text = await ctx.readDoc(id);
      return { text: text ? plainWikilinks(text) : null };
    }],
    // Only the actions (context menu, double click): from the model in memory, no card.
    ['GET', /^\/api\/bases\/([^/]+)\/elements\/([^/]+)\/actions$/, 'ver', async (_req, [b, id]) => {
      const ctx = await registry.context(b);
      if (!ctx.model.elements.has(id)) throw httpError(400, `"${id}" não existe na base`, 'E_UNKNOWN_REF');
      return { actions: actionsFor(ctx, id) };
    }],
    // The same, knowing the view on screen: its notation is kept by the actions. Sem visão na tela, vale só a `notation`.
    ['POST', /^\/api\/bases\/([^/]+)\/elements\/([^/]+)\/actions$/, 'ver', async (req, [b, id]) => {
      const { spec, notation } = await readObject(req) as { spec?: SpecInput; notation?: Notation };
      if (spec !== undefined && (!spec || typeof spec !== 'object' || Array.isArray(spec))) throw httpError(400, 'spec deve ser uma visão');
      if (notation !== undefined && !['archimate', 'c4'].includes(notation)) throw httpError(400, 'notation deve ser archimate ou c4');
      const ctx = await registry.context(b);
      if (!ctx.model.elements.has(id)) throw httpError(400, `"${id}" não existe na base`, 'E_UNKNOWN_REF');
      return { actions: actionsFor(ctx, id, spec ? currentOf(ctx.model, spec) : notation && { spec: { notation } }) };
    }],
    ['POST', /^\/api\/bases\/([^/]+)\/crossing$/, 'ver', async (req, [b]) => {
      const body = await readJson(req) as Body | null;
      return crossing(await registry.context(b), body?.units);
    }],
    ['POST', /^\/api\/bases\/([^/]+)\/folder$/, 'ver', async (req, [b]) => folderView(await registry.context(b), await readJson(req) as FolderRequest | null ?? undefined)],
    ['POST', /^\/api\/bases\/([^/]+)\/flip$/, 'ver', async (req, [b]) => {
      const { spec } = await readObject(req) as { spec?: SpecInput };
      if (!spec || typeof spec !== 'object' || Array.isArray(spec)) throw httpError(400, 'informe {spec} no corpo');
      return { spec: flipSpec(await registry.context(b), spec) };
    }],
  ];

  const sessions = auth && createSessions(auth);
  const checkPost = (req: IncomingMessage) => checkPostOrigin(req, auth?.publicUrl);
  const authRoutes = auth && createAuthRoutes({ issuer: createIssuer(auth, config?.access ?? {}), sessions: sessions!, audit: audit!, send, checkPost, opens: user => opensAny(authorizer!, user, registry.list().map(b => b.id)) });
  /** Every answer about a base says whether it comes from the last reading, and since when. */
  const markStale = (res: ServerResponse, base: string) => {
    const since = registry.staleSince(base);
    if (since) res.setHeader('x-archlens-stale', since); else res.removeHeader('x-archlens-stale');
  };
  /** Answers a request; `named`: the route it turned out to be. */
  const answer = async (req: IncomingMessage, res: ServerResponse, named: (route: string) => void) => {
    let base: string | undefined; // the one the request is about, once it may be seen
    try {
      if (!hostAllowed(req.headers.host, host, auth?.publicUrl)) throw httpError(403, `Host não permitido: ${req.headers.host ?? '(ausente)'}`);
      const url = new URL(req.url!, 'http://localhost');
      const { pathname } = url;
      if (pathname.startsWith('/auth/')) {
        res.setHeader('cache-control', 'no-store');
        if (authRoutes) { if (authRoutes.has(pathname)) named(pathname); if (await authRoutes(req, res, pathname, url.search)) return; }
        else if (pathname === '/auth/me' && req.method === 'GET') { named(pathname); return send(res, 200, { login: false }); }
        throw httpError(404, 'rota desconhecida');
      }
      if (pathname === '/api' || pathname.startsWith('/api/')) {
        if (req.method === 'POST') checkPost(req);
        if (sessions) {
          res.setHeader('cache-control', 'no-store');
          const user = await sessions.open(req.headers.cookie);
          if (!user) throw httpError(401, 'entre para continuar', 'E_GUI_LOGIN');
          whoOf.set(req, user);
        }
        let wrongMethod = false;
        for (const [method, re, need, fn] of routes) {
          const m = re.exec(pathname);
          if (!m) continue;
          if (req.method !== method) { wrongMethod = true; continue; } // another route may take this path with this method
          named(routeName(re));
          let params: string[];
          try { params = m.slice(1).map(decodeURIComponent); } catch { throw httpError(400, 'URL com codificação inválida'); }
          const user = whoOf.get(req);
          if (user) authorize(need, user, params[0]);
          if (pathname.startsWith('/api/bases/')) {
            base = params[0]!;
            await registry.context(base).catch(() => {}); // one use for the whole request; what is wrong with it is for the route to say
            markStale(res, base);
          }
          const out = await fn(req, params, url, res);
          if (out === STREAMED) return;
          if (base !== undefined) markStale(res, base);
          return send(res, 200, out);
        }
        if (wrongMethod) throw httpError(405, `método ${req.method} não permitido`);
        throw httpError(404, 'rota desconhecida');
      }
      if (staticDir && (req.method === 'GET' || req.method === 'HEAD')) return await serveStatic(res, staticDir, pathname);
      throw httpError(404, 'rota desconhecida');
    } catch (e) {
      if (res.headersSent) return void res.end();
      if (base !== undefined) markStale(res, base);
      if ((e as HttpError).status) return send(res, (e as HttpError).status, { ...clientError(e), ...(e as HttpError).extra });
      if (/^E_/.test((e as CodedError).code ?? '')) return send(res, DRAW_STATUS[(e as CodedError).code!] ?? 400, clientError(e));
      send(res, 500, clientError(e));
    }
  };
  const handler = (req: IncomingMessage, res: ServerResponse) => {
    const t0 = performance.now();
    const done = (route: string) => {
      const ms = performance.now() - t0;
      const status = res.headersSent ? res.statusCode : 499; // nobody waited for an answer
      metrics?.request(req.method!, route, status, ms / 1000);
      return { route, status, ms: Math.round(ms) };
    };
    let path = req.url!;
    try { path = new URL(path, 'http://localhost').pathname; } catch { /* no address: answered as such */ } // as the routes see it
    if (!/^\/(api|auth)(\/|\?|$)/.test(path)) {
      res.on('close', () => done('tela'));
      return answer(req, res, () => {});
    }
    const id = newRequestId();
    let route = NO_ROUTE;
    res.setHeader('x-request-id', id);
    return requests.run({ id, onError: code => metrics?.error(code) }, () => {
      res.on('close', () => {
        const what = done(route);
        if (logsJson()) log.info('pedido', { event: 'request', request: id, method: req.method, ...what, user: whoOf.get(req)?.id, ...(res.writableFinished ? {} : { aborted: true }) });
      });
      return answer(req, res, name => { route = name; });
    });
  };

  const server = createServer(handler);
  try {
    await new Promise<void>((ok, fail) => { server.once('error', fail); server.listen(config?.port ?? 0, host, ok); });
  } catch (e) {
    if (ownRegistry) await registry.close();
    throw e;
  }
  const open = () => { const ok = new Set(registry.list().filter(b => b.ok && !b.lost).map(b => b.id)); return config!.bases.flatMap(b => (b.path !== undefined && ok.has(b.id) ? [b] : [])); };
  const backups = config?.backup && scheduleBackups({ backup: config.backup, ready: registry.ready, bases: open, copied: metrics?.backup });
  let internal: Internal | null = null;
  /** What people reach, and who works for it. */
  const shut = () => {
    const closed = new Promise<void>(done => { server.close(() => done()); });
    server.closeAllConnections?.();
    return Promise.all([closed, backups?.close(), pool.close(), ownRegistry ? registry.close() : null]);
  };
  if (config?.internal) {
    try { internal = await startInternal({ ...config.internal, bases: () => registry.list(), metrics: metrics! }); } catch (e) {
      await shut();
      throw configError(`a porta interna não abriu: ${(e as Error).message}`);
    }
    void registry.ready.then(() => internal!.loaded());
  }
  const { port, address } = server.address() as AddressInfo;
  const url = `http://${host === '127.0.0.1' ? 'localhost' : host}:${port}`;
  return {
    url,
    publicUrl: auth ? auth.publicUrl : url,
    routes: routes.map(([method, path, need]) => ({ method, path, need })),
    address,
    telemetry,
    provider,
    askOff,
    planChatOff,
    ready: registry.ready,
    internal,
    async close(after) {
      internal?.stopping();
      try { await Promise.all([shut(), after]); } finally { await internal?.close(); }
    },
  };
}
