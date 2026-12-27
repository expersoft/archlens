import type { Behind } from '../api';

export const REFRESH = 'Atualizar arquivos salvos';

/** The notice of the saved files that are behind the base. */
export const behindText = (behind: Behind[]) =>
  `Ficaram para trás: ${behind.map((f) => `${f.name} (${f.revision === null ? 'revisão desconhecida' : `revisão ${f.revision}`})`).join(', ')}`;

/** `v`, read from the browser's storage, is a notice to show. */
export const isBehind = (v: unknown): v is Behind[] => Array.isArray(v) && v.length > 0 && v.every((f) =>
  !!f && (f.output === 'document' || f.output === 'diagrams') && typeof f.name === 'string' && (f.revision === null || typeof f.revision === 'number'));
