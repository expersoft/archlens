import type { ReactNode, Ref } from 'react';
import type { AlertAction } from '../AlertBadge';
import type { Catalog, ViewSpec, ViewSummary } from '../api';
import type { BridgeEvent } from '../bridge';
import { Diagram } from '../Diagram';
import { Home, type HomeProps } from '../Home';
import { CloseIcon } from '../icons';
import type { Navigation } from '../nav/useNavigation';
import { allLabel } from '../nesting';
import { LOCKED_VIEW } from '../plan/lock';
import type { Shown } from '../shown';
import type { Source } from '../source';
import { listOf } from '../summary';
import { SummaryBar } from '../SummaryBar';
import { SystemList } from '../SystemList';
import type { Theme } from '../theme';
import { Compare } from './Compare';
import { ShownPicker } from './ShownPicker';
import type { BigView } from './useBigView';

export interface CenterProps {
  nav: Navigation; source: Source | null; catalog: Catalog | null; big: BigView;
  /** What is on screen now. */
  shown: Shown;
  /** What is said over everything, the home page too. */
  notice?: ReactNode;
  /** The draft changes something: there is a choice of what to show. */
  changes: boolean;
  /** It waits for the other version: what is on screen stays, dimmed. */
  busy: boolean;
  /** Why the base cannot be shown with the changes, when that is what was asked for. */
  blocked: string | null;
  onShown(s: Shown): void;
  /** How many of the last changes the open view does not draw. */
  leftOut: number;
  onSeeChange(): void; onCloseLeftOut(): void;
  /** What was made just now, when the open view does not draw it. `see`: it is in "O que muda". */
  made?: { text: ReactNode; see: boolean; onLink?(): void; onClose(): void } | null;
  /** What edits the chosen node, over the diagram; never over the saved one beside it. */
  overlay?: ReactNode;
  /** What is said when there is nothing to show yet. */
  status: string;
  theme: Theme; onTheme(t: Theme): void;
  frame: Ref<HTMLIFrameElement>;
  /** What the diagram says, but for the boxes of a map, which are treated here. */
  onEvent(e: BridgeEvent): void;
  /** The map cut to these units. */
  onCut(ids: string[], of?: ViewSummary): void;
  /** A box of the map was used. */
  onMap?(): void;
  alertActions: AlertAction[];
  canPresent(): boolean;
  presenting?: boolean;
  home: Omit<HomeProps, 'catalog' | 'back' | 'onOpenView'>;
}

const NOT_SAVED = 'Esta visão só existe com as mudanças do rascunho.';

function Trail({ nav: { hist, goStep }, title }: { nav: Navigation; title: Ref<HTMLElement> }) {
  const trail = hist.steps.slice(0, hist.cur + 1);
  return (
    <nav
      className="trail" aria-label="Trilha"
      // the browser does not scroll to an item that is only partly cut; keyboard only, so a click never moves its target
      onFocus={(ev) => { if (ev.target.matches(':focus-visible')) ev.target.scrollIntoView?.({ inline: 'nearest', block: 'nearest' }); }}
      onBlur={(ev) => { if (!ev.currentTarget.contains(ev.relatedTarget)) ev.currentTarget.scrollLeft = 0; }}
    >
      <span className="trail-in">
        {trail.map((s, i) => (
          <span key={i}>
            {i > 0 && ' › '}
            {i === trail.length - 1
              ? <b ref={title} tabIndex={-1}>{s.view.title}</b>
              : <button type="button" onClick={() => goStep(i)}>{s.view.title}</button>}
          </span>
        ))}
      </span>
    </nav>
  );
}

