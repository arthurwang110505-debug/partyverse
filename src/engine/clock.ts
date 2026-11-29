/**
 * Shared "server time" for sub-second games. Every device applies the RTDB
 * `.info/serverTimeOffset`, so a mole schedule written by the TV and a tap
 * validated on a phone are compared on the same clock even if the phone's
 * own clock is seconds off.
 */
let offsetMs = 0;

export function setServerOffset(ms: number): void {
  offsetMs = Number.isFinite(ms) ? ms : 0;
}

export function serverNow(): number {
  return Date.now() + offsetMs;
}

/**
 * How far back a phone may date its own tap. Covers a slow network hop plus
 * Firebase transaction retries (which re-run the engine much later than the
 * tap), while keeping any deliberate back-dating to a small window.
 */
export const MAX_TAP_LAG_MS = 2000;
/** Tolerated clock skew for a tap that claims to be slightly in the future. */
export const MAX_TAP_LEAD_MS = 250;

/** Read the optional `at` (server-clock ms) a phone stamped on its action. */
export function claimedTapTime(action: unknown): number | undefined {
  const at = (action as { at?: unknown } | null | undefined)?.at;
  return typeof at === "number" && Number.isFinite(at) ? at : undefined;
}

/**
 * When did the player actually tap? Speed and ordering must be judged by the
 * tap, not by when the write happened to land in the room — otherwise a
 * weaker connection (or a contended transaction that retried) costs points.
 *
 * Uses the phone's server-clock stamp when it is plausible, otherwise the
 * time the action is applied. The result never precedes `notBefore` (the
 * moment the question/command/window opened) and never exceeds `now`.
 */
export function tapTime(action: unknown, now: number = serverNow(), notBefore = -Infinity): number {
  const at = claimedTapTime(action);
  const trusted = at !== undefined && at >= now - MAX_TAP_LAG_MS && at <= now + MAX_TAP_LEAD_MS ? Math.min(at, now) : now;
  return Math.max(notBefore, trusted);
}
