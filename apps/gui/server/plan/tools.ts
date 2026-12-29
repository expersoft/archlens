// The tools the planning agent can call. Query tools reuse the search executors; none of them writes the base.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  openQuestions, validResolution, resolutionKind, describeItem, summarize, formatSummary,
  toDelta, normalizeRepoUrl, c4KindOf, docsUnsupported, resolveView,
} from '../../../../scripts/lib/index.ts';
import { FINAL_TOOLS, QUERY_TOOLS, docForCard, finalize, findTool, cardTool, relationsTool, tryViewTool } from '../ask/tools.ts';
import { afterDraft } from './after.ts';
import { draftBytes, DRAFT_MAX_BYTES } from './draft.ts';
import { openRepo, readRepoFile, grepRepo, checkRepo, READ_MAX, GREP_MAX } from './repo.ts';
import type { CodedError, Delta, Model, Plan, PlanPreview, SpecInput } from '../../../../scripts/lib/index.ts';
import type { ClarifyOption, Tool, ToolFailure, ToolInput, ToolOptions, ToolResult } from '../ask/tools.ts';
import type { BaseContext } from '../bases.ts';
import type { AfterDraft } from './after.ts';
import type { Draft } from './draft.ts';
import type { GitSettings, RepoTarget } from './repo.ts';

/** A question of the plan put to the user, with what the agent recommends. */
export interface Decision { n: number; key: string; class: string; question: string; options: string[]; recommendation: string; reason: string }
/** What ends a round. `none`: the view asked for has nothing to show, and `warning` says why. */
export type PlanFinal = { kind: 'view'; spec: SpecInput; title: string; text?: string; answer: boolean } | { kind: 'element'; id: string; name: string; text?: string }
  | { kind: 'clarify'; question: string; options: ClarifyOption[] } | { kind: 'none'; warning: string }
  | { kind: 'decision'; item: Decision } | { kind: 'question'; question: string } | { kind: 'text'; text: string }
  | { kind: 'notes'; overview: string; notes: string };
export type PlanToolResult = { ok: true; content: string; final?: PlanFinal } | (ToolFailure & { final?: undefined });
/**
 * The state of a message; the tools change it in place. `showing`: what the screen has, the draft when it does not say; `changed`:
 * the round wrote the draft; `after`: the last one calculated.
 */
export interface PlanSession {
  draft: Draft; previews: SpecInput[]; attach?: RepoTarget; git?: GitSettings; showing?: 'base' | 'draft'; changed?: boolean;
  after?: { draft: Draft; value: AfterDraft | null };
}
type PlanTool = (ctx: BaseContext, session: PlanSession, input: ToolInput, opts: ToolOptions) => PlanToolResult | Promise<PlanToolResult>;
type OpenQuestion = ReturnType<typeof openQuestions>[number];

const str = { type: 'string' };
const obj = (properties: Record<string, object>, required: string[] = []): Tool['input_schema'] => ({ type: 'object', properties, required, additionalProperties: false });

export const REFERENCES = ['merge', 'free-text', 'repo-reading', 'base', 'notation', 'archimate', 'c4', 'views'];

const OPTIONS: Record<string, string[]> = { conflict: ['keep', 'take', 'value:<x>'], 'view-conflict': ['keep', 'take'], 'possible-duplicate': ['same', 'different'], op: ['yes', 'no'] };
const optionsOf = (it: OpenQuestion) => OPTIONS[resolutionKind(it) as string] ?? [];

const withInputs = (t: Tool, properties: Record<string, object>): Tool => ({ ...t, input_schema: { ...t.input_schema, properties: { ...t.input_schema.properties, ...properties } } });
const DRAFT = { draft: { type: 'boolean', description: 'true: a base como o rascunho a deixa; sem ele, a base gravada' } };
const TEXT = { text: { type: 'string', description: 'uma ou duas frases para a conversa, junto do que é mostrado' } };
const SHOW_TOOLS = FINAL_TOOLS.map(t => (t.name === 'clarify' ? t : withInputs(t, TEXT)));

