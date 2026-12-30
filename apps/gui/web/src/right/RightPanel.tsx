import { useEffect, useId, useRef, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { ChangesIcon, ChatIcon, InfoIcon } from '../icons';
import { RIGHT, type RightTab, type useRight } from './useRight';

export interface RightPanelProps {
  tabs: RightTab[];
  right: ReturnType<typeof useRight>;
  /** No room beside the diagram: the column covers it. */
  overlay: boolean;
  /** Closed, what Details shows floats over the diagram: the same panel, so a text in it survives pinning. */
  card?: boolean;
  /** Presenting: neither the column nor its rail. */
  hidden?: boolean;
  /** How many changes the draft has. */
  changes?: number;
  selected?: { id: string; name: string } | null;
  panes: Partial<Record<RightTab, ReactNode>>;
}

const NAME: Record<RightTab, string> = { details: 'Detalhes', chat: 'Conversa', changes: 'Mudanças' };
const ICON = { details: InfoIcon, chat: ChatIcon, changes: ChangesIcon };
const STEP = 16;

/** The column on the right and its rail. Every tab stays mounted, whatever is on screen. */
export function RightPanel({ tabs, right, overlay, card, hidden, changes, selected, panes }: RightPanelProps) {
  const id = useId();
  const box = useRef<HTMLElement>(null), rail = useRef<HTMLElement>(null);
  const mode = hidden ? null : right.open ? (overlay ? 'overlay' : 'column') : card ? 'floating' : null;
  const tab = mode === 'floating' ? 'details' : right.tab;
  const label = (t: RightTab) => (t === 'changes' && changes ? `${NAME[t]} (${changes})` : NAME[t]);
  const tabbed = mode !== 'floating' && tabs.length > 1;

  const stop = useRef<() => void>();
  useEffect(() => () => stop.current?.(), []);
  const drag = (e: ReactPointerEvent) => {
    e.preventDefault();
    const edge = box.current?.getBoundingClientRect().right;
    if (edge === undefined) return;
    const move = (m: PointerEvent) => right.setWidth(edge - m.clientX);
    stop.current = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      document.documentElement.classList.remove('resizing');
    };
    const end = () => stop.current?.();
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    document.documentElement.classList.add('resizing'); // the frame of the diagram would take the pointer
  };
  const onGrip = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowLeft' ? STEP : e.key === 'ArrowRight' ? -STEP : 0;
    if (!by) return;
    e.preventDefault();
    right.setWidth(right.width + by);
  };

  const focusTab = (t: RightTab) => { box.current?.querySelector<HTMLElement>(`[data-tab="${t}"]`)?.focus(); };
  const onTabs = (e: KeyboardEvent) => {
    const at = tabs.indexOf(tab);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = tabs[(to + tabs.length) % tabs.length];
    right.show(next);
    focusTab(next);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || mode !== 'overlay' || e.defaultPrevented) return;
    e.preventDefault();
    right.close();
    rail.current?.querySelector<HTMLElement>(`[data-tab="${tab}"]`)?.focus();
  };

  return (
    <>
      <aside
        ref={box}
        className={`side r right${mode ? ` ${mode}` : ''}`}
        data-testid={mode ? 'side-right' : undefined}
        data-mode={mode ?? undefined}
        aria-label={mode === 'floating' ? 'Cartão do elemento' : 'Coluna direita'}
        hidden={!mode}
        style={mode === 'column' || mode === 'overlay' ? { width: right.width, flexBasis: right.width } : undefined}
        onKeyDown={onKey}
      >
        {mode && mode !== 'floating' && (
          <div role="separator" className="right-grip" aria-orientation="vertical" aria-label="Largura da coluna" aria-valuemin={RIGHT.min} aria-valuemax={RIGHT.max} aria-valuenow={right.width} tabIndex={0} onPointerDown={drag} onKeyDown={onGrip} />
        )}
        {tabbed && (
          <div role="tablist" aria-label="Coluna direita" className="side-tabs" onKeyDown={onTabs}>
            {tabs.map((t) => (
              <button key={t} type="button" role="tab" id={`${id}${t}`} data-tab={t} aria-controls={`${id}${t}-pane`} aria-selected={t === tab} tabIndex={t === tab ? 0 : -1} className={t === tab ? 'on' : ''} onClick={() => right.show(t)}>{label(t)}</button>
            ))}
          </div>
        )}
        {tabbed && tab !== 'details' && selected && (
          <div className="right-picked">
            <span role="status">Selecionado: <b>{selected.name}</b></span>
            <button type="button" onClick={() => { right.show('details'); focusTab('details'); }}>Ver detalhes</button>
          </div>
        )}
        {tabs.map((t) => (
          <div key={t} id={`${id}${t}-pane`} className="right-pane" hidden={t !== tab} {...(tabbed ? { role: 'tabpanel', 'aria-labelledby': `${id}${t}` } : {})}>{panes[t]}</div>
        ))}
      </aside>
      {!hidden && (
        <nav ref={rail} className="rail r" aria-label="Painel direito" onKeyDown={onKey}>
          {tabs.map((t) => {
            const Icon = ICON[t], on = right.open && t === tab;
            return (
              <button key={t} type="button" data-tab={t} aria-label={label(t)} aria-expanded={on} title={`${label(t)} (Ctrl+Alt+B)`} className={on ? 'on' : ''} onClick={() => right.toggle(t)}>
                <Icon />{t === 'changes' && !!changes && <span className="rail-n" aria-hidden="true">{changes}</span>}
              </button>
            );
          })}
        </nav>
      )}
    </>
  );
}
