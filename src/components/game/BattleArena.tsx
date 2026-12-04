"use client";

import { useEffect, useRef, useState } from "react";
import type { Player } from "@/types";
import { serverNow } from "@/engine/clock";
import { PICKUP_RADIUS, projectPosition, type BattleGameState } from "@/engine/realBattle";
import { cn } from "@/lib/utils";

/**
 * The 大亂鬥 arena, animated every frame from the last exact positions plus
 * each character's heading — so movement is smooth between room updates
 * instead of jumping once per write. Items a character is already touching
 * are hidden right away (the room confirms the pickup a moment later).
 */
export function BattleArena({
  state,
  players,
  meId,
  compact = false,
  className,
  children,
}: {
  state: BattleGameState;
  players: Record<string, Player>;
  /** Highlight this player's character (the phone mini-map). */
  meId?: string;
  compact?: boolean;
  className?: string;
  children?: React.ReactNode;
}) {
  const [now, setNow] = useState(() => serverNow());
  const moving = state.phase === "battle";
  const frame = useRef<number | null>(null);
  useEffect(() => {
    if (!moving) return;
    const loop = () => {
      setNow(serverNow());
      frame.current = requestAnimationFrame(loop);
    };
    frame.current = requestAnimationFrame(loop);
    return () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    };
  }, [moving]);

  const drawn = Object.entries(state.positions ?? {}).map(([id, pos]) => {
    const online = players[id]?.isConnected !== false;
    return { id, ...projectPosition(pos, state.settledAt ?? now, now, moving && online) };
  });
  const items = (state.items ?? []).filter(
    (item) => !moving || !drawn.some((p) => Math.hypot(p.x - item.x, p.y - item.y) < PICKUP_RADIUS),
  );

  return (
    <div
      className={cn(
        "relative aspect-square w-full overflow-hidden border-orange-500/40 bg-slate-950",
        compact ? "rounded-2xl border" : "rounded-3xl border-2 shadow-2xl",
        className,
      )}
      role="img"
      aria-label="大亂鬥競技場"
    >
      <div
        className="pointer-events-none absolute inset-0 opacity-20"
        style={{
          backgroundImage:
            "linear-gradient(rgba(255,255,255,.08) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.08) 1px, transparent 1px)",
          backgroundSize: "10% 10%",
        }}
        aria-hidden="true"
      />
      {items.map((item) => (
        <div
          key={item.id}
          className={cn(
            "absolute -translate-x-1/2 -translate-y-1/2",
            item.type === "mega"
              ? compact
                ? "text-lg"
                : "animate-bounce text-4xl drop-shadow-[0_0_12px_rgba(250,204,21,0.9)]"
              : compact
                ? "text-xs"
                : "animate-pulse text-2xl",
          )}
          style={{ left: `${item.x}%`, top: `${item.y}%` }}
          aria-hidden="true"
        >
          {item.type === "mega" ? "🌟" : item.type === "star" ? "⭐" : "🪙"}
        </div>
      ))}
      {drawn.map(({ id, x, y }) => {
        const p = players[id];
        const me = id === meId;
        return (
          <div
            key={id}
            className={cn(
              "absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center",
              me ? "z-20" : "z-10",
              p?.isConnected === false && "opacity-40",
            )}
            style={{ left: `${x}%`, top: `${y}%` }}
          >
            {compact ? (
              <span
                className={cn(
                  "block rounded-full",
                  me ? "h-4 w-4 bg-cyan-300 ring-4 ring-cyan-300/40" : "h-2.5 w-2.5 bg-white/60",
                )}
                aria-hidden="true"
              />
            ) : (
              <>
                <div className="text-3xl drop-shadow-[0_0_10px_rgba(255,255,255,0.9)]" aria-hidden="true">
                  {p?.avatar ?? "👾"}
                </div>
                <span className="mt-0.5 whitespace-nowrap rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-black text-white shadow">
                  {p?.nickname} ({state.currentScores?.[id] ?? 0})
                </span>
              </>
            )}
          </div>
        );
      })}
      {children}
    </div>
  );
}