const PLAN_ONLY: Tool[] = [
  { name: 'read_reference', description: `Lê uma referência do archlens (references/<nome>.md). Nomes: ${REFERENCES.join(', ')}.`,
    input_schema: obj({ name: { type: 'string', enum: REFERENCES } }, ['name']) },
  { name: 'set_delta', description: 'Guarda o delta (archlens-delta 1.0) do rascunho, depois de validá-lo. Um delta novo descarta o plano anterior.',
    input_schema: obj({ delta: { type: 'object' } }, ['delta']) },
  { name: 'plan_draft', description: 'Planeja o delta do rascunho contra a base e devolve o resumo: perguntas abertas ou contagens do plano final.',
    input_schema: obj({}) },
  { name: 'show_plan', description: 'Relatório do plano atual do rascunho (o que muda na base e o que está pendente).',
    input_schema: obj({}) },
  { name: 'set_note', description: 'Guarda a nota do rascunho (por que a mudança, premissas).',
    input_schema: obj({ text: str }, ['text']) },
  { name: 'add_preview', description: 'Valida uma spec de visão e a junta às prévias mostradas ao usuário. Não encerra a rodada.',
    input_schema: obj({ spec: { type: 'object' } }, ['spec']) },
  { name: 'ask_decision', description: 'Pergunta ao usuário uma decisão aberta do plano (key de plan_draft), com a sua recomendação e o motivo, e encerra a rodada.',
    input_schema: obj({ key: str, recommendation: str, reason: str }, ['key', 'recommendation', 'reason']) },
  { name: 'ask_user', description: 'Faz uma pergunta livre ao usuário e encerra a rodada.',
    input_schema: obj({ question: str }, ['question']) },
  { name: 'reply', description: 'Responde ao usuário em texto e encerra a rodada.',
    input_schema: obj({ text: str }, ['text']) },
  { name: 'draft_notes', description: 'Propõe ao usuário as notas de interpretação da rodada aplicada (overview: propósito, decisões, riscos; notes: notas) e encerra a rodada. Não grava: o usuário revisa e aprova.',
    input_schema: obj({ overview: str, notes: str }) },
  { name: 'read_notes', description: 'Lê as notas de interpretação atuais da base (overview e notes), para draft_notes atualizá-las em vez de reescrever.',
    input_schema: obj({}) },
  { name: 'read_doc', description: 'Lê a documentação atual de um nó (o texto que as pessoas escrevem na página dele), para você editá-la em vez de reescrevê-la às cegas. Devolve "o nó não tem documentação" quando não há texto.',
    input_schema: obj({ id: str }, ['id']) },
];

const REPO_TOOLS: Tool[] = [
  { name: 'scan_repo', description: 'Lê o repositório que o usuário anexou (clone raso da URL git): resumo do inventário e papel sugerido. Com "as" (system ou service; service pede "system"), monta o delta do repositório e o guarda no rascunho. Um repositório por rascunho.',
    input_schema: obj({ url: str, ref: str, as: { type: 'string', enum: ['system', 'service'] }, system: str, id: str }, ['url']) },
  { name: 'read_file', description: `Lê um arquivo do repositório do rascunho (caminho relativo à raiz, até ${READ_MAX / 1024} KB). Arquivos de segredo são recusados.`,
    input_schema: obj({ path: str }, ['path']) },
  { name: 'grep', description: `Procura uma expressão regular nos arquivos do repositório do rascunho (até ${GREP_MAX} linhas). "glob" filtra os arquivos (ex.: *.yaml, src/**/*.ts).`,
    input_schema: obj({ pattern: str, glob: str }, ['pattern']) },
];

// Fixed order: the prompt cache depends on it.
export const PLAN_TOOLS = [...QUERY_TOOLS.map(t => withInputs(t, DRAFT)), ...SHOW_TOOLS, ...PLAN_ONLY, ...REPO_TOOLS];

