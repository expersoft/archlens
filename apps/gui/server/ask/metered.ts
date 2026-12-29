// A provider that tells what each call spent, the ones that failed or were cancelled too: every use of the model goes by here.
import type { Provider, Reply, SpentError, ToolCall, Usage } from './providers.ts';
import type { Quota } from '../usage.ts';

/** The model for one request: metered, for who is logged in, and what is left of their day. */
export interface MeteredLlm {
  provider: Provider;
  /** Throws the 429 of who already reached the limit. */
  check(): void;
  stop(): string | undefined;
  /** For the last event of the answer; empty without a limit. */
  quota(): { quota?: Quota };
}

/** Tokens in so many characters: a bit more than there are, in Portuguese and JSON. */
export const estimatedTokens = (chars: number): number => Math.ceil(chars / 3);
const estimate = (sent: number, answered = 0): Usage => ({ input: estimatedTokens(sent), output: estimatedTokens(answered), cacheRead: 0, cacheWrite: 0 });
const sizeOf = (reply: Reply) => (reply.text ?? '').length + JSON.stringify((reply.calls ?? []) satisfies ToolCall[]).length;

/** `record`: what a call spent; `estimated` when the provider did not tell. */
export function metered(provider: Provider, record: (usage: Usage, estimated: boolean) => void): Provider {
  return {
    name: provider.name, model: provider.model, tools: provider.tools,
    open(opts) {
      const conv = provider.open(opts);
      let sent = opts.system.join('').length + (opts.tools ? JSON.stringify(opts.tools).length : 0); // the whole conversation goes in every call
      return {
        async send(input, how) {
          sent += 'text' in input ? input.text.length : input.results.reduce((n, r) => n + r.content.length, 0);
          let reply: Reply;
          try { reply = await conv.send(input, how); } catch (e) {
            const { spent } = e as SpentError;
            if (spent) record(spent === 'unknown' ? estimate(sent) : spent, spent === 'unknown');
            throw e;
          }
          const answered = sizeOf(reply);
          record(reply.usage ?? estimate(sent, answered), !reply.usage);
          sent += answered;
          return reply;
        },
      };
    },
  };
}
