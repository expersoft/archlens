import { lostText } from './lost';

/** The base on screen is out of reach, and what is seen is its last reading. It goes away by itself. */
export function LostNotice({ since, draft }: { since: string; draft: boolean }) {
  return <p className="lost-notice" role="status" data-testid="lost-notice">{lostText(since, draft)}</p>;
}
