// The relationships made and removed on screen: a layer of the draft beside `edits`, which is by element. It goes over the chat's
// delta before the edits do.
import { RELATIONSHIP_TYPES } from '../../../../scripts/lib/index.ts';
import { ACCESS_TYPES } from './phrases.ts';
import type { RelationshipType } from '../../../../scripts/lib/index.ts';
import type { AccessType } from './phrases.ts';

interface Link { from: string; to: string; type: RelationshipType; description?: string; technology?: string; /** What the chat said of it that was already answered. */ seen?: string[] }
export interface NewLink extends Link { accessType?: AccessType }
/** `id`: the one it has in the base; without it, only the chat proposed it. The rest is to find it again: the id of a parallel is its position. */
export interface CutLink extends Link { id?: string }
/** `add`: one for each from, type and to. */
export interface Links { add: NewLink[]; remove: CutLink[] }

export const NO_LINKS: Links = { add: [], remove: [] };
export const LINKS_MAX = 2000;
export const linkKey = (l: { from: string; type: string; to: string }): string => JSON.stringify([l.from, l.type, l.to]);
export const hasLinks = (l: Links | undefined): boolean => !!l && l.add.length + l.remove.length > 0;

const linkError = (message: string) => Object.assign(new Error(message), { code: 'E_GUI_DRAFT' });
const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v: unknown) => typeof v === 'string' && v.trim() !== '';
export const isLinkType = (v: unknown): v is RelationshipType => typeof v === 'string' && Object.hasOwn(RELATIONSHIP_TYPES, v);
const COMMON = ['from', 'to', 'type', 'description', 'technology', 'seen'];

function checkLink(l: unknown, own: 'accessType' | 'id'): void {
  if (!isObject(l) || !isText(l.from) || !isText(l.to) || !isLinkType(l.type)) throw linkError('uma ligação da tela no rascunho é inválida');
  const extra = Object.keys(l).filter(k => !COMMON.includes(k) && k !== own);
  if (extra.length) throw linkError(`campos desconhecidos numa ligação da tela: ${extra.join(', ')}`);
  for (const f of ['description', 'technology']) if (Object.hasOwn(l, f) && typeof l[f] !== 'string') throw linkError('a descrição e a tecnologia de uma ligação precisam ser texto');
  if (Object.hasOwn(l, 'seen') && !(Array.isArray(l.seen) && l.seen.every(x => typeof x === 'string'))) throw linkError('uma ligação da tela no rascunho é inválida');
  if (Object.hasOwn(l, 'id') && !isText(l.id)) throw linkError('uma ligação excluída na tela está sem identificador');
  if (Object.hasOwn(l, 'accessType') && !(l.type === 'access' && ACCESS_TYPES.includes(l.accessType as AccessType))) throw linkError('o acesso de uma ligação da tela é inválido');
}

/** Validates the layer read from a draft (absent → empty); throws E_GUI_DRAFT. */
export function checkLinks(v: unknown): Links {
  if (v === undefined) return NO_LINKS;
  if (!isObject(v) || !Array.isArray(v.add) || !Array.isArray(v.remove) || Object.keys(v).length !== 2) throw linkError('as ligações da tela no rascunho são inválidas');
  if (v.add.length + v.remove.length > LINKS_MAX) throw linkError(`o rascunho passa de ${LINKS_MAX} ligações feitas ou excluídas na tela`);
  for (const l of v.add) checkLink(l, 'accessType');
  for (const l of v.remove) checkLink(l, 'id');
  if (new Set(v.add.map(linkKey)).size !== v.add.length) throw linkError('o rascunho tem a mesma ligação duas vezes');
  return v as unknown as Links;
}
