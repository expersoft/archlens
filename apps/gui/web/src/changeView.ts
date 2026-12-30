// "O que muda": the view of what the draft changes, made again for each draft.
import type { Catalog, PreviewChange, ViewData, ViewSpec } from './api';
import type { Step } from './history';

/** What is asked for it; the server makes the rest. */
export const CHANGE = { key: 'delta', title: 'O que muda' } satisfies ViewSpec;
export const isChange = (spec: ViewSpec) => spec.key === CHANGE.key && spec.title === CHANGE.title;

/** The draft only has new units with nothing in them: a unit is a frame, and there is nothing to draw yet. */
export function onlyEmptyUnits({ elements }: Catalog): boolean {
  const marked = elements.filter((e) => e.change);
  return marked.length > 0 && marked.every((e) => e.change === '+' && e.type === 'grouping' && !elements.some((o) => o.unit === e.id));
}

/** The change view as a common one, over what exists now; null when nothing it was about is left. */
export function settled(drawn: ViewSpec, has: (id: string) => boolean): ViewSpec | null {
  const { key: _, ...spec } = drawn as ViewSpec & { focus?: string[]; include?: string[]; scope?: string; anchor?: string };
  if (spec.scope !== undefined && !has(spec.scope)) return null;
  const focus = spec.focus?.filter(has), include = spec.include?.filter(has);
  if (!focus?.length && !include?.length) return null;
  const anchor = spec.anchor === undefined || has(spec.anchor) ? spec.anchor : include?.[0];
  return { ...spec, ...(focus ? { focus } : {}), ...(include ? { include } : {}), ...(anchor === undefined ? {} : { anchor }) };
}

/** The step to show after the draft is gone: the current one, else the nearest before it that `opens`; -1: the home page. */
export async function lastThatOpens(steps: Step[], cur: number, opens: (s: Step) => Promise<boolean>): Promise<number> {
  for (let i = cur; i >= 0; i--) if (await opens(steps[i])) return i;
  return -1;
}

/** Names of the changes since `before` that the view does not draw; a relationship is drawn with both its ends. */
export function leftOut(before: PreviewChange[], now: PreviewChange[], view: ViewData): string[] {
  const had = new Set(before.map((c) => JSON.stringify(c)));
  const drawn = (id: string) => !!view.nodes[id] || !!view.frames?.[id];
  const out = now.filter((c) => !had.has(JSON.stringify(c)) && !(c.kind === 'relationship' ? c.ends ?? [] : [c.id]).every(drawn));
  return [...new Map(out.map((c) => [`${c.kind === 'relationship'}/${c.id}`, c.name])).values()];
}
