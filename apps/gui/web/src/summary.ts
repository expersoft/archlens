import type { SummaryUnit, ViewSpec, ViewSummary } from './api';

export const DRAW_FAILED = 'Erro ao desenhar';
export const DRAW_TIMEOUT = 'Não deu para desenhar em 5 minutos';
const NO_MEMORY = 'Faltou memória para desenhar tudo';

/** Por que o desenho completo parou, da última vez que foi calculado com o limite normal. */
export const reasonText = (reason: ViewSummary['reason']) =>
  (reason === 'tempo' ? 'O desenho completo passou do tempo' : reason === 'memoria' ? NO_MEMORY : null);
/** Por que "Desenhar tudo mesmo assim" voltou com o resumo. */
export const forceError = (reason: ViewSummary['reason']) =>
  (reason === 'tempo' ? DRAW_TIMEOUT : reason === 'memoria' ? NO_MEMORY : DRAW_FAILED);

/** "35 sistemas", "1 sistema". */
export const countText = (u: SummaryUnit) => `${u.count} ${u.count === 1 ? u.what.slice(0, -1) : u.what}`;

/** A visão `title` recortada nas unidades dadas, a partir do recorte de cada uma. Null sem nenhuma que se recorte. */
export function cutOf(title: string, units: SummaryUnit[]): ViewSpec | null {
  const cuts = units.flatMap((u) => (u.spec ? [{ name: u.name, spec: u.spec }] : []));
  if (cuts.length < 2) return cuts[0]?.spec ?? null;
  const only = cuts.flatMap((c) => (c.spec.groups as { only: string[] }).only);
  const [a, b] = cuts;
  const names = cuts.length === 2 ? `${a.name} e ${b.name}` : `${a.name}, ${b.name} e mais ${cuts.length - 2}`;
  return { ...a.spec, title: `${title} — ${names}`, groups: { ...(a.spec.groups as object), only } };
}

/** "1:05" */
export function elapsedText(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** O texto como a busca compara: sem acento, maiúscula nem espaço nas pontas. */
export const fold = (t: string) => t.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
