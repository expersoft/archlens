// What the server counts, in the format Prometheus reads. Never a person, a question, an element nor the text of an error: the
// labels are names of this program or the ids of the configured bases.
import type { Audit } from './auth/audit.ts';
import type { Provider, SpentError, Usage } from './ask/providers.ts';
import type { BaseStatus } from './bases.ts';

export interface Metrics {
  /** `route`: its pattern (routeName), never the address. */
  request(method: string, route: string, status: number, seconds: number): void;
  error(code: string): void;
  write(base: string, result: string): void;
  login(result: string): void;
  llm(provider: string, outcome: string, seconds: number, usage?: Usage): void;
  /** When the last whole copy of a base was made. */
  backup(base: string, at: Date): void;
  text(): Promise<string>;
  /** Of `text`. */
  contentType: string;
}

const METHODS = new Set(['GET', 'POST', 'HEAD']);
const SECONDS = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300];
/** Of what is not an error of ours: an unexpected one. */
export const INTERNAL_ERROR = 'interno';

/** The library is loaded only here: who does not turn the internal port on does not pay for it. */
export async function createMetrics({ version, bases }: { version: string; bases: () => BaseStatus[] }): Promise<Metrics> {
  const { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } = (await import('prom-client')).default;
  const registry = new Registry();
  const registers = [registry];
  collectDefaultMetrics({ register: registry });
  const requests = new Counter({ name: 'archlens_http_requests_total', help: 'Pedidos respondidos', labelNames: ['method', 'route', 'status'], registers });
  const durations = new Histogram({ name: 'archlens_http_request_duration_seconds', help: 'Duração dos pedidos, até o fim da resposta', labelNames: ['method', 'route', 'status'], buckets: SECONDS, registers });
  const errors = new Counter({ name: 'archlens_errors_total', help: 'Erros ditos a quem usa, pelo código', labelNames: ['code'], registers });
  errors.inc({ code: INTERNAL_ERROR }, 0); // there from the start, so that an alert on its increase sees the first one
  const writes = new Counter({ name: 'archlens_writes_total', help: 'Gravações nas bases, pelo resultado', labelNames: ['base', 'result'], registers });
  const logins = new Counter({ name: 'archlens_logins_total', help: 'Logins, pelo resultado', labelNames: ['result'], registers });
  const calls = new Counter({ name: 'archlens_llm_calls_total', help: 'Chamadas ao modelo de linguagem, pelo resultado', labelNames: ['provider', 'outcome'], registers });
  const thinking = new Histogram({ name: 'archlens_llm_duration_seconds', help: 'Duração das chamadas ao modelo', labelNames: ['provider', 'outcome'], buckets: SECONDS, registers });
  const tokens = new Counter({ name: 'archlens_llm_tokens_total', help: 'Tokens que o modelo disse ter gastado', labelNames: ['provider', 'kind'], registers });
  const backups = new Gauge({ name: 'archlens_backup_last_success_timestamp_seconds', help: 'Hora da última cópia inteira da base', labelNames: ['base'], registers });
  new Gauge({
    name: 'archlens_base_up', help: '1 se a base está aberta', labelNames: ['base'], registers,
    collect() { for (const b of bases()) this.set({ base: b.id }, b.ok ? 1 : 0); },
  });
  new Gauge({
    name: 'archlens_base_stale', help: '1 enquanto a base responde pela última leitura, sem contato', labelNames: ['base'], registers,
    collect() { for (const b of bases()) this.set({ base: b.id }, b.ok && b.lost ? 1 : 0); },
  });
  new Gauge({ name: 'archlens_build_info', help: 'A versão que está no ar', labelNames: ['version'], registers }).set({ version }, 1);
  return {
    request(method, route, status, seconds) {
      const labels = { method: METHODS.has(method) ? method : 'OUTRO', route, status: String(status) };
      requests.inc(labels);
      durations.observe(labels, seconds);
    },
    error(code) { errors.inc({ code }); },
    write(base, result) { if (bases().some(b => b.id === base)) writes.inc({ base, result }); }, // an address may name any base
    login(result) { logins.inc({ result }); },
    llm(provider, outcome, seconds, usage) {
      calls.inc({ provider, outcome });
      thinking.observe({ provider, outcome }, seconds);
      if (!usage) return;
      for (const [kind, n] of [['input', usage.input], ['output', usage.output], ['cache_read', usage.cacheRead], ['cache_write', usage.cacheWrite]] as const) tokens.inc({ provider, kind }, n);
    },
    backup(base, at) { backups.set({ base }, at.getTime() / 1000); },
    text: () => registry.metrics(),
    contentType: registry.contentType,
  };
}

/** A provider whose every call is counted, the ones that fail too. */
export function measured(provider: Provider, metrics: Metrics): Provider {
  return {
    name: provider.name, model: provider.model, tools: provider.tools,
    open(opts) {
      const conversation = provider.open(opts);
      return {
        async send(input, how) {
          const t0 = performance.now();
          const done = (outcome: string, usage?: Usage) => metrics.llm(provider.name, outcome, (performance.now() - t0) / 1000, usage);
          try {
            const reply = await conversation.send(input, how);
            done('ok', reply.usage);
            return reply;
          } catch (e) {
            const { code, spent } = e as SpentError;
            done(/^E_/.test(code ?? '') ? code! : 'erro', typeof spent === 'object' ? spent : undefined);
            throw e;
          }
        },
      };
    },
  };
}

/** Counts logins and writes on their way to `audit`, which drops what repeats; without login there is no audit, only the count. */
export const counted = (audit: Audit | undefined, metrics: Metrics): Audit => ({
  record(entry) {
    if (entry.event === 'write') metrics.write(entry.base!, entry.result);
    if (entry.event === 'login' || entry.event === 'login-refused') metrics.login(entry.result);
    audit?.record(entry);
  },
});
