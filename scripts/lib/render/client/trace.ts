// The highlight of everything a node depends on and of everything that depends on it.
// C4: follow calls (consumer → provider). ArchiMate: follow support (supported → supporter).
import { postBox } from './box.ts';
import { post } from './bridge.ts';
import { clearPreview, hideCard } from './card.ts';
import { $, $$, nodeIn, tb } from './dom.ts';
import { openDrawer } from './drawer.ts';
import { clearRing, drawRing } from './ring.ts';
import { embedded, state, svg, view } from './state.ts';
import type { ViewData, ViewDataEdge } from '../view-data.ts';

const SUPPORTED_FIRST = new Set(['composition', 'aggregation', 'access']);
function orient(v: ViewData, e: ViewDataEdge): [string, string] {
  if (v.notation === 'c4') return [e.from, e.to];
  return SUPPORTED_FIRST.has(e.type) ? [e.from, e.to] : [e.to, e.from];
}

/** The nodes and the lines reached from `start`: 'down', what it depends on; 'up', what depends on it. */
export function walk(v: ViewData, start: string, dir: 'down' | 'up'): { nodes: Set<string>; edges: Set<string> } {
  if (v.summary) { // lines of the summary map have no direction and do not chain: only the direct ones, all as 'down'
    const direct = dir === 'down' ? v.edges.filter(e => e.from === start || e.to === start) : [];
    return { nodes: new Set([start, ...direct.flatMap(e => [e.from, e.to])]), edges: new Set(direct.map(e => e.id)) };
  }
  const seen = new Set([start]), out = new Set<string>(); let frontier = [start];
  while (frontier.length) {
    const next: string[] = [];
    for (const id of frontier) for (const e of v.edges) {
      const [p, q] = orient(v, e), [a, b] = dir === 'down' ? [p, q] : [q, p];
      if (a === id) { out.add(e.id); if (!seen.has(b)) { seen.add(b); next.push(b); } }
    }
    frontier = next;
  }
  return { nodes: seen, edges: out };
}

/** What is right next to `id`, itself included: the other end of its lines and, in a nested view, the box around it and the ones right inside it. */
export function neighbours(v: ViewData, id: string): Set<string> {
  const near = new Set([id]);
  for (const e of v.edges) if (e.from === id || e.to === id) near.add(e.from).add(e.to);
  for (const [other, n] of Object.entries(v.nodes)) if (n.nestedIn === id) near.add(other);
  const box = v.nodes[id].nestedIn;
  if (box) near.add(box);
  return near;
}

/** `quiet` true: trace() is about to post its own select. Any other value, as the button that called it, is not. */
export function clearTrace(quiet?: unknown): void {
  state.selected = null;
  if (embedded() && quiet !== true) post({ type: 'select', id: null });
  postBox();
  const s = svg(); if (!s) return;
  s.classList.remove('dimming');
  clearRing(s);
  $$('.node, .gframe, .boundary', s).forEach(n => n.classList.remove('lit', 'far', 'sel', 'pulse'));
  $$('.edge', s).forEach(e => { e.classList.remove('up', 'down', 'far', 'lit'); setTone(e, 'base'); });
  tb('.drawer').classList.remove('open');
}

/** The tips of a line in the color of the line: each tone has its own markers. */
function setTone(e: SVGElement, tone: 'base' | 'up' | 'down'): void {
  const line = $<SVGElement>('.line', e), pre = 'v' + state.current;
  if (line.dataset.ms) line.setAttribute('marker-start', `url(#${pre}-${line.dataset.ms}-${tone})`);
  if (line.dataset.me) line.setAttribute('marker-end', `url(#${pre}-${line.dataset.me}-${tone})`);
}

/** The lens on `id`: its neighbours in full, the rest of the chain at half strength ('far'), everything else dimmed. */
export function trace(id: string): void {
  clearTrace(true); clearPreview(); hideCard(); state.selected = id;
  const s = svg();
  const down = walk(view(), id, 'down'), up = walk(view(), id, 'up'), near = neighbours(view(), id);
  s.classList.add('dimming');
  $$('.node', s).forEach(n => {
    const other = n.dataset.node!;
    if (near.has(other)) n.classList.add('lit');
    else if (down.nodes.has(other) || up.nodes.has(other)) n.classList.add('lit', 'far');
  });
  const sel = nodeIn(s, id); if (sel) { sel.classList.add('sel'); drawRing(sel, 'lens'); }
  $$('.edge', s).forEach(e => {
    if (down.edges.has(e.dataset.edge!)) { e.classList.add('down'); setTone(e, 'down'); }
    else if (up.edges.has(e.dataset.edge!)) { e.classList.add('up'); setTone(e, 'up'); }
    else return;
    if (e.dataset.from !== id && e.dataset.to !== id) e.classList.add('far');
  });
  openDrawer(id);
}
