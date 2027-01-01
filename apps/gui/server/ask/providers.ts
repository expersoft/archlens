// LLM providers behind one interface: Anthropic (official SDK) and OpenAI-compatible (fetch).
// The API key and secret header values never appear in errors (see `redact`).
import { shownName } from '../envfile.ts';
import Anthropic from '@anthropic-ai/sdk';
import type { ClientOptions } from '@anthropic-ai/sdk';
import type { CodedError } from '../../../../scripts/lib/index.ts';
import type { LlmConfig } from '../config.ts';
import type { Env } from '../envfile.ts';
import type { TimedController } from './abort.ts';
import type { Tool } from './tools.ts';

/** A tool the model asked for. `input` is what it wrote: each tool checks its own. */
export interface ToolCall { id: string; name: string; input: unknown }
/** What a tool answered to the call `id`. */
export interface ToolReply { id: string; content: string; isError?: boolean }
/** What goes to the model in one turn: a text, or the answers to all the calls of the last reply. */
export type Message = { text: string } | { results: ToolReply[] };
/** `input`: what neither came from the cache nor was written to it, whatever the provider calls input. */
export interface Usage { input: number; output: number; cacheRead: number; cacheWrite: number }
export const NO_USAGE: Readonly<Usage> = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
export const addUsage = (a: Usage, b?: Partial<Usage>): Usage => ({
  input: a.input + (b?.input ?? 0), output: a.output + (b?.output ?? 0), cacheRead: a.cacheRead + (b?.cacheRead ?? 0), cacheWrite: a.cacheWrite + (b?.cacheWrite ?? 0) });
/** What counts for every ceiling: reading the cache costs little, and stays out. */
export const billed = (u: Usage): number => u.input + u.cacheWrite + u.output;
/** What a call that failed spent: known, or `unknown` when it was sent and nobody told. Absent: nothing. */
export type SpentError = CodedError & { spent?: Usage | 'unknown' };
/** `usage`: absent when the provider does not tell it. */
export interface Reply { text?: string; calls: ToolCall[]; ms?: number; usage?: Usage }
/** It keeps the turns: `send` gets only the new one. */
export interface Conversation { send(input: Message, opts?: { signal?: AbortSignal }): Promise<Reply> }
/** `tools`: null in JSON mode. */
export interface OpenOptions { system: string[]; tools: Tool[] | null }
/** `tools`: the model accepts tools; without them the search runs in JSON mode. */
export interface Provider { name: string; model: string; tools: boolean; open(opts: OpenOptions): Conversation }

type Fetch = typeof globalThis.fetch;
type Auth = NonNullable<LlmConfig['auth']>;
/** The `llm` block with its defaults and the credentials read. `secrets`: the values that no message may show. */
interface Settings {
  provider: LlmConfig['provider']; model: string; effort: string; endpoint: string; auth: Auth;
  headers: Record<string, string>; query: Record<string, string>; tools: boolean; timeoutMs: number;
  /** Null only with `auth: 'none'`. */
  key: string | null; extra: Record<string, string>; secrets: string[];
}

const configError = (message: string) => Object.assign(new Error(message), { code: 'E_GUI_CONFIG' });
const llmError = (code: string, message: string): CodedError => Object.assign(new Error(message), { code });
const BODY_LIMIT = 300;
const MAX_TOKENS = 8000;
const DEFAULTS: Record<LlmConfig['provider'], { model: string | null; auth: Auth; apiKeyEnv: string; endpoint: string }> = {
  anthropic: { model: 'claude-haiku-5-5', auth: 'x-api-key', apiKeyEnv: 'ANTHROPIC_API_KEY', endpoint: 'https://api.anthropic.com' },
  openai: { model: null, auth: 'bearer', apiKeyEnv: 'OPENAI_API_KEY', endpoint: 'https://api.openai.com/v1' },
};

