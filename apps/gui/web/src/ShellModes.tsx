import { ArchlensMark, ChatIcon, HomeIcon, MoonIcon, SunIcon, TreeIcon, ViewsIcon } from './icons';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { BaseInfo, Info, Me } from './api';
import { useStoredState } from './store';
import { isGuiShortcut } from './shortcuts';
import { useTheme, type Theme } from './theme';
import { NARROW_PX, pinFits } from './card';

export type LeftTab = 'chat' | 'views' | 'tree' | null;
type Tab = NonNullable<LeftTab>;
/** A aba guardada; um valor desconhecido (de outra versão) vale como a Árvore. */
const tabOf = (v: Tab): Tab => (['chat', 'views', 'tree'].includes(v) ? v : 'tree');

export interface ShellModesProps {
  /** `tree` fica montada mesmo escondida: a árvore guarda o que está aberto, marcado e filtrado. */
  leftContent: { chat: ReactNode; views: ReactNode; tree: ReactNode };
  /** Conteúdo do cartão do elemento. */
  rightContent: ReactNode;
  /**
   * O cartão aparece quando não foi escondido (atalho) e está fixado de fato (com largura de sobra, `pinFits`) ou há
   * seleção ou aviso. Fixado de fato, é a coluna à direita; senão flutua sobre o diagrama. Uma seleção nova mostra o
   * cartão escondido.
   */
  card: { pinned: boolean; selection: string | null; /** Um aviso no cartão: mostra-o mesmo sem seleção. */ notice?: boolean; /** A tela não tem cartão (o mapa resumido), haja ou não seleção. */ hidden?: boolean };
  children: ReactNode;
  /** O botão Início, o primeiro da faixa, que age sobre o centro; `active`: a página inicial está na tela. */
  home?: { active: boolean; onHome: () => void };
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
  /** Quem entrou, num servidor com login. */
  user?: Me;
  onLogout?: () => void;
  /** Um aviso solto sobre a tela. */
  notice?: ReactNode;
  /** Enter no campo de busca, com texto não vazio. */
  onSearch?: (q: string) => void;
  /** Há modelo de linguagem: a busca também aceita perguntas (decide o placeholder). */
  askEnabled?: boolean;
  /** Cada incremento abre a aba Conversa (ex.: lista de resultados da busca). */
  chatRequest?: number;
  /** Cada incremento abre a aba Visões e leva o foco à lista. */
  viewsRequest?: number;
  /** Cada incremento abre a aba Árvore e leva o foco a ela. */
  treeRequest?: number;
  /** Cada incremento mostra o cartão do elemento (ex.: o achado por uma pergunta). */
  rightRequest?: number;
  /** Navegar | Planejar: o seletor só aparece com planEnabled; no modo plan só o centro é mostrado. */
  mode?: 'browse' | 'plan';
  planEnabled?: boolean;
  onMode?: (m: 'browse' | 'plan') => void;
  /** Antes de esconder o cartão pelo atalho: false o mantém (um editor sujo ou gravando nele). */
  canHideRight?: () => boolean;
}

const width = () => (typeof window !== 'undefined' ? window.innerWidth : 1600);
const narrow = () => width() < NARROW_PX;

