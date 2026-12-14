"use client";

import { useEffect, useRef, useState } from "react";
import { useRoom } from "@/providers/RoomContext";
import { useSubmitAction } from "@/hooks/useSubmitAction";
import type { MolesGameState } from "@/engine/whackMoles";
import {
  COMBO_SIZE,
  HIT_GRACE_AFTER_MS,
  HIT_GRACE_BEFORE_MS,
  MISS_PENALTY,
  MISS_STUN_MS,
  isMoleUp,
} from "@/engine/whackMoles";
import { serverNow } from "@/engine/clock";
import { PlayShell } from "@/components/game/PlayShell";
import { RoundTimer } from "@/components/game/RoundTimer";
import { vibrate } from "@/lib/sound";
import { screenNoun } from "@/lib/hostMode";

export default function PlayWhackMoles() {
  const { room, player } = useRoom();
  const submit = useSubmitAction();
  const state = room?.gameState as MolesGameState | undefined;
  const hunting = state?.phase === "hunting";
  const [now, setNow] = useState(() => serverNow());
  const [flash, setFlash] = useState<{ cell: number; hit: boolean; at: number } | null>(null);
  // Local mirror of the engine stun so a dizzy phone does not flood the room with taps.
  const localStunUntil = useRef(0);
  // Spawns this phone already whacked: hide them at once instead of waiting
  // for the room round trip, so a quick second tap cannot land on them.
  const localHits = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!hunting) return;
    const t = setInterval(() => setNow(serverNow()), 80);
    return () => clearInterval(t);
  }, [hunting]);

  if (!state || !player) return null;
  const spawns = (state.spawns ?? []).filter(Boolean);
  const spawnKey = (index: number) => `${state.roundStartedAt}:${index}`;
  const upIndex = (cell: number) =>
    spawns.findIndex((s, index) => s.cell === cell && isMoleUp(s, now) && !localHits.current.has(spawnKey(index)));
  const myHits = state.hits[player.id] ?? 0;
  const myStreak = state.streaks[player.id] ?? 0;
  const stunUntil = Math.max(localStunUntil.current, state.stunnedUntil?.[player.id] ?? 0);
  const stunned = hunting && now < stunUntil;

  const whack = async (cell: number) => {
    if (!hunting) return;
    const t = serverNow();
    if (t < Math.max(localStunUntil.current, state.stunnedUntil?.[player.id] ?? 0)) return;
    const near = (s: (typeof spawns)[number]) =>
      s.cell === cell && t >= s.startAt - HIT_GRACE_BEFORE_MS && t < s.endAt + HIT_GRACE_AFTER_MS;
    const mine = spawns.some(
      (s, index) => near(s) && (s.hitBy === player.id || localHits.current.has(spawnKey(index))),
    );
    // Already whacked this one: a double tap is neither a hit nor a miss.
    if (mine) return;
    const spawn = spawns.findIndex((s) => near(s) && !s.hitBy);
    // A mole someone else just took is "too slow", not a miss (the engine agrees).
    const taken = spawns.some((s) => near(s) && s.hitBy && s.hitBy !== player.id);
    if (spawn >= 0) localHits.current.add(spawnKey(spawn));
    if (spawn < 0 && !taken) {
      localStunUntil.current = t + MISS_STUN_MS;
      setNow(t);
    }
    setFlash({ cell, hit: spawn >= 0, at: t });
    vibrate(spawn >= 0 ? 30 : taken ? 10 : [20, 40, 20]);
    // High-frequency taps: toast at most once every 4s if the connection dies.
    await submit(
      { type: "whack", cell, at: t, ...(spawn >= 0 ? { spawn } : {}) },
      { failMessage: "敲擊沒送出，檢查連線", throttleMs: 4000 },
    );
  };

  return (
    <PlayShell className="sm:max-w-xl" round={`第 ${state.currentRound} / ${state.totalRounds} 回合`}>
      <div className="flex flex-1 flex-col items-center px-4 py-5 text-center">
        {state.phase === "round_intro" && (
          <>
            <p className="mb-3 text-6xl animate-bounce" aria-hidden="true">🪵</p>
            <h1 className="text-2xl font-black text-white">第 {state.currentRound} 回合，準備…</h1>
            <p className="mt-2 text-sm text-white/60">木頭冒出來（手機和{screenNoun(room)}同步）就立刻點它！</p>
            <div className="mt-6">
              <RoundTimer timeLeft={state.timeLeft} total={3} endLabel="開始！" compact haptic />
            </div>
          </>
        )}

        {state.phase === "hunting" && (
          <>
            <div className="mb-3 flex w-full max-w-xs sm:max-w-md items-center justify-between text-sm font-bold">
              <span className="text-amber-300">本回合 {myHits} 下</span>
              <span className={myStreak >= COMBO_SIZE - 1 ? "animate-pulse text-emerald-300" : "text-white/50"}>
                連擊 {myStreak}
              </span>
            </div>
            <p
              className={`mb-2 h-5 text-xs font-bold ${stunned ? "text-red-300" : "text-white/40"}`}
              role={stunned ? "status" : undefined}
            >
              {stunned ? `😵 敲空了！-${MISS_PENALTY} 分，暈眩中…` : `敲空會 -${MISS_PENALTY} 分並暈眩一下，瞄準再敲！`}
            </p>
            <div
              className={`grid w-full max-w-xs sm:max-w-md grid-cols-3 gap-2.5 transition-opacity ${stunned ? "opacity-40 grayscale" : ""}`}
              aria-disabled={stunned || undefined}
            >
              {Array.from({ length: 9 }, (_, cell) => {
                const up = upIndex(cell) >= 0;
                const fb = flash && flash.cell === cell && now - flash.at < 350 ? flash : null;
                return (
                  <button
                    key={cell}
                    type="button"
                    aria-label={`敲第 ${Math.floor(cell / 3) + 1} 排第 ${cell % 3 + 1} 個洞${up ? "（木頭）" : ""}`}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      void whack(cell);
                    }}
                    onClick={(e) => {
                      // Pointer presses are handled immediately above; keyboard activation has detail 0.
                      if (e.detail === 0) void whack(cell);
                    }}
                    className={`flex aspect-square touch-manipulation select-none items-center justify-center rounded-2xl border-2 text-4xl transition-all active:scale-90 ${
                      fb ? (fb.hit ? "border-emerald-300 bg-emerald-500/40" : "border-red-400/60 bg-red-500/20") : up ? "border-amber-300 bg-amber-500/30 shadow-[0_0_20px_rgba(251,191,36,0.45)]" : "border-white/15 bg-white/5"
                    }`}
                  >
                    {fb?.hit ? "💥" : up ? "🪵" : <span className="opacity-30">🕳️</span>}
                  </button>
                );
              })}
            </div>
            <div className="mt-4">
              <RoundTimer timeLeft={state.timeLeft} total={state.roundDuration} endLabel="本回合結束" compact haptic />
            </div>
          </>
        )}

        {state.phase === "round_reveal" && (
          <>
            <p className="mb-3 text-6xl" aria-hidden="true">🔨</p>
            <h1 className="text-2xl font-black text-white">本回合你敲了 {myHits} 下</h1>
            <p className="mt-2 text-sm text-white/60">累計 {state.totalHits[player.id] ?? 0} 下，準備下一回合…</p>
          </>
        )}

        {state.phase === "result" && (
          <>
            <p className="mb-3 text-6xl" aria-hidden="true">{state.winnerId === player.id ? "👑" : "🔨"}</p>
            <h1 className="text-2xl font-black text-white">
              {state.winnerId === player.id ? "你就是敲木頭之王！" : "比賽結束！"}
            </h1>
            <p className="mt-2 text-sm text-white/60">你總共敲了 {state.totalHits[player.id] ?? 0} 下，詳細排名看{screenNoun(room)}。</p>
          </>
        )}
      </div>
    </PlayShell>
  );
}