const fail = (content: string): ToolFailure => ({ ok: false, content });
// A draft the server would refuse on the next request never leaves the tool.
const TOO_BIG = `o delta deixa o rascunho grande demais (máximo ${DRAFT_MAX_BYTES / 1_000_000} MB); reduza-o (menos elementos, descrições mais curtas)`;
const fits = (draft: Draft) => draftBytes(draft) <= DRAFT_MAX_BYTES;
const isObject = (v: unknown): v is object => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Text from outside the user's turn (base, repository, delta) between the content marks; marks inside it are neutralized. */
export function external(origin: string, text: unknown): string {
  const safe = String(text).replace(/<(\/?conteudo-externo)/gi, '&lt;$1');
  return `<conteudo-externo origem="${String(origin).replace(/[^\p{L}\p{N}_.-]/gu, '')}">\n${safe}\n</conteudo-externo>`;
}

/** What a query reads: the base, or the base as the draft leaves it (the same, when it changes nothing). */
export async function contextFor(ctx: BaseContext, session: PlanSession, draft: boolean): Promise<{ ctx: BaseContext; preview?: PlanPreview }> {
  if (!draft) return { ctx };
  if (session.after?.draft !== session.draft) session.after = { draft: session.draft, value: await afterDraft(ctx, session.draft) };
  return session.after.value ?? { ctx };
}
/** Whether what ends the round is about the draft: the round changed it, or it is what the screen shows. */
export const onDraft = ({ changed, showing }: PlanSession): boolean => !!changed || showing !== 'base';

type Query = (ctx: BaseContext, input: ToolInput, opts: ToolOptions) => ToolResult | Promise<ToolResult>;
/** A query tool over the base or, with `draft: true`, over the draft. */
const query = (run: Query): PlanTool => async (ctx, session, { draft, ...input }, opts) => {
  const over = await contextFor(ctx, session, draft === true);
  const r = await run(over.ctx, input, opts);
  return r.ok ? { ok: true, content: external(over.preview ? 'rascunho' : 'base', r.content) } : r;
};

const said = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
/** A view the model wrote carries its title and a key that stands for it: several are listed side by side. */
const askedSpec = ({ key: _, ...written }: SpecInput, title: string | undefined): SpecInput => {
  const spec = title ? { ...written, title } : written;
  return { ...spec, key: `ask-${createHash('sha1').update(JSON.stringify(spec)).digest('hex').slice(0, 10)}` };
};

/** The tools that end the search, over what the screen shows or the round changed. */
const show = (name: string): PlanTool => async (base, session, input) => {
  let ctx = base, refused: Error | undefined;
  try { ({ ctx } = await contextFor(base, session, onDraft(session))); } catch (e) {
    // a blocked plan has no "after"; an element of the base is still one
    if (name === 'show_view' || (e as CodedError).code !== 'E_PREVIEW_BLOCKED') throw e;
    refused = e as Error;
  }
  const r = finalize(ctx, name, input);
  if (!r.ok) { if (refused) throw refused; return r; }
  const text = said(input.text);
  const withText = text ? { text } : {};
  const { result } = r;
  const final = ((): PlanFinal => {
    if (result.kind === 'view') {
      const title = said(result.title);
      const spec = said(input.view) ? result.spec : askedSpec(result.spec, title);
      return { kind: 'view', spec, title: title ?? resolveView(ctx.model, spec).title, answer: !!result.answer, ...withText };
    }
    if (result.kind === 'element') return { kind: 'element', id: result.id, name: ctx.model.elements.get(result.id)!.name, ...withText };
    if (result.kind === 'clarify') return { kind: 'clarify', question: said(result.question) ?? 'Qual deles?', options: result.options };
    return { kind: 'none', warning: result.warning ?? 'nada a mostrar' };
  })();
  return { ok: true, content: 'resposta enviada ao usuário', final };
};

function readReference(_ctx: BaseContext, _session: PlanSession, { name }: ToolInput): PlanToolResult {
  if (!REFERENCES.includes(name as string)) return fail(`referência desconhecida; use uma de: ${REFERENCES.join(', ')}`);
  return { ok: true, content: readFileSync(new URL(`../../../../references/${name}.md`, import.meta.url), 'utf8') };
}

