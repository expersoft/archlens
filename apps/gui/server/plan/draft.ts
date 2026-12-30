// The planning draft (archlens-draft): the delta, the screen edits, the plan's answers and the attached repository, saved
// and restored by the user.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { planOn, answersOf, isFinal, objectVersionsOf } from '../../../../scripts/lib/index.ts';
import { checkEdits, composeDelta, screenAnswers } from './edits.ts';
import { checkLinks, hasLinks } from './links.ts';
import { reach, shapeOf } from './reach.ts';
import type { Delta, FinalPlan, Model, Plan, StoredSnapshot, StoreInfo } from '../../../../scripts/lib/index.ts';
import type { Edits, Kept, ScreenConflict } from './edits.ts';
import type { Links } from './links.ts';

export interface DraftRepo { url: string; ref?: string; commit: string }
/**
 * A draft that checkDraft let through, or that the server made. `base`: where it started, or was last planned again.
 * The delta may still be wrong, as in a blocked plan: elements that are null or have no id. `usage`: what the chat spent so far.
 */
export interface Draft {
  'archlens-draft': string; base: { id: string; version: string | null }; archlens: string; delta: Delta | null; plan: Plan | null;
  note: string; repo: DraftRepo | null; usage?: { tokens: number }; edits?: Edits; kept?: Kept[];
  /** Relationships made and removed on screen; absent when there is none. */
  links?: Links;
}
/** What is known of the base a draft is planned over, besides its snapshot. */
export interface DraftContext { id: string; version: string | null; model: Model; store: StoreInfo }

export const DRAFT_VERSION = '1.0';
export const DRAFT_MAX_BYTES = 2_000_000;

const FIELDS = ['archlens-draft', 'base', 'archlens', 'delta', 'plan', 'note', 'repo', 'usage', 'edits', 'kept', 'links'];
const archlensVersion: string = JSON.parse(readFileSync(new URL('../../../../package.json', import.meta.url), 'utf8')).version;

/** The draft's size as the cap measures it: without the plan, which the server always plans again. */
export const draftBytes = (draft: object): number => Buffer.byteLength(JSON.stringify({ ...draft, plan: null }));
export const TOO_BIG = 'o rascunho é grande demais';

const draftError = (message: string) => Object.assign(new Error(message), { code: 'E_GUI_DRAFT' });
const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

export function newDraft(ctx: Pick<DraftContext, 'id' | 'version'>): Draft {
  return { 'archlens-draft': DRAFT_VERSION, base: { id: ctx.id, version: ctx.version }, archlens: archlensVersion, delta: null, plan: null, note: '', repo: null, usage: { tokens: 0 }, edits: {}, kept: [] };
}

/** The screen or the chat proposes something. */
export const isTouched = ({ delta, edits, links }: Pick<Draft, 'delta' | 'edits' | 'links'>): boolean => !!delta || Object.keys(edits ?? {}).length > 0 || hasLinks(links);

/** The URL itself when it carries no credential (`https://user:pass@h`, `https://token@h`). */
export function cleanRepoUrl(url: unknown): string {
  const u = typeof url === 'string' ? url.trim() : '';
  if (!u) throw draftError('o rascunho tem um repositório sem URL');
  // A bare user in ssh:// (git@host) is no secret; any http(s) userinfo and ssh user:pass are.
  const m = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)@/i.exec(u);
  if (m && (m[1].toLowerCase() !== 'ssh' || m[2].includes(':'))) {
    throw draftError('a URL do repositório não pode ter credencial embutida; use o token do ambiente (.env)');
  }
  return u;
}

