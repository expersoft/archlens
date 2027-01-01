// What each person spends of the model: today's count, in memory, and optionally one JSON line per call in a file, which is
// read again at the start. Never a name, an email, a question nor what the base says.
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { billed } from './ask/providers.ts';
import { lineFile } from './line-file.ts';
import { log } from './log.ts';
import type { Usage } from './ask/providers.ts';
import type { User } from './auth/access.ts';

type Person = Pick<User, 'org' | 'id'>;
/** `resetAt`: when the count of the day starts again. */
export interface Quota { limit: number; used: number; resetAt: string }
/** A message of the planning counts as `ask` until it touches the draft. */
export type UsageKind = 'ask' | 'plan';
/** One call to the model. `estimated`: the provider did not tell what it spent. */
export interface UsageCall { user: Person; base: string; kind: UsageKind; usage: Usage; estimated?: boolean }
export interface UsageMeter {
  record(call: UsageCall): void;
  /** Undefined without a limit. */
  quotaOf(user: Person): Quota | undefined;
}
export interface UsageMeterOptions { file?: string; dailyTokens?: number; now?: () => Date; warn?: (line: string) => void }

const DAY_MS = 86_400_000;
const dayOf = (at: Date) => at.toISOString().slice(0, 10); // UTC
const keyOf = (org: string, id: string) => JSON.stringify([org, id]);
const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

/** Whose line of the file it is, and what counts of it; null for a line that is not whole or is not of `day`. */
function spentIn(line: string, day: string): [string, number] | null {
  let e: Record<string, unknown> | null;
  try { e = JSON.parse(line); } catch { return null; }
  if (!e || typeof e !== 'object' || typeof e.at !== 'string' || !e.at.startsWith(day) || typeof e.org !== 'string' || typeof e.user !== 'string') return null;
  const { input, output, cacheRead, cacheWrite } = e;
  return isCount(input) && isCount(output) && isCount(cacheRead) && isCount(cacheWrite) ? [keyOf(e.org, e.user), billed({ input, output, cacheRead, cacheWrite })] : null;
}

export async function createUsageMeter({ file, dailyTokens, now = () => new Date(), warn = line => log.warn(line) }: UsageMeterOptions = {}): Promise<UsageMeter> {
  let day = dayOf(now());
  const spent = new Map<string, number>();
  const add = (key: string, tokens: number) => { spent.set(key, (spent.get(key) ?? 0) + tokens); };
  const turnDay = (at: Date) => {
    if (dayOf(at) === day) return;
    day = dayOf(at);
    spent.clear();
  };
  if (file) {
    try {
      for await (const line of createInterface({ input: createReadStream(file), crlfDelay: Infinity })) {
        const one = spentIn(line, day);
        if (one) add(...one);
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
        spent.clear();
        warn(`aviso: não consegui ler o uso em ${file}: ${(e as Error).message}; a conta de hoje começa do zero`);
      }
    }
  }
  const write = file && lineFile(file, 'o uso', warn);
  return {
    record({ user, base, kind, usage: { input, output, cacheRead, cacheWrite }, estimated }) {
      const at = now();
      turnDay(at);
      add(keyOf(user.org, user.id), billed({ input, output, cacheRead, cacheWrite }));
      if (write) write(JSON.stringify({ at: at.toISOString(), org: user.org, user: user.id, base, kind, input, output, cacheRead, cacheWrite, ...(estimated ? { estimated } : {}) }));
    },
    quotaOf(user) {
      if (!dailyTokens) return undefined;
      turnDay(now());
      return { limit: dailyTokens, used: spent.get(keyOf(user.org, user.id)) ?? 0, resetAt: new Date(Date.parse(day) + DAY_MS).toISOString() };
    },
  };
}