async function setDelta(ctx: BaseContext, session: PlanSession, { delta }: ToolInput): Promise<PlanToolResult> {
  if (!isObject(delta)) return fail('informe "delta" como objeto');
  try { await ctx.run('check', { delta: delta as Delta }); } catch (e) { return fail((e as Error).message); }
  const next = { ...session.draft, delta, plan: null } as Draft;
  if (!fits(next)) return fail(TOO_BIG);
  session.draft = next;
  return { ok: true, content: 'delta guardado; rode plan_draft para planejar' };
}

function planSummary(plan: Plan): string {
  if (plan.blocked) {
    const list = plan.errors.slice(0, 10).map(e => `- ${e.message ?? e}`).join('\n');
    return `plano bloqueado, ${plan.errors.length} erro(s):\n${external('plano', list)}`;
  }
  if (plan.state === 'open') {
    const open = openQuestions(plan);
    const first = open[0];
    return `plano aberto: ${open.length} pergunta(s) sem resposta. Primeira: ${first.n} (${first.key}, ${first.class})\n${external('plano', describeItem(first))}`;
  }
  const counts = Object.entries(plan.summary).map(([k, v]) => `${k}: ${v}`).join(', ');
  return `plano final: ${counts || 'sem itens'}; ${plan.ops!.length} operação(ões) na base`;
}

async function planDraftTool(ctx: BaseContext, session: PlanSession): Promise<PlanToolResult> {
  // the screen edits alone are something to plan too
  if (!session.draft.delta && !Object.keys(session.draft.edits ?? {}).length) return fail('o rascunho não tem delta; use set_delta antes');
  const { draft, warning } = await ctx.run('replan', { draft: session.draft });
  session.draft = draft;
  return { ok: true, content: `${planSummary(draft.plan!)}${warning ? `\naviso: ${warning}` : ''}` };
}

async function showPlan(ctx: BaseContext, session: PlanSession): Promise<PlanToolResult> {
  if (!session.draft.plan) return fail('o rascunho não tem plano; use plan_draft antes');
  return { ok: true, content: external('plano', await ctx.run('report', { plan: session.draft.plan })) };
}

function setNote(_ctx: BaseContext, session: PlanSession, { text }: ToolInput): PlanToolResult {
  if (typeof text !== 'string') return fail('informe "text" como texto');
  session.draft = { ...session.draft, note: text };
  return { ok: true, content: 'nota guardada' };
}

async function addPreview(ctx: BaseContext, session: PlanSession, { spec }: ToolInput, opts: ToolOptions): Promise<PlanToolResult> {
  const r = await tryViewTool(ctx, { spec }, opts);
  if (!r.ok) return r;
  session.previews.push(spec as SpecInput);
  return { ok: true, content: `prévia ${session.previews.length} adicionada\n${external('base', r.content)}` };
}

function askDecision(_ctx: BaseContext, session: PlanSession, { key, recommendation, reason }: ToolInput): PlanToolResult {
  const open = session.draft.plan ? openQuestions(session.draft.plan) : [];
  const item = open.find(i => i.key === key);
  if (!item) return fail(`"${key}" não é uma pergunta aberta do plano; abertas: ${open.map(i => i.key).join(', ') || 'nenhuma'}`);
  if (!validResolution(item, recommendation)) return fail(`recomendação inválida; use uma de: ${optionsOf(item).join(', ')}`);
  if (typeof reason !== 'string' || !reason.trim()) return fail('informe "reason"');
  const { n, class: kind } = item;
  return { ok: true, content: 'decisão enviada ao usuário',
    final: { kind: 'decision', item: { n, key, class: kind, question: describeItem(item).split('  → ')[0], options: optionsOf(item), recommendation, reason } as Decision } };
}

function askUser(_ctx: BaseContext, _session: PlanSession, { question }: ToolInput): PlanToolResult {
  if (typeof question !== 'string' || !question.trim()) return fail('informe "question"');
  return { ok: true, content: 'pergunta enviada ao usuário', final: { kind: 'question', question } };
}

