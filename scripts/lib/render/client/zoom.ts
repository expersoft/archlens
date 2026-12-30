// The viewBox: zoom and pan (animated, no CSS transforms: text stays crisp), and whether the text can be read at that size.
import { FRAME_LABEL, frameOf, postBox, selectFrame } from './box.ts';
import { clearPreview, hideCard, openLine, unpin } from './card.ts';
import { $, around, tb } from './dom.ts';
import { openFrame } from './drawer.ts';
import { post } from './bridge.ts';
import { pickAt } from './pick.ts';
import { stop } from './play.ts';
import { embedded, state, svg, svgOf, view, type Rect } from './state.ts';
import { clearTrace, trace } from './trace.ts';
import { show } from './views.ts';

let anim = 0;
/** What a press on is not the start of a drag. */
const held = () => `.node, .edge, ${FRAME_LABEL}`;
const fitting = (i: number) => svgOf(state.sections[i]);

function setVB(i: number, r: Rect): void { state.vb[i] = r; fitting(i).setAttribute('viewBox', [r.x, r.y, r.w, r.h].map(n => Math.round(n * 10) / 10).join(' ')); postBox(); }
function animateVB(target: Rect, ms = 380): void {
  cancelAnimationFrame(anim);
  const i = state.current, from = { ...state.vb[i] }, t0 = performance.now();
  if (state.reduced) { setVB(i, target); checkLegibility(); return; }
  const step = (now: number) => {
    const t = Math.min(1, (now - t0) / ms), k = 1 - (1 - t) ** 3;
    setVB(i, { x: from.x + (target.x - from.x) * k, y: from.y + (target.y - from.y) * k, w: from.w + (target.w - from.w) * k, h: from.h + (target.h - from.h) * k });
    if (t < 1) anim = requestAnimationFrame(step); else checkLegibility();
  };
  anim = requestAnimationFrame(step);
}

// The svg fills the whole stage; the viewBox always takes the element's aspect ratio so zoom/pan
// use the full screen instead of a strip with the diagram's proportions.
function aspectOf(i: number): number { const b = fitting(i).getBoundingClientRect(); return b.width && b.height ? b.width / b.height : 0; }
function fitRect(i: number): Rect {
  const v = state.data.views[i], a = aspectOf(i);
  if (!a) return { x: 0, y: 0, w: v.width, h: v.height };
  const w = Math.max(v.width, v.height * a), h = w / a;
  return { x: (v.width - w) / 2, y: (v.height - h) / 2, w, h };
}
/** After a size change: re-fits, or keeps the center and the horizontal scale of the current zoom. */
export function reshape(i: number): void {
  const a = aspectOf(i); if (!a) return;
  if (state.fitted[i]) { setVB(i, fitRect(i)); return; }
  const r = state.vb[i], h = r.w / a;
  setVB(i, { x: r.x, y: r.y + (r.h - h) / 2, w: r.w, h });
}
export const fit = (): void => { state.fitted[state.current] = true; animateVB(fitRect(state.current)); };

/** Centers a node with what it is directly linked to. */
export function focusNode(id: string): void {
  const v = view(), n = v.nodes[id]; if (!n) return;
  const near = [id, ...v.edges.filter(e => e.from === id || e.to === id).map(e => (e.from === id ? e.to : e.from))].map(k => v.nodes[k]).filter(Boolean);
  const x0 = Math.min(...near.map(m => m.x)), y0 = Math.min(...near.map(m => m.y));
  const x1 = Math.max(...near.map(m => m.x + m.w)), y1 = Math.max(...near.map(m => m.y + m.h));
  const s = svg().getBoundingClientRect(), aspect = s.width / s.height, pad = 60;
  let w = Math.max(x1 - x0 + 2 * pad, 1000), h = Math.max(y1 - y0 + 2 * pad, w / aspect);
  w = Math.max(w, h * aspect); h = w / aspect;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  state.fitted[state.current] = false;
  animateVB({ x: cx - w / 2, y: cy - h / 2, w, h });
}

function toSvg(e: MouseEvent): DOMPoint {
  const s = svg(), p = s.createSVGPoint(); p.x = e.clientX; p.y = e.clientY;
  return p.matrixTransform(s.getScreenCTM()!.inverse());
}

