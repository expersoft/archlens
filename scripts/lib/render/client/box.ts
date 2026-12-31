// Only inside the GUI: where the chosen node is, for the GUI to put its own things by it, the frames that can be chosen, and the paint of what is on its way out.
import { post } from './bridge.ts';
import { clearPreview, hideCard } from './card.ts';
import { $, $$, nodeIn } from './dom.ts';
import { embedded, state, svg, svgOf, view, type Rect } from './state.ts';
import { clearTrace } from './trace.ts';

/** What has to be on the screen for it to count as visible, in px; all of it, when it is smaller. */
const ENOUGH = 24;
const NOWHERE = { id: null, x: 0, y: 0, w: 0, h: 0, visible: false };
const round = (n: number) => Math.round(n * 10) / 10;

/** The frame of a unit, or the one around an open C4 system. */
export const frameIn = (s: ParentNode, id: string): SVGElement | null => $<SVGElement>(`.gframe[data-frame="${CSS.escape(id)}"], .boundary[data-boundary="${CSS.escape(id)}"]`, s);
/** The parts of a frame that choose it: its label. The rest is background, to drag. */
export const FRAME_LABEL = '.f-chip, .b-title[role]';
export function frameOf(label: Element): string { const { dataset } = label.closest<SVGElement>('[data-frame], [data-boundary]')!; return (dataset.frame ?? dataset.boundary)!; }

/** In the units of the drawing. */
function rectOf(id: string): Rect | null {
  const n = view().nodes[id]; if (n) return n;
  const r = frameIn(svg(), id)?.querySelector('rect'); if (!r) return null;
  const [x, y, w, h] = ['x', 'y', 'width', 'height'].map(a => Number(r.getAttribute(a)));
  return { x, y, w, h };
}

function boxNow() {
  const id = state.picking?.at ?? state.selected, r = id === null ? null : rectOf(id);
  if (!r) return NOWHERE;
  // by the numbers, not by where the element is: when the page opens, the nodes are still moving into place
  const stage = svg().getBoundingClientRect(), vb = state.vb[state.current], k = Math.min(stage.width / vb.w, stage.height / vb.h);
  const x = stage.left + (stage.width - vb.w * k) / 2 + (r.x - vb.x) * k, y = stage.top + (stage.height - vb.h * k) / 2 + (r.y - vb.y) * k, w = r.w * k, h = r.h * k;
  const inX = Math.min(x + w, stage.right ?? stage.left + stage.width) - Math.max(x, stage.left), inY = Math.min(y + h, stage.bottom ?? stage.top + stage.height) - Math.max(y, stage.top);
  const visible = !state.dragging && w > 0 && inX >= Math.min(ENOUGH, w) - 0.5 && inY >= Math.min(ENOUGH, h) - 0.5;
  return { id, x: round(x), y: round(y), w: round(w), h: round(h), visible };
}

let waiting = false, told = JSON.stringify(NOWHERE);
/** Tells where the chosen node or frame is, at most once per frame of the screen; nothing when neither the place nor the node changed. */
export function postBox(): void {
  if (waiting || !embedded()) return;
  waiting = true;
  requestAnimationFrame(() => {
    waiting = false;
    const box = boxNow(), text = JSON.stringify(box);
    if (text === told) return;
    told = text;
    post({ type: 'box', ...box });
  });
}

/** Chooses a frame: an outline, without the lens, which is about lines. */
export function selectFrame(id: string): void {
  const frame = frameIn(svg(), id); if (!frame) return;
  clearTrace(true); clearPreview(); hideCard();
  state.selected = id;
  frame.classList.add('sel');
  post({ type: 'select', id });
  postBox();
}

export function markGone(ids: string[]): void {
  const s = svg();
  $$('.gone', s).forEach(e => e.classList.remove('gone'));
  const gone = new Set(ids);
  for (const id of gone) (nodeIn(s, id) ?? frameIn(s, id))?.classList.add('gone');
  $$('.edge', s).forEach(e => { if (gone.has(e.dataset.from!) || gone.has(e.dataset.to!)) e.classList.add('gone'); });
}

/** The name of an open C4 system becomes a button; the page outside the GUI stays as it is written. */
export function initFrames(): void {
  if (!embedded()) return;
  for (const section of state.sections) $$('.boundary .b-title', svgOf(section)).forEach(t => {
    for (const [k, v] of Object.entries({ role: 'button', tabindex: '0', 'aria-label': `${t.textContent}, em volta` })) t.setAttribute(k, v);
  });
}
