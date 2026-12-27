// The pages a connector already parsed, kept with the text each came from: reading the YAML of thousands of pages is
// nearly all the time a read takes, reading their text is not. The text decides, never the date of the file, so an old copy cannot
// pass for the current one. In memory only, for as long as the connector lives.
import { parsePage } from './markdown-page.ts';
import type { ParsedPage } from './markdown-page.ts';

export interface PageCache {
  /** How many pages were parsed so far, for the tests to count. */
  readonly parsed: number;
  /** The page, parsed again only when `text` is not the one of the last time. Shared by every reading: not to be changed. */
  page(rel: string, text: string): ParsedPage;
  /** Forgets the pages that are not in `rels`. */
  keep(rels: Set<string>): void;
}

export function pageCache(parse: (text: string, rel: string) => ParsedPage = parsePage): PageCache {
  const known = new Map<string, { text: string; page: ParsedPage }>();
  let parsed = 0;
  return {
    get parsed() { return parsed; },
    page(rel, text) {
      const had = known.get(rel);
      if (had?.text === text) return had.page;
      parsed++;
      const page = parse(text, rel); // a broken page throws and is not kept
      known.set(rel, { text, page });
      return page;
    },
    keep(rels) { for (const rel of known.keys()) if (!rels.has(rel)) known.delete(rel); },
  };
}