function reply(_ctx: BaseContext, _session: PlanSession, { text }: ToolInput): PlanToolResult {
  if (typeof text !== 'string' || !text.trim()) return fail('informe "text"');
  return { ok: true, content: 'resposta enviada ao usuário', final: { kind: 'text', text } };
}

function draftNotes(_ctx: BaseContext, _session: PlanSession, { overview = '', notes = '' }: ToolInput): PlanToolResult {
  if (typeof overview !== 'string' || typeof notes !== 'string') return fail('"overview" e "notes" são texto');
  if (!overview.trim() && !notes.trim()) return fail('informe "overview" ou "notes"');
  return { ok: true, content: 'notas enviadas ao usuário', final: { kind: 'notes', overview, notes } };
}

async function readNotes(ctx: BaseContext): Promise<PlanToolResult> {
  const notes = await ctx.run('notes', null);
  const part = (name: 'overview' | 'notes', title: string) => `## ${title}\n\n${typeof notes[name] === 'string' && notes[name].trim() ? notes[name].trim() : '(vazio)'}`;
  return { ok: true, content: external('base', `${part('overview', 'overview')}\n\n${part('notes', 'notes')}`) };
}

async function readDoc(ctx: BaseContext, _session: PlanSession, { id }: ToolInput, { signal }: Pick<ToolOptions, 'signal'> = {}): Promise<PlanToolResult> {
  if (typeof id !== 'string' || !ctx.model.elements.has(id)) return fail(`"${id}" não é um elemento da base; use find_elements para achar o id`);
  if (!ctx.store.supportsDocs) throw docsUnsupported();
  const { doc, why } = await docForCard(ctx, id, signal);
  if (why) return fail(`documentação indisponível: ${why}`);
  return { ok: true, content: typeof doc === 'string' && doc.trim() ? external('base', doc.trim()) : 'o nó não tem documentação' };
}

export const ONE_REPO = 'um repositório por rascunho: aplique ou descarte o atual';
const sameRepo = (a: string, b: string) => normalizeRepoUrl(a.trim()) === normalizeRepoUrl(b.trim());

/** The role checks of `archlens scan --as` against the base. */
function roleProblem(model: Model, { as, system, id }: ToolInput): string | null {
  if (as === undefined) return null;
  if (!['system', 'service'].includes(as as string)) return 'informe "as" como system ou service';
  // null is how some models leave a field out
  for (const [field, v] of Object.entries({ system, id })) if (v != null && typeof v !== 'string') return `"${field}" deve ser o id de um elemento, em texto`;
  if (as === 'service' && !system) return 'com as=service, informe "system" (o id do software system)';
  const kindOf = (x: string) => (model.elements.has(x) ? c4KindOf(model, model.elements.get(x)) : null);
  if (system && model.elements.has(system as string) && kindOf(system as string) !== 'softwareSystem') return `"${system}" não é um software system`;
  const want = as === 'system' ? 'softwareSystem' : 'container';
  if (id && model.elements.has(id as string) && kindOf(id as string) !== want) return `"${id}" na base não é um ${as === 'system' ? 'software system' : 'container'}`;
  return null;
}

