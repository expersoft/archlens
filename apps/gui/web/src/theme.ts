import { useStoredState } from './store';

export type Theme = 'light' | 'dark';

/** Tema da interface (barra, laterais). Separado do tema do diagrama. */
export const GUI_THEME_KEY = 'archlens-gui-theme';
/** Tema do diagrama: a mesma chave que a página do iframe lê (scripts/lib/render/client/theme.ts). */
export const DIAGRAM_THEME_KEY = 'archlens-theme';

function systemTheme(): Theme {
  try { return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'; } catch { return 'light'; }
}

const asTheme = (raw: string): Theme => (raw === 'dark' ? 'dark' : 'light');

/** Tema da interface; sem escolha própria, usa o do sistema (não herda mais o do diagrama). */
export function useTheme(): [Theme, (t: Theme) => void] {
  const [raw, setTheme] = useStoredState<string>(GUI_THEME_KEY, systemTheme());
  return [asTheme(raw), setTheme];
}

/** Tema do diagrama: a escolha gravada, ou o da interface enquanto nunca houve escolha (nada é gravado antes). */
export function useDiagramTheme(uiTheme: Theme): [Theme, (t: Theme) => void] {
  const [raw, setTheme] = useStoredState<string | null>(DIAGRAM_THEME_KEY, null);
  return [raw == null ? uiTheme : asTheme(raw), setTheme];
}
