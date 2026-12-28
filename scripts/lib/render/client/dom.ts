// Shortcuts to the page. The page is written by ../page.ts: what is asked for here is there, so the types say it is.

/** Escapes a text of the base on its way into innerHTML, as content or inside a quoted attribute. */
export const escH = (t: unknown): string => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export const $ = <E extends Element = HTMLElement>(s: string, r: ParentNode = document): E => r.querySelector<E>(s)!;
export const $$ = <E extends HTMLElement | SVGElement = SVGElement>(s: string, r: ParentNode = document): E[] => [...r.querySelectorAll<E>(s)];

/** The bits of the toolbar and the drawer are absent when embedded: there, a stand-in that does nothing. */
export const tb = (s: string): HTMLElement => $(s) || ({ classList: { toggle() {}, remove() {}, add() {} }, addEventListener() {} } as unknown as HTMLElement);

/** The closest `sel` around the target of an event. */
export const around = <E extends HTMLElement | SVGElement = SVGElement>(e: Event, sel: string): E | null => (e.target as Element).closest<E>(sel);

export const nodeIn = (s: ParentNode, id: string): SVGElement => $<SVGElement>(`.node[data-node="${CSS.escape(id)}"]`, s);
export const edgeIn = (s: ParentNode, id: string): SVGElement => $<SVGElement>(`.edge[data-edge="${CSS.escape(id)}"]`, s);
