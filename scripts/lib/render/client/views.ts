// Which view is on the page, and its address.
import { markGone } from './box.ts';
import { clearPreview, unpin } from './card.ts';
import { $, $$, tb } from './dom.ts';
import { renderMatrix } from './matrix.ts';
import { stop } from './play.ts';
import { sec, state, svg, view } from './state.ts';
import { clearTrace } from './trace.ts';
import { checkLegibility, reshape } from './zoom.ts';

const inAddress = () => state.data.views.findIndex(v => `#${encodeURIComponent(v.key)}` === location.hash);

export function show(i: number, fromHash?: boolean): void {
  if (i < 0 || i >= state.sections.length) return;
  stop(); clearTrace(state.selected === null); clearPreview(); unpin(); // nothing selected (the page loading): the host's selection stays
  markGone([]);
  state.sections.forEach((s, k) => { s.hidden = k !== i; });
  state.current = i;
  (tb('#viewSelect') as HTMLSelectElement).value = view().key;
  if (!fromHash) history.replaceState(null, '', `#${encodeURIComponent(view().key)}`);
  $('#glossary').hidden = !!view().summary; // the lines of the summary map are not ArchiMate relations
  tb('[data-act=matrix]').hidden = !view().matrix;
  if (!view().matrix) $('.sheet').hidden = true; else if (!$('.sheet').hidden) renderMatrix();
  tb('[data-act=legend]').classList.toggle('on', !$('.legend', sec()).hidden);
  reshape(i);
  intro();
  requestAnimationFrame(checkLegibility);
}

function intro(): void {
  if (state.reduced) return;
  const s = svg();
  $$('.edge', s).forEach((e, k) => e.style.setProperty('--n', String(Math.min(k, 30) + (view().notation === 'c4' ? 6 : 10))));
  s.classList.remove('intro'); void s.getBoundingClientRect(); s.classList.add('intro');
  setTimeout(() => s.classList.remove('intro'), 2600);
}

/** Follows the address, now and when it changes. */
export function followAddress(): void {
  addEventListener('hashchange', () => { const i = inAddress(); if (i >= 0 && i !== state.current) show(i, true); });
  const start = inAddress();
  show(Math.max(start, 0), true);
}
