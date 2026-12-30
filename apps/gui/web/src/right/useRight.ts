import { useStoredState } from '../store';

export type RightTab = 'details' | 'chat' | 'changes';
export const RIGHT = { min: 320, max: 640, initial: 400 };
const clamp = (px: number) => (Number.isFinite(px) ? Math.min(RIGHT.max, Math.max(RIGHT.min, Math.round(px))) : RIGHT.initial);
/** Who had the card pinned starts with the column open. */
const wasPinned = () => { try { return localStorage.getItem('archlens-card-pinned') === 'true'; } catch { return false; } };

/** The column on the right, as it was left. A tab the person may not see falls back to the first. */
export function useRight(tabs: RightTab[]) {
  const [open, setOpen] = useStoredState<boolean>('archlens-right-open', wasPinned());
  const [stored, setTab] = useStoredState<RightTab>('archlens-right-tab', 'details');
  const [width, setWidth] = useStoredState<number>('archlens-right-width', RIGHT.initial);
  const tab = tabs.includes(stored) ? stored : tabs[0];
  const show = (t: RightTab) => { setTab(t); setOpen(true); };
  return {
    open: open === true, tab, width: clamp(width), show,
    toggle(t: RightTab = tab) { if (open && t === tab) setOpen(false); else show(t); },
    close: () => setOpen(false),
    setWidth: (px: number) => setWidth(clamp(px)),
  };
}
