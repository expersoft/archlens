// The planning routes: /plan (the agent, as NDJSON), /plan/open (restore a draft), /plan/preview (draw it),
// /plan/edit (an edit made on screen), /plan/element (a node as the draft leaves it), /plan/apply (write the confirmed
// plan, then what the base keeps up to date), /plan/notes (the interpretation notes) and /plan/outputs (the saved
// document and diagrams, brought up to date).
import { dirname, relative, sep } from 'node:path';
import { Worker } from 'node:worker_threads';
import { newDraft, checkDraft, replanDraft, draftOpsHash, draftBytes, DRAFT_MAX_BYTES, TOO_BIG } from './draft.ts';
import { applyEdit, screenConflicts, findDeltaElement } from './edits.ts';
import { runPlan } from './agent.ts';
import { hideMachinePaths } from '../redact.ts';
import { checkRepo, scrubCredentials } from './repo.ts';
import { ONE_REPO } from './tools.ts';
import {
  normalizeRepoUrl, applyAndDocument, writeNotes, buildDiagrams, openQuestions, describeItem, checkDocText,
  plainWikilinks, docsUnsupported, readOutputs, savedFiles, behindAfter, CORE_WORKER_ARGV,
} from '../../../../scripts/lib/index.ts';
import { buildPreview, previewActions, previewFlip, previewElement } from './preview.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type {
  ApplyStep, BuildError, CodedError, DeliverOptions, Delivery, Documented, OpenedStore, OutputName, Plan, SavedFile, SpecInput,
} from '../../../../scripts/lib/index.ts';
import type { AgentMetrics } from '../ask/agent.ts';
import type { Provider } from '../ask/providers.ts';
import type { Telemetry } from '../ask/telemetry.ts';
import type { BaseContext, Registry } from '../bases.ts';
import type { GuiConfig, PlanConfig } from '../config.ts';
import type { ViewPool } from '../view-pool.ts';
import type { AppliedRound, PlanAnswer, PlanRunError, Turn } from './agent.ts';
import type { ApplyJob, ApplyMessage, RefreshedDocument, WrittenRound } from './apply-worker.ts';
import type { Draft } from './draft.ts';
import type { Edit } from './edits.ts';
import type { PreviewOptions } from './preview.ts';
import type { RepoTarget } from './repo.ts';

/** A body of a request: an object, nothing in it checked yet. */
export type Body = Record<string, unknown>;
/** An error with the HTTP status of the answer; `extra` goes in the body. */
export type HttpError = Error & { status: number; code?: string; extra?: object };
type MakeHttpError = (status: number, message: string, code?: string) => HttpError;
type ReadBody = (req: IncomingMessage, limit?: number) => Promise<unknown>;
/** `params`: the groups of the pattern. What it answers goes out as JSON, but STREAMED: it already wrote the answer. */
export type Route = [method: string, path: RegExp, handler: (req: IncomingMessage, params: string[], url: URL, res: ServerResponse) => unknown];
/** What the routes use of the server. */
export interface ServerHelpers {
  readJson: ReadBody; abortOnClose(res: ServerResponse): AbortController; httpError: MakeHttpError;
  clientError(e: unknown): { error: string; code?: string }; STREAMED: symbol; NDJSON_HEADERS: Record<string, string>;
}
export interface PlanRoutesOptions {
  registry: Registry; provider: Provider; config: GuiConfig & { plan: PlanConfig }; telemetry: Telemetry; h: ServerHelpers;
  applyWorker?: URL; pool: Pick<ViewPool, 'draw' | 'layout'>;
}
/** What became of the diagrams after a write. `error`: none was rebuilt. */
export type Rebuilt = Pick<Delivery, 'available' | 'problems' | 'summarized' | 'failed' | 'reason'>
  & { results: Omit<Delivery['results'][number], 'shot'>[]; error?: string; code?: string };
/** A saved file that is behind the base; `name`: relative to the folder that holds it. */
export interface Behind { output: OutputName; name: string; revision: number | null }

