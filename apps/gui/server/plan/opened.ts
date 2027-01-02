// The draft each request brings, planned over the base as it is, and what it changes: calculated once for equal drafts, as
// a screen asks the menu, the views and the catalog of the same draft.
import { createHash } from 'node:crypto';
import { canonical } from '../views.ts';
import type { BaseContext, Registry } from '../bases.ts';
import type { Draft } from './draft.ts';
import type { Previewed } from './jobs.ts';

/** `changed`: it proposes or edits something. */
export interface OpenedDraft {
  ctx: BaseContext; draft: Draft; warning?: string; changed: boolean;
  /** The base as the draft leaves it, with the plan told as text; refused for a draft with nothing to preview or a blocked plan. */
  preview(): Promise<Previewed>;
}
export type OpenedDrafts = ReturnType<typeof createOpenedDrafts>;

const MAX = 4;

export function createOpenedDrafts(registry: Pick<Registry, 'context' | 'run'>, max = MAX) {
  const kept = new Map<string, Promise<OpenedDraft>>(); // the last one is the most recently used

  async function calculate(base: string, input: { draft?: unknown }): Promise<OpenedDraft> {
    const { ctx, out: { draft, warning } } = await registry.run(base, 'open', input);
    let previewed: Promise<Previewed> | undefined;
    return {
      ctx, draft, ...(warning ? { warning } : {}), changed: !!(draft.plan || draft.delta),
      preview() {
        if (!previewed) {
          const { delta, plan, edits, links } = draft;
          previewed = registry.run(base, 'preview', { draft: { delta, plan, edits, links }, report: true }).then(r => r.out);
          previewed.catch(() => { previewed = undefined; });
        }
        return previewed;
      },
    };
  }

  return {
    /** The base left the memory: what was calculated over it holds it there. */
    forget(base: string): void {
      for (const key of kept.keys()) if (key.startsWith(`${base}\n`)) kept.delete(key);
    },
    /** Shares the calculation of equal drafts over the base as last read, documentation included. The whole draft tells them apart: it comes back in the answer. */
    async open(base: string, input: { draft?: unknown }): Promise<OpenedDraft> {
      const { version, stamp } = await registry.context(base);
      if (version === null) return calculate(base, input);
      const key = `${base}\n${stamp}\n${createHash('sha1').update(canonical(input)).digest('hex')}`;
      const opened = kept.get(key) ?? calculate(base, input);
      kept.delete(key);
      kept.set(key, opened);
      if (kept.size > max) kept.delete(kept.keys().next().value!);
      opened.catch(() => { if (kept.get(key) === opened) kept.delete(key); });
      return opened;
    },
  };
}
