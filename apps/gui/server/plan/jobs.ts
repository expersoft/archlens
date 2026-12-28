// The planning jobs of the worker of a base (see ../base-jobs.ts): functions over the base as last read, which they never
// change. None of them goes to the store, but the plan that comes out is checked against it when it is written.
import { checkDocText, docsUnsupported, planOn, previewOn, showOn } from '../../../../scripts/lib/index.ts';
import { checkDraft, draftBytes, newDraft, replanDraft, DRAFT_MAX_BYTES, TOO_BIG } from './draft.ts';
import { applyEdit, findDeltaElement } from './edits.ts';
import type { CodedError, Delta, Notes, Plan, PlanPreview } from '../../../../scripts/lib/index.ts';
import type { BaseView } from '../base-jobs.ts';
import type { Draft } from './draft.ts';
import type { Edit } from './edits.ts';

/** A draft planned again; `warning`: the base is not the one it was made on. */
export interface Replanned { draft: Draft; warning?: string }
/** What the preview reads of a draft. */
export type PreviewDraft = Pick<Draft, 'delta' | 'plan' | 'edits'>;
/** The base as a draft would leave it; `report`: the plan told as text, when asked for. */
export interface Previewed { preview: PlanPreview; warning?: string; report: string | null }

export interface PlanJobs {
  /** The draft of the browser (without the field, a new one), checked and planned again. */
  open: { input: { draft?: unknown }; output: Replanned };
  /** A draft this server already checked, planned again. */
  replan: { input: { draft: Draft }; output: Replanned };
  /** An edit made on screen, put in the draft and planned again. */
  edit: { input: { draft?: unknown; edit: Edit & { id: string } }; output: Replanned };
  /** Only the refusal of a delta that cannot be planned. */
  check: { input: { delta: Delta }; output: null };
  report: { input: { plan: Plan }; output: string };
  preview: { input: { draft: PreviewDraft; report?: boolean }; output: Previewed };
  notes: { input: null; output: Notes };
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
function editedDoc(base: BaseView, { id, text }: Edit & { id: string }): string {
  if (!base.store.supportsDocs) { const e = docsUnsupported(); throw refusal(coreMessage(e), e.code); }
  if (typeof text !== 'string') throw refusal(`a documentação editada de "${id}" precisa ser texto`, 'E_GUI_DRAFT');
  try { checkDocText(text, id); } catch (e) { throw refusal(coreMessage(e as CodedError), (e as CodedError).code); }
  return text;
}

export const planJobs: { [J in keyof PlanJobs]: (base: BaseView, input: PlanJobs[J]['input']) => PlanJobs[J]['output'] } = {
  open: (base, input) => replanDraft(base, checkDraft(Object.hasOwn(input, 'draft') ? input.draft : newDraft(base), base, base.snapshot), base.snapshot),
  replan: (base, { draft }) => replanDraft(base, draft, base.snapshot),

  /** A documentation equal to the base's leaves the screen layer (unless the chat proposes another text): it changes nothing. */
  edit(base, { draft, edit }) {
    const { id } = edit;
    const inBase = base.model.elements.get(id);
    const doc = edit.op === 'doc' ? editedDoc(base, edit) : null;
    const checked = checkDraft(draft ?? newDraft(base), base, base.snapshot);
    if ((edit.op === 'properties' || edit.op === 'doc') && !inBase && !findDeltaElement(checked.delta, id)) {
      throw refusal(`"${id}" não existe na base nem no rascunho`, 'E_UNKNOWN_REF');
    }
    let next = applyEdit(checked, edit, inBase?.properties ?? {});
    const docs = base.snapshot.docs ?? {};
    if (doc !== null && doc.trim() === (inBase && Object.hasOwn(docs, id) ? docs[id] : '').trim()) {
      const chat = checked.delta?.docs?.find(d => d?.id === id);
      if (!chat || chat.text.trim() === doc.trim()) next = dropDoc(next, id);
    }
    // the cap the draft is opened with: an edit never leaves a draft that would not open again
    if (draftBytes(next) > DRAFT_MAX_BYTES) throw refusal(TOO_BIG, 'E_GUI_DRAFT');
    return replanDraft(base, next, base.snapshot); // applyEdit leaves the plan's state and ops behind
  },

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
