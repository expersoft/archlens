// The planning agent: drives a provider through the planning tools until a final reply, within round/token/time ceilings.
import { openQuestions } from '../../../../scripts/lib/index.ts';
import { chosenLine, compactCatalog, screenLines } from '../ask/context.ts';
import { combine, raceAbort } from '../ask/abort.ts';
import { addUsage, billed, NO_USAGE } from '../ask/providers.ts';
import { loadPlanPrompt } from './prompt.ts';
import { answerOf } from './after.ts';
import { isTouched } from './draft.ts';
import { PLAN_TOOLS, contextFor, external, onDraft, runPlanTool } from './tools.ts';
import { log } from '../log.ts';
import type { CodedError, Delta, SpecInput } from '../../../../scripts/lib/index.ts';
import type { AgentEvent, AgentMetrics } from '../ask/agent.ts';
import type { ScreenContext } from '../ask/context.ts';
import type { Message, Provider, Reply, ToolReply, Usage } from '../ask/providers.ts';
import type { DrawAlerts, ToolInput } from '../ask/tools.ts';
import type { BaseContext } from '../bases.ts';
import type { AnsweredView } from './after.ts';
import type { Links } from './links.ts';
import type { Draft } from './draft.ts';
import type { EditValue, Edits } from './edits.ts';
import type { GitSettings, RepoTarget } from './repo.ts';
import type { PlanFinal, PlanSession } from './tools.ts';

export interface Turn { role: 'user' | 'assistant'; text: string }
/** The user's answer to a question of the plan. */
export interface PlanAnswer { key: string; resolution: string }
/** The round just applied, for the notes. */
export interface AppliedRound { summary: string; added: string[]; changed: string[]; removed: string[] }
/** `showing`: whether the views on screen have the changes of the draft (they do, when it does not say). */
export type PlanScreen = ScreenContext & { showing?: 'base' | 'draft' };
/** `attach`: the repository the user attached, already checked; `chosen`: the option picked when asked which element was meant. */
export interface PlanRequest { screen?: PlanScreen; chosen?: string; draft: Draft; message?: string; answer?: PlanAnswer; history?: Turn[]; attach?: RepoTarget; applied?: AppliedRound }
/** `none`: a ceiling stopped the round, and `warning` says which. */
export type PlanReply = (PlanFinal | { kind: 'none' }) & { warning?: string };
/** `asked`: only a question, the draft was not touched; `view`: the table of the view that answers. */
export interface PlanResult { draft: Draft; reply: PlanReply; previews: SpecInput[]; metrics: AgentMetrics; asked: boolean; view?: AnsweredView }
export interface PlanRunOptions {
  provider: Provider; draw: DrawAlerts; maxRounds?: number; timeoutMs?: number; maxTokens?: number; signal?: AbortSignal; git?: GitSettings;
  emit?: (event: AgentEvent) => void;
  /** Asked before each call to the model: the reason to end here, if any. */
  stop?: () => string | undefined;
  /** Once, as soon as the round is more than a question. */
  onChange?: () => void;
}
/** What runPlan throws once the round began: with the work done until then. */
export type PlanRunError = CodedError & Partial<Pick<PlanResult, 'draft' | 'previews' | 'metrics' | 'asked'>>;

const REMINDER = 'Responda chamando show_view, show_element, clarify, reply, ask_user, ask_decision ou draft_notes.';
const HISTORY_LIMIT = 12;
const DELTA_INLINE_MAX = 20000; // a larger delta goes to the model as a summary
const LIST_MAX = 150;
const QUERY = new Set(['find_elements', 'element_card', 'relations', 'try_view']);
const SHOW = new Set(['show_view', 'show_element', 'clarify']);
/** What changes the draft: refused, the answer that came along would tell of a change that did not happen. */
const CHANGES = new Set(['set_delta', 'set_note', 'scan_repo', 'plan_draft']);
const NOT_SENT = 'a resposta não foi enviada: uma mudança pedida junto foi recusada; corrija-a, ou explique o problema, e responda de novo';
const REPO = new Set(['scan_repo', 'read_file', 'grep']);
const stageOf = (name: string) => (QUERY.has(name) ? 'consultando a base' : REPO.has(name) ? 'lendo o repositório' : SHOW.has(name) ? 'montando a visão' : 'planejando');
const abortError = () => Object.assign(new Error('planejamento cancelado'), { code: 'E_LLM_ABORT' });

const listed = <T>(items: T[], show: (item: T) => unknown) => `${items.slice(0, LIST_MAX).map(show).join(', ')}${items.length > LIST_MAX ? ` (+${items.length - LIST_MAX})` : ''}`;