// Replaces each secret, raw and JSON-escaped (a body may carry it escaped).
export const redact = (text: unknown, secrets: (string | null | undefined)[]): string =>
  (secrets.filter(Boolean) as string[]).flatMap(s => [s, JSON.stringify(s).slice(1, -1)]).reduce((t, s) => t.split(s).join('***'), String(text));

const httpError = (status: number, body: string, secrets: string[]) =>
  llmError('E_LLM_HTTP', `o provedor de LLM respondeu ${status}: ${redact(body, secrets).slice(0, BODY_LIMIT)}`);
const abortError = () => llmError('E_LLM_ABORT', 'busca cancelada');

function resolveConfig(cfg: LlmConfig, env: Env): Settings {
  const d = DEFAULTS[cfg.provider];
  if (!d) throw configError(`llm.provider deve ser "anthropic" ou "openai" (recebido: ${cfg.provider})`);
  const c = {
    provider: cfg.provider, model: cfg.model ?? d.model, effort: cfg.effort ?? 'low', endpoint: (cfg.endpoint ?? d.endpoint).replace(/\/+$/, ''),
    auth: cfg.auth ?? d.auth, headers: cfg.headers ?? {}, query: cfg.query ?? {},
    tools: cfg.tools ?? true, timeoutMs: cfg.timeoutMs ?? 45000,
  } as Settings; // the model is checked and the credentials come in below
  if (!c.model) throw configError('defina llm.model para o provedor openai');
  const need = (name: string): string => {
    // `missing` marks a credential gap (not a malformed config): a config file may then start with the search off.
    if (!env[name]) throw Object.assign(configError(`defina ${shownName(name) ?? 'a variável citada em llm'} (ambiente ou .env) para a busca em texto`), { missing: name });
    return env[name]!;
  };
  c.key = c.auth === 'none' ? null : need(cfg.apiKeyEnv ?? d.apiKeyEnv);
  c.extra = {};
  for (const [header, variable] of Object.entries(cfg.headersEnv ?? {})) c.extra[header] = need(variable);
  c.secrets = [c.key, ...Object.values(c.extra)].filter(Boolean) as string[];
  return c;
}

const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
const usageOf = (input: unknown, output: unknown, cacheRead: unknown, cacheWrite?: unknown): Usage | undefined =>
  (isCount(input) && isCount(output) ? { input, output, cacheRead: isCount(cacheRead) ? cacheRead : 0, cacheWrite: isCount(cacheWrite) ? cacheWrite : 0 } : undefined);
/** Here the input includes what was read from the cache. */
const openaiUsage = (u: ChatCompletion['usage']): Usage | undefined => {
  const usage = usageOf(u?.prompt_tokens, u?.completion_tokens, u?.prompt_tokens_details?.cached_tokens);
  return usage && { ...usage, input: Math.max(0, usage.input - usage.cacheRead) };
};
const spending = (e: Error, spent: Usage | 'unknown' = 'unknown'): SpentError => Object.assign(e, { spent });
const resultText = (r: ToolReply) => r.content;

// --- Anthropic, through the SDK ---

function anthropicClient(c: Settings, fetch?: Fetch): Anthropic {
  const defaultHeaders: Record<string, string | null> = { ...c.headers, ...c.extra };
  // The SDK reads ANTHROPIC_CUSTOM_HEADERS from process.env, bypassing our env: null those names.
  for (const line of (process.env.ANTHROPIC_CUSTOM_HEADERS ?? '').split('\n')) {
    const name = line.slice(0, Math.max(line.indexOf(':'), 0)).trim();
    if (name && !(name in defaultHeaders)) defaultHeaders[name] = null;
  }
  // logLevel is explicit so ANTHROPIC_LOG=debug cannot log secret header values.
  const opts: ClientOptions = { baseURL: c.endpoint, maxRetries: 1, timeout: c.timeoutMs, defaultHeaders, logLevel: 'off' };
  if (Object.keys(c.query).length) opts.defaultQuery = c.query;
  if (fetch) opts.fetch = fetch;
  // apiKey and authToken are always explicit: the SDK would otherwise read ANTHROPIC_AUTH_TOKEN and its
  // profile/credential chain. A non-null placeholder keeps the chain off; the header is then stripped.
  if (c.auth === 'x-api-key') { opts.apiKey = c.key; opts.authToken = null; }
  else if (c.auth === 'bearer') { opts.apiKey = null; opts.authToken = c.key; }
  else {
    opts.apiKey = 'unused'; opts.authToken = null;
    defaultHeaders['x-api-key'] = null;
    if (c.auth !== 'none') defaultHeaders[c.auth.header] = c.key;
  }
  if (c.auth !== 'bearer') defaultHeaders.authorization ??= null;
  return new Anthropic(opts);
}

