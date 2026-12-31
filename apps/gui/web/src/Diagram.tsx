import { forwardRef, type ReactNode, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { parseMessage, send, withTheme, type Act, type BridgeEvent } from './bridge';
import type { ViewResult } from './api';
import { AlertBadge, type AlertAction } from './AlertBadge';
import { isNodeKey } from './shortcuts';
import type { Theme } from './theme';
import { ExportIcon, FlowIcon, GroupIcon, LabelIcon, LegendIcon, MatrixIcon, MoonIcon, PlayIcon, PresentIcon, SunIcon } from './icons';

export interface DiagramProps {
  view: { html: string } & { alertInfo?: ViewResult['alertInfo'] };
  /** Ações do painel de avisos além de "Apresentar com zoom" (que o diagrama mesmo oferece). */
  alertActions?: AlertAction[];
  /** Uma visão nova está sendo carregada: escurece o diagrama, barra os cliques nele e marca aria-busy. */
  busy?: boolean;
  /** Tema do diagrama (independente do tema da interface). */
  theme: Theme;
  /** Se informado, mostra na barra do diagrama o botão que alterna o tema do diagrama. */
  onThemeChange?: (t: Theme) => void;
  onEvent: (e: BridgeEvent) => void;
  /** Antes de Apresentar (tela cheia esconde as laterais): false não apresenta. */
  canPresent?: () => boolean;
  /** Trilha de navegação, à esquerda da barra. */
  trail?: ReactNode;
  /** Botão Agrupar/Desagrupar tudo da barra. Ausente esconde o botão. */
  nest?: { label: string; onToggle: () => void; disabled?: boolean; hint?: string };
}

type Flags = { flowing: boolean; labels: boolean; legend: boolean; matrix: boolean };
const OFF: Flags = { flowing: false, labels: false, legend: false, matrix: false };

const TOGGLES: { act: Act; label: string; flag: keyof Flags; Icon: typeof FlowIcon }[] = [
  { act: 'flow', label: 'Fluxo', flag: 'flowing', Icon: FlowIcon },
  { act: 'labels', label: 'Rótulos', flag: 'labels', Icon: LabelIcon },
  { act: 'legend', label: 'Legenda', flag: 'legend', Icon: LegendIcon },
  { act: 'matrix', label: 'Matriz', flag: 'matrix', Icon: MatrixIcon },
];

/** Menu Exportar: fecha com Esc, clique fora e blur da janela (mesmo padrão de AlertBadge). */
function ExportMenu({ onAct }: { onAct: (a: Act) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    const down = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) close(); };
    window.addEventListener('keydown', key);
    window.addEventListener('blur', close);
    document.addEventListener('mousedown', down);
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('blur', close); document.removeEventListener('mousedown', down); };
  }, [open]);
  const pick = (a: Act) => { setOpen(false); onAct(a); };
  return (
    <span className="export-menu" ref={box}>
      <button type="button" className="tool" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}><ExportIcon size={16} /><span className="cap">Exportar</span></button>
      {open && (
        <div className="menu-pop" role="menu" aria-label="Exportar">
          <button type="button" role="menuitem" onClick={() => pick('svg')}>Exportar SVG</button>
          <button type="button" role="menuitem" onClick={() => pick('png')}>Exportar PNG</button>
        </div>
      )}
    </span>
  );
}