const MESSAGE_MAX = 20000;
const HISTORY_MAX = 40;
const SPECS_MAX = 20;
// A draft (its cap leaves out the plan, about 2.5× the delta) plus the message and the history.
const BODY_MAX = 4 * DRAFT_MAX_BYTES + 256 * 1024;
const APPLIED_LIST_MAX = 5000;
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
const NO_CHROMIUM = 'Chromium indisponível no servidor; rode "npx playwright install chromium" na máquina do servidor';
const BUILD_FAILED: Record<string, string> = { E_BUILD_INVALID: 'o modelo gravado tem erros', E_BUILD_EMPTY: 'nenhuma visão com conteúdo', E_BUILD_VIEW: 'nenhuma visão salva pôde ser desenhada', E_VIEW_CANCELLED: 'o servidor foi encerrado' };
const isObject = (v: unknown): v is Body => v !== null && typeof v === 'object' && !Array.isArray(v);
const SCREEN_CONFLICT = 'O chat quer mudar algo que você editou; responda o aviso antes de aplicar';
/** The core's message without its leading code ("E_X: …"). */
const coreMessage = (e: CodedError) => (e.code && e.message.startsWith(`${e.code}: `) ? e.message.slice(e.code.length + 2) : e.message);

/** A refusal in REFUSALS as a 409 with its GUI message and code; any other error as it is. */
const guiRefusal = (e: unknown) => (Object.hasOwn(REFUSALS, (e as CodedError | undefined)?.code as string) ? Object.assign(new Error(REFUSALS[(e as CodedError).code!]), { status: 409, code: (e as CodedError).code }) : e);

/** Runs a write; a refusal in REFUSALS comes back as 409 with its GUI message and code. */
async function guiWrite<T>(fn: () => T | Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) { throw guiRefusal(e); }
}

const APPLY_WORKER = new URL('./apply-worker.ts', import.meta.url);
const NO_VISUAL_CHECK = 'checagem visual indisponível';

/**
 * A job of apply-worker.ts in a worker thread: `onStep` gets each step it posts; resolves to its result, with `docError` as
 * { code, message }. An exit before the result is an error.
 */
function offThread(url: URL, data: ApplyJob & { plan: Plan }, onStep: (step: ApplyStep) => void): Promise<WrittenRound>;
function offThread(url: URL, data: { path: string }): Promise<RefreshedDocument>;
function offThread(url: URL, data: ApplyJob, onStep?: (step: ApplyStep) => void): Promise<WrittenRound | RefreshedDocument> {
  return new Promise((done, fail) => {
    const w = new Worker(url, { workerData: data, execArgv: CORE_WORKER_ARGV });
    let settled = false;
    w.on('message', (m: ApplyMessage) => {
      if (m.step) return void onStep?.(m.step);
      settled = true;
      if (m.error) fail(Object.assign(new Error(m.error.message), m.error.code ? { code: m.error.code } : {}));
      else done(m.result);
    });
    w.once('error', e => { settled = true; fail(e); });
    w.once('exit', code => { if (!settled) fail(Object.assign(new Error(`a gravação parou antes do fim (código ${code})`), { code: 'E_GUI_APPLY_WORKER' })); });
  });
}

function assertLocal(ctx: Pick<BaseContext, 'store'>): void {
  if (ctx.store?.remote) {
    throw Object.assign(new Error('planejar ainda não funciona numa base gbrain no modo MCP; use a skill archlens-plan'), { status: 409, code: 'E_GUI_PLAN_MCP' });
  }
}

/** Whether planning `draft` needs the base: an empty one has nothing to plan, and it opens even when the store does not answer. */
const needsBase = (draft: unknown): boolean => isObject(draft) && (!!draft.delta || (isObject(draft.edits) && Object.keys(draft.edits).length > 0));

/** The draft from the browser: validated, then planned again over the current base, read once and returned, null for an empty draft (never used as sent). */
async function draftFrom(ctx: BaseContext, raw: unknown) {
  assertLocal(ctx);
  const base = needsBase(raw) ? await ctx.store.read() : null;
  return { ...replanDraft(ctx, checkDraft(raw, ctx, base), base), base };
}

/** The document's path as the user knows it: relative to the folder that holds the base. */
const docName = (store: OpenedStore, doc: string) => relative(dirname(store.locator.path), doc).split(sep).join('/');

