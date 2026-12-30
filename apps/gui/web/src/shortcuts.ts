/** What edits the chosen node by the keyboard: F2, Delete and C (link). */
export function isNodeKey(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>): boolean {
  return ['F2', 'Delete', 'c', 'C'].includes(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey;
}
/** What each of them does. */
export const actOf = (key: string) => (key === 'F2' ? 'edit' : key === 'Delete' ? 'remove' : 'link');

/** Ctrl/Meta+B, Ctrl/Meta+Alt+B e Ctrl/Meta+K (por `code`: no macOS Option+B gera '∫'). */
export function isGuiShortcut(e: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'code'>): boolean {
  return (e.ctrlKey || e.metaKey) && (e.code === 'KeyB' || e.code === 'KeyK');
}
