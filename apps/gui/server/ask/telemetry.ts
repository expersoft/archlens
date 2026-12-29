// Per-question timings, in memory (last `keep`) and optionally one JSON line per entry in a file.
// The question text is recorded only with `questions: true`; the API key never reaches here.
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { TelemetryConfig } from '../config.ts';

/** One question to the search, or (`route`) one message to the planning, `asked` when it left the draft as it was. Times in ms. */
export interface TelemetryEntry {
  at: string; base: string; route?: 'plan'; asked?: true; provider: string; model: string; mode: 'tools' | 'json';
  /** The kind of the answer, or `error`. */
  outcome: string;
  ms: { total: number; llm: number; tools: number; render?: number };
  rounds: number; calls: number; cacheRead: number; question?: string;
}
export type Telemetry = ReturnType<typeof createTelemetry>;
export interface TelemetrySummary { n: number; p50: number | null; p90: number | null; oneRound: number; byOutcome: Record<string, number> }

export function createTelemetry({ file, questions = false, keep = 500 }: TelemetryConfig & { keep?: number } = {}) {
  const entries: TelemetryEntry[] = [];
  return {
    record(entry: TelemetryEntry): void {
      const { question, ...rest } = entry;
      const e = questions && question != null ? { ...rest, question } : rest;
      entries.push(e);
      if (entries.length > keep) entries.shift();
      if (file) {
        try { mkdirSync(dirname(file), { recursive: true }); appendFileSync(file, JSON.stringify(e) + '\n'); }
        catch { /* telemetry must not break a question */ }
      }
    },
    recent: () => [...entries],
  };
}

const rank = (sorted: number[], p: number) => (sorted.length ? sorted[Math.ceil(p * sorted.length) - 1] : null);

/** p50/p90 of ms.total (nearest rank), share of one-round answers, counts per outcome. */
export function summarize(entries: TelemetryEntry[]): TelemetrySummary {
  const totals = entries.map(e => e.ms?.total ?? 0).sort((a, b) => a - b);
  const byOutcome: Record<string, number> = {};
  for (const e of entries) byOutcome[e.outcome] = (byOutcome[e.outcome] ?? 0) + 1;
  return {
    n: entries.length, p50: rank(totals, 0.5), p90: rank(totals, 0.9),
    oneRound: entries.length ? entries.filter(e => e.rounds === 1).length / entries.length : 0,
    byOutcome,
  };
}
