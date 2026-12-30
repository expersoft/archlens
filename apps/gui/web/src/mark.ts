// How the screen shows what the draft does to something: the same in the tree, in the search and in Mudanças.
import type { Mark } from './api';

export const MARK_CLASS = { '+': 'add', '~': 'mod', '−': 'del' } as const satisfies Record<Mark, string>;
export const MARK_WORD = { '+': 'adicionado', '~': 'alterado', '−': 'removido' } as const satisfies Record<Mark, string>;
/** The name of something with what the draft does to it, for who cannot see the sign. */
export const markedName = (name: string, change: Mark | undefined, more?: string) => (change ? [name, MARK_WORD[change], more].filter(Boolean).join(', ') : undefined);
