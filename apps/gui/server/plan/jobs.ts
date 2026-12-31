// The jobs of planning in the worker of a base (see ../base-jobs.ts). Those of planJobs are functions over the base as last
// read, which they never change; those of writeJobs write it, and read it again before and after.
import { applyAndDocument, checkDocText, describeItem, docsUnsupported, openQuestions, planOn, previewOn, readOutputs, refreshDocument, showOn, writeNotes } from '../../../../scripts/lib/index.ts';
import { checkDraft, conflictsOf, draftBytes, draftOpsHash, newDraft, replanDraft, DRAFT_MAX_BYTES, TOO_BIG } from './draft.ts';
import { changeDraft, isWayOut } from './change.ts';
import { assertEditable, knownOf } from './create.ts';
import { linkOptions } from './line.ts';
import type { ApplyStep, Author, CodedError, Delta, DeltaRelationship, Documented, Notes, Plan, PlanPreview } from '../../../../scripts/lib/index.ts';
import type { BaseAccess, BaseView } from '../base-jobs.ts';
import type { Draft } from './draft.ts';
import type { Changed, ScreenEdit } from './change.ts';
import type { ScreenConflict } from './edits.ts';
import type { LinkOptions } from './line.ts';

/** A draft planned again; `warning`: the base is not the one it was made on. */
export interface Replanned { draft: Draft; warning?: string }
/** With what the edit left out, made or found: see Changed. */
export type Edited = Replanned & Omit<Changed, 'draft'>;
export interface Impact {
  /** Without the element itself. */
  elements: { id: string; name: string; type: string }[];
  relationships: { id: string; type: string; from: string; to: string; fromName: string; toName: string }[];
  /** Elements left without a unit. */
  members: { id: string; name: string }[];
  /** `hide`: retiring takes the element out of it. */
  views: { key: string; title: string; action: 'remove' | 'trim' | 'hide' }[];
  /** Why it cannot be done, as the edit would answer. */
  refused?: string;
}
/** What the preview reads of a draft. */
export type PreviewDraft = Pick<Draft, 'delta' | 'plan' | 'edits' | 'links'>;
/** The base as a draft would leave it; `report`: the plan told as text, when asked for. */
export interface Previewed { preview: PlanPreview; warning?: string; report: string | null }

export interface PlanJobs {
  /** The draft of the browser (without the field, a new one), checked and planned again. */
  open: { input: { draft?: unknown }; output: Replanned };
  /** A draft this server already checked, planned again. */
  replan: { input: { draft: Draft }; output: Replanned };
  /** An edit made on screen, put in the draft and planned again. */
  edit: { input: { draft?: unknown; edit: ScreenEdit }; output: Edited };
  /** What removing or retiring an element takes with it, over the draft; nothing changes. */
  impact: { input: { draft?: unknown; id: string; action: 'remove' | 'retired' }; output: Impact };
  /** What may link two elements, over the draft; nothing changes. */
  link: { input: { draft?: unknown; from: string; to: string }; output: LinkOptions };
  /** Only the refusal of a delta that cannot be planned. */
  check: { input: { delta: Delta }; output: null };
  report: { input: { plan: Plan }; output: string };
  preview: { input: { draft: PreviewDraft; report?: boolean }; output: Previewed };
  notes: { input: null; output: Notes };
}

type PlainDocError = { docError?: { code?: string; message: string } };
type WithPlainError<T> = T extends unknown ? Omit<T, 'docError'> & PlainDocError : never;
/** The round written, as plain data. */
export type WrittenRound = WithPlainError<Documented>;
/** The plan is not the one confirmed any more: what the browser gets to review it again. `opsHash`: null while it is not final. */
export interface Unconfirmed {
  draft: Draft; opsHash: string | null; questions: { key: string; class: string; question: string }[]; screenConflicts: ScreenConflict[]; warning?: string;
}
/** The steps of a job that writes: `check` is the plan confirmed, right before the core's own. */
export type JobStep = ApplyStep | { step: 'check'; state: 'done'; detail?: undefined };
export interface WriteJobs {
  /** Plans the draft again over the base as it is now, and writes it only when it is the one confirmed. */
  apply: { input: { draft: unknown; confirm: string; author?: Author }; output: { refused: Unconfirmed; round?: undefined } | { round: WrittenRound; refused?: undefined } };
  /** The document comes with them when the base keeps it. */
  writeNotes: { input: { notes: Partial<Notes>; author?: Author }; output: { doc: string | null } & PlainDocError };
  /** The document regenerated, over a base nobody changes. */
  document: { input: null; output: { doc: string } };
}

const refusal = (message: string, code?: string) => Object.assign(new Error(message), { status: 400, code });
/** The core's message without its leading code ("E_X: …"). */
const coreMessage = (e: CodedError) => (e.code && e.message.startsWith(`${e.code}: `) ? e.message.slice(e.code.length + 2) : e.message);