/** The saved files a write left behind (`fresh`: those just generated), as the browser gets them. */
const behindOf = (store: OpenedStore, fresh: OutputName[], by?: 'notes'): Behind[] =>
  behindAfter(store, fresh, by).map(({ output, path, revision }: SavedFile) => ({ output, name: docName(store, path), revision }));
/** The outputs just generated: the document when it came out, the diagrams when their build did. */
const freshOf = (doc: unknown, build: Rebuilt | null): OutputName[] => [...(doc ? ['document' as const] : []), ...(build && !build.error ? ['diagrams' as const] : [])];

/** The chat × screen conflicts of a draft still waiting for the user's answer. */
const conflictsOf = (draft: Draft) => screenConflicts(draft.delta, draft.edits ?? {}, draft.kept ?? []);

/** `draft` with the documentation of `id` out of the screen layer (and its "keep mine" answers). */
function dropDoc<D extends Pick<Draft, 'edits' | 'kept'>>(draft: D, id: string): D {
  const entry = draft.edits?.[id];
  if (typeof entry?.doc !== 'string') return draft;
  const { doc: _doc, ...rest } = entry;
  const edits = { ...draft.edits };
  if (Object.keys(rest).length) edits[id] = rest; else delete edits[id];
  return { ...draft, edits, kept: (draft.kept ?? []).filter(k => !(k.id === id && k.field === 'doc')) };
}

const questionsOf = (plan: Plan | null) => (plan ? openQuestions(plan).map(i => ({ key: i.key, class: i.class, question: describeItem(i).split('  → ')[0] })) : []);

/** The views a build summarized or left out, their reasons without the machine's paths. */
const reasonsOf = <V extends { reason?: string }>(list: V[] = []): V[] => list.map(v => (v.reason ? { ...v, reason: hideMachinePaths(v.reason) } : v));

/**
 * The saved diagrams rebuilt with screenshots (`draw`: see renderViews): the quality report and the views that became a map
 * (`summarized`) or were left out (`failed`), without the machine's paths; the original errors go to the log. Never throws.
 */
