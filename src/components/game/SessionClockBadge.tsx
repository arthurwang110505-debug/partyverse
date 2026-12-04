"use client";

import { Hourglass } from "lucide-react";
import type { RoomSessionPlan } from "@/types";
import { playModeById } from "@/constants/playModes";
import { useSessionClock } from "@/hooks/useSessionClock";
import { sessionClockLabel } from "@/lib/sessionClock";
import { cn } from "@/lib/utils";

/**
 * The random time-box countdown (「剩 4:05」 / 「超時 +0:42」).
 * Renders nothing for battle mode and rooms without a session.
 */
export function SessionClockBadge({
  plan,
  className,
  floating = false,
}: {
  plan: RoomSessionPlan | null | undefined;
  className?: string;
  /** Pin to the screen corner (used over the in-game stage). */
  floating?: boolean;
}) {
  const clock = useSessionClock(plan);
  if (!plan || !clock) return null;
  const preset = playModeById(plan.mode);
  const overtime = clock.overtimeMs > 0;
  const urgent = !clock.pending && !overtime && clock.remainingMs <= 30_000;
  const label = sessionClockLabel(clock);
  return (
    <div
      role="timer"
      aria-live="off"
      aria-label={`${preset?.label ?? "隨機時段"} ${label}`}
      data-session-clock={clock.pending ? "pending" : overtime ? "overtime" : "running"}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold tabular-nums",
        overtime
          ? "border-amber-400/40 bg-amber-500/15 text-amber-200"
          : urgent
            ? "border-rose-400/40 bg-rose-500/15 text-rose-200"
            : "border-white/15 bg-black/40 text-white/80",
        floating && "pointer-events-none fixed bottom-3 left-3 z-40 shadow-lg backdrop-blur",
        className,
      )}
    >
      <Hourglass className={cn("h-3.5 w-3.5", !clock.pending && !clock.finished && "animate-pulse")} aria-hidden="true" />
      <span className="font-semibold text-white/60">{preset?.label ?? "隨機時段"}</span>
      <span>{label}</span>
    </div>
  );
}
