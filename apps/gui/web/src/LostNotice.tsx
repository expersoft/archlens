import { lostText } from './lost';

/** The base on screen is out of reach, and what is seen is its last reading, which the server still has (`copy`) or not. It goes away by itself. */
export function LostNotice({ since, draft, copy }: { since: string; draft: boolean; copy: boolean }) {
  return <p className="lost-notice" role="status" data-testid="lost-notice">{lostText(since, draft, copy)}</p>;
}
