// What the screen reads from: the saved base, or the base as the draft leaves it, behind one interface.
import {
  find, flip, getActions, getCatalog, getCrossing, getElement, getFolder, getView,
  planActions, planCatalog, planCrossing, planElement, planFind, planFlip, planFolder, planView,
  type Action, type Card, type Catalog, type Crossing, type Draft, type FindHit, type FolderAsk, type FolderView, type Notation, type ViewResult, type ViewSpec,
} from './api';

/** `doc`, `docRaw`: only from the draft; in the base the documentation is asked for apart. */
export interface SourceElement { card: Card | null; docs: boolean; removed: boolean; doc?: string | null; docRaw?: string | null }
export interface Source {
  readonly base: string;
  readonly showing: 'base' | 'draft';
  /** Changes whenever what this source answers may have changed. */
  readonly stamp: string;
  catalog(): Promise<Catalog>;
  /** `answer`: with the table and the markdown of the view. */
  view(spec: ViewSpec, opts?: { signal?: AbortSignal; answer?: boolean }): Promise<ViewResult>;
  /** `current`: the view on screen or, without one, the notation to keep. */
  actions(id: string, current?: ViewSpec | Notation): Promise<{ actions: Action[] }>;
  flip(spec: ViewSpec): Promise<{ spec: ViewSpec }>;
  folder(folder: FolderAsk): Promise<FolderView>;
  crossing(units: string[]): Promise<Crossing>;
  find(q: string): Promise<FindHit[]>;
  element(id: string): Promise<SourceElement>;
}

/** `baseRev`: grows when the base may have been written. */
export function savedSource(base: string, baseRev: number): Source {
  return {
    base, showing: 'base', stamp: `${base}\u0000${baseRev}`,
    catalog: () => getCatalog(base),
    view: (spec, opts) => getView(base, spec, opts),
    actions: (id, current) => getActions(base, id, current),
    flip: (spec) => flip(base, spec),
    folder: (folder) => getFolder(base, folder),
    crossing: (units) => getCrossing(base, units),
    find: (q) => find(base, q),
    element: async (id) => { const { card, docs } = await getElement(base, id); return { card, docs: !!docs, removed: false }; },
  };
}

/** `draftRev`: the `rev` of the draft session. */
export function draftSource(base: string, draft: Draft, baseRev: number, draftRev: number): Source {
  return {
    base, showing: 'draft', stamp: `${base}\u0000${baseRev}\u0000${draftRev}`,
    catalog: () => planCatalog(base, draft),
    view: (spec, opts) => planView(base, draft, spec, opts),
    actions: (id, current) => planActions(base, draft, id, current),
    flip: (spec) => planFlip(base, draft, spec),
    folder: (folder) => planFolder(base, draft, folder),
    crossing: (units) => planCrossing(base, draft, units),
    find: (q) => planFind(base, draft, q),
    element: (id) => planElement(base, draft, id),
  };
}
