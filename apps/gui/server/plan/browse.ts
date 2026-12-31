// Browsing the base as a draft leaves it: what the routes of the base answer (catalog, search, folder, crossing, actions and
// view), over the preview. What the draft removes stays, marked, as in the drawing.
import { navHelpers } from '../bases.ts';
import { catalog, ENDS_MAX, findElements } from '../catalog.ts';
import { actionsFor } from '../navigation.ts';
import { nestState } from '../nesting.ts';
import { afterOf, answerOf } from './after.ts';
import { drawView, keyActions, previewModel, SIGN } from './preview.ts';
import type { SpecInput } from '../../../../scripts/lib/index.ts';
import type { Catalog, FoundElement, Mark } from '../catalog.ts';
import type { Action, CurrentView, NavContext } from '../navigation.ts';
import type { ViewResult } from '../views.ts';
import type { AfterDraft, AnsweredView } from './after.ts';
import type { Previewed } from './jobs.ts';
import type { OpenedDraft } from './opened.ts';
import type { PreviewOptions } from './preview.ts';

/** An opened draft ready to be browsed; `previewed` null: it changes nothing, and what is browsed is the base. */
export interface Browsed { opened: OpenedDraft; previewed: Previewed | null; nav: NavContext; /** How the draft leaves an element. */ mark(id: string): Mark | undefined }

const browsed = new WeakMap<Previewed, Browsed>();
/** Refused as the preview is, for a blocked plan. */
export async function browse(opened: OpenedDraft): Promise<Browsed> {
  if (!opened.changed) return { opened, previewed: null, nav: opened.ctx, mark: () => undefined };
  const previewed = await opened.preview();
  let b = browsed.get(previewed);
  if (!b) {
    const model = previewModel(previewed);
    const docs = new Set(opened.draft.plan?.items.filter(i => i.kind === 'doc' && i.class !== 'unchanged' && i.resolution !== 'keep').map(i => i.target));
    const { changes } = previewed.preview;
    const mark = (id: string): Mark | undefined => { const c = changes.get(id); return c ? SIGN[c.kind] : docs.has(id) ? '~' : undefined; };
    b = { opened, previewed, nav: { model, ...navHelpers(model) }, mark };
    browsed.set(previewed, b);
  }
  return b;
}

const marked = <T extends { id: string }>({ mark }: Browsed, item: T): T & { change?: Mark } => {
  const change = mark(item.id);
  return change ? { ...item, change } : item;
};

export const draftFind = (b: Browsed, q: string, ends = false): (FoundElement & { change?: Mark })[] => findElements(b.nav, q, ends ? ENDS_MAX : undefined, ends).map(h => marked(b, h));

/** The specs come with a key and a title of their own, to be listed and drawn again with the next draft. */
export const draftActions = (b: Browsed, id: string, current?: CurrentView): Action[] => keyActions(b.nav, actionsFor(b.nav, id, current));

const afters = new WeakMap<Previewed, AfterDraft>();
const afterOfDraft = ({ opened, previewed }: Browsed): AfterDraft => {
  const kept = afters.get(previewed!) ?? afterOf(opened.ctx, opened.draft, previewed!.preview);
  afters.set(previewed!, kept);
  return kept;
};

const catalogs = new WeakMap<Previewed, Catalog>();
/** The catalog of the base as it will be, plus what the draft removes; the elements the draft touches say how. */
export function draftCatalog(b: Browsed): Catalog {
  const { opened: { ctx }, previewed, nav } = b;
  if (!previewed) return catalog(ctx);
  let out = catalogs.get(previewed);
  if (!out) {
    const after = catalog(afterOfDraft(b).ctx);
    const stay = new Map(after.elements.map(e => [e.id, e]));
    // in the order of the preview, where what is removed still has its place
    const elements = catalog({ ...ctx, ...nav }).elements.map(e => marked(b, stay.get(e.id) ?? e));
    const saved = previewed.preview.views.map(v => ({ key: v.key, title: v.title ?? v.key, spec: v, saved: true }));
    const keys = new Set(saved.map(v => v.key));
    out = { ...after, name: ctx.name, elements, views: [...saved, ...after.views.filter(v => !v.saved && !keys.has(v.key))] };
    catalogs.set(previewed, out);
  }
  return out;
}

/** The answer of /view; there is no cache of drawings here, nor a whole view to come. */
export type DraftView = Pick<ViewResult, 'html' | 'data' | 'alertInfo' | 'alerts' | 'ms' | 'spec' | 'title' | 'nest' | 'cached' | 'summary'>
  & { nodes: string[] } & Partial<AnsweredView>;

/** A view of the base as the draft leaves it, marked, in the shape of the views of the base. `{ key: 'delta', notation?, nesting? }` is the change view. */
export async function draftView(b: Browsed, asked: SpecInput, { answer = false, ...opts }: Pick<PreviewOptions, 'draw' | 'signal'> & { answer?: boolean }): Promise<DraftView> {
  const { opened: { ctx }, previewed, nav } = b;
  if (!previewed) throw Object.assign(new Error('o rascunho ainda não tem delta para pré-visualizar'), { code: 'E_GUI_PREVIEW' });
  const t0 = performance.now();
  const { spec, title, html, data, alertInfo, summary } = await drawView(previewed, asked, opts);
  const render = performance.now() - t0;
  const nodes = Object.keys((data as { nodes?: object } | null)?.nodes ?? {});
  let answered: Partial<AnsweredView> = {};
  // a view about something the draft removes has no table: the base will not have it
  if (answer) try { answered = answerOf({ ...afterOfDraft(b), before: ctx }, spec); } catch { /* only the drawing */ }
  return {
    html, data, alertInfo, alerts: (alertInfo ?? []).map(a => a.text), nodes, ms: { resolve: 0, layout: 0, render }, spec, title,
    nest: nestState(nav, spec), cached: false, ...(summary ? { summary } : {}), ...answered,
  };
}