export const Diagram = forwardRef<HTMLIFrameElement, DiagramProps>(function Diagram({ view, theme, onThemeChange, onEvent, busy = false, alertActions = [], canPresent, nest, trail }, ref) {
  const frame = useRef<HTMLIFrameElement>(null);
  useImperativeHandle(ref, () => frame.current as HTMLIFrameElement);
  const [flags, setFlags] = useState<Flags>(OFF);
  // Cada visão (e cada carga do iframe) começa com tudo desligado; o iframe reporta o estado real por `state`.
  useEffect(() => { setFlags(OFF); }, [view.html]);
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const canPresentRef = useRef(canPresent);
  canPresentRef.current = canPresent;

  // O iframe não tem origem (não lê o localStorage do host): cada documento novo já nasce com o tema marcado.
  // Depende só de view.html: trocar o tema vai pela ponte, sem recarregar o diagrama.
  const srcDoc = useMemo(() => withTheme(view.html, themeRef.current), [view.html]);

  useEffect(() => { send(frame.current, { type: 'theme', theme }); }, [theme]);

  useEffect(() => {
    const onMsg = (ev: MessageEvent) => {
      const e = parseMessage(ev, frame.current);
      if (!e) return;
      if (e.type === 'state') setFlags({ flowing: e.flowing, labels: e.labels, legend: e.legend, matrix: e.matrix });
      if (e.type === 'ready') { setFlags(OFF); send(frame.current, { type: 'theme', theme: themeRef.current }); }
      if (e.type === 'key' && !isNodeKey(e)) {
        // Atalhos da GUI e Escape com o foco dentro do diagrama: repete no window do host, onde a GUI escuta.
        const { type: _t, ...init } = e;
        window.dispatchEvent(new KeyboardEvent('keydown', init));
        return;
      }
      onEventRef.current(e);
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, []);

  // O foco de teclado rola a trilha até a visão anterior focada; quando ele sai da trilha, ela volta a mostrar o fim
  // (a visão aberta).
  const trailBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = trailBox.current;
    if (!box) return;
    const out = (e: FocusEvent) => {
      if (box.contains(e.relatedTarget as Node | null)) return;
      for (const n of box.querySelectorAll('nav')) n.scrollLeft = 0;
    };
    box.addEventListener('focusout', out);
    return () => box.removeEventListener('focusout', out);
  }, []);

  const act = useCallback((a: Act) => {
    if (a === 'present') {
      if (canPresentRef.current && !canPresentRef.current()) return;
      // O host é o único dono do fullscreen: requestFullscreen exige ativação do usuário (este clique)
      // e não se manda act:'present' ao iframe.
      try { void frame.current?.requestFullscreen?.()?.catch(() => {}); } catch { /* sem fullscreen */ }
      return;
    }
    send(frame.current, { type: 'act', act: a });
  }, []);

  return (
    <div className="diagram" aria-busy={busy || undefined}>
      <div className="toolbar" role="toolbar" aria-label="Ferramentas do diagrama">
        <div className="bar-trail" ref={trailBox}>{trail}</div>
        <div className="seg" role="group" aria-label="Mostrar no diagrama">
          {TOGGLES.map((b) => (
            <button key={b.act} type="button" aria-pressed={flags[b.flag]} className={flags[b.flag] ? 'tool on' : 'tool'} onClick={() => act(b.act)}><b.Icon size={16} /><span className="cap">{b.label}</span></button>
          ))}
        </div>
        <button type="button" className="tool" onClick={() => act('play')}><PlayIcon size={16} /><span className="cap">Animar</span></button>
        {nest && <button type="button" className="tool" disabled={nest.disabled} title={nest.disabled ? nest.hint : undefined} onClick={nest.onToggle}><GroupIcon size={16} /><span className="cap">{nest.label}</span></button>}
        <AlertBadge alerts={view.alertInfo ?? []} actions={[...alertActions, { id: 'present', label: 'Apresentar com zoom', run: () => act('present') }]} />
        <ExportMenu onAct={act} />
        <button type="button" className="tool primary" onClick={() => act('present')}><PresentIcon size={16} /><span className="cap">Apresentar</span></button>
      </div>
      <div className="corner" role="toolbar" aria-label="Controles do diagrama">
        <button type="button" onClick={() => act('fit')}>Ajustar</button>
        {onThemeChange && (
          <button
            type="button"
            aria-label={`Tema do diagrama: ${theme === 'dark' ? 'escuro' : 'claro'}`}
            title="Tema do diagrama, independente do tema da interface (T no diagrama)"
            onClick={() => onThemeChange(theme === 'dark' ? 'light' : 'dark')}
          >
            {theme === 'dark' ? <SunIcon size={16} /> : <MoonIcon size={16} />}
          </button>
        )}
      </div>
      {busy && <div className="busy" aria-hidden="true" />}
      {/* Sem allow-same-origin: o documento do diagrama vem do conteúdo da base e roda sem origem. Ele não lê a
          página, o armazenamento nem a API do host; a conversa é só pela ponte (postMessage). */}
      <iframe ref={frame} title="Diagrama" srcDoc={srcDoc} sandbox="allow-scripts allow-downloads" allow="fullscreen" />
    </div>
  );
});
