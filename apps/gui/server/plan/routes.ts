// The planning routes: /plan (the agent, as NDJSON), /plan/open (restore a draft), /plan/preview (draw it),
// /plan/catalog, /view, /find, /folder, /crossing, /actions and /flip (the base as the draft leaves it, browsed),
// /plan/edit (an edit made on screen), /plan/element (a node as the draft leaves it), /plan/apply (write the confirmed
// plan, then what the base keeps up to date), /plan/notes (the interpretation notes) and /plan/outputs (the saved
// document and diagrams, brought up to date).
import { dirname, relative, sep } from 'node:path';
import { conflictsOf, draftOpsHash, DRAFT_MAX_BYTES } from './draft.ts';
import { palette } from './palette.ts';
import { createOpenedDrafts } from './opened.ts';
import { runPlan } from './agent.ts';
import { hideMachinePaths } from '../redact.ts';
import { checkRepo, scrubCredentials } from './repo.ts';
import { isReleased } from './repo-access.ts';
import { ONE_REPO } from './tools.ts';
import {
  normalizeRepoUrl, buildDiagrams, plainWikilinks, savedFiles, behindAfter,
} from '../../../../scripts/lib/index.ts';
import { lineRels } from './line.ts';
import { buildPreview, previewFlip, previewElement } from './preview.ts';
import { browse, draftActions, draftCatalog, draftFind, draftView } from './browse.ts';
import { crossing, currentOf, folderView } from '../navigation.ts';
import { NO_USAGE } from '../ask/providers.ts';
import type { Lines } from '../ndjson.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type {
  BuildError, CodedError, DeliverOptions, Delivery, Docs, OutputName, RawModel, SavedFile, SpecInput,
} from '../../../../scripts/lib/index.ts';
import type { AgentMetrics } from '../ask/agent.ts';
import type { MeteredLlm } from '../ask/metered.ts';
import type { Provider } from '../ask/providers.ts';
import type { Telemetry } from '../ask/telemetry.ts';
import { authorOf } from '../auth/access.ts';
import { log } from '../log.ts';
import type { Capability, User } from '../auth/access.ts';
import type { UsageKind } from '../usage.ts';
import type { Audit, AuditEntry } from '../auth/audit.ts';
import type { StoreView } from '../base-jobs.ts';
import type { BaseContext, Registry } from '../bases.ts';
import type { GuiConfig, PlanConfig } from '../config.ts';
import type { ViewPool } from '../view-pool.ts';
import type { AppliedRound, PlanAnswer, PlanRunError, PlanScreen, Turn } from './agent.ts';
import type { ScreenEdit } from './change.ts';
import type { JobStep, Unconfirmed, WrittenRound } from './jobs.ts';
import type { PreviewOptions } from './preview.ts';
import type { FolderRequest, Notation } from '../navigation.ts';
import type { Browsed } from './browse.ts';
import type { GitSettings, RepoTarget } from './repo.ts';

/** A body of a request: an object, nothing in it checked yet. */
export type Body = Record<string, unknown>;
/** An error with the HTTP status of the answer; `extra` goes in the body. */
export type HttpError = Error & { status: number; code?: string; extra?: object };
type MakeHttpError = (status: number, message: string, code?: string) => HttpError;
type ReadBody = (req: IncomingMessage, limit?: number) => Promise<unknown>;
/** What a route asks of who calls it: a capability in the base (the first group of the pattern), to be logged in, or a server without login. */
export type Need = Capability | 'entrar' | 'sem-login';
/** `params`: the groups of the pattern. What it answers goes out as JSON, but STREAMED: it already wrote the answer. */
export type Route = [method: string, path: RegExp, need: Need, handler: (req: IncomingMessage, params: string[], url: URL, res: ServerResponse) => unknown];
/** What the routes use of the server. */
export interface ServerHelpers {
  readJson: ReadBody; abortOnClose(res: ServerResponse): AbortController; httpError: MakeHttpError;
  clientError(e: unknown): { error: string; code?: string }; STREAMED: symbol; openLines(res: ServerResponse): Lines;
  /** Who sent the request; nobody without login. */
  userOf(req: IncomingMessage): User | undefined;
  /** The model for a request about `base`: what it spends is counted for who sent it. */
  llmOf(req: IncomingMessage, base: string, kind: UsageKind | (() => UsageKind)): MeteredLlm;
}
export interface PlanRoutesOptions {
  registry: Registry; config: GuiConfig & { plan: PlanConfig }; telemetry: Telemetry; h: ServerHelpers;
  pool: Pick<ViewPool, 'draw' | 'layout'>;
  /** Who plans in the conversation; null, with `chatOff` saying why, when nobody does: the screen still edits. */
  provider: Provider | null; chatOff: string | null;
  /** With login: the record of who wrote. */
  audit?: Audit;
}
/** What became of the diagrams after a write. `error`: none was rebuilt. */
export type Rebuilt = Pick<Delivery, 'available' | 'problems' | 'summarized' | 'failed' | 'reason'>
  & { results: Omit<Delivery['results'][number], 'shot'>[]; error?: string; code?: string };