export function ShellModes(p: ShellModesProps) {
  const [storedLeft, setLeft] = useStoredState<LeftTab>('archlens-left', 'tree');
  const [lastLeft, setLastLeft] = useStoredState<Tab>('archlens-left-last', 'tree');
  const [right, setRight] = useStoredState<boolean>('archlens-right', true);
  // Janela estreita: a lateral esquerda fecha sem mudar o valor guardado (alargar a traz de volta) até alguém abri-la.
  const [winWidth, setWinWidth] = useState(width);
  const [leftHidden, setLeftHidden] = useState(narrow);
  const left = leftHidden || storedLeft === null ? null : tabOf(storedLeft);
  const narrowRef = useRef(leftHidden);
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
  const leftRef = useRef(left);
  leftRef.current = left;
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

  useEffect(() => {
    const on = () => {
      setWinWidth(width());
      const n = narrow();
      if (n === narrowRef.current) return;
      narrowRef.current = n;
      setLeftHidden(n);
    };
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);

  /** Abre a lateral esquerda numa aba (ou a fecha com null), desfazendo o fechamento pela largura. */
  const openLeft = (tab: LeftTab) => { setLeftHidden(false); setLeft(tab); };
  const openLeftRef = useRef(openLeft);
  openLeftRef.current = openLeft;

  useEffect(() => { if (left) setLastLeft(left); }, [left, setLastLeft]);
  useEffect(() => { if (p.chatRequest) openLeftRef.current('chat'); }, [p.chatRequest]);
  // Quem pede a aba Visões ou a Árvore pela página inicial continua nela pelo teclado; o foco espera a lateral aparecer.
  const side = useRef<HTMLElement>(null);
  const [toFocus, setToFocus] = useState<{ tab: 'views' | 'tree' } | null>(null);
  const openAndFocus = (tab: 'views' | 'tree') => { openLeftRef.current(tab); setToFocus({ tab }); };
  const openAndFocusRef = useRef(openAndFocus);
  openAndFocusRef.current = openAndFocus;
  useEffect(() => { if (p.viewsRequest) openAndFocusRef.current('views'); }, [p.viewsRequest]);
  useEffect(() => { if (p.treeRequest) openAndFocusRef.current('tree'); }, [p.treeRequest]);
  useEffect(() => {
    if (toFocus) side.current?.querySelector<HTMLElement>(toFocus.tab === 'tree' ? '[role="tree"]' : '.explorer button')?.focus();
  }, [toFocus]);
  useEffect(() => { if (p.rightRequest) setRight(true); }, [p.rightRequest, setRight]);
  const selection = p.card.selection;
  useEffect(() => { if (selection !== null) setRight(true); }, [selection, setRight]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isGuiShortcut(e)) return;
      if (e.code === 'KeyK') { e.preventDefault(); search.current?.focus(); search.current?.select(); return; }
      if (e.code !== 'KeyB' || planning) return; // Planejar has its own panel and shortcut
      e.preventDefault();
      if (e.altKey || e.shiftKey) toggleRightRef.current();
      else openLeftRef.current(leftRef.current ? null : tabOf(lastLeft));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lastLeft, planning]);

  const toggleLeft = (tab: Tab) => openLeft(left === tab ? null : tab);
  const showLeft = !presenting && !planning && !!left;
  // Fixado só vale como coluna quando sobra diagrama ao lado (pinFits); senão o cartão flutua e, sem seleção nem
  // aviso, some como qualquer cartão flutuante (o convite não fica sobre o diagrama).
  const cardMode = p.card.pinned && pinFits(winWidth, !!left) ? 'pinned' : 'floating';
  const showCard = !p.card.hidden && !presenting && !planning && right && (cardMode === 'pinned' || selection !== null || !!p.card.notice);
  const cardEl = showCard && (
    <aside className={cardMode === 'pinned' ? 'side r card' : 'side r card float'} data-testid="side-right" data-mode={cardMode} aria-label="Cartão do elemento">{p.rightContent}</aside>
  );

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
            {p.bases?.map((b) => <option key={b.id} value={b.id} disabled={!b.ok} title={b.loading ? 'Carregando…' : b.error}>{b.name}</option>)}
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
            placeholder={p.askEnabled ? 'Buscar elemento ou perguntar… (Ctrl+K)' : 'Buscar elemento pelo nome (Ctrl+K)'}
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
          {/* sempre o mesmo elemento: o leitor de tela anuncia o texto quando ele muda */}
          <span className="status" role="status">{p.progress ? `Carregando “${p.progress.label}”…` : p.status}</span>
          {p.progress && (
            <>
              {p.progress.onCancel && <button type="button" className="cancel" onClick={p.progress.onCancel}>Cancelar</button>}
              <div className="progress" role="progressbar" aria-label="Carregando" />
            </>
          )}
          <button className="icon" aria-label={`Tema da interface: ${theme === 'dark' ? 'escuro' : 'claro'}`} title="Tema da interface (o diagrama tem o seu, no canto do diagrama)" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
            {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
          </button>
          {p.user && (
            <>
              <span className="who" title={p.user.email ?? p.user.name}>{p.user.name}</span>
              <button type="button" className="icon" onClick={p.onLogout}>Sair</button>
            </>
          )}
        </header>
      )}
      <div className="main">
        {!presenting && !planning && (
          <nav className="rail" aria-label="Painel esquerdo">
            {p.home && <button type="button" aria-label="Início" title="Início" aria-current={p.home.active ? 'page' : undefined} className={p.home.active ? 'on' : ''} onClick={p.home.onHome}><HomeIcon /></button>}
            <button type="button" aria-label="Árvore da arquitetura" aria-expanded={left === 'tree'} title="Árvore da arquitetura (Ctrl+B)" className={left === 'tree' ? 'on' : ''} onClick={() => toggleLeft('tree')}><TreeIcon /></button>
            <button type="button" aria-label="Visões" aria-expanded={left === 'views'} title="Visões (Ctrl+B)" className={left === 'views' ? 'on' : ''} onClick={() => toggleLeft('views')}><ViewsIcon /></button>
            <button type="button" aria-label="Conversa e histórico" aria-expanded={left === 'chat'} title="Conversa e histórico (Ctrl+B)" className={left === 'chat' ? 'on' : ''} onClick={() => toggleLeft('chat')}><ChatIcon /></button>
          </nav>
        )}
        <aside ref={side} className="side" data-testid={showLeft ? 'side-left' : undefined} hidden={!showLeft}>
          {showLeft && left === 'chat' && p.leftContent.chat}
          {showLeft && left === 'views' && p.leftContent.views}
          <div className="side-tree" hidden={left !== 'tree'}>{p.leftContent.tree}</div>
        </aside>
        <main className="center">{p.children}</main>
        {/* one place in the tree for both modes: pinning or crossing the pin width never remounts the card (an editor in it keeps its text) */}
        {cardEl}
      </div>
      {p.notice}
    </div>
  );
}
