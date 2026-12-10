import { ArchlensMark, ChatIcon, InfoIcon, MoonIcon, SunIcon, ViewsIcon } from './icons';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { BaseInfo, Info } from './api';
import { useStoredState } from './store';
import { isGuiShortcut } from './shortcuts';
import { useTheme, type Theme } from './theme';

export type LeftTab = 'chat' | 'tree' | null;

export interface ShellProps {
  leftContent: { chat: ReactNode; tree: ReactNode };
  rightContent: ReactNode;
  children: ReactNode;
  presenting?: boolean;
  status?: ReactNode;
  /** Se informado, o tema é controlado por quem chama (App); senão o Shell guarda o seu. */
  theme?: Theme;
  onThemeChange?: (t: Theme) => void;
  /** Notação da visão atual; o seletor ArchiMate | C4 só age se onNotation for informado. */
  notation?: 'archimate' | 'c4';
  onNotation?: (n: 'archimate' | 'c4') => void;
  /** Dica do seletor de notação desabilitado (ex.: uma visão carregando). */
  notationHint?: string;
  /** Espera visível: barra fina na borda de baixo da barra de cima e o status "Carregando “label”…" com Cancelar. */
  progress?: { label: string; onCancel?: () => void } | null;
  /** Logo da empresa (archlens-gui.json); com ele, o logo substitui a marca e o archlens fica discreto. */
  brand?: Info['brand'];
  bases?: BaseInfo[];
  base?: string | null;
  onBase?: (id: string) => void;
  /** Enter no campo de busca, com texto não vazio. */
  onSearch?: (q: string) => void;
  /** Cada incremento abre a aba Conversa (ex.: lista de resultados da busca). */
  chatRequest?: number;
  /** Cada incremento abre a lateral direita (ex.: cartão do elemento achado por uma pergunta). */
  rightRequest?: number;
  /** Navegar | Planejar: o seletor só aparece com planEnabled; no modo plan só o centro é mostrado. */
  mode?: 'browse' | 'plan';
  planEnabled?: boolean;
  onMode?: (m: 'browse' | 'plan') => void;
  /** Antes de esconder a lateral direita (botão ou atalho): false a mantém (um editor sujo ou gravando nela). */
  canHideRight?: () => boolean;
}

const narrow = () => typeof window !== 'undefined' && window.innerWidth < 1100;

