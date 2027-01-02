// When a base is checked: when somebody uses it, and by a clock only while it cannot be read. Knows nothing of bases or disks.

export interface FreshnessOptions {
  /** Looks whether the base changed, and reads it again if so. */
  check(): Promise<void>;
  /** How old the last check may be. */
  intervalMs(): number;
  /** Whether who uses the base waits for the check, up to `waitMs`. */
  waits(): boolean;
  /** Whether the last check could not read the base: it is then tried again alone, after `retryMs`, doubling up to `retryMaxMs`. */
  failing(): boolean;
  waitMs: number; retryMs: number; retryMaxMs: number;
}
export interface Freshness {
  /** Somebody uses the base: checks if it is time to, and waits for it until `waitMs` after it began; `whole`: checks anyway and waits until it ends. Never rejects. */
  use(opts?: { whole?: boolean }): Promise<void>;
  /** Checks now, sharing the one under way; resolves when it ends, and never rejects. */
  check(): Promise<void>;
  /** Waits for the check under way, if there is one; never rejects. */
  settled(): Promise<void>;
  /** Something other than a check found the base cannot be read: from here on it is tried again alone. */
  failed(): void;
  close(): void;
}

export function createFreshness({ check, intervalMs, waits, failing, waitMs, retryMs, retryMaxMs }: FreshnessOptions): Freshness {
  let under: Promise<void> | null = null;
  let beganAt = 0;
  let endedAt: number | undefined;
  let delay = retryMs;
  let retry: NodeJS.Timeout | undefined;
  let closed = false;

  function arm() {
    clearTimeout(retry);
    retry = undefined;
    if (closed) return;
    if (!failing()) { delay = retryMs; return; }
    retry = setTimeout(() => { retry = undefined; delay = Math.min(delay * 2, retryMaxMs); void now(); }, delay);
    retry.unref?.();
  }
  function now(): Promise<void> {
    if (under !== null) return under;
    beganAt = Date.now();
    return under = (closed ? Promise.resolve() : check()).catch(() => {}).finally(() => {
      under = null;
      endedAt = Date.now();
      arm();
    });
  }

  return {
    check: now,
    settled: () => under ?? Promise.resolve(),
    failed() { if (under === null && retry === undefined) arm(); }, // a check under way arms it when it ends
    async use({ whole } = {}) {
      if (closed) return;
      if (failing()) { delay = retryMs; if (!under) arm(); }
      if (whole) return now();
      if (!under && endedAt !== undefined && Math.abs(Date.now() - endedAt) < intervalMs()) return; // abs: the clock of the machine may go back
      const checking = now();
      if (!waits()) return;
      let over: NodeJS.Timeout | undefined;
      const left = Math.min(waitMs, Math.max(0, beganAt + waitMs - Date.now())); // from when it began: who uses the base twice in a row waits once
      await Promise.race([checking, new Promise<void>(go => { over = setTimeout(go, left); })]);
      clearTimeout(over);
    },
    close() { closed = true; clearTimeout(retry); },
  };
}