export function checkLegibility(): void {
  const s = svg(), r = state.vb[state.current]; if (!s) return;
  const box = s.getBoundingClientRect();
  const scale = Math.min(box.width / r.w, box.height / r.h);
  const px = view().minFont * scale, min = state.data.minScreenPx;
  const el = tb('.legibility');
  if (px < min) {
    el.hidden = false;
    el.textContent = `O texto está com cerca de ${px.toFixed(1).replace('.', ',')} px nesta tela; o confortável é ${min} px. Use a roda do mouse para aproximar, ou selecione um elemento e tecle F.`;
  } else el.hidden = true;
}

/** Window resize, fullscreen and presentation mode all change the stage size. */
export function watchSize(): void {
  new ResizeObserver(() => { reshape(state.current); checkLegibility(); }).observe($('.stage'));
}

/** The wheel, dragging and the clicks on a drawing. */
export function initZoom(): void {
  const { sections, data, vb, fitted } = state;
  sections.forEach((section, i) => {
    const s = svgOf(section);
    s.addEventListener('wheel', e => {
      e.preventDefault();
      const p = toSvg(e), k = Math.exp(e.deltaY * 0.0015), r = vb[i];
      const w = Math.min(Math.max(r.w * k, 120), data.views[i].width * 4), h = w * r.h / r.w;
      fitted[i] = false;
      setVB(i, { x: p.x - (p.x - r.x) * (w / r.w), y: p.y - (p.y - r.y) * (h / r.h), w, h });
      checkLegibility();
    }, { passive: false });
    let drag: { x: number; y: number; r: Rect; moved: boolean; scale: number } | null = null;
    s.addEventListener('pointerdown', e => {
      if (e.button !== 0 || around(e, held())) return;
      drag = { x: e.clientX, y: e.clientY, r: { ...vb[i] }, moved: false, scale: s.getScreenCTM()!.a };
      s.setPointerCapture(e.pointerId); s.classList.add('panning');
    });
    s.addEventListener('pointermove', e => {
      if (!drag) return;
      const dx = (e.clientX - drag.x) / drag.scale, dy = (e.clientY - drag.y) / drag.scale;
      if (Math.abs(dx) + Math.abs(dy) > 2) { if (!drag.moved) { clearTimeout(state.hoverTimer); clearPreview(); hideCard(); } drag.moved = true; state.dragging = true; fitted[i] = false; }
      setVB(i, { ...drag.r, x: drag.r.x - dx, y: drag.r.y - dy });
    });
    const end = (e: Event) => { if (!drag) return; const { moved } = drag; drag = null; state.dragging = false; postBox(); s.classList.remove('panning'); if (!moved && !state.picking && !around(e, held())) { clearTrace(); unpin(); } };
    s.addEventListener('pointerup', end); s.addEventListener('pointercancel', end);
    const choose = (label: SVGElement) => { const id = frameOf(label); if (embedded()) { stop(); unpin(); selectFrame(id); } else openFrame(id); };
    s.addEventListener('click', e => {
      if (pickAt(e)) return;
      const label = around(e, FRAME_LABEL);
      if (label) { choose(label); return; }
      const g = around(e, '.node'); if (g) { stop(); unpin(); trace(g.dataset.node!); return; }
      const ed = around(e, '.edge'); if (ed) openLine(ed.dataset.edge!, e.clientX, e.clientY);
    });
    s.addEventListener('dblclick', e => {
      const g = around(e, '.node'); if (!g || state.picking) return;
      const id = g.dataset.node!;
      const target = data.views.findIndex(v => v.key !== view().key && (v.scope === id || v.anchor === id) && (v.notation !== 'c4' || v.level === 'container' || v.level === 'component'));
      if (embedded()) { post({ type: 'expand', id }); return; }
      if (target >= 0) show(target);
    });
    if (embedded()) s.addEventListener('contextmenu', e => {
      const g = around(e, `.node, ${FRAME_LABEL}`); if (!g || state.picking) return;
      e.preventDefault(); post({ type: 'context', id: g.dataset.node ?? frameOf(g), x: e.clientX, y: e.clientY });
    });
    s.addEventListener('keydown', e => {
      if (state.picking && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); pickAt(e); return; }
      const label = around(e, FRAME_LABEL);
      if (label && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); choose(label); return; }
      const g = around(e, '.node');
      if (e.key === 'Enter' && g) trace(g.dataset.node!);
    });
  });
}
