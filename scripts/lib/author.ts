// Who wrote a round. The base keeps only the name: it can be handed on, and an email would go with it.

/** `email` goes nowhere but the author of a commit (gbrain in git mode). */
export interface Author { name: string; email?: string }

const NAME_MAX = 120;
/** Controls, line separators and the marks that change the direction of text: they would break a line or disguise a name. */
const UNSEEN = /[\p{Cc}\p{Bidi_Control}\u2028\u2029]/gu;

/** A name fit for a round: one line, up to 120 characters; null when there is none in `text`, or nothing in it that can be seen. */
export function authorName(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  const line = text.replace(UNSEEN, ' ').replace(/\s+/g, ' ').trim();
  return /[\p{L}\p{N}\p{P}\p{S}]/u.test(line) ? Array.from(line).slice(0, NAME_MAX).join('').trim() : null;
}
