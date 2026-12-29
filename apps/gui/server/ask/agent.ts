// The search agent: drives a provider through the tools until a validated final answer, within round/time ceilings.
import { compactCatalog, relationsDigest, userMessage, loadPrompt } from './context.ts';
import { ALL_TOOLS, QUERY_TOOLS, runTool, finalize } from './tools.ts';
import { abortError, combine, raceAbort } from './abort.ts';
import { addUsage, NO_USAGE } from './providers.ts';
import type { CodedError, SpecInput } from '../../../../scripts/lib/index.ts';
import type { BaseContext } from '../bases.ts';
import type { AskRequest } from './context.ts';
import type { Message, Provider, Reply, ToolReply, Usage } from './providers.ts';
import type { AskResult, BestView, DrawAlerts, FinalResult, ToolInput, ToolResult } from './tools.ts';

/** What the agents tell while they work, for the screen. */
export type AgentEvent = { type: 'stage'; stage: string } | { type: 'tool'; name: string; ok: boolean; ms: number };
/** What an answer took. Times in ms. */
export interface AgentMetrics { total: number; llm: number; tools: number; rounds: number; calls: number; mode: 'tools' | 'json'; usage: Usage }
export interface AskOptions {
  provider: Provider; draw: DrawAlerts; maxRounds?: number; maxHistory?: number; timeoutMs?: number; signal?: AbortSignal; emit?: (event: AgentEvent) => void;
  /** Asked before each call to the model: the reason to end here, if any. */
  stop?: () => string | undefined;
}

const REMINDER = 'Responda chamando show_view, show_element ou clarify.';
const FINAL_NAMES = ['show_view', 'show_element', 'clarify'];
const isQuery = (name: string) => QUERY_TOOLS.some(t => t.name === name);

// First balanced `{...}` in the text (strings respected), parsed.
function firstJson(text: string): ToolInput {
  for (let i = text.indexOf('{'); i >= 0; i = text.indexOf('{', i + 1)) {
    let depth = 0, inStr = false;
    for (let j = i; j < text.length; j++) {
      const c = text[j];
      if (inStr) { if (c === '\\') j++; else if (c === '"') inStr = false; }
      else if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) {
        try { return JSON.parse(text.slice(i, j + 1)); } catch { break; }
      }
    }
  }
  throw new Error('a resposta não tem um objeto JSON válido');
}

/** `draw`: see tryViewTool; required. Once the search began, what it throws brings `metrics`. */
export async function runAsk(ctx: BaseContext, req: AskRequest,
  { provider, maxRounds = 4, maxHistory, timeoutMs = 45000, signal, emit = () => {}, draw, stop }: AskOptions = {} as AskOptions): Promise<{ result: AskResult; metrics: AgentMetrics }> {
  if (typeof draw !== 'function') throw new TypeError('runAsk: informe draw (o do pool, ou drawHere)');
  const t0 = Date.now();
  const mode = provider.tools ? 'tools' : 'json';
  const metrics: AgentMetrics = { total: 0, llm: 0, tools: 0, rounds: 0, calls: 0, mode, usage: NO_USAGE };
  const catalog = compactCatalog(ctx).text;
  const system = mode === 'tools'
    ? [loadPrompt({ mode: 'tools' }), catalog]
    : [loadPrompt({ mode: 'json' }), `${catalog}\n\n## Relações\n${relationsDigest(ctx)}`];
  const conv = provider.open({ system, tools: mode === 'tools' ? ALL_TOOLS : null });
  const { ctl, done } = combine(signal, timeoutMs);
  let best: BestView | null = null;
  const finish = (result: AskResult, warning?: string) => {
    metrics.total = Date.now() - t0;
    return { result: warning ? { ...result, warning } : result, metrics };
  };
  const ceiling = (reason: string) => best
    ? finish({ kind: 'view', spec: best.spec }, `${reason}: melhor resultado obtido`)
    : finish({ kind: 'none' }, reason);
  const roundsReason = () => `teto de ${maxRounds} rodadas`;
  const timeReason = () => `teto de ${Math.round(timeoutMs / 1000)} s`;

  const send = async (input: Message) => {
    metrics.rounds++;
    let reply: Reply;
    try { reply = await raceAbort(conv.send(input, { signal: ctl.signal }), ctl.signal); }
    catch (e) {
      if (ctl.signal.aborted) throw abortError();
      throw e;
    }
    metrics.llm += reply.ms ?? 0;
    metrics.usage = addUsage(metrics.usage, reply.usage);
    return reply;
  };

  try {
    emit({ type: 'stage', stage: 'interpretando' });
    let input: Message = { text: userMessage(req, ctx, { maxHistory }) };
    let jsonRetried = false;
    while (metrics.rounds < maxRounds) {
      const halt = stop?.();
      if (halt) return ceiling(halt);
      const reply = await send(input);

      if (mode === 'json') {
        let failure: string;
        try {
          const obj = firstJson(reply.text ?? '');
          const name = FINAL_NAMES.find(n => n in obj);
          if (!name) throw new Error('o objeto não traz show_view, show_element nem clarify');
          emit({ type: 'stage', stage: 'montando a visão' });
          const out = finalize(ctx, name, obj[name]);
          if (out.ok) return finish(out.result);
          failure = out.content;
        } catch (e) { failure = (e as Error).message; }
        if (jsonRetried) return finish({ kind: 'none' }, `sem resposta válida: ${failure}`);
        jsonRetried = true;
        input = { text: `Resposta inválida: ${failure}. Responda de novo só com o objeto JSON.` };
        continue;
      }

      if (!reply.calls.length) {
        input = { text: REMINDER };
        continue;
      }
      const results: ToolReply[] = [];
      let final: AskResult | null = null;
      for (const call of reply.calls) {
        metrics.calls++;
        const s = Date.now();
        let out: ToolResult | FinalResult;
        if (isQuery(call.name)) {
          emit({ type: 'stage', stage: 'consultando a base' });
          out = await runTool(ctx, call.name, call.input, { signal: ctl.signal, draw });
          if (out.best) best = out.best;
        } else {
          emit({ type: 'stage', stage: 'montando a visão' });
          out = finalize(ctx, call.name, call.input);
          if (!out.ok && call.name === 'show_view' && /confirmLarge/.test(out.content)) {
            const spec = (call.input as ToolInput | undefined)?.spec ?? ctx.model.views.find(v => v.key === (call.input as ToolInput | undefined)?.view);
            if (spec && typeof spec === 'object') best = { spec: ((call.input as ToolInput | undefined)?.spec ? { key: 'ask', ...spec } : spec) as SpecInput };
          }
          if (out.ok && !final) final = out.result;
        }
        const ms = Date.now() - s;
        metrics.tools += ms;
        emit({ type: 'tool', name: call.name, ok: out.ok, ms });
        results.push({ id: call.id, content: out.content ?? 'ok', ...(out.ok ? {} : { isError: true }) });
      }
      if (final) return finish(final);
      input = { results };
    }
    return ceiling(roundsReason());
  } catch (e) {
    if ((e as CodedError).code === 'E_LLM_ABORT' && ctl.timedOut && !signal?.aborted) return ceiling(timeReason());
    (e as { metrics?: AgentMetrics }).metrics = metrics; // what was spent before the failure still reaches the `done` event
    throw e;
  } finally { done(); }
}
