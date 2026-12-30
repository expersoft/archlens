// The toolbar, the keyboard and the presentation mode.
import { postState } from './bridge.ts';
import { unpin } from './card.ts';
import { $, around, tb } from './dom.ts';
import { download, exportPng, exportSvg } from './export.ts';
import { toggleMatrix } from './matrix.ts';
import { play, stop } from './play.ts';
import { embedded, sec, state, view } from './state.ts';
import { toggleTheme } from './theme.ts';
import { clearTrace } from './trace.ts';
import { show } from './views.ts';
import { checkLegibility, fit, focusNode } from './zoom.ts';
import type { HostAct } from '../messages.ts';

/** Presentation (Fullscreen API), or the page's own mode where the browser refuses it. */
export function present(): void {
  const { body, documentElement: root } = document;
  if (!document.fullscreenElement) (root.requestFullscreen ? root.requestFullscreen() : Promise.reject()).catch(() => body.classList.toggle('presenting'));
  else void document.exitFullscreen();
}

/** In the presentation the bar and the drawer show when the mouse gets to their edge. */
export function initPresentation(): void {
  const { body } = document;
  document.addEventListener('fullscreenchange', () => { body.classList.toggle('presenting', !!document.fullscreenElement); requestAnimationFrame(checkLegibility); });
  addEventListener('mousemove', e => {
    if (!body.classList.contains('presenting')) return;
    body.classList.toggle('reveal-top', e.clientY < 64 || !!around(e, '.bar'));
    body.classList.toggle('reveal-right', e.clientX > innerWidth - 32 || !!around(e, '.drawer'));
  });
}

function toggleBody(cls: string, button: string): void { document.body.classList.toggle(cls); tb(button).classList.toggle('on'); }

/** At what a type of relationship means, when it says so. */
export function openGlossary(kind?: string): void {
  if (view().summary) return;
  $('.help').hidden = false;
  const t = (kind && document.getElementById(`gl-${kind}`)) || document.getElementById('glossary')!;
  const d = t.closest('details'); if (d) d.open = true;
  t.scrollIntoView({ block: 'start', behavior: state.reduced ? 'auto' : 'smooth' });
  t.classList.remove('flash'); void t.offsetWidth; t.classList.add('flash');
}

type PageAct = HostAct | 'prev' | 'next' | 'theme' | 'export' | 'close' | 'help';
/** What each data-act does; the argument is the button. */
export const actions: Record<PageAct, (button?: HTMLElement) => void> = {
  prev: () => show(state.current - 1), next: () => show(state.current + 1), play: () => play(), fit: () => fit(),
  flow: () => toggleBody('flowing', '[data-act=flow]'),
  labels: () => toggleBody('labels', '[data-act=labels]'),
  matrix: () => toggleMatrix(), theme: () => toggleTheme(), present: () => present(),
  legend: () => { const l = $('.legend', sec()); l.hidden = !l.hidden; tb('[data-act=legend]').classList.toggle('on', !l.hidden); },
  export: () => { const m = $('.export-menu'); m.hidden = !m.hidden; },
  svg: () => { download(new Blob([exportSvg()], { type: 'image/svg+xml' }), `${view().key}.svg`); $('.export-menu').hidden = true; },
  png: () => { exportPng(); $('.export-menu').hidden = true; },
  close: () => clearTrace(),
  help: () => { $('.help').hidden = !$('.help').hidden; },
  glossary: b => openGlossary(b?.dataset.type),
};

export function initKeys(): void {
  document.addEventListener('click', e => {
    const b = around<HTMLElement>(e, '[data-act]'), act = b && actions[b.dataset.act as PageAct];
    if (act) { act(b); if (embedded()) postState(); }
  });
  tb('#viewSelect').addEventListener('change', e => show(state.data.views.findIndex(v => v.key === (e.target as HTMLSelectElement).value)));
  document.addEventListener('keydown', e => {
    if ((e.target as Element).matches('select, input, textarea') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === ' ' && around(e, 'summary')) return; // the browser opens it
    switch (e.key) {
      case 'ArrowRight': case 'PageDown': show(state.current + 1); break;
      case 'ArrowLeft': case 'PageUp': show(state.current - 1); break;
      case 'p': case 'P': present(); break;
      case '0': fit(); break;
      case 'f': case 'F': if (state.selected) focusNode(state.selected); break;
      case ' ': e.preventDefault(); play(); break;
      case 'a': case 'A': actions.flow(); break;
      case 'r': case 'R': actions.labels(); break;
      case 'm': case 'M': toggleMatrix(); break;
      case 'l': case 'L': actions.legend(); break;
      case 't': case 'T': toggleTheme(); break;
      case 'e': case 'E': actions.export(); break;
      case '?': actions.help(); break;
      case 'g': case 'G': actions.glossary(); break;
      case 'Escape': if (state.picking) break; stop(); clearTrace(); unpin(); $('.help').hidden = true; $('.export-menu').hidden = true; $('.sheet').hidden = true; if (!state.fitted[state.current]) fit(); break;
      default: return;
    }
    if (embedded()) postState();
  });
}