/** `draft` with the documentation of `id` out of the screen layer (and its "keep mine" answers). */
function dropDoc<D extends Pick<Draft, 'edits' | 'kept'>>(draft: D, id: string): D {
  const entry = draft.edits?.[id];
  if (typeof entry?.doc !== 'string') return draft;
  const { doc: _doc, ...rest } = entry;
  const edits = { ...draft.edits };
  if (Object.keys(rest).length) edits[id] = rest; else delete edits[id];
  return { ...draft, edits, kept: (draft.kept ?? []).filter(k => !(k.id === id && k.field === 'doc')) };
}

/** The documentation an edit writes, as text the core accepts. */
function editedDoc(base: BaseView, { id, text }: { id: string; text?: unknown }): string {
  if (!base.store.supportsDocs) { const e = docsUnsupported(); throw refusal(coreMessage(e), e.code); }
  if (typeof text !== 'string') throw refusal(`a documentação editada de "${id}" precisa ser texto`, 'E_GUI_DRAFT');
  try { checkDocText(text, id); } catch (e) { throw refusal(coreMessage(e as CodedError), (e as CodedError).code); }
  return text;
}

/** A refusal of an edit, as the browser gets it. */
function asked<T>(run: () => T): T {
  try { return run(); } catch (e) {
    const { code } = e as CodedError;
    if (code === 'E_GUI_DRAFT' || code === 'E_UNKNOWN_REF') throw Object.assign(e as Error, { status: 400 });
    throw e;
  }
}

type PlanFault = NonNullable<Plan['errors']>[number];
/** The error `next` has and `before` has not, unless the edit left fewer of them. */
function faultOf(next: Draft, before: Draft): PlanFault | undefined {
  const now = next.plan?.errors ?? [], had = before.plan?.errors ?? [];
  const same = (a: PlanFault, b: PlanFault) => a.code === b.code && a.message === b.message;
  return now.length < had.length ? undefined : now.find(e => !had.some(h => same(e, h)));
}
/** An edit that leaves the plan with an error it had not is refused: the person would have a draft that cannot be applied and not know why. */
function assertNoWorse(next: Draft, before: () => Draft): void {
  if (!next.plan?.errors?.length) return;
  const e = faultOf(next, before());
  if (e) throw refusal(coreMessage(Object.assign(new Error(e.message), { code: e.code })), e.code);
}