export function Shell(p: ShellProps) {
  const [left, setLeft] = useStoredState<LeftTab>('archlens-left', narrow() ? null : 'chat');
  const [lastLeft, setLastLeft] = useStoredState<'chat' | 'tree'>('archlens-left-last', 'chat');
  const [right, setRight] = useStoredState<boolean>('archlens-right', !narrow());
  const [ownTheme, setOwnTheme] = useTheme();
  const theme = p.theme ?? ownTheme;
  const setTheme = p.onThemeChange ?? setOwnTheme;
  const presenting = !!p.presenting;
  const planning = p.mode === 'plan';
  const search = useRef<HTMLInputElement>(null);
  // The company logo that fails to load gives way to the archlens mark (a new src tries again).
  const logoSrc = p.brand ? (theme === 'dark' && p.brand.logoDark ? p.brand.logoDark : p.brand.logo) : null;
  const [logoFailed, setLogoFailed] = useState<string | null>(null);
  const showLogo = !!logoSrc && logoFailed !== logoSrc;
  const rightRef = useRef(right);
  rightRef.current = right;
  const canHideRef = useRef(p.canHideRight);
  canHideRef.current = p.canHideRight;
  const toggleRight = () => {
    if (rightRef.current && canHideRef.current && !canHideRef.current()) return;
    setRight(!rightRef.current);
  };
  const toggleRightRef = useRef(toggleRight);
  toggleRightRef.current = toggleRight;

  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);

  // largura estreita na montagem: as duas começam fechadas (sobrepõe o valor guardado)
  useEffect(() => {
    if (narrow()) { setLeft(null); setRight(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { if (left) setLastLeft(left); }, [left, setLastLeft]);
  useEffect(() => { if (p.chatRequest) setLeft('chat'); }, [p.chatRequest, setLeft]);
  useEffect(() => { if (p.rightRequest) setRight(true); }, [p.rightRequest, setRight]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isGuiShortcut(e)) return;
      if (e.code === 'KeyK') { e.preventDefault(); search.current?.focus(); search.current?.select(); return; }
      if (e.code !== 'KeyB' || planning) return; // Planejar has its own panel and shortcut
      e.preventDefault();
      if (e.altKey || e.shiftKey) toggleRightRef.current();
      else setLeft((l) => (l ? null : lastLeft));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lastLeft, setLeft, setRight, planning]);

  const toggleLeft = (tab: 'chat' | 'tree') => setLeft((l) => (l === tab ? null : tab));

  return (
    <div className="app" data-presenting={presenting || undefined}>
      {!presenting && (
        <header className="top" data-testid="topbar">
          {showLogo ? (
            <>
              <img className="brand-logo" src={logoSrc} alt={p.brand?.name ?? 'Logo da empresa'} onError={() => setLogoFailed(logoSrc)} />
              <span className="brand-sep" aria-hidden="true" />
              <span className="brand-product">archlens</span>
            </>
          ) : (<><ArchlensMark /><b>archlens</b></>)}
          <select aria-label="Base" value={p.base ?? ''} disabled={!p.bases?.length || !p.onBase} onChange={(e) => p.onBase?.(e.target.value)}>
            {!p.bases?.length && <option value="">Base</option>}
            {p.bases?.map((b) => <option key={b.id} value={b.id} disabled={!b.ok} title={b.ok ? undefined : b.error}>{b.name}</option>)}
          </select>
          {p.planEnabled && (
            <div className="seg" role="group" aria-label="Modo">
              <button type="button" aria-pressed={!planning} className={!planning ? 'on' : ''} onClick={() => planning && p.onMode?.('browse')}>Navegar</button>
              <button type="button" aria-pressed={planning} className={planning ? 'on' : ''} onClick={() => !planning && p.onMode?.('plan')}>Planejar</button>
            </div>
          )}
          <input
            ref={search}
            type="search"
            placeholder="Buscar elemento ou perguntar… (Ctrl+K)"
            aria-label="Buscar"
            disabled={!p.onSearch}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              const q = e.currentTarget.value.trim();
              if (q) p.onSearch?.(q);
            }}
          />
          <div className="seg" role="group" aria-label="Notação">
            <button className={p.notation !== 'c4' ? 'on' : ''} disabled={!p.onNotation} title={!p.onNotation ? p.notationHint : undefined} onClick={() => p.notation === 'c4' && p.onNotation?.('archimate')}>ArchiMate</button>
            <button className={p.notation === 'c4' ? 'on' : ''} disabled={!p.onNotation} title={!p.onNotation ? p.notationHint : undefined} onClick={() => p.notation !== 'c4' && p.onNotation?.('c4')}>C4</button>
          </div>
          {p.progress ? (
            <>
              <span className="status">Carregando “{p.progress.label}”…</span>
              {p.progress.onCancel && <button type="button" className="cancel" onClick={p.progress.onCancel}>Cancelar</button>}
              <div className="progress" role="progressbar" aria-label="Carregando" />
            </>
          ) : <span className="status">{p.status}</span>}
          <button className="icon" aria-label="Alternar tema" title="Tema da interface (o diagrama tem o seu, na barra do diagrama)" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
            {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
          </button>
        </header>
      )}
      <div className="main">
        {!presenting && !planning && (
          <nav className="rail" aria-label="Painel esquerdo">
            <button aria-label="Conversa e histórico" title="Conversa e histórico (Ctrl+B)" className={left === 'chat' ? 'on' : ''} onClick={() => toggleLeft('chat')}><ChatIcon /></button>
            <button aria-label="Explorador" title="Explorador (Ctrl+B)" className={left === 'tree' ? 'on' : ''} onClick={() => toggleLeft('tree')}><ViewsIcon /></button>
          </nav>
        )}
        {!presenting && !planning && left && (
          <aside className="side" data-testid="side-left">{left === 'chat' ? p.leftContent.chat : p.leftContent.tree}</aside>
        )}
        <main className="center">{p.children}</main>
        {!presenting && !planning && right && (
          <aside className="side r" data-testid="side-right">{p.rightContent}</aside>
        )}
        {!presenting && !planning && (
          <nav className="rail r" aria-label="Painel direito">
            <button aria-label="Detalhes" title="Detalhes (Ctrl+Alt+B ou Ctrl+Shift+B)" className={right ? 'on' : ''} onClick={toggleRight}><InfoIcon /></button>
          </nav>
        )}
      </div>
    </div>
  );
}
