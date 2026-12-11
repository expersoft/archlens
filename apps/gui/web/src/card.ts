import { useStoredState } from './store';

/** Abaixo desta largura (px) a lateral esquerda fecha e o cartão fixado volta a flutuar. */
export const NARROW_PX = 1100;

/** Larguras do layout (iguais às de styles.css: .rail, .side, .side.card). */
export const RAIL_PX = 44;
export const LEFT_PX = 300;
export const CARD_PX = 360;
/** Menor largura de diagrama ao lado do cartão fixado: com menos, a barra do diagrama não cabe e o cartão flutua. */
export const MIN_DIAGRAM_PX = 760;

/**
 * O cartão fixado só vira coluna se sobrar diagrama ao lado: janela menos o trilho, a lateral esquerda aberta e o
 * cartão. Senão flutua, sem mudar a escolha guardada.
 */
export function pinFits(width: number, leftOpen: boolean): boolean {
  return width >= NARROW_PX && width - RAIL_PX - (leftOpen ? LEFT_PX : 0) - CARD_PX >= MIN_DIAGRAM_PX;
}

/** O cartão do elemento fixado como coluna à direita (lembrado entre sessões, vale para todas as visões). */
export function useCardPinned(): [boolean, (v: boolean) => void] {
  const [pinned, setPinned] = useStoredState<boolean>('archlens-card-pinned', false);
  return [pinned, setPinned];
}
