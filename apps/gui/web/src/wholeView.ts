import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getView, type ViewResult } from './api';
import { DRAW_FAILED, forceError } from './summary';

export interface WholeView {
  /** A completa está sendo desenhada e entra sozinha. */
  pending: boolean;
  drawing: boolean;
  elapsedMs: number;
  error: string | null;
  drawAll: () => void;
  cancel: () => void;
}

/**
 * O desenho completo de uma visão que veio resumida: com `pending`, pedido sozinho; com `drawAll`, pedido com o limite
 * longo. Sair da visão, da base ou da tela, ou começar a sair (`paused`), aborta o pedido; ao voltar, a completa que vinha sozinha
 * é pedida de novo. `onWhole` recebe a visão de onde o pedido partiu e o que tomar o lugar dela: a completa ou, se ela
 * parou no limite normal, o resumo com o motivo.
 */
export function useWholeView({ base, view, paused, onWhole }: {
  base: string | null; view: ViewResult | null; paused: boolean; onWhole: (from: ViewResult, got: ViewResult) => void;
}): WholeView {
  const onWholeRef = useRef(onWhole);
  onWholeRef.current = onWhole;
  const [waiting, setWaiting] = useState(false); // há um pedido `full` vivo
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const [failure, setFailure] = useState<{ view: ViewResult; text: string } | null>(null);
  const force = useRef<AbortController | null>(null);

  const cancel = useCallback(() => {
    force.current?.abort();
    force.current = null;
    setStartedAt(null);
  }, []);
  // antes de pintar: a barra não chega a oferecer "Desenhar tudo" numa visão que já está sendo desenhada
  useLayoutEffect(() => {
    const ctl = new AbortController();
    if (base && view?.pending && !paused) {
      setFailure(null);
      setWaiting(true);
      getView(base, view.spec, { mode: 'full', signal: ctl.signal }).then(
        (got) => { if (!ctl.signal.aborted) onWholeRef.current(view, got); },
        () => { if (!ctl.signal.aborted) { setWaiting(false); setFailure({ view, text: DRAW_FAILED }); } },
      );
    }
    return () => { ctl.abort(); setWaiting(false); cancel(); }; // também o que `drawAll` começou nesta visão
  }, [base, view, paused, cancel]);

  const drawing = startedAt !== null;
  useEffect(() => {
    if (!drawing) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [drawing]);

  const drawAll = () => {
    if (!base || !view || paused) return;
    cancel();
    const ctl = new AbortController();
    force.current = ctl;
    const t = Date.now();
    setStartedAt(t);
    setNow(t);
    setFailure(null);
    const fail = (text: string) => { cancel(); setFailure({ view, text }); };
    getView(base, view.spec, { mode: 'force', signal: ctl.signal }).then(
      (got) => {
        if (ctl.signal.aborted) return;
        if (got.summary) fail(forceError(got.summary.reason));
        else { cancel(); onWholeRef.current(view, got); }
      },
      () => { if (!ctl.signal.aborted) fail(DRAW_FAILED); },
    );
  };

  const error = failure && failure.view === view ? failure.text : null;
  return { pending: waiting, drawing, elapsedMs: startedAt === null ? 0 : Math.max(0, now - startedAt), error, drawAll, cancel };
}