export async function rebuild(store: Pick<OpenedStore, 'locator' | 'read'>, build: (...args: Parameters<typeof buildDiagrams>) => Promise<Pick<Delivery, 'available' | 'problems' | 'results' | 'summarized' | 'failed'>> = buildDiagrams, { onCheck, draw }: Pick<DeliverOptions, 'onCheck' | 'draw'> = {}): Promise<Rebuilt> {
  const onError = ({ key, error }: { key: string; error: unknown }) => console.error(`archlens: visão "${key}":`, error);
  try {
    const r = await build(store, (await store.read())!, { shots: true, onError, ...(onCheck ? { onCheck } : {}), ...(draw ? { draw } : {}) });
    return { available: r.available, problems: r.problems, results: r.results.map(({ shot: _shot, ...rest }) => rest), summarized: reasonsOf(r.summarized), failed: reasonsOf(r.failed), ...(r.available ? {} : { reason: NO_CHROMIUM }) };
  } catch (e) {
    console.error('archlens: os diagramas não foram regenerados:', e);
    const why = BUILD_FAILED[(e as BuildError).code as string] ?? 'erro inesperado';
    return { available: false, problems: 0, results: [], summarized: [], failed: reasonsOf((e as BuildError).failed), error: `os diagramas não foram regenerados (${why}); a base foi gravada`, ...((e as BuildError).code ? { code: (e as BuildError).code } : {}) };
  }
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

const NOTATIONS = new Set<unknown>(['archimate', 'c4']);

/**
 * Route table entries, to be mounted only when planning is on.
 * `h` brings the server's helpers (readJson, httpError, streaming headers) so this file does not import app.ts. `pool` calculates
 * the views (view-pool.ts).
 */
export function planRoutes({ registry, provider, config, telemetry, h, applyWorker = APPLY_WORKER, pool }: PlanRoutesOptions): Route[] {
  const { readJson, abortOnClose, httpError, clientError, STREAMED, NDJSON_HEADERS } = h;
  const read = (req: IncomingMessage, limit = BODY_MAX) => bodyOf(readJson, req, httpError, limit);
  /**
   * `fn(ctx)` in the turn of the base. The context is taken when the turn comes: a read that was ahead in the queue may
   * have brought another one, and a context taken before the wait would plan over the base as it was.
   */
  const inTurnOf = <T>(b: string, fn: (ctx: BaseContext) => T | Promise<T>): Promise<T> => registry.inTurn(b, () => fn(registry.get(b)));
  /**
   * The draft planned again (`draftOf(ctx)`: the one sent, or a new one), as { ctx, base, out: { draft, warning } }: whoever goes
   * on uses this `ctx` and this `base`. Replanning reads the connector on this thread: in its turn, it does not cross a read in a worker.
   */
  const replan = (b: string, draftOf: (ctx: BaseContext) => unknown) => inTurnOf(b, async ctx => { const { base, ...out } = await draftFrom(ctx, draftOf(ctx)); return { ctx, base, out }; });

  /** Sends events as NDJSON lines, while the browser is there. */
  const sender = (res: ServerResponse) => (ev: object): void => { if (!res.destroyed && !res.writableEnded) res.write(JSON.stringify(ev) + '\n'); };
  /** The saved diagrams rebuilt, in the turn of the base, told as the `views` step and its checks. */
  async function rebuildStep(store: OpenedStore, send: (ev: object) => void): Promise<Rebuilt> {
    send({ type: 'step', step: 'views', state: 'start' });
    const build = await rebuild(store, undefined, { draw: pool.layout, onCheck: ({ done, total, key }) => send({ type: 'check', done, total, key }) });
    // a build that failed is told by the result (build.error), as a document that failed is
    if (!build.error) send({ type: 'step', step: 'views', state: 'done', ...(build.available ? {} : { detail: NO_VISUAL_CHECK }) });
    return build;
  }

  async function plan(req: IncomingMessage, res: ServerResponse, b: string) {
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
    const { ctx, out: replanned } = await replan(b, c => (body.draft === undefined ? newDraft(c) : body.draft));
    const had = replanned.draft.repo;
    if (attach && had && normalizeRepoUrl(had.url) !== normalizeRepoUrl(attach.url)) throw httpError(409, ONE_REPO, 'E_GUI_REPO');

    const ctl = abortOnClose(res);
    res.writeHead(200, NDJSON_HEADERS);
    const write = sender(res);
    const t0 = Date.now();
    let metrics: AgentMetrics = { total: 0, llm: 0, tools: 0, rounds: 0, calls: 0, mode: 'tools', usage: { input: 0, output: 0, cacheRead: 0 } };
    let outcome: string = 'error';
    try {
      const out = await runPlan(ctx, { draft: replanned.draft, message, answer, history, attach, applied }, {
        provider, draw: pool.draw, signal: ctl.signal, emit: write, git: { env: config.env ?? {}, plan: config.plan }, maxRounds: config.plan.maxRounds, timeoutMs: config.plan.timeoutMs, maxTokens: config.plan.maxTokens,
      });
      metrics = out.metrics;
      let { reply } = out;
      if (replanned.warning && !reply.warning) reply = { ...reply, warning: replanned.warning };
      outcome = reply.kind;
      write({ type: 'result', draft: out.draft, reply, previews: out.previews, opsHash: draftOpsHash(out.draft), screenConflicts: conflictsOf(out.draft) });
    } catch (e) {
      metrics = { ...((e as PlanRunError).metrics ?? metrics), total: Date.now() - t0 };
      if ((e as PlanRunError).code !== 'E_LLM_ABORT' || !ctl.signal.aborted) {
        // The work done so far goes back with the error.
        write({ type: 'error', ...clientError(e), draft: (e as PlanRunError).draft ?? replanned.draft, previews: (e as PlanRunError).previews ?? [],
          ...(replanned.warning ? { warning: replanned.warning } : {}) });
      }
    }
    write({ type: 'done', metrics });
    if (!ctl.signal.aborted) {
      telemetry.record({
        at: new Date().toISOString(), base: b, route: 'plan', provider: provider.name, model: provider.model, mode: 'tools', outcome,
        ms: { total: metrics.total, llm: metrics.llm, tools: metrics.tools }, rounds: metrics.rounds, calls: metrics.calls,
        cacheRead: metrics.usage?.cacheRead ?? 0, question: message,
      });
    }
    res.end();
    return STREAMED;
  }

  /** The applied plan as the user sees it: the document by its name, its failure without the machine's paths. */
  const appliedResult = (store: OpenedStore, res: Extract<Documented | WrittenRound, { doc: unknown }>, build: Rebuilt | null) => ({
    entry: res.entry, doc: res.docError ? { error: DOC_FAILED_AFTER_WRITE } : res.doc && docName(store, res.doc), build,
    behind: behindOf(store, freshOf(res.doc, build)), preserved: res.preserved, notesDraftNeeded: true,
    ...(res.commit ? { commit: res.commit } : {}),
  });
  const NOTHING = { entry: null, doc: null, build: null, behind: [], preserved: [], notesDraftNeeded: false };

  /**
   * Plans the draft again over the base as it is now; writes only when its ops are the ones the user confirmed. With
   * `stream: true`, answers NDJSON: the steps (check, write, and doc and views when the base keeps them, with the checks of the views) and then the result,
   * the write running in a worker. A refusal before the stream is an HTTP error, as without it.
   */
  async function apply(req: IncomingMessage, res: ServerResponse, b: string) {
    const { draft, confirm, stream } = await read(req);
    if (typeof confirm !== 'string') throw httpError(400, 'informe em {confirm} o opsHash do plano confirmado');
    assertLocal(registry.get(b));
    await registry.reload(b); // another write may have landed since the last poll
    /** The plan to write: the draft planned again, refused (409 with the new plan) unless it is the one confirmed. */
    const confirmed = async (ctx: BaseContext): Promise<Plan> => {
      const replanned = await draftFrom(ctx, draft);
      const { plan: planned } = replanned.draft;
      const opsHash = draftOpsHash(replanned.draft);
      const conflicts = conflictsOf(replanned.draft);
      if (opsHash === null || opsHash !== confirm) {
        const message = conflicts.length ? SCREEN_CONFLICT : opsHash === null
          ? `o plano não está final; responda as perguntas abertas antes de aplicar${replanned.warning ? ` (${replanned.warning})` : ''}`
          : 'o plano mudou desde a confirmação (a base mudou); revise o plano novo e confirme de novo';
        throw Object.assign(httpError(409, message, 'E_GUI_PLAN_CHANGED'), {
          extra: { draft: replanned.draft, opsHash, questions: questionsOf(planned), screenConflicts: conflicts, ...(replanned.warning ? { warning: replanned.warning } : {}) },
        });
      }
      if (planned!.ops?.length) await guiWrite(() => readOutputs(ctx.store.locator.path)); // an invalid option is refused before the stream opens
      return planned!;
    };
    if (!stream) {
      // One turn from the check to the write: no read of the base gets between them.
      const { store, out } = await inTurnOf(b, async ctx => ({ store: ctx.store, out: await guiWrite(async () => applyAndDocument(ctx.store, await confirmed(ctx))) }));
      if (!out.entry) return NOTHING;
      await registry.reload(b);
      // the base is written: a document that failed is reported, not thrown (the core's error names the machine's paths)
      return appliedResult(store, out, out.outputs.includes('diagrams') ? await registry.inTurn(b, () => rebuild(store, undefined, { draw: pool.layout })) : null);
    }

    const send = sender(res);
    let written = false;
    try {
      // Still one turn from the check to the write, which runs in a worker: nothing on this thread waits for it, and no
      // read of the base gets between them. The stream opens once the plan is checked; a refusal before is an HTTP error.
      const path = config.bases.find(x => x.id === b)!.path;
      const { store, out } = await inTurnOf(b, async ctx => {
        const planned = await confirmed(ctx);
        res.writeHead(200, NDJSON_HEADERS);
        send({ type: 'step', step: 'check', state: 'done' });
        const result = await offThread(applyWorker, { path, plan: planned }, step => {
          if (step.step === 'write' && step.state === 'done') written = true;
          send({ type: 'step', ...step });
        });
        return { store: ctx.store, out: result };
      });
      if (!out.entry) send({ type: 'result', ...NOTHING });
      else {
        await registry.reload(b);
        const build = out.outputs.includes('diagrams') ? await registry.inTurn(b, () => rebuildStep(store, send)) : null;
        send({ type: 'result', ...appliedResult(store, out, build) });
      }
    } catch (e) {
      if (!res.headersSent) throw e;
      const err = guiRefusal(e);
      send({ type: 'error', ...clientError(err), written });
    }
    res.end();
    return STREAMED;
  }

  /**
   * An edit made on screen (over a new draft when none is sent: Navegar before any planning): validated, put in the draft's screen layer and planned again. A documentation equal to the
   * base's leaves the layer (unless the chat proposes another text): it changes nothing.
   */
  async function edit(req: IncomingMessage, b: string) {
    const { draft, edit: e } = await read(req) as { draft?: unknown; edit?: Edit };
    assertLocal(registry.get(b));
    if (!isObject(e) || typeof e.id !== 'string' || !e.id.trim()) throw httpError(400, 'informe a edição em {edit}, com o id do nó');
    const { id } = e;
    const out = await inTurnOf(b, async ctx => {
      assertLocal(ctx);
      const inBase = ctx.model.elements.has(id);
      let baseDoc: string | null = null;
      if (e.op === 'doc') {
        if (!ctx.store.supportsDocs) { const err = docsUnsupported(); throw httpError(400, coreMessage(err), err.code); }
        if (typeof e.text !== 'string') throw httpError(400, `a documentação editada de "${id}" precisa ser texto`, 'E_GUI_DRAFT');
        try { checkDocText(e.text, id); } catch (err) { throw httpError(400, coreMessage(err as CodedError), (err as CodedError).code); }
        if (inBase) baseDoc = await ctx.readDocInTurn(id);
      }
      let base = needsBase(draft) ? await ctx.store.read() : null;
      const checked = checkDraft(draft ?? newDraft(ctx), ctx, base);
      if ((e.op === 'properties' || e.op === 'doc') && !inBase && !findDeltaElement(checked.delta, id)) {
        throw httpError(400, `"${id}" não existe na base nem no rascunho`, 'E_UNKNOWN_REF');
      }
      let next = applyEdit(checked, e, ctx.model.elements.get(id)?.properties ?? {});
      if (e.op === 'doc' && (e.text as string).trim() === (baseDoc ?? '').trim()) {
        const chat = checked.delta?.docs?.find(d => d?.id === id);
        if (!chat || chat.text.trim() === (e.text as string).trim()) next = dropDoc(next, id);
      }
      // the cap the draft is opened with: an edit never leaves a draft that would not open again
      if (draftBytes(next) > DRAFT_MAX_BYTES) throw httpError(400, TOO_BIG, 'E_GUI_DRAFT');
      // applyEdit leaves the plan's state and ops behind: always plan again
      if (!base && needsBase(next)) base = await ctx.store.read();
      return replanDraft(ctx, next, base);
    });
    return { ...out, opsHash: draftOpsHash(out.draft), screenConflicts: conflictsOf(out.draft) };
  }

  /** A node as the draft (a new one when none is sent) leaves it: its card over the preview, its documentation and whether the draft removes it. */
  async function element(req: IncomingMessage, b: string) {
    const { draft, id } = await read(req);
    if (typeof id !== 'string' || !id) throw httpError(400, 'informe o id do elemento');
    const { ctx, base, out: { draft: replanned } } = await replan(b, c => draft ?? newDraft(c));
    const { card, removed, doc: drafted } = previewElement(ctx, replanned, id, base);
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
    const out = await inTurnOf(b, async ctx => {
      assertLocal(ctx);
      const { doc, docError } = await guiWrite(() => writeNotes(ctx.store, Object.fromEntries(given.map(k => [k, body[k]]))));
      return { doc: docError ? { error: DOC_FAILED_AFTER_WRITE } : doc && docName(ctx.store, doc), behind: behindOf(ctx.store, freshOf(doc, null), 'notes') };
    });
    await registry.reload(b);
    return out;
  }

  /**
   * The saved document and diagrams that exist, brought up to date with the base, which is not touched: NDJSON with the
   * steps (doc, views, and the checks of the views) and then the result. What to update comes from the folder, never from
   * the request. One that fails is told in the result and does not stop the other.
   */
  async function outputs(req: IncomingMessage, res: ServerResponse, b: string) {
    await read(req);
    assertLocal(registry.get(b));
    const send = sender(res);
    try {
      await inTurnOf(b, async ({ store }) => {
        const saved = savedFiles(store).map(f => f.output);
        res.writeHead(200, NDJSON_HEADERS);
        let doc: string | { error: string } | null = null;
        if (saved.includes('document')) {
          send({ type: 'step', step: 'doc', state: 'start' });
          try {
            doc = docName(store, (await offThread(applyWorker, { path: store.locator.path })).doc);
            send({ type: 'step', step: 'doc', state: 'done' });
          } catch (e) {
            console.error('archlens: o ARCHITECTURE.md não foi regenerado:', e);
            doc = { error: DOC_FAILED };
          }
        }
        const build = saved.includes('diagrams') ? await rebuildStep(store, send) : null;
        send({ type: 'result', doc, build, behind: behindOf(store, freshOf(typeof doc === 'string', build)) });
      });
    } catch (e) {
      if (!res.headersSent) throw e;
      send({ type: 'error', ...clientError(e) });
    }
    res.end();
    return STREAMED;
  }

  return [
    ['POST', /^\/api\/bases\/([^/]+)\/plan$/, (req, [b], _url, res) => plan(req, res, b)],
    ['POST', /^\/api\/bases\/([^/]+)\/plan\/open$/, async (req, [b]) => {
      const { draft } = await read(req);
      const { out } = await replan(b, () => draft);
      return { ...out, opsHash: draftOpsHash(out.draft), screenConflicts: conflictsOf(out.draft) };
    }],
    ['POST', /^\/api\/bases\/([^/]+)\/plan\/preview$/, async (req, [b], _url, res) => {
      const { signal } = abortOnClose(res);
      const { draft, specs, notation } = await read(req);
      if (specs !== undefined && !(Array.isArray(specs) && specs.every(isObject))) throw httpError(400, 'specs deve ser uma lista de visões');
      if (specs && specs.length > SPECS_MAX) throw httpError(400, `no máximo ${SPECS_MAX} visões por pedido`);
      if (notation !== undefined && !NOTATIONS.has(notation)) throw httpError(400, 'notation deve ser archimate ou c4');
      const { ctx, base, out: { draft: replanned } } = await replan(b, () => draft);
      return { ...(await buildPreview(ctx, replanned, specs as SpecInput[] | undefined, base, { notation, draw: pool.draw, signal } as PreviewOptions)), opsHash: draftOpsHash(replanned), screenConflicts: conflictsOf(replanned) };
    }],
    // Navigation over the preview: the context menu and the notation flip see what the draft adds.
    ['POST', /^\/api\/bases\/([^/]+)\/plan\/actions$/, async (req, [b]) => {
      const { draft, id, spec } = await read(req);
      if (typeof id !== 'string' || !id) throw httpError(400, 'informe o id do elemento');
      if (spec !== undefined && !isObject(spec)) throw httpError(400, 'spec deve ser uma visão');
      const { ctx, base, out } = await replan(b, () => draft);
      return { actions: previewActions(ctx, out.draft, id, base, spec as SpecInput | undefined) };
    }],
    ['POST', /^\/api\/bases\/([^/]+)\/plan\/flip$/, async (req, [b]) => {
      const { draft, spec } = await read(req);
      if (!isObject(spec)) throw httpError(400, 'informe a visão em {spec}');
      const { ctx, base, out } = await replan(b, () => draft);
      return { spec: previewFlip(ctx, out.draft, spec as SpecInput, base) };
    }],
    ['POST', /^\/api\/bases\/([^/]+)\/plan\/edit$/, async (req, [b]) => edit(req, b)],
    ['POST', /^\/api\/bases\/([^/]+)\/plan\/element$/, async (req, [b]) => element(req, b)],
    ['POST', /^\/api\/bases\/([^/]+)\/plan\/apply$/, (req, [b], _url, res) => apply(req, res, b)],
    ['POST', /^\/api\/bases\/([^/]+)\/plan\/notes$/, async (req, [b]) => notes(req, b)],
    ['POST', /^\/api\/bases\/([^/]+)\/plan\/outputs$/, (req, [b], _url, res) => outputs(req, res, b)],
  ];
}