export const planJobs: { [J in keyof PlanJobs]: (base: BaseView, input: PlanJobs[J]['input']) => PlanJobs[J]['output'] } = {
  open: (base, input) => replanDraft(base, checkDraft(Object.hasOwn(input, 'draft') ? input.draft : newDraft(base), base, base.snapshot), base.snapshot),
  replan: (base, { draft }) => replanDraft(base, draft, base.snapshot),

  /** A documentation equal to the base's leaves the screen layer (unless the chat proposes another text): it changes nothing. */
  edit(base, { draft, edit }) {
    const doc = edit.op === 'doc' ? editedDoc(base, edit as ScreenEdit & { id: string }) : null;
    const checked = checkDraft(draft ?? newDraft(base), base, base.snapshot);
    const { draft: changed, ...told } = asked(() => changeDraft(checked, edit, base.model));
    let next = changed;
    if (doc !== null) {
      const { id } = edit as { id: string }, docs = base.snapshot.docs ?? {};
      const chat = checked.delta?.docs?.find(d => d?.id === id);
      if (doc.trim() === (base.model.elements.has(id) && Object.hasOwn(docs, id) ? docs[id] : '').trim() && (!chat || chat.text.trim() === doc.trim())) next = dropDoc(next, id);
    }
    // the cap the draft is opened with: an edit never leaves a draft that would not open again
    if (draftBytes(next) > DRAFT_MAX_BYTES) throw refusal(TOO_BIG, 'E_GUI_DRAFT');
    const out = replanDraft(base, next, base.snapshot); // the edit leaves the plan's state and ops behind
    if (!isWayOut(edit)) assertNoWorse(out.draft, () => replanDraft(base, checked, base.snapshot).draft);
    return { ...out, ...told };
  },

  impact(base, { draft, id, action }) {
    const now = checkDraft(draft ?? newDraft(base), base, base.snapshot);
    const known = knownOf(now, base.model), { scene } = known;
    asked(() => assertEditable(id, known));
    const next = replanDraft(base, changeDraft(now, action === 'remove' ? { op: 'remove', id } : { op: 'status', id, status: 'retired' }, base.model).draft, base.snapshot).draft;
    const op = next.plan?.items.find(i => i.class === 'op' && i.target === id && i.op === (action === 'remove' ? 'remove' : 'status'));
    const titles = new Map([...base.snapshot.raw.views ?? [], ...now.delta?.views ?? []].map(v => [v.key, v.title ?? v.key]));
    const view = (key: string, how: Impact['views'][number]['action']) => ({ key, title: titles.get(key) ?? key, action: how });
    const refused = next.plan?.errors?.length ? faultOf(next, replanDraft(base, now, base.snapshot).draft)?.message : undefined;
    const rest = refused === undefined ? {} : { refused };
    if (action === 'retired') return { elements: [], relationships: [], members: [], views: (op && 'views' in op ? op.views ?? [] : []).map(k => view(k, 'hide')), ...rest };
    const all = scene.subtree(id), name = (x: string) => scene.name(x);
    // what the base has of it, and then what the draft puts there: that one only leaves the draft
    const relationships: Impact['relationships'] = base.model.relationships.filter(r => all.has(r.from) || all.has(r.to))
      .map(({ id: r, type, from, to }) => ({ id: r, type, from, to, fromName: name(from), toName: name(to) }));
    [...now.delta?.model?.relationships ?? [], ...now.links?.add ?? []].forEach((r: DeltaRelationship, i) => {
      const from = scene.ref(r.from), to = scene.ref(r.to);
      const there = relationships.some(x => x.id === r.id || (x.from === from && x.to === to && x.type === r.type));
      if ((all.has(from) || all.has(to)) && !there) relationships.push({ id: r.id ?? `rel:${i}`, type: r.type ?? '', from, to, fromName: name(from), toName: name(to) });
    });
    return {
      elements: [...all].filter(x => x !== id).map(x => ({ id: x, name: name(x), type: scene.type(x) ?? '' })), relationships,
      members: known.others(id).filter(o => scene.type(id) === 'grouping' && (scene.group(o.id) === id || scene.parent(o.id) === id)).map(o => ({ id: o.id, name: o.name })),
      views: (op && 'cascade' in op ? op.cascade?.views ?? [] : []).map(v => view(v.key, v.action)), ...rest,
    };
  },

  link: (base, { draft, from, to }) => linkOptions(checkDraft(draft ?? newDraft(base), base, base.snapshot), base.model, from, to),

  check(base, { delta }) { planOn(base.store, base.snapshot, delta); return null; },
  report: (base, { plan }) => showOn(base.store, base.snapshot, plan) as string,

  /** The draft's plan is made from the agent's delta with the screen edits on top: a draft with only screen edits has a plan and no delta. */
  preview(base, { draft: { plan, delta }, report = false }) {
    if (!plan && !delta) throw Object.assign(new Error('o rascunho ainda não tem delta para pré-visualizar'), { code: 'E_GUI_PREVIEW' });
    const { preview, warning } = previewOn(base.store, base.snapshot, plan ? { plan } : { delta: delta! });
    return { preview, ...(warning ? { warning } : {}), report: report && plan ? showOn(base.store, base.snapshot, plan) as string : null };
  },
  notes: base => base.snapshot.notes ?? {},
};

const questionsOf = (plan: Plan | null) => (plan ? openQuestions(plan).map(i => ({ key: i.key, class: i.class as string, question: describeItem(i).split('  → ')[0] })) : []);
const plainDocError = (e: unknown): PlainDocError => (e ? { docError: { code: (e as CodedError).code, message: (e as CodedError).message } } : {});

/**
 * `write()` and then the base read again, also when the write was refused: whoever plans next does it over what is there.
 * If that reading fails, what was written stands, and the base is shown with its error.
 */
async function thenRead<T>(base: BaseAccess, write: () => Promise<T>): Promise<T> {
  try { return await write(); } finally { await base.refresh().catch(() => {}); }
}

export const writeJobs: { [J in keyof WriteJobs]: (base: BaseAccess, input: WriteJobs[J]['input'], onStep: (step: JobStep) => void) => Promise<WriteJobs[J]['output']> } = {
  async apply(base, { draft, confirm, author }, onStep) {
    const { draft: planned, warning } = planJobs.open(await base.refresh(), { draft });
    const opsHash = draftOpsHash(planned);
    if (opsHash === null || opsHash !== confirm) {
      return { refused: { draft: planned, opsHash, questions: questionsOf(planned.plan), screenConflicts: conflictsOf(planned), ...(warning ? { warning } : {}) } };
    }
    const store = base.store();
    const plan = planned.plan!;
    if (plan.ops?.length) readOutputs(store.locator.path); // an invalid option is refused before anything is said to be under way
    onStep({ step: 'check', state: 'done' });
    return thenRead(base, async () => {
      const { docError, ...round } = await applyAndDocument(store, plan, { onStep, author });
      return { round: { ...round, ...plainDocError(docError) } as WrittenRound };
    });
  },
  writeNotes: (base, { notes, author }, onStep) => thenRead(base, async () => {
    onStep({ step: 'write', state: 'start' }); // from here on, a crash may come after the write
    const { doc, docError } = await writeNotes(base.store(), notes, { author });
    return { doc, ...plainDocError(docError) };
  }),
  document: async base => ({ doc: await refreshDocument(base.store()) }),
};
