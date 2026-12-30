import { useEffect, useMemo, useState } from 'react';
import { ApiError, getView, type ViewResult, type ViewSpec } from '../api';
import { Diagram } from '../Diagram';
import { reasonText } from '../summary';
import type { Theme } from '../theme';
import { useWholeView } from '../wholeView';

const NO_BASE = 'Esta visão não existe no gravado: só aparece com as mudanças.';
const noop = () => {};

/** The view on screen as the saved base has it, beside the one with the changes. */
export function Compare({ base, spec, theme }: { base: string; spec: ViewSpec; theme: Theme }) {
  const key = JSON.stringify(spec);
  const [got, setGot] = useState<{ key: string; view?: ViewResult; error?: string } | null>(null);
  useEffect(() => {
    const ctl = new AbortController();
    getView(base, JSON.parse(key) as ViewSpec, { signal: ctl.signal }).then(
      (view) => { if (!ctl.signal.aborted) setGot({ key, view }); },
      // a refused spec (400) names something only the draft has; a drawing that broke is told as it is
      (e: unknown) => { if (!ctl.signal.aborted) setGot({ key, error: e instanceof ApiError && e.status < 500 ? NO_BASE : e instanceof Error ? e.message : String(e) }); },
    );
    return () => ctl.abort();
  }, [base, key]);
  const here = got?.key === key ? got : null, view = here?.view ?? null;
  const whole = useWholeView({ base, view, paused: false, onWhole: (from, w) => setGot((g) => (g?.view === from ? { ...g, view: w } : g)) });
  const note = view?.summary && [view.summary.note, whole.pending ? 'A visão completa está sendo desenhada.' : whole.error ?? reasonText(view.summary.reason)].filter(Boolean).join('. ');
  const html = view?.html;
  const doc = useMemo(() => (html == null ? null : { html }), [html]);
  return (
    <section className="side-by" aria-label="Gravado">
      {note && doc && <p className="summary-bar summary-note" role="status">{note}</p>}
      {doc ? <Diagram view={doc} theme={theme} onEvent={noop} trail={<b className="side-name">Gravado</b>} />
        : <div className="empty" role="status">{!here ? 'Carregando o gravado…' : here.error ?? note ?? NO_BASE}</div>}
    </section>
  );
}
