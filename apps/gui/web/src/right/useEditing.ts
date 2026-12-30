import { useMemo, useRef } from 'react';
import type { DraftSession } from '../draft/session';
import { TRIMMED } from '../plan/draftStore';
import type { useOpenEdit } from './useOpenEdit';

/** The draft as the screen edits it. An edit whose base was left meanwhile goes on: the base now on screen says what became of it. */
export function useEditing(session: DraftSession | null, open: ReturnType<typeof useOpenEdit>, onScreen: (base: string) => boolean, nameOf: (base: string) => string, say: (text: string) => void) {
  const now = useRef({ onScreen, nameOf, say });
  now.current = { onScreen, nameOf, say };
  const { over } = open;
  return useMemo((): DraftSession | null => session && {
    ...session, ...over(session),
    edit: async (op) => {
      const r = await session.edit(op);
      const { onScreen: here, nameOf: name, say: tell } = now.current;
      if (!here(session.base)) tell(r.ok ? `A edição foi guardada no rascunho de ${name(session.base)}${r.trimmed ? `; ${TRIMMED}` : ''}` : `A edição em ${name(session.base)} não foi guardada: ${r.error}`);
      return r;
    },
  }, [session, over]);
}
