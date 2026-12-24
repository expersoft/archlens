import type { SummarySystem, SummaryUnit, ViewSpec, ViewSummary } from './api';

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
  // o recorte de uma visão com foco traz também a unidade do foco ou, no lugar de `only`, os elementos em `focus`
  const all = (pick: (spec: ViewSpec) => string[] | undefined) => [...new Set(cuts.flatMap((c) => pick(c.spec) ?? []))];
  const only = all((s) => (s.groups as { only?: string[] }).only);
  const focus = all((s) => s.focus as string[] | undefined);
  const [a, b] = cuts;
  const names = cuts.length === 2 ? `${a.name} e ${b.name}` : `${a.name}, ${b.name} e mais ${cuts.length - 2}`;
  return { ...a.spec, title: `${title} — ${names}`, ...(focus.length ? { focus } : {}), groups: { ...(a.spec.groups as object), ...(only.length ? { only } : {}) } };
}

/**
 * O que a lista mostra: aberta a partir do mapa ("Sem unidade"), só o que não está em nenhuma; no lugar do mapa, tudo.
 * `empty`: por que não há o que listar.
 */
export function listOf(summary: ViewSummary): { systems: SummarySystem[]; title?: string; empty?: string } {
  const none = summary.units.find((u) => !u.spec);
  if (summary.kind === 'list' || !none) return { systems: summary.systems };
  const systems = summary.systems.filter((s) => s.units.includes(none.id));
  // sem sistemas na visão inteira, a lista é de elementos
  const what = none.what === 'elementos' && systems.length > 0 ? 'Elementos' : 'Sistemas';
  const title = `${what} sem unidade (${systems.length})`;
  if (systems.length > 0) return { systems, title };
  return { systems, title, empty: `Nenhum sistema sem unidade; o que está sem unidade ${none.count === 1 ? 'é 1 elemento de outro tipo' : `são ${none.count} elementos de outros tipos`}.` };
}

const canonical = (v: unknown): string => {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (!v || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
};

/** Uma chave curta (ela aparece em avisos) que identifica o spec inteiro: dois FNV-1a de 32 bits do JSON canônico. */
export function specKey(spec: ViewSpec): string {
  const text = canonical(spec);
  const hash = (seed: number) => {
    let h = seed;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
    return (h >>> 0).toString(16).padStart(8, '0');
  };
  return `resumo-${hash(0x811c9dc5)}${hash(0x9747b28c)}`;
}

/** "1:05" */
export function elapsedText(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** O texto como a busca compara: sem acento, maiúscula nem espaço nas pontas. */
export const fold = (t: string) => t.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