/** A large delta as counts and ids: the full JSON would fill the model's context every turn. */
function deltaSummary(delta: Delta): string {
  const arr = <T>(v: T[] | undefined): T[] => (Array.isArray(v) ? v : []);
  const els = arr(delta.model?.elements);
  const rels = arr(delta.model?.relationships);
  const lines = [`delta (resumo; grande demais para ir inteiro): ${els.length} elemento(s), ${rels.length} relação(ões), ${arr(delta.views).length} visão(ões), ${arr(delta.ops).length} operação(ões)`];
  if (delta.summary) lines.push(`resumo do delta: ${delta.summary}`);
  if (els.length) lines.push(`elementos: ${listed(els, e => `${e?.id} (${e?.name})`)}`);
  if (rels.length) lines.push(`relações: ${listed(rels, r => `${r?.id ?? r?.type} (${r?.from} → ${r?.to})`)}`);
  if (arr(delta.views).length) lines.push(`visões: ${listed(arr(delta.views), v => v?.key)}`);
  if (arr(delta.ops).length) lines.push(`operações: ${listed(arr(delta.ops), o => `${o?.op} ${o?.id}`)}`);
  lines.push('use show_plan para o detalhe do plano');
  return lines.join('\n');
}

const editValue = (v: EditValue) => (v === null ? '(removida)' : typeof v === 'string' ? v : JSON.stringify(v));
const lineCount = (text: string) => (text.trim() ? text.trim().split(/\r?\n/).length : 0);

const DESCRIPTION_MAX = 200;
/** The relationships made and removed on screen. */
function screenLinks(links: Draft['links']): string[] {
  const cutText = (t: string) => (t.length > DESCRIPTION_MAX ? `${t.slice(0, DESCRIPTION_MAX)}…` : t);
  const show = (l: Links['add'][number]) => `${l.from} ${l.type}${l.accessType ? ` (${l.accessType})` : ''} ${l.to}${l.description ? ` ("${cutText(l.description)}")` : ''}`;
  const line = (what: string, list: Links['add']) => (list.length ? [`${what}: ${listed(list, show)}`] : []);
  return links ? [...line('ligado na tela', links.add), ...line('ligação excluída na tela', links.remove)] : [];
}
/** The user's screen edits, one per field: `<id>: properties.<k> = <v>`, `<id>: documentação (<n> linhas | apagada)`. */
function screenEdits({ edits, plan, links }: Pick<Draft, 'edits' | 'plan' | 'links'>): string[] {
  const out: string[] = [];
  for (const [id, e] of Object.entries(edits ?? {})) {
    if (e.create) {
      const place = e.create.parent ?? e.create.group;
      out.push(`${id}: criado na tela ("${e.name}", ${e.create.type}${place ? `, em ${place}` : ''})`);
    } else if (e.name !== undefined) out.push(`${id}: nome = ${e.name}`);
    if (e.description !== undefined) out.push(`${id}: descrição = ${e.description.length > DESCRIPTION_MAX ? `${e.description.slice(0, DESCRIPTION_MAX)}…` : e.description || '(apagada)'}`);
    if (e.status) out.push(`${id}: ciclo de vida = ${e.status}`);
    if (e.remove) {
      const op = plan?.items.find(i => i.class === 'op' && i.op === 'remove' && i.target === id);
      const inside = op && 'cascade' in op ? op.cascade!.elements.length - 1 : 0;
      out.push(`${id}: excluído na tela${inside ? `, com ${inside} dentro` : ''}`);
    }
    for (const [k, v] of Object.entries(e.properties ?? {})) out.push(`${id}: properties.${k} = ${editValue(v)}`);
    if (typeof e.doc === 'string') out.push(`${id}: documentação (${e.doc.trim() ? `${lineCount(e.doc)} linhas` : 'apagada'})`);
  }
  return [...out, ...screenLinks(links)];
}