function anthropicError(e: unknown, c: Settings): Error {
  if (e instanceof Anthropic.APIUserAbortError) return spending(abortError());
  if ((e as CodedError).code === 'E_LLM_REFUSAL') return e as Error;
  if (e instanceof Anthropic.APIConnectionTimeoutError) return spending(llmError('E_LLM_HTTP', 'o provedor de LLM não respondeu a tempo'));
  if (e instanceof Anthropic.APIConnectionError) return llmError('E_LLM_HTTP', 'sem conexão com o provedor de LLM');
  if (e instanceof Anthropic.APIError) {
    const body = typeof e.error === 'string' ? e.error : e.error ? JSON.stringify(e.error) : e.message;
    return httpError(e.status ?? 0, body, c.secrets);
  }
  return llmError('E_LLM_HTTP', redact((e as Error).message, c.secrets));
}

function anthropicProvider(c: Settings, fetch?: Fetch): Provider {
  const client = anthropicClient(c, fetch);
  return {
    name: 'anthropic', model: c.model, tools: c.tools,
    open({ system, tools }) {
      const messages: Anthropic.MessageParam[] = [];
      const blocks = system.map((text): Anthropic.TextBlockParam => ({ type: 'text', text, cache_control: { type: 'ephemeral' } }));
      return {
        async send(input, { signal } = {}) {
          if (signal?.aborted) throw abortError();
          messages.push({
            role: 'user',
            content: 'text' in input ? input.text : input.results.map((r): Anthropic.ToolResultBlockParam => ({
              type: 'tool_result', tool_use_id: r.id, content: resultText(r), ...(r.isError ? { is_error: true } : {}) })),
          });
          const t0 = Date.now();
          let res: Anthropic.Message;
          try {
            res = await client.messages.create({
              model: c.model, max_tokens: MAX_TOKENS, system: blocks, messages,
              ...(tools ? { tools, tool_choice: { type: 'auto' } } : {}),
              output_config: { effort: c.effort as Anthropic.OutputConfig['effort'] }, // the provider checks it
            }, { signal });
          } catch (e) {
            // once the answer starts, the SDK lets the raw abort of the body through
            throw signal?.aborted && !(e instanceof Anthropic.APIError) ? spending(abortError()) : anthropicError(e, c);
          }
          const usage = usageOf(res.usage?.input_tokens, res.usage?.output_tokens, res.usage?.cache_read_input_tokens, res.usage?.cache_creation_input_tokens);
          if (res.stop_reason === 'refusal') throw spending(llmError('E_LLM_REFUSAL', 'o modelo recusou a pergunta'), usage);
          // Verbatim: thinking blocks must reach the next turn unchanged.
          messages.push({ role: 'assistant', content: res.content });
          return {
            text: res.content.filter(b => b.type === 'text').map(b => b.text).join(''),
            calls: res.content.filter(b => b.type === 'tool_use').map(b => ({ id: b.id, name: b.name, input: b.input ?? {} })),
            ms: Date.now() - t0,
            usage,
          };
        },
      };
    },
  };
}

// --- OpenAI-compatible, through fetch ---

