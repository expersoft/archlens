// What the parts of the page share. It is filled in by initState: loading a module of the client does not touch the page.
import { $, $$ } from './dom.ts';
import type { ViewData } from '../view-data.ts';

/** The JSON block of the page (renderHtml). */
export interface PageData { title: string; minScreenPx: number; views: ViewData[]; /** Inside the GUI iframe: no toolbar nor drawer, and it talks to the parent. */ embed?: true }
export interface Rect { x: number; y: number; w: number; h: number }
type Timer = ReturnType<typeof setTimeout>;

interface State {
  data: PageData; sections: HTMLElement[]; reduced: boolean;
  current: number; selected: string | null;
  /** The step of the animation to come; undefined when none runs. */
  timer?: Timer;
  /** The viewBox of each view, and whether it is still at "fit" (re-fit on resize instead of keeping the zoom). */
  vb: Rect[]; fitted: boolean[];
  hoverTimer?: Timer; previewing: { kind: 'node' | 'edge'; id: string } | null; pinned: string | null; dragging: boolean;
  /** The GUI was told of a clicked line, and has its card open. */
  lined: boolean;
  /** The GUI asks for the other end of a relationship (pick.ts). */
  picking: { not: Set<string>; at?: string } | null;
}

export const state = { current: 0, selected: null, previewing: null, pinned: null, dragging: false, picking: null, lined: false } as unknown as State;

export function initState(): void {
  state.data = JSON.parse($('#archlens-data').textContent!);
  state.sections = $$<HTMLElement>('.view');
  state.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  state.vb = state.sections.map(s => { const { dataset } = $<SVGElement>('svg', s); return { x: 0, y: 0, w: +dataset.w!, h: +dataset.h! }; });
  state.fitted = state.sections.map(() => true);
}

export const embedded = (): boolean => !!state.data.embed;
export const view = (): ViewData => state.data.views[state.current];
export const sec = (): HTMLElement => state.sections[state.current];
export const svgOf = (section: HTMLElement): SVGSVGElement => $<SVGSVGElement>('svg', section);
export const svg = (): SVGSVGElement => svgOf(sec());