async function scanRepo(ctx: BaseContext, session: PlanSession, { url, ref, as, system, id }: ToolInput): Promise<PlanToolResult> {
  if (typeof url !== 'string') return fail('informe "url"');
  const cur = session.draft.repo;
  if (cur && !sameRepo(cur.url, url)) return fail(ONE_REPO);
  const attached = session.attach && sameRepo(session.attach.url, url) ? session.attach : null;
  if (!attached && !cur) return fail('só leio o repositório que o usuário anexou: peça que ele o anexe pelo botão "Anexar repositório"');
  const problem = roleProblem(ctx.model, { as, system, id });
  if (problem) return fail(problem);
  // the user's ref wins over the model's
  const at = attached?.ref ?? ref ?? cur?.ref;
  // as the user wrote it, which is what the server judged: the model's may differ in the ssh user
  const checked = checkRepo({ url: attached?.url ?? cur!.url, ref: at }, { allowFileUrls: !!session.git?.plan?.allowFileUrls });
  const r = await openRepo(checked, session.git ?? {});
  const repo = { url: checked.url, ...(at === undefined ? {} : { ref: at as string }), commit: r.commit };
  const summary = formatSummary(summarize(r.inv, ctx.model)).split('\n').filter(l => !l.startsWith('  próximo passo')).join('\n');
  if (as === undefined) {
    session.draft = { ...session.draft, repo };
    return { ok: true, content: `${external('repositório', summary)}\npróximo passo: confirme o papel (system ou service) com o usuário e chame scan_repo com "as"` };
  }
  // the cast: roleProblem checked `as`, `system` and `id`
  const delta = toDelta(r.inv, { role: as, system, id, base: ctx.model } as Parameters<typeof toDelta>[1]);
  await ctx.run('check', { delta });
  const next = { ...session.draft, repo, delta, plan: null };
  if (!fits(next)) return fail(TOO_BIG);
  session.draft = next;
  return { ok: true, content: `${external('repositório', summary)}\ndelta do repositório guardado (${delta.model!.elements!.length} elemento(s), ${delta.model!.relationships!.length} relação(ões)); rode plan_draft para planejar` };
}

/** The clone of the draft's repository, the same commit it was read at. */
async function draftRepoDir(session: PlanSession): Promise<string> {
  const cur = session.draft.repo;
  if (!cur) throw new Error('o rascunho não tem repositório; leia-o antes com scan_repo');
  const r = await openRepo({ url: cur.url, ref: cur.ref }, session.git ?? {});
  if (r.commit !== cur.commit) throw new Error(`o repositório mudou desde a leitura (agora em ${r.commit.slice(0, 7)}); leia-o de novo com scan_repo`);
  return r.dir;
}

async function readFileTool(_ctx: BaseContext, session: PlanSession, { path }: ToolInput): Promise<PlanToolResult> {
  const text = readRepoFile(await draftRepoDir(session), path);
  return { ok: true, content: external('repositório', `arquivo ${path}:\n${text}`) };
}

async function grepTool(_ctx: BaseContext, session: PlanSession, input: ToolInput): Promise<PlanToolResult> {
  const { lines, more } = await grepRepo(await draftRepoDir(session), input);
  const body = lines.length ? `${lines.join('\n')}${more ? `\n(mais de ${GREP_MAX} linhas; refine o pattern ou o glob)` : ''}` : 'nenhuma linha encontrada';
  return { ok: true, content: external('repositório', body) };
}

const RUN: Record<string, PlanTool> = {
  find_elements: query(findTool), element_card: query(cardTool), relations: query(relationsTool), try_view: query(tryViewTool),
  show_view: show('show_view'), show_element: show('show_element'), clarify: show('clarify'),
  read_reference: readReference, set_delta: setDelta, plan_draft: planDraftTool, show_plan: showPlan, set_note: setNote,
  add_preview: addPreview, ask_decision: askDecision, ask_user: askUser, reply, draft_notes: draftNotes, read_notes: readNotes, read_doc: readDoc,
  scan_repo: scanRepo, read_file: readFileTool, grep: grepTool,
};

/** The tools that write the draft. */
const WRITES = new Set(['set_delta', 'set_note', 'scan_repo']);

/**
 * Runs one planning tool; `session` ({ draft, previews, attach?, git? }) is changed in place. `attach` is the
 * repository the user attached in this message; `git` ({ env, plan }) the server's git settings. Never throws: errors come back as `ok: false`.
 */
export async function runPlanTool(ctx: BaseContext, session: PlanSession, name: string, input: ToolInput | null | undefined, opts: ToolOptions): Promise<PlanToolResult> {
  const fn = Object.hasOwn(RUN, name) ? RUN[name] : null;
  if (!fn) return fail(`ferramenta desconhecida: ${name}`);
  try {
    const r = await fn(ctx, session, input ?? {}, opts);
    if (r.ok && WRITES.has(name)) session.changed = true;
    return r;
  } catch (e) { return fail((e as Error).message); }
}