/** Validates a draft read from a file against the open base (`base`: its snapshot, read by whoever calls); the plan is kept only for its answers (replanDraft redoes it). */
export function checkDraft(obj: unknown, ctx: DraftContext, base: StoredSnapshot | null): Draft & { edits: Edits; kept: Kept[] } {
  if (!isObject(obj)) throw draftError('o arquivo não é um rascunho do archlens');
  if (draftBytes(obj) > DRAFT_MAX_BYTES) throw draftError(TOO_BIG);
  if (obj['archlens-draft'] !== DRAFT_VERSION) throw draftError(`versão de rascunho desconhecida: ${obj['archlens-draft']}`);
  const extra = Object.keys(obj).filter(k => !FIELDS.includes(k));
  if (extra.length) throw draftError(`campos desconhecidos no rascunho: ${extra.join(', ')}`);
  if (!isObject(obj.base) || typeof obj.base.id !== 'string' || typeof obj.base.version !== 'string') throw draftError('rascunho sem a base de origem');
  if (obj.base.id !== ctx.id) throw draftError(`este rascunho é da base "${obj.base.id}"`);
  if (typeof obj.archlens !== 'string') throw draftError('rascunho sem a versão do archlens');
  if (typeof obj.note !== 'string') throw draftError('a nota do rascunho precisa ser texto');
  if (obj.delta !== null) {
    if (!isObject(obj.delta)) throw draftError('o delta do rascunho é inválido');
    try { planOn(ctx.store, base, obj.delta as unknown as Delta); } catch (e) { throw draftError(`o delta do rascunho é inválido: ${(e as Error).message}`); }
  }
  const { edits, kept } = checkEdits(obj.edits, obj.kept);
  const { links: given, ...rest } = obj;
  const links = checkLinks(given);
  if (obj.plan !== null) {
    if (!isTouched({ delta: obj.delta as Delta | null, edits, links })) throw draftError('o rascunho tem plano sem delta');
    if (!isObject(obj.plan)) throw draftError('o plano do rascunho é inválido');
    try { answersOf(obj.plan as unknown as Plan, obj.delta as unknown as Delta); } catch (e) { throw draftError(`o plano do rascunho é inválido: ${(e as Error).message}`); }
  }
  if (obj.usage !== undefined && (!isObject(obj.usage) || !Number.isInteger(obj.usage.tokens) || (obj.usage.tokens as number) < 0)) {
    throw draftError('o consumo do rascunho é inválido');
  }
  let repo: DraftRepo | null = null;
  if (obj.repo !== null) {
    if (!isObject(obj.repo) || typeof obj.repo.commit !== 'string' || (obj.repo.ref !== undefined && typeof obj.repo.ref !== 'string')) {
      throw draftError('o repositório do rascunho é inválido');
    }
    repo = { url: cleanRepoUrl(obj.repo.url), ...(obj.repo.ref === undefined ? {} : { ref: obj.repo.ref }), commit: obj.repo.commit };
  }
  return { ...rest, repo, edits, kept, ...(hasLinks(links) ? { links } : {}) } as unknown as Draft & { edits: Edits; kept: Kept[] };
}

type Item = Plan['items'][number];
/** What tells a question whose key is only a position in the delta (an op, a relationship): null for the others, which keep their key. */
const placeless = (it: Item): string | null => (it.class === 'op' ? JSON.stringify(['op', it.op, it.target, 'status' in it ? it.status : null])
  : it.class === 'conflict' && it.kind === 'relationship' ? JSON.stringify(['rel', it.target, it.field]) : null);
const EMPTY_DELTA = { 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'gui' }, summary: 'Edições feitas na tela' } as Delta;
const ROUNDS = 4;

/** The removals of the chat answered "no". */
export const refusedOf = (draft: Pick<Draft, 'plan'>): ReadonlySet<string> => new Set((draft.plan?.items ?? []).filter(i => i.class === 'op' && i.op === 'remove' && i.resolution === 'no').map(i => (i as { target: string }).target));

/**
 * Plans the agent's delta with the screen edits on top again over `base`, the current one, with the answers it already has
 * plus the ones the edits give; `warning` when the base changed. The answers of ops go by what they are about, never by
 * their key: composing moves the ops, and a "yes" to one removal would be given to another.
 */