/** A saved file that is behind the base; `name`: relative to the folder that holds it. */
export interface Behind { output: OutputName; name: string; revision: number | null }

export const PLAN_MCP = 'planejar ainda não funciona numa base gbrain no modo MCP; use a skill archlens-plan';
const PLAN_CHANGED = 'E_GUI_PLAN_CHANGED';
const MESSAGE_MAX = 20000;
const HISTORY_MAX = 40;
const SPECS_MAX = 20;
// A draft (its cap leaves out the plan, about 2.5× the delta) plus the message and the history.
const BODY_MAX = 4 * DRAFT_MAX_BYTES + 256 * 1024;
const APPLIED_LIST_MAX = 5000;
const NODES_MAX = 5000;
const QUERY_MAX = 200;
const DOC_FAILED = 'o ARCHITECTURE.md não foi regenerado; rode "archlens doc" na base';
const DOC_FAILED_AFTER_WRITE = `a base foi gravada, mas ${DOC_FAILED}`;
const NOTE_MAX = 200_000;
const NOTE_FIELDS = ['overview', 'notes'];
// The write refusals the user solves by planning again (or by moving the document away): 409, with a GUI message (the
// core's names paths of the machine and CLI commands).
const CHANGED_WHILE_APPLYING = 'a base mudou enquanto o plano era aplicado; nada foi gravado. Revise o plano novo';
const REFUSALS: Record<string, string> = {
  E_STORE_CONFLICT: CHANGED_WHILE_APPLYING,
  E_PLAN_STALE: CHANGED_WHILE_APPLYING,
  E_STORE_DOC_FOREIGN: 'o ARCHITECTURE.md desta base não foi gerado por ela; mova-o ou gere em outro lugar antes de gravar',
  E_STORE_CONFIG: 'a opção "outputs" do archlens.json desta base é inválida; corrija-a antes de gravar',
};
const NO_CHROMIUM = 'sem Chromium no servidor';
const BUILD_FAILED: Record<string, string> = { E_BUILD_INVALID: 'o modelo gravado tem erros', E_BUILD_EMPTY: 'nenhuma visão com conteúdo', E_BUILD_VIEW: 'nenhuma visão salva pôde ser desenhada', E_VIEW_CANCELLED: 'o servidor foi encerrado', E_GUI_CLOSED: 'o servidor foi encerrado' };
const isObject = (v: unknown): v is Body => v !== null && typeof v === 'object' && !Array.isArray(v);
const SCREEN_CONFLICT = 'O chat quer mudar algo que você editou; responda o aviso antes de aplicar';
/** What a database says of a write: in its own words, which are for people, without the code before them. */
const DATABASE_SAYS = new Set(['E_STORE_BUSY', 'E_STORE_DATABASE', 'E_STORE_SCHEMA', 'E_STORE_TEXT', 'E_STORE_UNCERTAIN']);
/** A refusal in REFUSALS as a 409 with its GUI message and code; any other error as it is. */
function guiRefusal(e: unknown): unknown {
  const { code, message } = (e ?? {}) as CodedError;
  if (Object.hasOwn(REFUSALS, code as string)) return Object.assign(new Error(REFUSALS[code!]), { status: 409, code });
  if (!DATABASE_SAYS.has(code!)) return e;
  const said = message.replace(`${code}: `, '');
  return Object.assign(new Error(said[0]!.toUpperCase() + said.slice(1)), { status: code === 'E_STORE_TEXT' ? 409 : 503, code });
}

type Located = Pick<StoreView, 'locator'>;
const NO_VISUAL_CHECK = 'checagem visual indisponível';

function assertLocal(ctx: Pick<BaseContext, 'store'>): void {
  if (ctx.store.mcp) {
    throw Object.assign(new Error(PLAN_MCP), { status: 409, code: 'E_GUI_PLAN_MCP' });
  }
}

/** The document's path as the user knows it: relative to the folder that holds the base. */
const docName = (store: Located, doc: string) => relative(dirname(store.locator.path), doc).split(sep).join('/');

/** The saved files a write left behind (`fresh`: those just generated), as the browser gets them. */
const behindOf = (store: Located, fresh: OutputName[], by?: 'notes'): Behind[] =>
  behindAfter(store, fresh, by).map(({ output, path, revision }: SavedFile) => ({ output, name: docName(store, path), revision }));