// What the model gets to know about the draft; all of it is external content.
function draftState(draft: Draft): string {
  const lines: string[] = [];
  const json = draft.delta ? JSON.stringify(draft.delta) : '';
  lines.push(!draft.delta ? 'delta: nenhum' : json.length > DELTA_INLINE_MAX ? deltaSummary(draft.delta) : `delta:\n${json}`);
  if (draft.plan) {
    const open = openQuestions(draft.plan);
    lines.push(draft.plan.blocked ? 'plano: bloqueado'
      : open.length ? `plano: aberto, ${open.length} pergunta(s) sem resposta: ${open.map(i => `${i.key} (${i.class})`).join(', ')}`
        : 'plano: final');
    const counts = Object.entries(draft.plan.summary ?? {}).map(([k, v]) => `${k}: ${v}`).join(', ');
    if (counts) lines.push(`itens do plano: ${counts}`);
    const given = draft.plan.items.filter(i => i.resolution !== undefined && i.resolution !== null).map(i => `${i.key} = ${i.resolution}`);
    if (given.length) lines.push(`respostas já dadas: ${given.join('; ')}`);
  } else lines.push('plano: nenhum');
  const edited = screenEdits(draft);
  if (edited.length) lines.push(`edições feitas na tela (não refaça nem contradiga sem perguntar): ${edited.join('; ')}`);
  if (draft.note) lines.push(`nota: ${draft.note}`);
  if (draft.repo) lines.push(`repositório: ${draft.repo.url}${draft.repo.ref ? ` @ ${draft.repo.ref}` : ''} (${draft.repo.commit})`);
  return lines.join('\n');
}


/** What the screen shows; nothing to say when it does not tell and the draft changes nothing. */
function screenText(screen: PlanScreen | undefined, draft: Draft): string {
  const changes = isTouched(draft) && screen?.showing !== 'base';
  if (!screen && !changes) return '';
  return [`A tela mostra: ${changes ? 'a base com as mudanças do rascunho' : 'a base gravada'}`, ...screenLines(screen ?? {})].join('\n');
}

function userText(ctx: BaseContext, req: PlanRequest, draft: Draft): string {
  const history = (req.history ?? []).slice(-HISTORY_LIMIT).map(m => `${m.role === 'user' ? 'Usuário' : 'Assistente'}: ${m.text}`);
  const parts: string[] = [];
  if (history.length) parts.push(`Conversa até aqui:\n${history.join('\n')}`);
  parts.push(`Estado do rascunho:\n${external('rascunho', draftState(draft))}`);
  // the name of the chosen element comes from the base: it goes inside the marks too
  const screen = [screenText(req.screen, draft), req.chosen ? chosenLine(ctx, req.chosen) : ''].filter(Boolean).join('\n');
  if (screen) parts.push(external('tela', screen));
  if (req.attach) parts.push(`O usuário anexou o repositório ${req.attach.url}${req.attach.ref ? ` (ref ${req.attach.ref})` : ''}: leia-o com scan_repo.`);
  if (req.applied) {
    const { summary, added, changed, removed } = req.applied;
    const ids = (list: string[]) => (list.length ? listed(list, x => x) : 'nenhum');
    parts.push(`Rodada aplicada na base:\n${external('rodada', `resumo: ${summary}\nadicionados: ${ids(added)}\nalterados: ${ids(changed)}\nremovidos: ${ids(removed)}`)}`);
  }
  if (req.answer) parts.push(`O usuário respondeu à decisão ${req.answer.key}: ${req.answer.resolution}`);
  if (req.message) parts.push(`Mensagem do usuário:\n${req.message}`);
  return parts.join('\n\n');
}

async function applyAnswer(ctx: BaseContext, draft: Draft, { key, resolution }: PlanAnswer) {
  const items = draft.plan?.items ?? [];
  if (!items.some(i => i.key === key)) throw Object.assign(new Error(`a decisão "${key}" não está no plano do rascunho`), { code: 'E_GUI_DRAFT' });
  const plan = { ...draft.plan!, items: items.map(i => (i.key === key ? { ...i, resolution } : i)) };
  return ctx.run('replan', { draft: { ...draft, plan } });
}

/**
 * One round of planning. `git`: for the clone of the repository; `draw`: see tryViewTool; required. What it throws is a
 * PlanRunError.
 */
