// Only inside the GUI: the page tells the host what happens in it, and does what the host asks.
import { frameIn, markGone, selectFrame } from './box.ts';
import { $ } from './dom.ts';
import { actions, openGlossary } from './keys.ts';
import { overAt, setPick } from './pick.ts';
import { embedded, sec, state, svg, view } from './state.ts';
import { clearTrace, trace } from './trace.ts';
import { focusNode } from './zoom.ts';
import type { DiagramEvent, HostAct } from '../messages.ts';

// Target '*' on purpose: this page does not know who embeds it. Only the GUI can (frame-ancestors 'self'), and the
// messages carry node ids, theme, keys and toolbar state, nothing else.
export const post = (m: DiagramEvent): void => { try { window.parent.postMessage({ source: 'archlens', ...m }, '*'); } catch { /* nobody there */ } };

export function postState(): void {
  const { classList } = document.body;
  post({ type: 'state', flowing: classList.contains('flowing'), labels: classList.contains('labels'), legend: !$('.legend', sec()).hidden, matrix: !$('.sheet').hidden });
}

const HOST_ACTS: Record<HostAct, true> = { play: true, flow: true, labels: true, legend: true, matrix: true, fit: true, svg: true, png: true, present: true, glossary: true };
const isHostAct = (act: unknown): act is HostAct => typeof act === 'string' && Object.hasOwn(HOST_ACTS, act);

export function initBridge(): void {
  if (!embedded()) return;
  addEventListener('message', ev => {
    if (ev.source !== window.parent) return; // only the host page that embeds this one
    const m = ev.data; if (m?.source !== 'archlens-host') return;
    if (m.type === 'act' && isHostAct(m.act)) { if (m.act === 'glossary' && typeof m.kind === 'string') openGlossary(m.kind); else actions[m.act as HostAct](); postState(); }
    else if (m.type === 'theme' && (m.theme === 'light' || m.theme === 'dark')) document.documentElement.dataset.theme = m.theme;
    else if (m.type === 'select') { if (m.id && view().nodes[m.id]) { trace(m.id); if (m.focus) focusNode(m.id); } else if (m.id && frameIn(svg(), String(m.id))) selectFrame(String(m.id)); else clearTrace(); }
    else if (m.type === 'mark' && Array.isArray(m.ids)) markGone(m.ids.filter((id: unknown) => typeof id === 'string'));
    else if (m.type === 'pick' && (m.from === null || typeof m.from === 'string') && Array.isArray(m.not)) setPick(m.from, m.not.filter((id: unknown) => typeof id === 'string'), typeof m.at === 'string' ? m.at : undefined);
    else if (m.type === 'over' && Number.isFinite(m.n)) { if (m.x === null) overAt(null); else if (state.picking && Number.isFinite(m.x) && Number.isFinite(m.y)) post({ type: 'over', n: m.n, id: overAt([m.x, m.y]) }); }
  });
  // The host cannot listen inside a sandboxed iframe: its shortcuts (Ctrl/Meta+B, Ctrl/Meta+K), Escape and,
  // with something chosen, F2, Delete and C go over the bridge.
  addEventListener('keydown', e => {
    const gui = (e.ctrlKey || e.metaKey) && (e.code === 'KeyB' || e.code === 'KeyK');
    const edit = state.selected !== null && ['F2', 'Delete', 'c', 'C'].includes(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey;
    if (!gui && !edit && e.key !== 'Escape') return;
    if (gui || edit) e.preventDefault();
    post({ type: 'key', key: e.key, code: e.code, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, shiftKey: e.shiftKey });
  });
}