/** The outputs just generated: the document when it came out, the diagrams when their build did. */
const freshOf = (doc: unknown, build: Rebuilt | null): OutputName[] => [...(doc ? ['document' as const] : []), ...(build && !build.error ? ['diagrams' as const] : [])];

/** The views a build summarized or left out, their reasons without the machine's paths. */
const reasonsOf = <V extends { reason?: string }>(list: V[] = []): V[] => list.map(v => (v.reason ? { ...v, reason: hideMachinePaths(v.reason) } : v));

/**
 * The saved diagrams rebuilt from `snapshot`, with screenshots (`draw`: see renderViews): the quality report and the views that became a map
 * (`summarized`) or were left out (`failed`), without the machine's paths; the original errors go to the log. Never throws.
 */
export async function rebuild(store: Located, snapshot: { raw: RawModel; docs?: Docs }, build: (...args: Parameters<typeof buildDiagrams>) => Promise<Pick<Delivery, 'available' | 'problems' | 'results' | 'summarized' | 'failed'>> = buildDiagrams, { onCheck, draw }: Pick<DeliverOptions, 'onCheck' | 'draw'> = {}): Promise<Rebuilt> {
  const onError = ({ key, error }: { key: string; error: unknown }) => log.error(`archlens: visão "${key}":`, { error });
  try {
    const r = await build(store, snapshot, { shots: true, onError, ...(onCheck ? { onCheck } : {}), ...(draw ? { draw } : {}) });
    return { available: r.available, problems: r.problems, results: r.results.map(({ shot: _shot, ...rest }) => rest), summarized: reasonsOf(r.summarized), failed: reasonsOf(r.failed), ...(r.available ? {} : { reason: NO_CHROMIUM }) };
  } catch (e) { return notRebuilt(e); }
}
/** What stopped the diagrams as a whole; the original error goes to the log. */
function notRebuilt(e: unknown): Rebuilt {
  log.error('archlens: os diagramas não foram regenerados:', { error: e });
  const why = BUILD_FAILED[(e as BuildError).code as string] ?? 'erro inesperado';
  return { available: false, problems: 0, results: [], summarized: [], failed: reasonsOf((e as BuildError).failed), error: `os diagramas não foram regenerados (${why}); a base foi gravada`, ...((e as BuildError).code ? { code: (e as BuildError).code } : {}) };
}

async function bodyOf(readJson: ReadBody, req: IncomingMessage, httpError: MakeHttpError, limit: number): Promise<Body> {
  const body = await readJson(req, limit);
  if (!isObject(body)) throw httpError(400, 'o corpo deve ser um objeto JSON');
  return body;
}