export async function runPlan(ctx: BaseContext, req: PlanRequest,
  { provider, maxRounds = 12, timeoutMs = 90000, maxTokens = 200000, signal, emit = () => {}, git, draw, stop, onChange }: PlanRunOptions = {} as PlanRunOptions): Promise<PlanResult> {
  if (typeof draw !== 'function') throw new TypeError('runPlan: informe draw (o do pool, ou drawHere)');
  const t0 = Date.now();
  const metrics: AgentMetrics = { total: 0, llm: 0, tools: 0, rounds: 0, calls: 0, mode: 'tools', usage: NO_USAGE };
  const base = req.draft.usage?.tokens ?? 0;
  const session: PlanSession = { draft: req.draft, previews: [], showing: req.screen?.showing, ...(req.attach ? { attach: req.attach } : {}), ...(git ? { git } : {}) };
  let warning: string | undefined;
  let asked = true;
  const planning = () => { if (asked) { asked = false; onChange?.(); } };
  if (req.answer || req.attach || req.applied) planning();
  emit({ type: 'stage', stage: 'lendo o pedido' });
  if (req.answer) {
    const r = await applyAnswer(ctx, session.draft, req.answer);
    session.draft = r.draft;
    warning = r.warning;
  }
  const system = [loadPlanPrompt(), external('base', compactCatalog(ctx).text)];
  const conv = provider.open({ system, tools: PLAN_TOOLS });
  const { ctl, done } = combine(signal, timeoutMs);
  const finish = (reply: PlanFinal | PlanReply, extra?: string): PlanResult => {
    metrics.total = Date.now() - t0;
    const w = [warning, extra].filter(Boolean).join('; ') || undefined;
    session.draft = { ...session.draft, usage: { tokens: tokens() } };
    if (reply.kind === 'decision' || reply.kind === 'notes') planning();
    return { draft: session.draft, reply: w && !(reply as PlanReply).warning ? { ...reply, warning: w } : reply, previews: session.previews, metrics, asked };
  };
  /** The table goes along; the view itself is drawn by who shows it. */
  const answered = async (final: PlanFinal): Promise<PlanResult> => {
    const out = finish(final);
    if (final.kind !== 'view') return out;
    try { return { ...out, view: answerOf({ ...(await contextFor(ctx, session, onDraft(session))), before: ctx }, final.spec) }; } catch (e) { log.error('archlens: a tabela da resposta:', { error: e }); return out; }
  };
  const stopped = (reason: string) => finish({ kind: 'none' }, reason);

  const send = async (input: Message) => {
    metrics.rounds++;
    let out: Reply;
    try { out = await raceAbort(conv.send(input, { signal: ctl.signal }), ctl.signal); }
    catch (e) {
      if (ctl.signal.aborted) throw abortError();
      throw e;
    }
    metrics.llm += out.ms ?? 0;
    metrics.usage = addUsage(metrics.usage, out.usage);
    return out;
  };
  // The cap is per message (long deltas take many rounds); the draft keeps the running total, for information.
  const spent = () => billed(metrics.usage);
  const tokens = () => base + spent();

  try {
    let input: Message = { text: userText(ctx, req, session.draft) };
    let reminded = false;
    while (metrics.rounds < maxRounds) {
      // One turn can go past the cap: it is only checked before each send.
      if (spent() >= maxTokens) return stopped(`teto de ${maxTokens} tokens por mensagem`);
      const halt = stop?.();
      if (halt) return stopped(halt);
      const out = await send(input);
      if (!out.calls.length) {
        if (reminded) return finish({ kind: 'text', text: out.text ?? '' });
        reminded = true;
        input = { text: REMINDER };
        continue;
      }
      const results: ToolReply[] = [];
      let final: PlanFinal | null = null;
      const refused = new Set<string>(), ending: ToolReply[] = [];
      for (const c of out.calls) {
        metrics.calls++;
        emit({ type: 'stage', stage: stageOf(c.name) });
        const s = Date.now();
        const r = await runPlanTool(ctx, session, c.name, c.input as ToolInput, { signal: ctl.signal, draw });
        const ms = Date.now() - s;
        metrics.tools += ms;
        emit({ type: 'tool', name: c.name, ok: r.ok, ms });
        if (session.changed) planning();
        if (r.ok && r.final && !final) final = r.final;
        if (CHANGES.has(c.name)) refused[r.ok ? 'delete' : 'add'](c.name);
        const result: ToolReply = { id: c.id, content: r.content ?? 'ok', ...(r.ok ? {} : { isError: true }) };
        if (r.ok && r.final) ending.push(result);
        results.push(result);
      }
      if (final && !refused.size) return await answered(final);
      for (const r of ending) Object.assign(r, { content: NOT_SENT, isError: true });
      input = { results };
    }
    return stopped(`teto de ${maxRounds} rodadas`);
  } catch (e) {
    if ((e as CodedError).code === 'E_LLM_ABORT' && ctl.timedOut && !signal?.aborted) return stopped(`teto de ${Math.round(timeoutMs / 1000)} s`);
    // Keep the tool work so the route can still return it.
    (e as PlanRunError).draft = { ...session.draft, usage: { tokens: tokens() } };
    (e as PlanRunError).previews = session.previews;
    (e as PlanRunError).metrics = metrics;
    (e as PlanRunError).asked = asked;
    throw e;
  } finally { done(); }
}