export function replanDraft(ctx: DraftContext, draft: Draft, base: StoredSnapshot | null): { draft: Draft; warning?: string } {
  const warning = draft.base.version !== ctx.version
    ? 'a base mudou desde este rascunho; o plano foi refeito contra a base atual' : undefined;
  const from = { id: ctx.id, version: ctx.version };
  const edits = draft.edits ?? {};
  const answers = new Map<string, unknown>(), byPlace = new Map<string, unknown>();
  if (draft.plan) answersOf(draft.plan, draft.delta as Delta); // refuses what is not a plan
  for (const it of draft.plan?.items ?? []) {
    if (it.resolution == null) continue;
    const place = placeless(it);
    if (place) byPlace.set(place, it.resolution); else answers.set(it.key, it.resolution);
  }
  const { composition, conflicts } = reach(shapeOf(ctx.model), draft.delta, edits, draft.kept ?? [], refusedOf(draft));
  const delta = composeDelta(draft.delta, edits, composition) ?? (conflicts.length ? EMPTY_DELTA : null);
  if (delta === null) return { draft: { ...draft, base: from, plan: null }, warning };
  const live = Object.fromEntries(Object.entries(edits).filter(([id]) => !composition.skip.has(id)));
  const roots = new Set(composition.removed.map(r => r.root)), leaving = new Set(composition.removed.flatMap(r => [...r.ids]));
  // the answers of the ops as they stand in this delta, so that one planning is usually enough
  const { ref } = composition;
  (delta.ops ?? []).forEach((o, i) => {
    const target = ref(o?.id), mine = o?.op === 'remove' ? roots.has(target) : o?.op === 'status' && live[target]?.status === o.status;
    const given = mine ? 'yes' : byPlace.get(JSON.stringify(['op', o?.op, target, o?.op === 'status' ? o.status : null]));
    if (given !== undefined) answers.set(`op:${i}`, given);
  });
  let { plan } = planOn(ctx.store, base, delta, { answers });
  // an answer may bring other questions (a removal refused, the ops on what stays): again, until nothing is new
  for (let round = 0; round < ROUNDS; round++) {
    const known: [string, unknown][] = [];
    for (const it of plan.items) { const place = placeless(it); if ('resolution' in it && place && byPlace.has(place)) known.push([it.key, byPlace.get(place)]); }
    const fresh = [...known, ...Object.entries(screenAnswers(plan, live, roots, leaving))].filter(([k, r]) => answers.get(k) !== r);
    if (!fresh.length) break;
    for (const [k, r] of fresh) answers.set(k, r);
    ({ plan } = planOn(ctx.store, base, delta, { answers }));
  }
  if (isFinal(plan)) plan = { ...plan, seen: seenBy(plan, base) } as SeenPlan;
  if (conflicts.length) plan = { ...plan, conflicts } as SeenPlan;
  return { draft: { ...draft, base: from, plan }, warning };
}

/** The conflicts still waiting for the user's answer, as the last planning found them. */
export const conflictsOf = (draft: Pick<Draft, 'plan'>): ScreenConflict[] => (draft.plan as SeenPlan | null)?.conflicts ?? [];

/** The ops hash the user confirms before the apply: null while a question or a conflict is pending. */
export function draftOpsHash(draft: Pick<Draft, 'plan'>): string | null {
  return conflictsOf(draft).length ? null : opsHashOf(draft.plan);
}

const sha = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/**
 * The content, in `base`, of what the plan reads and writes. Not `plan.objects`: on json it has the version of the whole
 * base for every object, and any change anywhere would count.
 */
const seenBy = (plan: FinalPlan, base: StoredSnapshot | null) => sha([...objectVersionsOf(base, Object.keys(plan.objects ?? {}))]);
/** `conflicts`: only when there are any. */
type SeenPlan = FinalPlan & { seen?: string; conflicts?: ScreenConflict[] };

/**
 * What the user confirms of a plan, hashed: its store operations, the content they were decided on (`seen`, put by
 * replanDraft) and the possible duplicates it knew. The content tells when a node to remove, or a text to replace, was
 * changed by someone else, which leaves the operations as they were. The id and the date of the round are left out: they
 * are given when it is written, and any other round changes them. null while the plan is not final.
 */
export function opsHashOf(plan: Plan | null): string | null {
  if (!isFinal(plan)) return null;
  const ops = plan.ops.map(op => (op.op === 'appendHistory' ? { ...op, entry: { ...op.entry, id: null, date: null } } : op));
  return sha([ops, (plan as SeenPlan).seen, plan.knownCandidates]);
}
