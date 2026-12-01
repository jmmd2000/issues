const CALLS_PER_WINDOW = 120;
const WINDOW_MS = 60 * 1000;

interface CallWindow {
  count: number;
  resetAt: number;
}

const callsByKey = new Map<string, CallWindow>();

function removeExpiredWindows(now: number) {
  for (const [keyID, window] of callsByKey) {
    if (window.resetAt <= now) callsByKey.delete(keyID);
  }
}

/** Forgets every call. Tests call it so one test's calls don't count against the next. */
export function resetToolRateLimit() {
  callsByKey.clear();
}

/**
 * Counts one tool call for a key. A key may make 120 calls a minute.
 * @param keyID The key making the call
 * @returns `null` when the call may run, or the seconds until the key may call again
 */
export function countToolCall(keyID: string): number | null {
  const now = Date.now();
  removeExpiredWindows(now);

  const window = callsByKey.get(keyID) ?? { count: 0, resetAt: now + WINDOW_MS };
  if (window.count >= CALLS_PER_WINDOW) return Math.ceil((window.resetAt - now) / 1000);

  callsByKey.set(keyID, { count: window.count + 1, resetAt: window.resetAt });
  return null;
}
