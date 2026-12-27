// What the search agent is told about a base: the system prompt, a compact catalog and the user message.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ModelElement } from '../../../../scripts/lib/index.ts';
import type { BaseContext } from '../bases.ts';

const here = dirname(fileURLToPath(import.meta.url));

export const CATALOG_LIMIT = 40_000;

/**
 * What the user asks. Only `question` was checked: the rest comes from the browser as it is. Expected there: a spec, ids
 * (`nodes`, `selected`, `chosen`) and `history` as Asked[].
 */
export interface AskRequest { question: string; context?: { spec?: unknown; nodes?: unknown; selected?: unknown } | null; history?: unknown; chosen?: unknown }
interface Asked { question: string; title?: string }
export interface CompactCatalog { text: string; summarized: boolean }

const cell = (v: unknown) => {
  const s = String(v ?? '').replace(/[|\r\n]+/g, ' ').trim();
  return s || '-';
};
const row = (...cells: unknown[]) => cells.map(cell).join(' | ');

const SUMMARY_KINDS = new Set<string | null>(['person', 'softwareSystem', 'container']);
const SUMMARY_HEAD = 'catálogo resumido: use find_elements para o resto';

const memo = new Map<string, CompactCatalog>();
const MEMO_MAX = 16;

/** One line per element (`id | nome | tipo | c4 | pai | apelidos`) and the saved views; summarized above `limit`. */
export function compactCatalog(ctx: Pick<BaseContext, 'id' | 'version' | 'model' | 'kind'>, { limit = CATALOG_LIMIT }: { limit?: number } = {}): CompactCatalog {
  const key = `${ctx.id}\n${ctx.version}\n${limit}`;
  if (memo.has(key)) return memo.get(key)!;
  const views = ['## Visões salvas', ...ctx.model.views.map(v => row(v.key, v.title ?? v.key))];
  const line = (e: ModelElement) => row(e.id, e.name, e.type, ctx.kind(e), e.parent, (e.aliases ?? []).join(', '));
  const elements = [...ctx.model.elements.values()];
  let text = [...elements.map(line), '', ...views].join('\n');
  let summarized = false;
  if (text.length > limit) {
    summarized = true;
    const top = elements.filter(e => e.type === 'grouping' || SUMMARY_KINDS.has(ctx.kind(e)));
    text = [SUMMARY_HEAD, ...top.map(line), '', ...views].join('\n');
  }
  const out = { text, summarized };
  if (memo.size >= MEMO_MAX) memo.delete(memo.keys().next().value!);
  memo.set(key, out);
  return out;
}

/** `origem -tipo-> destino` per relationship, cut at `limit` characters (JSON mode). */
export function relationsDigest(ctx: Pick<BaseContext, 'model'>, { limit = CATALOG_LIMIT }: { limit?: number } = {}): string {
  const rels = ctx.model.relationships;
  const lines: string[] = [];
  let size = 0;
  for (const r of rels) {
    const l = `${r.from} -${r.type}-> ${r.to}`;
    if (size + l.length + 1 > limit) break;
    lines.push(l);
    size += l.length + 1;
  }
  if (lines.length < rels.length) lines.push(`… ${rels.length - lines.length} relações omitidas`);
  return lines.join('\n');
}

const MAX_NODES = 60;
/** Default number of previous questions sent along (`llm.maxHistory` in archlens-gui.json). */
export const DEFAULT_MAX_HISTORY = 4;

/** The question plus what the screen shows, the selection, the user's choice and the recent conversation. */
export function userMessage(req: AskRequest, ctx: Pick<BaseContext, 'model'>, { maxHistory = DEFAULT_MAX_HISTORY }: { maxHistory?: number } = {}): string {
  const parts = [req.question];
  const c = req.context ?? {};
  if (c.spec) parts.push(`Visão atual: ${JSON.stringify(c.spec)}`);
  if ((c.nodes as string[] | undefined)?.length) parts.push(`Nós visíveis: ${(c.nodes as string[]).slice(0, MAX_NODES).join(', ')}`);
  if (c.selected) parts.push(`Selecionado: ${c.selected}`);
  if (req.chosen) parts.push(`Escolha do usuário: ${req.chosen} (${ctx.model.elements.get(req.chosen as string)?.name ?? req.chosen})`);
  const hist = maxHistory > 0 ? ((req.history ?? []) as Asked[]).slice(-maxHistory) : [];
  if (hist.length) parts.push(['Conversa recente:', ...hist.map(h => `- ${h.question} → ${h.title ?? '(sem resultado)'}`)].join('\n'));
  return parts.join('\n\n');
}

const prompts: { base?: string; json?: string } = {};

/** System prompt: the generated one, plus the JSON-mode protocol when there are no tools. Read once per process. */
export function loadPrompt({ mode }: { mode: 'tools' | 'json' }): string {
  prompts.base ??= readFileSync(join(here, 'system-prompt.md'), 'utf8');
  if (mode !== 'json') return prompts.base;
  prompts.json ??= prompts.base + readFileSync(join(here, 'prompt-json.md'), 'utf8');
  return prompts.json;
}
