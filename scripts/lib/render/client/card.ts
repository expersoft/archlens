// The card that explains a node or a line in plain language, on hover, focus or click, and the preview of what a node is directly linked to.
import { post } from './bridge.ts';
import { $, $$, around, edgeIn, escH, nodeIn } from './dom.ts';
import { embedded, state, svg, svgOf, view } from './state.ts';
import type { ViewData } from '../view-data.ts';

type Kind = 'node' | 'edge';
let card: HTMLElement;

const canPreview = () => !state.selected && !state.timer && !state.dragging;
const edgeById = (v: ViewData, id: string) => v.edges.find(e => e.id === id)!;

export function cardHtml(v: ViewData, kind: Kind, id: string): string {
  if (kind === 'edge') {
    const h = edgeById(v, id).help;
    return '<div class="hc-kind">' + escH(h.title) + '</div><p class="hc-sent">' + escH(h.sentence) + '</p><p>' + escH(h.meaning) + '</p>'
      + (h.derived ? '<p class="hc-der">' + escH(h.derived) + '</p>' : '')
      + (h.c4 ? '<p>' + escH(h.c4) + '</p>' : '') + '<p class="hc-read">' + escH(h.reading) + '</p>'
      + (h.impact ? '<p class="hc-imp">' + escH(h.impact) + '</p>' : '');
  }
  const n = v.nodes[id], rels = v.edges.filter(e => e.from === id || e.to === id);
  return '<div class="hc-kind">' + escH(n.c4Label || n.typeLabel) + (n.technology ? ' · ' + escH(n.technology) : '') + '</div><p class="hc-sent">' + escH(n.name) + '</p>'
    + (n.description ? '<p>' + escH(n.description) + '</p>' : '')
    + (rels.length ? '<ul>' + rels.slice(0, 6).map(e => '<li>' + escH(e.help.sentence) + '</li>').join('') + (rels.length > 6 ? '<li>+' + (rels.length - 6) + ' relações</li>' : '') + '</ul>' : '')
    + '<p class="hc-read">' + (v.summary ? 'Clique para destacar as ligações diretas.' : 'Clique para rastrear a cadeia completa.') + '</p>';
}

/** The card of a line that was clicked: with the way to the glossary. */
export function pinnedCardHtml(v: ViewData, id: string): string {
  return cardHtml(v, 'edge', id) + (v.summary ? '' : '<button class="linkish" data-act="glossary" data-type="' + escH(edgeById(v, id).type) + '">Como ler este tipo de relação?</button>');
}

function placeCard(x: number, y: number): void {
  card.hidden = false;
  const r = card.getBoundingClientRect();
  let left = x + 18, top = y + 18;
  if (left + r.width > innerWidth - 12) left = Math.max(12, x - r.width - 18);
  if (top + r.height > innerHeight - 12) top = Math.max(12, innerHeight - r.height - 12);
  card.style.left = left + 'px'; card.style.top = top + 'px';
}

export function clearPreview(): void {
  const s = svg(); state.previewing = null; if (!s) return;
  s.classList.remove('previewing');
  $$('.pv', s).forEach(x => x.classList.remove('pv', 'pv-main'));
}

export function preview(kind: Kind, id: string): void {
  clearPreview();
  state.previewing = { kind, id };
  if (!canPreview()) return;
  const s = svg(), mark = (nid: string) => { const n = nodeIn(s, nid); if (n) n.classList.add('pv'); };
  s.classList.add('previewing');
  if (kind === 'node') {
    mark(id); nodeIn(s, id).classList.add('pv-main');
    $$('.edge', s).forEach(e => { if (e.dataset.from === id || e.dataset.to === id) { e.classList.add('pv'); mark(e.dataset.from!); mark(e.dataset.to!); } });
  } else {
    const e = edgeIn(s, id); e.classList.add('pv'); mark(e.dataset.from!); mark(e.dataset.to!);
  }
}

function showCard(kind: Kind, id: string, x: number, y: number): void {
  if (state.pinned) return;
  if (embedded() && state.selected === id) { card.hidden = true; return; } // the GUI has its own things by the chosen one
  card.classList.remove('pinned'); card.innerHTML = cardHtml(view(), kind, id); placeCard(x, y);
}
export function hideCard(): void { if (!state.pinned) card.hidden = true; }
/** The card of a line, which stays until something else is clicked. */
export function pinCard(id: string, x: number, y: number): void {
  state.pinned = id;
  card.classList.add('pinned');
  card.innerHTML = pinnedCardHtml(view(), id);
  placeCard(x, y);
}
/** A line was clicked: the GUI has the card, except in the presentation, which covers it. */
export function openLine(id: string, x: number, y: number): void {
  if (!embedded() || document.body.classList.contains('presenting')) { pinCard(id, x, y); return; }
  unpin();
  clearTimeout(state.hoverTimer);
  preview('edge', id); // the balloon of what the pointer is over does not come again under the card
  state.lined = true;
  post({ type: 'line', id, x, y });
}
export function unpin(): void {
  if (state.lined) { state.lined = false; post({ type: 'line', id: null, x: 0, y: 0 }); }
  state.pinned = null; card.hidden = true; card.classList.remove('pinned');
}

export function initCard(): void {
  card = $('.hovercard');
  for (const section of state.sections) {
    const s = svgOf(section);
    const target = (e: Event): { t: SVGElement; kind: Kind; id: string } | null => { const t = around(e, '.node, .edge'); return t ? { t, kind: t.classList.contains('node') ? 'node' : 'edge', id: (t.dataset.node || t.dataset.edge)! } : null; };
    s.addEventListener('pointerover', e => {
      if (e.pointerType === 'touch' || state.dragging) return;
      const h = target(e); if (!h || state.picking) return;
      clearTimeout(state.hoverTimer);
      if (state.previewing && state.previewing.kind === h.kind && state.previewing.id === h.id) return;
      const x = e.clientX, y = e.clientY;
      state.hoverTimer = setTimeout(() => { preview(h.kind, h.id); showCard(h.kind, h.id, x, y); }, 100);
    });
    s.addEventListener('pointerout', e => {
      const h = target(e); if (!h || (e.relatedTarget && h.t.contains(e.relatedTarget as Node))) return;
      clearTimeout(state.hoverTimer);
      state.hoverTimer = setTimeout(() => { clearPreview(); hideCard(); }, 90);
    });
    s.addEventListener('pointermove', e => { if (state.previewing && !state.pinned && !card.hidden) placeCard(e.clientX, e.clientY); });
    s.addEventListener('focusin', e => {
      const t = around(e, '.node'); if (!t || state.picking) return;
      const r = t.getBoundingClientRect();
      preview('node', t.dataset.node!); showCard('node', t.dataset.node!, r.right, r.top);
    });
    s.addEventListener('focusout', () => { clearPreview(); hideCard(); });
  }
}
