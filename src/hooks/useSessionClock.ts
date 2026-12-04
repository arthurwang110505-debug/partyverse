"use client";

import { useEffect, useState } from "react";
import type { RoomSessionPlan } from "@/types";
import { serverNow } from "@/engine/clock";
import { sessionClock, type SessionClock } from "@/lib/sessionClock";

/** Live time-box countdown for a session plan, re-rendering once a second while it runs. */
export function useSessionClock(plan: RoomSessionPlan | null | undefined): SessionClock | null {
  const [now, setNow] = useState(() => serverNow());
  const running = Boolean(plan?.budgetMinutes && plan.clockStartedAt && !plan.completedAt);
  useEffect(() => {
    if (!running) return;
    setNow(serverNow());
    const timer = setInterval(() => setNow(serverNow()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  return sessionClock(plan, now);
}
