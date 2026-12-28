// Light and dark. Inside the GUI the iframe is sandboxed without an origin: no localStorage there, and the host sets data-theme on <html>.
import { post } from './bridge.ts';
import { embedded } from './state.ts';

const savedTheme = () => { try { return localStorage.getItem('archlens-theme'); } catch { return null; } };
const systemTheme = () => { try { return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'; } catch { return 'light'; } };

export function initTheme(): void {
  const { dataset } = document.documentElement;
  dataset.theme = dataset.theme === 'dark' || dataset.theme === 'light' ? dataset.theme : savedTheme() || systemTheme();
}

export function toggleTheme(): void {
  const { dataset } = document.documentElement;
  const theme = dataset.theme === 'dark' ? 'light' : 'dark';
  dataset.theme = theme;
  try { localStorage.setItem('archlens-theme', theme); } catch { /* no origin */ }
  if (embedded()) post({ type: 'theme', theme });
}
