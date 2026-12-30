// A view too big to draw at once: its map, the list of its systems, and the whole one that takes their place.
import { useEffect, useRef, useState } from 'react';
import type { ViewResult, ViewSummary } from '../api';
import type { Navigation } from '../nav/useNavigation';
import type { Source } from '../source';
import { barFocus } from '../SummaryBar';
import { useWholeView } from '../wholeView';

export function useBigView({ nav, source }: { nav: Navigation; source: Source | null }) {
  const { view, hist } = nav;
  // `listing`: a visão cuja lista de sistemas está aberta. `kept`: a completa que chegou enquanto a pessoa escolhia
  // unidades ou usava a lista, que ficam (com o foco e a seleção) até ela as fechar. `arrived`: a que tomou o lugar do
  // resumo de vez, para ser anunciada.
  const [listing, setListing] = useState<ViewResult | null>(null);
  const [kept, setKept] = useState<{ view: ViewResult; summary: ViewSummary } | null>(null);
  const [arrived, setArrived] = useState<ViewResult | null>(null);
  const pane = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLElement>(null);
  // O foco vai para o título do diagrama depois do próximo desenho da tela (o de agora pode ter outro título).
  const toTitle = useRef(false);
  useEffect(() => {
    if (!toTitle.current) return;
    toTitle.current = false;
    title.current?.focus();
  });
  // Quem abre uma visão pela página inicial, que sai da tela, continua o teclado no título do diagrama.
  const hadView = useRef(false);
  useEffect(() => {
    if (view && !hadView.current && document.activeElement === document.body) title.current?.focus();
    hadView.current = !!view;
  }, [view]);
  const listOpener = useRef<HTMLElement | null>(null);
  const openList = (from: HTMLElement | null) => { listOpener.current = from; setListing(view); };
  const closeList = () => {
    setListing(null);
    if (listOpener.current?.isConnected) listOpener.current.focus(); else toTitle.current = true;
  };
  const leaving = hist.pending !== null;
  // the whole one is drawn from the saved base only: with the changes of the draft, the map is what there is
  const saved = source?.showing === 'base';
  const whole = useWholeView({
    base: saved ? source.base : null, view, paused: leaving,
    onWhole: (from, got) => {
      const at = document.activeElement;
      const focus = barFocus(pane.current, at);
      const inList = listing === from || (!!at && !!pane.current?.contains(at) && !!at.closest('.system-list'));
      if (got.summary || !from.summary) {
        if (listing === from) setListing(got);
      } else if (focus !== 'draw' && (inList || focus === 'pick')) {
        if (inList) setListing(got);
        setKept({ view: got, summary: from.summary });
      } else {
        setArrived(got);
        if (focus === 'draw') toTitle.current = true; // o botão some com a barra
      }
      nav.replace(from, got);
    },
  });
  // Quem sai dessa visão e volta a encontra como qualquer outra: sem a barra e sem novo anúncio.
  useEffect(() => { setKept((k) => (k?.view === view ? k : null)); setArrived((v) => (v === view ? v : null)); }, [view]);
  const summary = view?.summary ?? (kept && kept.view === view ? kept.summary : null);
  return {
    pane, title, whole, summary, leaving, openList, closeList,
    drawable: saved,
    listOpen: !!view && !!summary && (view.html === null || listing === view),
    closeKept: () => { setKept(null); setListing(null); toTitle.current = true; },
    focusTitle: () => { toTitle.current = true; },
    news: arrived && arrived === view ? 'Visão completa desenhada' : '',
  };
}
export type BigView = ReturnType<typeof useBigView>;
