import { useStoredState } from './store';

/** Abaixo desta largura (px) a lateral esquerda fecha e o cartão fixado volta a flutuar. */
export const NARROW_PX = 1100;

/** O cartão do elemento fixado como coluna à direita (lembrado entre sessões, vale para todas as visões). */
export function useCardPinned(): [boolean, (v: boolean) => void] {
  const [pinned, setPinned] = useStoredState<boolean>('archlens-card-pinned', false);
  return [pinned, setPinned];
}
