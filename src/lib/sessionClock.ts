import type { RoomSessionPlan } from "@/types";

export interface SessionClock {
  /** The time box in ms (e.g. 5 minutes for 「5分鐘正常」). */
  budgetMs: number;
  /** Not counting yet: the first game has not started. */
  pending: boolean;
  /** ms left in the time box; 0 once it is used up. */
  remainingMs: number;
  /** ms past the time box (0 while time is left). The playlist still plays on. */
  overtimeMs: number;
  /** The session is over; the clock is frozen at its final value. */
  finished: boolean;
}

/**
 * Wall-clock countdown for a time-box session (3 / 5 / 10 minutes).
 *
 * Counts from the first game's start (`clockStartedAt`), so waiting in the lobby
 * for players is free. Running out of time does not end anything: the clock
 * turns into an overtime counter and the playlist carries on.
 * Returns null for fixed-count modes (battle) and rooms without a session.
 */
export function sessionClock(plan: RoomSessionPlan | null | undefined, now: number): SessionClock | null {
  if (!plan || !plan.budgetMinutes || plan.budgetMinutes <= 0) return null;
  const budgetMs = plan.budgetMinutes * 60_000;
  if (!plan.clockStartedAt) {
    return { budgetMs, pending: true, remainingMs: budgetMs, overtimeMs: 0, finished: Boolean(plan.completedAt) };
  }
  const end = plan.completedAt ?? now;
  const elapsed = Math.max(0, end - plan.clockStartedAt);
  return {
    budgetMs,
    pending: false,
    remainingMs: Math.max(0, budgetMs - elapsed),
    overtimeMs: Math.max(0, elapsed - budgetMs),
    finished: Boolean(plan.completedAt),
  };
}

/** "4:05" — whole seconds, rounding the remaining time up so 0:00 means done. */
export function formatClock(ms: number, roundUp = false): string {
  const total = Math.max(0, roundUp ? Math.ceil(ms / 1000) : Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** Short label for the clock: 「剩 4:05」, 「超時 +1:23」, 「第一款開始後計時」. */
export function sessionClockLabel(clock: SessionClock): string {
  if (clock.pending) return `${formatClock(clock.budgetMs)} · 第一款開始後計時`;
  if (clock.overtimeMs > 0) return `超時 +${formatClock(clock.overtimeMs)}`;
  return `剩 ${formatClock(clock.remainingMs, true)}`;
}
