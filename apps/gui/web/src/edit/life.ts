import type { EditStatus } from '../api';

/** The life cycle, in order, as the screen calls it. */
export const LIFE: [EditStatus, string][] = [['draft', 'Em discussão'], ['planned', 'Planejado'], ['active', 'Ativo'], ['deprecated', 'Obsoleto'], ['retired', 'Aposentado']];
export const lifeLabel = (s: string) => LIFE.find(([k]) => k === s)?.[1] ?? s;