/** The middle of the screen: the home page, the diagram, the map of a big view or why there is none of them. */
export function Center(p: CenterProps) {
  const { nav, source, catalog, big, shown } = p;
  const { hist, step, last, view } = nav;
  const { summary, whole, listOpen } = big;
  const draft = source?.showing === 'draft';
  const busy = p.busy || big.leaving;
  const openView = (spec: ViewSpec, label: string) => nav.openSpec(spec, label);
  const trail = <Trail nav={nav} title={big.title} />;

  const onEvent = (e: BridgeEvent) => {
    if (e.type === 'theme') p.onTheme(e.theme); // T dentro do diagrama: só o diagrama muda
    else if (view?.summary && e.type !== 'ready' && e.type !== 'line') {
      // as caixas do mapa são unidades, não elementos: o clique abre, e não há cartão nem menu
      if (e.type !== 'select' || e.id === null || busy) return;
      if (view.summary.units.some((u) => u.id === e.id && !u.spec)) { p.onMap?.(); big.openList(null); } else p.onCut([e.id]);
    } else p.onEvent(e);
  };

  /** A view that is not there, under its trail. */
  const instead = (text: string, action?: { label: string; run(): void }) => (
    <div className="diagram" aria-busy={busy || undefined}>
      <div className="toolbar"><div className="bar-trail">{trail}</div></div>
      <div className="empty"><div className="instead"><p role="status">{text}</p>{action && <button type="button" className="primary" onClick={action.run}>{action.label}</button>}</div></div>
    </div>
  );

  let body: ReactNode;
  if (p.blocked) {
    body = (
      <div className="empty"><div className="instead">
        <p role="alert">Não deu para mostrar com as mudanças: {p.blocked}</p>
        <p>A árvore e a busca continuam no gravado.</p>
        <button type="button" className="primary" onClick={() => p.onShown('saved')}>Ver o gravado</button>
      </div></div>
    );
  } else if (step && source && step.failed?.stamp === source.stamp) {
    const { gone, error } = step.failed;
    body = !gone ? instead(error, { label: 'Tentar de novo', run: () => nav.goStep(hist.cur) })
      : draft ? instead(error, { label: 'Ver o gravado', run: () => p.onShown('saved') })
        : p.changes ? instead(NOT_SAVED, { label: 'Ver com mudanças', run: () => p.onShown('draft') }) : instead(error);
  } else if (step && source && step.stamp !== source.stamp) body = instead(p.status);
  else if (view) {
    const nest = view.summary ? null : view.nest ?? null; // o mapa não tem o que agrupar
    body = (
      <>
        {summary && (
          <SummaryBar
            key={`${source?.base}:${hist.cur}`}
            summary={summary}
            pending={whole.pending}
            elapsedMs={whole.elapsedMs}
            drawing={whole.drawing}
            error={whole.error}
            onOpen={(ids) => p.onCut(ids, summary)}
            {...(big.drawable ? { onDrawAll: whole.drawAll, onCancel: whole.cancel } : {})}
            onList={big.openList}
            drawLocked={big.leaving}
            done={view.summary ? undefined : { label: listOpen ? 'Ver a visão completa' : 'Fechar', onClose: big.closeKept }}
          />
        )}
        {listOpen && summary ? (
          <div className="diagram" aria-busy={busy || undefined}>
            <div className="toolbar"><div className="bar-trail">{trail}</div></div>
            {busy && <div className="busy" aria-hidden="true" />}
            <SystemList key={`${source?.base}:${hist.cur}`} {...listOf(summary)} onOpen={openView} onBack={view.summary && view.html !== null ? big.closeList : undefined} />
          </div>
        ) : view.html !== null && (
          <Diagram ref={p.frame} trail={trail} view={{ html: view.html, alertInfo: view.alertInfo }} theme={p.theme} onThemeChange={p.onTheme} onEvent={onEvent} busy={busy} alertActions={p.alertActions} canPresent={p.canPresent}
            nest={nest ? { label: allLabel(nest), onToggle: nav.nestAll, disabled: busy, hint: LOCKED_VIEW } : undefined} />
        )}
      </>
    );
  } else if (catalog) {
    body = <Home key={catalog.id} ref={big.title} {...p.home} catalog={catalog} onOpenView={openView} back={last && { title: last.view.title, onBack: () => nav.goStep(hist.cur) }} />;
  } else body = <div className="empty">{p.status}</div>;

  const side = shown === 'side' && !!view && !p.blocked && draft;
  const amber = draft && !p.presenting ? 'draft' : undefined;
  return (
    <>
      {!p.presenting && p.notice}
      {p.changes && !p.presenting && (
        <div className="shown-bar" data-testid="shown-bar" data-shown={amber}>
          <ShownPicker shown={shown} busy={p.busy} onPick={p.onShown} />
          {p.made ? (
            <p className="left-out" role="status" data-testid="made-note">
              <span>{p.made.text}</span>
              {p.made.onLink && <button type="button" onClick={p.made.onLink}>Ligar</button>}
              {p.made.see && <button type="button" onClick={p.onSeeChange}>Ver em O que muda</button>}
              <button type="button" className="x" aria-label="Fechar o aviso" onClick={p.made.onClose}><CloseIcon size={14} /></button>
            </p>
          ) : p.leftOut > 0 && step && (
            <p className="left-out" role="status">
              <span>{p.leftOut === 1 ? '1 mudança não aparece nesta visão.' : `${p.leftOut} mudanças não aparecem nesta visão.`}</span>
              <button type="button" onClick={p.onSeeChange}>Ver o que muda</button>
              <button type="button" className="x" aria-label="Fechar o aviso" onClick={p.onCloseLeftOut}><CloseIcon size={14} /></button>
            </p>
          )}
        </div>
      )}
      <div className="center-body" data-testid="center-body" data-shown={amber} data-side={side || undefined} aria-busy={p.busy || undefined}>
        {side && source && <Compare base={source.base} spec={view.spec} theme={p.theme} />}
        <section key="here" className="center-here" ref={big.pane} aria-label={side ? 'Com mudanças' : undefined}>{body}{p.overlay}</section>
      </div>
      <p className="sr-only" aria-live="polite">{big.news}</p>
    </>
  );
}