function historyOf(history: unknown, httpError: MakeHttpError): Turn[] {
  if (history === undefined) return [];
  if (!Array.isArray(history) || history.length > HISTORY_MAX
    || !history.every(m => isObject(m) && (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string' && m.text.length <= MESSAGE_MAX)) {
    throw httpError(400, 'history inválido: use uma lista de { role, text }');
  }
  // a credential typed in a url never reaches the model
  return (history as Turn[]).map(({ role, text }) => ({ role, text: scrubCredentials(text) }));
}

/** The round just applied (its changelog entry), sent with the notes request. */
function appliedOf(applied: unknown, httpError: MakeHttpError): AppliedRound | undefined {
  if (applied === undefined) return undefined;
  const ids = (v: unknown) => Array.isArray(v) && v.length <= APPLIED_LIST_MAX && v.every(x => typeof x === 'string' && x.length <= 500);
  if (!isObject(applied) || typeof applied.summary !== 'string' || applied.summary.length > MESSAGE_MAX
    || !['added', 'changed', 'removed'].every(k => ids(applied[k]))) {
    throw httpError(400, 'applied inválido: use { summary, added, changed, removed }');
  }
  const { summary, added, changed, removed } = applied as unknown as AppliedRound;
  return { summary, added, changed, removed };
}

const isId = (v: unknown): v is string => typeof v === 'string' && v.length <= 500;
/** What the screen shows. An id that is no longer in the base is no error: the model is told, and finds nothing. */
function screenOf(screen: unknown, httpError: MakeHttpError): PlanScreen | undefined {
  if (screen == null) return undefined;
  const ok = (v: unknown, test: (v: unknown) => boolean) => v == null || test(v);
  if (!isObject(screen) || !ok(screen.spec, s => isObject(s) && JSON.stringify(s).length <= MESSAGE_MAX) || !ok(screen.selected, isId)
    || !ok(screen.nodes, n => Array.isArray(n) && n.length <= NODES_MAX && n.every(isId)) || !ok(screen.showing, s => s === 'base' || s === 'draft')) {
    throw httpError(400, 'screen deve ser { spec?, nodes?, selected?, showing? }, com showing "base" ou "draft"');
  }
  const { spec, nodes, selected, showing } = screen as PlanScreen;
  return { spec, nodes, selected, showing: showing ?? undefined };
}

/** The edits that are not about one element. */
const WITHOUT_ID = new Set(['create', 'answer', 'link', 'unlink', 'undo-link']);
/** What a line may stand for, and go through. */
const LINE_RELS = 200, LINE_PATH = 20;
const NOTATIONS = new Set<unknown>(['archimate', 'c4']);

/**
 * Route table entries, to be mounted only when planning is on.
 * `h` brings the server's helpers (readJson, httpError, streaming headers) so this file does not import app.ts. `pool` calculates
 * the views (view-pool.ts).
 */
export function planRoutes({ registry, provider, chatOff, config, telemetry, h, pool, audit }: PlanRoutesOptions): Route[] {
  const { readJson, abortOnClose, httpError, clientError, STREAMED, openLines, userOf } = h;
  /** Who signs what the request writes: the session says it, never the request. */
  const signedBy = (req: IncomingMessage) => { const user = userOf(req); const author = user && authorOf(user); return author ? { author } : {}; };
  /**
   * `write()`, told in the record as soon as it ends: whoever asked may be gone by then. A malformed request or draft
   * wrote nothing and is not told.
   */
  async function audited<T>(req: IncomingMessage, base: string, action: string, write: () => Promise<T>, told: (out: T) => Pick<AuditEntry, 'result' | 'round' | 'commit'>): Promise<T> {
    const user = userOf(req);
    const record = (what: ReturnType<typeof told>) => { audit?.record({ event: 'write', user, base, action, ...what }); };
    let out: T;
    try { out = await write(); } catch (e) {
      const { status, code, uncertain } = e as Partial<HttpError> & { uncertain?: boolean };
      if (status !== 400 && code !== 'E_GUI_DRAFT') record({ result: uncertain ? 'incerto' : code ?? 'erro' });
      throw e;
    }
    record(told(out));
    return out;
  }
  const read = (req: IncomingMessage, limit = BODY_MAX) => bodyOf(readJson, req, httpError, limit);
  const opened = createOpenedDrafts(registry);
  registry.onPark(b => opened.forget(b));
  /** The draft planned again (a new one when `input` has none), over the base as it is. */
  const open = async (b: string, input: { draft?: unknown }) => {
    assertLocal(await registry.context(b));
    return opened.open(b, input);
  };

  /** The saved diagrams rebuilt from the base as it is when their turn comes; with `send`, told as the `views` step and its checks. */
  async function rebuilt(b: string, send: (ev: object) => void = () => {}): Promise<Rebuilt> {
    send({ type: 'step', step: 'views', state: 'start' });
    let build: Rebuilt;
    try {
      const { ctx, out: docs } = await registry.run(b, 'docs', null);
      build = await rebuild(ctx.store, { raw: ctx.raw, docs }, undefined, { draw: pool.layout, onCheck: ({ done, total, key }) => send({ type: 'check', done, total, key }) });
    } catch (e) { build = notRebuilt(e); }
    // a build that failed is told by the result (build.error), as a document that failed is
    if (!build.error) send({ type: 'step', step: 'views', state: 'done', ...(build.available ? {} : { detail: NO_VISUAL_CHECK }) });
    return build;
  }

  /** With login, the server's credentials read only what the config releases to the base: else who edits one base reads the repository of another. */
  const credentialsOf = (b: string, url: string | undefined): Pick<GitSettings, 'credentials'> =>
    (config.auth ? { credentials: url && isReleased(config.plan.repositories, b, url) ? 'server' : 'none' } : {});

  async function plan(req: IncomingMessage, res: ServerResponse, b: string) {
    if (!provider || chatOff) throw httpError(409, `a conversa não pede mudanças neste servidor: ${chatOff}`, 'E_GUI_LLM');
    const body = await read(req);
    const message = typeof body.message === 'string' ? scrubCredentials(body.message.trim()) : undefined;
    if (body.message !== undefined && message === undefined) throw httpError(400, 'message deve ser texto');
    if (message && message.length > MESSAGE_MAX) throw httpError(400, `a mensagem passa de ${MESSAGE_MAX} caracteres`);
    const { answer } = body as { answer?: PlanAnswer };
    if (answer !== undefined && !(isObject(answer) && typeof answer.key === 'string' && typeof answer.resolution === 'string')) {
      throw httpError(400, 'answer deve ser { key, resolution }');
    }
    let attach: RepoTarget | undefined;
    if (body.attach !== undefined) {
      if (!isObject(body.attach)) throw httpError(400, 'attach deve ser { url, ref? }');
      try { attach = checkRepo(body.attach, { allowFileUrls: !!config.plan.allowFileUrls }); } catch (e) { throw httpError(400, (e as CodedError).message, (e as CodedError).code); }
    }
    if (!message && !answer && !attach) throw httpError(400, 'informe a mensagem em {message} ou a resposta em {answer}');
    // `history` holds the prior turns only; the current text goes only in `message` (the agent adds it itself).
    const history = historyOf(body.history, httpError);
    const applied = appliedOf(body.applied, httpError);
    const screen = screenOf(body.screen, httpError);
    if (body.chosen != null && !isId(body.chosen)) throw httpError(400, 'chosen deve ser o id de um elemento');
    let kind: UsageKind = 'ask'; // until the round is more than a question
    const llm = h.llmOf(req, b, () => kind);
    llm.check();
    const ctl = abortOnClose(res); // before the base is waited for: whoever leaves meanwhile spends no LLM
    const { ctx, ...replanned } = await open(b, body.draft === undefined ? {} : { draft: body.draft });
    const had = replanned.draft.repo;
    if (attach && had && normalizeRepoUrl(had.url) !== normalizeRepoUrl(attach.url)) throw httpError(409, ONE_REPO, 'E_GUI_REPO');

    const { write, end } = openLines(res);
    const t0 = Date.now();
    let metrics: AgentMetrics = { total: 0, llm: 0, tools: 0, rounds: 0, calls: 0, mode: 'tools', usage: NO_USAGE };
    let outcome: string = 'error';
    let asked = false;
    try {
      const out = await runPlan(ctx, { draft: replanned.draft, message, answer, history, attach, applied, screen, chosen: body.chosen ?? undefined }, {
        onChange: () => { kind = 'plan'; },
        provider: llm.provider, stop: llm.stop, draw: pool.draw, signal: ctl.signal, emit: write, git: { env: config.env ?? {}, plan: config.plan, ...credentialsOf(b, attach?.url ?? replanned.draft.repo?.url) }, maxRounds: config.plan.maxRounds, timeoutMs: config.plan.timeoutMs, maxTokens: config.plan.maxTokens,
      });
      ({ metrics, asked } = out);
      let { reply } = out;
      if (replanned.warning && !reply.warning) reply = { ...reply, warning: replanned.warning };
      outcome = reply.kind;
      write({ type: 'result', draft: out.draft, reply, previews: out.previews, opsHash: draftOpsHash(out.draft), screenConflicts: conflictsOf(out.draft), ...out.view });
    } catch (e) {
      asked = !!(e as PlanRunError).asked;
      metrics = { ...((e as PlanRunError).metrics ?? metrics), total: Date.now() - t0 };
      if ((e as PlanRunError).code !== 'E_LLM_ABORT' || !ctl.signal.aborted) {
        // The work done so far goes back with the error.
        write({ type: 'error', ...clientError(e), draft: (e as PlanRunError).draft ?? replanned.draft, previews: (e as PlanRunError).previews ?? [],
          ...(replanned.warning ? { warning: replanned.warning } : {}) });
      }
    }
    write({ type: 'done', metrics, ...llm.quota() });
    if (!ctl.signal.aborted) {
      telemetry.record({
        at: new Date().toISOString(), base: b, route: 'plan', ...(asked ? { asked: true as const } : {}), provider: provider.name, model: provider.model, mode: 'tools', outcome,
        ms: { total: metrics.total, llm: metrics.llm, tools: metrics.tools }, rounds: metrics.rounds, calls: metrics.calls,
        cacheRead: metrics.usage?.cacheRead ?? 0, question: message,
      });
    }
    end();
    return STREAMED;
  }

  const NOTHING = { entry: null, doc: null, build: null, behind: [], preserved: [], notesDraftNeeded: false };
  /** The applied plan as the user sees it, its diagrams rebuilt when the base keeps them: the document by its name, its failure without the machine's paths. */
  async function appliedResult(b: string, store: StoreView, round: WrittenRound, send?: (ev: object) => void) {
    if (!round.entry) return NOTHING;
    const build = round.outputs.includes('diagrams') ? await registry.building(b, () => rebuilt(b, send)) : null;
    return {
      // the base is written: a document that failed is reported, not thrown
      entry: round.entry, doc: round.docError ? { error: DOC_FAILED_AFTER_WRITE } : round.doc && docName(store, round.doc), build,
      behind: behindOf(store, freshOf(round.doc, build)), preserved: round.preserved, notesDraftNeeded: !!provider && !chatOff,
      ...(round.commit ? { commit: round.commit } : {}),
    };
  }
  /** The 409 of a plan that is not the one confirmed, with the new one to review. */
  function unconfirmed(refused: Unconfirmed): HttpError {
    const message = refused.screenConflicts.length ? SCREEN_CONFLICT : refused.opsHash === null
      ? `o plano não está final; responda as perguntas abertas antes de aplicar${refused.warning ? ` (${refused.warning})` : ''}`
      : 'o plano mudou desde a confirmação (a base mudou); revise o plano novo e confirme de novo';
    return Object.assign(httpError(409, message, PLAN_CHANGED), { extra: refused });
  }

  /**
   * Plans the draft again over the base as it is now; writes only when its ops are the ones the user confirmed: one job of
   * the base, so nothing gets between the check and the write. With `stream: true`, answers NDJSON: the steps (check, write,
   * and doc and views when the base keeps them, with the checks of the views) and then the result. The stream opens once the
   * plan is checked: a refusal before is an HTTP error, as without it.
   */
  async function apply(req: IncomingMessage, res: ServerResponse, b: string) {
    const { draft, confirm, stream } = await read(req);
    if (typeof confirm !== 'string') throw httpError(400, 'informe em {confirm} o opsHash do plano confirmado');
    assertLocal(await registry.context(b));
    let lines: Lines | undefined; // once there is something to tell: until then, a refusal has its own status
    const send = (ev: object) => lines?.write(ev);
    let written = false;
    const onStep = (step: JobStep) => {
      if (step.step === 'check') lines ??= openLines(res);
      if (step.step === 'write' && step.state === 'done') written = true;
      send({ type: 'step', ...step });
    };
    try {
      const { store, out: { refused, round } } = await audited(req, b, 'apply',
        () => registry.write(b, 'apply', { draft, confirm, ...signedBy(req) }, stream ? { onStep } : {}),
        ({ out }) => (out.refused ? { result: PLAN_CHANGED } : !out.round.entry ? { result: 'sem-mudanca' }
          : { result: 'ok', round: out.round.entry.id, ...(out.round.commit ? { commit: out.round.commit } : {}) }));
      if (refused) throw unconfirmed(refused);
      const result = await appliedResult(b, store, round, stream ? send : undefined);
      if (!stream) return result;
      send({ type: 'result', ...result });
    } catch (e) {
      const err = guiRefusal(e);
      if (!lines) throw err;
      send({ type: 'error', ...clientError(err), written });
    }
    lines?.end();
    return STREAMED;
  }

  /** An edit made on screen, over a new draft when none is sent (the first edit). */
  async function edit(req: IncomingMessage, b: string) {
    const { draft, edit: e } = await read(req);
    assertLocal(await registry.context(b));
    if (!isObject(e) || typeof e.op !== 'string') throw httpError(400, 'informe a edição em {edit}, com a operação em {op}');
    if (!WITHOUT_ID.has(e.op) && (typeof e.id !== 'string' || !e.id.trim())) throw httpError(400, 'informe a edição em {edit}, com o id do nó');
    const { out } = await registry.run(b, 'edit', { draft, edit: e as unknown as ScreenEdit });
    return { ...out, opsHash: draftOpsHash(out.draft), screenConflicts: conflictsOf(out.draft) };
  }

  /** What excluding or retiring an element takes with it, over the draft (the base, when none is sent). */
  async function impact(req: IncomingMessage, b: string) {
    const { draft, id, action } = await read(req);
    if (typeof id !== 'string' || !id.trim()) throw httpError(400, 'informe o id do elemento');
    if (action !== 'remove' && action !== 'retired') throw httpError(400, 'action deve ser remove ou retired');
    assertLocal(await registry.context(b));
    return (await registry.run(b, 'impact', { draft, id, action })).out;
  }

  /** What may link two elements, over the draft. */
  async function link(req: IncomingMessage, b: string) {
    const { draft, from, to } = await read(req);
    if (typeof from !== 'string' || !from.trim() || typeof to !== 'string' || !to.trim()) throw httpError(400, 'informe a origem e o destino da ligação');
    assertLocal(await registry.context(b));
    return (await registry.run(b, 'link', { draft, from, to })).out;
  }

  /** The relationships a line of a view stands for, over the draft. */
  async function line(req: IncomingMessage, b: string) {
    const { draft, rels, path = [] } = await read(req);
    const ids = (v: unknown, max: number): v is string[] => Array.isArray(v) && v.length <= max && v.every(x => typeof x === 'string');
    if (!ids(rels, LINE_RELS) || !ids(path, LINE_PATH) || rels.length + path.length === 0) throw httpError(400, 'informe as relações da linha');
    const { ctx, draft: now, changed, preview } = await open(b, draft == null ? {} : { draft });
    return lineRels(ctx.model, now, changed ? await preview() : null, rels, path);
  }

  /** A node as the draft (a new one when `input` has none) leaves it: its card over the preview, its documentation and whether the draft removes it. */
  async function element(req: IncomingMessage, b: string) {
    const { draft, id } = await read(req);
    if (typeof id !== 'string' || !id) throw httpError(400, 'informe o id do elemento');
    const { ctx, draft: replanned, changed, preview } = await open(b, draft == null ? {} : { draft });
    const previewed = changed ? await preview() : null;
    const { card, removed, doc: drafted } = previewElement(ctx, previewed, replanned, id);
    // the draft's text, else the base's read now (not the snapshot in memory); `docRaw` as written (what the editor
    // loads), `doc` with its wikilinks as names (what is shown)
    let raw = drafted ?? null;
    if (drafted === undefined && ctx.store.supportsDocs && ctx.model.elements.has(id)) raw = await ctx.readDoc(id);
    const docRaw = raw || null;
    return { card, doc: docRaw ? plainWikilinks(docRaw) : null, docRaw, docs: !!ctx.store.supportsDocs, removed };
  }

  async function notes(req: IncomingMessage, b: string) {
    const body = await read(req);
    const given = NOTE_FIELDS.filter(k => body[k] !== undefined);
    if (!given.length) throw httpError(400, 'informe as notas em {overview} e/ou {notes}');
    for (const k of given) {
      if (typeof body[k] !== 'string') throw httpError(400, `${k} deve ser texto`);
      if ((body[k] as string).length > NOTE_MAX) throw httpError(400, `${k} passa de ${NOTE_MAX} caracteres`);
    }
    assertLocal(await registry.context(b));
    try {
      const { store, out: { doc, docError } } = await audited(req, b, 'notes',
        () => registry.write(b, 'writeNotes', { notes: Object.fromEntries(given.map(k => [k, body[k]])), ...signedBy(req) }), () => ({ result: 'ok' }));
      return { doc: docError ? { error: DOC_FAILED_AFTER_WRITE } : doc && docName(store, doc), behind: behindOf(store, freshOf(doc, null), 'notes') };
    } catch (e) { throw guiRefusal(e); }
  }

  /**
   * The saved document and diagrams that exist, brought up to date with the base, which is not touched: NDJSON with the
   * steps (doc, views, and the checks of the views) and then the result. What to update comes from the folder, never from
   * the request. One that fails is told in the result and does not stop the other.
   */
  async function outputs(req: IncomingMessage, res: ServerResponse, b: string) {
    await read(req);
    assertLocal(await registry.context(b));
    let lines: Lines | undefined; // once there is something to tell: until then, a refusal has its own status
    const send = (ev: object) => lines?.write(ev);
    try {
      await audited(req, b, 'outputs', () => registry.building(b, async () => {
        const { ctx: { store } } = await registry.run(b, 'refresh', null); // the files are compared with what is there now
        const saved = savedFiles(store).map(f => f.output);
        lines = openLines(res);
        let doc: string | { error: string } | null = null;
        if (saved.includes('document')) {
          send({ type: 'step', step: 'doc', state: 'start' });
          try {
            doc = docName(store, (await registry.write(b, 'document', null)).out.doc);
            send({ type: 'step', step: 'doc', state: 'done' });
          } catch (e) {
            log.error('archlens: o ARCHITECTURE.md não foi regenerado:', { error: e });
            doc = { error: DOC_FAILED };
          }
        }
        const build = saved.includes('diagrams') ? await rebuilt(b, send) : null;
        send({ type: 'result', doc, build, behind: behindOf(store, freshOf(typeof doc === 'string', build)) });
        return !saved.length ? 'sem-mudanca' : (doc && typeof doc !== 'string') || build?.error ? 'erro' : 'ok';
      }), result => ({ result }));
    } catch (e) {
      if (!lines) throw e;
      send({ type: 'error', ...clientError(e) });
    }
    lines?.end();
    return STREAMED;
  }

  /** A route of the base, answered over the draft in the body. */
  const browsing = (name: string, answer: (over: Browsed, body: Body, res: ServerResponse) => unknown): Route =>
    ['POST', new RegExp(`^/api/bases/([^/]+)/plan/${name}$`), 'planejar', async (req, [b], _url, res) => {
      const body = await read(req);
      return answer(await browse(await open(b, { draft: body.draft })), body, res);
    }];

  return [
    ['POST', /^\/api\/bases\/([^/]+)\/plan$/, 'planejar', (req, [b], _url, res) => plan(req, res, b)],
    ['POST', /^\/api\/bases\/([^/]+)\/plan\/open$/, 'planejar', async (req, [b]) => {
      const { draft } = await read(req);
      const { draft: replanned, warning } = await open(b, { draft });
      return { draft: replanned, ...(warning ? { warning } : {}), opsHash: draftOpsHash(replanned), screenConflicts: conflictsOf(replanned) };
    }],
    ['POST', /^\/api\/bases\/([^/]+)\/plan\/preview$/, 'planejar', async (req, [b], _url, res) => {
      const { signal } = abortOnClose(res);
      const { draft, specs, notation } = await read(req);
      if (specs !== undefined && !(Array.isArray(specs) && specs.every(isObject))) throw httpError(400, 'specs deve ser uma lista de visões');
      if (specs && specs.length > SPECS_MAX) throw httpError(400, `no máximo ${SPECS_MAX} visões por pedido`);
      if (notation !== undefined && !NOTATIONS.has(notation)) throw httpError(400, 'notation deve ser archimate ou c4');
      const { draft: replanned, preview } = await open(b, { draft });
      return { ...(await buildPreview(await preview(), replanned, specs as SpecInput[] | undefined, { notation, draw: pool.draw, signal } as PreviewOptions)), opsHash: draftOpsHash(replanned), screenConflicts: conflictsOf(replanned) };
    }],
    // Navigation over the preview: the context menu and the notation flip see what the draft adds.
    ['POST', /^\/api\/bases\/([^/]+)\/plan\/actions$/, 'planejar', async (req, [b]) => {
      const { draft, id, spec, notation } = await read(req);
      if (typeof id !== 'string' || !id) throw httpError(400, 'informe o id do elemento');
      if (spec !== undefined && !isObject(spec)) throw httpError(400, 'spec deve ser uma visão');
      if (notation !== undefined && !NOTATIONS.has(notation)) throw httpError(400, 'notation deve ser archimate ou c4');
      const over = await browse(await open(b, { draft }));
      return { actions: draftActions(over, id, spec ? currentOf(over.nav.model, spec as SpecInput) : notation ? { spec: { notation: notation as Notation } } : undefined) };
    }],
    browsing('find', (over, { q, ends }) => {
      if (typeof q !== 'string' || q.length > QUERY_MAX) throw httpError(400, `q deve ser um texto de até ${QUERY_MAX} caracteres`);
      return draftFind(over, q, ends === true);
    }),
    browsing('folder', (over, body) => folderView(over.nav, body as FolderRequest)),
    browsing('crossing', (over, { units }) => crossing(over.nav, units)),
    browsing('catalog', over => draftCatalog(over)),
    browsing('view', (over, { spec, answer }, res) => {
      if (!isObject(spec)) throw httpError(400, 'informe a visão em {spec}');
      return draftView(over, spec as SpecInput, { answer: answer === true, draw: pool.draw, signal: abortOnClose(res).signal });
    }),
    ['POST', /^\/api\/bases\/([^/]+)\/plan\/flip$/, 'planejar', async (req, [b]) => {
      const { draft, spec } = await read(req);
      if (!isObject(spec)) throw httpError(400, 'informe a visão em {spec}');
      const { preview } = await open(b, { draft });
      return { spec: previewFlip(await preview(), spec as SpecInput) };
    }],
    ['POST', /^\/api\/bases\/([^/]+)\/plan\/edit$/, 'planejar', async (req, [b]) => edit(req, b)],
    ['POST', /^\/api\/bases\/([^/]+)\/plan\/link$/, 'planejar', async (req, [b]) => link(req, b)],
    ['POST', /^\/api\/bases\/([^/]+)\/plan\/line$/, 'planejar', async (req, [b]) => line(req, b)],
    ['POST', /^\/api\/bases\/([^/]+)\/plan\/impact$/, 'planejar', async (req, [b]) => impact(req, b)],
    ['GET', /^\/api\/bases\/([^/]+)\/plan\/palette$/, 'planejar', async () => palette()],
    ['POST', /^\/api\/bases\/([^/]+)\/plan\/element$/, 'planejar', async (req, [b]) => element(req, b)],
    ['POST', /^\/api\/bases\/([^/]+)\/plan\/apply$/, 'aplicar', (req, [b], _url, res) => apply(req, res, b)],
    ['POST', /^\/api\/bases\/([^/]+)\/plan\/notes$/, 'aplicar', async (req, [b]) => notes(req, b)],
    ['POST', /^\/api\/bases\/([^/]+)\/plan\/outputs$/, 'aplicar', (req, [b], _url, res) => outputs(req, res, b)],
  ];
}