/** What is read of the answer of /chat/completions, as the servers document it. */
interface ChatMessage { content?: string | null; refusal?: string | null; tool_calls?: { id: string; function: { name: string; arguments?: string } }[] }
interface ChatCompletion {
  choices?: { finish_reason?: string; message?: ChatMessage }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } };
}

function openaiHeaders(c: Settings): Record<string, string> {
  const h: Record<string, string> = { 'content-type': 'application/json', ...c.headers, ...c.extra };
  if (c.auth === 'bearer') h.authorization = `Bearer ${c.key}`;
  else if (c.auth === 'x-api-key') h['x-api-key'] = c.key!;
  else if (c.auth !== 'none') h[c.auth.header] = c.key!;
  return h;
}

function openaiProvider(c: Settings, fetch: Fetch): Provider {
  const qs = new URLSearchParams(c.query).toString();
  const url = `${c.endpoint}/chat/completions${qs ? `?${qs}` : ''}`;
  const headers = openaiHeaders(c);
  return {
    name: 'openai', model: c.model, tools: c.tools,
    open({ system, tools }) {
      const messages: object[] = [{ role: 'system', content: system.join('\n\n') }];
      const toolDefs = tools?.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } }));
      return {
        async send(input, { signal } = {}) {
          if (signal?.aborted) throw abortError();
          if ('text' in input) messages.push({ role: 'user', content: input.text });
          else for (const r of input.results) messages.push({ role: 'tool', tool_call_id: r.id, content: resultText(r) });
          const ctl: TimedController = new AbortController();
          const onAbort = () => ctl.abort();
          signal?.addEventListener('abort', onAbort, { once: true });
          const timer = setTimeout(() => { ctl.timedOut = true; ctl.abort(); }, c.timeoutMs);
          const t0 = Date.now();
          try {
            let res: Response, raw: string;
            try {
              res = await fetch(url, {
                method: 'POST', headers, signal: ctl.signal,
                body: JSON.stringify({ model: c.model, messages, ...(toolDefs ? { tools: toolDefs, tool_choice: 'auto' } : {}) }),
              });
              raw = await res.text();
            } catch (e) {
              if (signal?.aborted) throw spending(abortError());
              if (ctl.timedOut) throw spending(llmError('E_LLM_HTTP', 'o provedor de LLM não respondeu a tempo'));
              throw llmError('E_LLM_HTTP', redact(`sem conexão com o provedor de LLM: ${((e as Error).cause as CodedError | undefined)?.code ?? (e as Error).message}`, c.secrets));
            }
            if (!res.ok) throw httpError(res.status, raw, c.secrets);
            let data: ChatCompletion;
            try { data = JSON.parse(raw); } catch { throw httpError(res.status, raw, c.secrets); }
            const usage = openaiUsage(data.usage);
            const choice = data.choices?.[0];
            if (!choice) throw spending(httpError(res.status, raw, c.secrets), usage);
            if (choice.finish_reason === 'content_filter' || choice.message?.refusal) throw spending(llmError('E_LLM_REFUSAL', 'o modelo recusou a pergunta'), usage);
            const m = choice.message!;
            messages.push(m);
            return {
              text: typeof m.content === 'string' ? m.content : '',
              calls: (m.tool_calls ?? []).map(tc => ({ id: tc.id, name: tc.function.name, input: parseArgs(tc.function.arguments) })),
              ms: Date.now() - t0,
              usage,
            };
          } finally {
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
          }
        },
      };
    },
  };
}

function parseArgs(text: string | undefined): object {
  if (!text) return {};
  try { const v = JSON.parse(text); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}

export function createProvider(cfg: LlmConfig, { env = {}, fetch = globalThis.fetch }: { env?: Env; fetch?: Fetch } = {}): Provider {
  const c = resolveConfig(cfg, env);
  return c.provider === 'anthropic' ? anthropicProvider(c, fetch === globalThis.fetch ? undefined : fetch) : openaiProvider(c, fetch);
}
