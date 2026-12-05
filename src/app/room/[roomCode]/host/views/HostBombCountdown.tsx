"use client";

import { useEffect, useRef } from "react";
import { useRoom } from "@/providers/RoomContext";
import { participantIds } from "@/engine/participants";
import { holdTimeLeft, type BombGameState } from "@/engine/bombCountdown";
import { HostShell } from "@/components/game/HostShell";
import { RoundTimer } from "@/components/game/RoundTimer";
import { PlayerChip } from "@/components/game/PlayerChip";
import { HostGameControls } from "@/components/game/HostGameControls";
import { sfx } from "@/lib/sound";

export default function HostBombCountdown() {
  const { room } = useRoom();
  const state = room?.gameState as BombGameState | undefined;

  // Pop when the bomb lands in a new hand; urgent ticks on the final 3 seconds.
  const prevHolderRef = useRef<string | null>(null);
  const phase = state?.phase;
  const holderId = state?.bombHolderId ?? null;
  const timeLeft = state?.bombTimeLeft;
  useEffect(() => {
    if (phase === "challenge" && holderId && holderId !== prevHolderRef.current) {
      sfx.playPop();
    }
    prevHolderRef.current = holderId;
  }, [phase, holderId]);
  useEffect(() => {
    if (phase === "challenge" && timeLeft !== undefined && timeLeft <= 3 && timeLeft > 0) {
      sfx.playTick(1200, 0.06);
    }
  }, [phase, timeLeft]);

  if (!room || !state) return null;
  const holder = room.players[state.bombHolderId];
  const ids = participantIds(room);
  const active = state.phase === "challenge";
  return (
    <HostShell>
      <div className="mx-auto max-w-5xl text-center">
        <p className="text-sm font-bold text-orange-300">
          炸彈倒數 · 第 {state.currentRound} / {state.totalRounds} 局
        </p>
        <div className="my-6 text-7xl" aria-hidden="true">
          {state.phase === "exploded" ? "💥" : state.phase === "round_reveal" ? "🏆" : "💣"}
        </div>
        <h1 className="mb-3 text-3xl font-black md:text-5xl">
          {state.phase === "briefing"
            ? "全員就位，炸彈即將點燃"
            : state.phase === "exploded"
              ? state.explodeReason === "hold"
                ? `${room.players[state.lastEliminatedId ?? ""]?.nickname ?? "玩家"} 拿太久，炸彈爆了！`
                : `${room.players[state.lastEliminatedId ?? ""]?.nickname ?? "玩家"} 本局出局！`
              : state.phase === "round_reveal"
                ? state.roundWinnerId
                  ? `${room.players[state.roundWinnerId]?.nickname ?? "玩家"} 存活！+50 分`
                  : "本局無人存活"
                : `炸彈在 ${holder?.nickname ?? "玩家"} 手上`}
        </h1>
        <p className="mb-5 text-sm text-white/70">
          {active
            ? `已傳 ${state.passes} 次 · ${holder?.nickname ?? "玩家"} 還有 ${holdTimeLeft(state)} 秒要傳出`
            : state.phase === "round_reveal"
              ? "積分累加，下一局全員回歸。"
              : "答對 +10 分，答錯扣 1 秒；拿著炸彈不能拖，限時內要傳出。最後倖存者 +50 分。"}
        </p>
        <div className="mx-auto mb-6 max-w-md">
          <RoundTimer
            timeLeft={state.bombTimeLeft}
            total={active ? state.fuseDuration : state.phase === "round_reveal" ? 5 : 3}
            endLabel={active ? "炸彈爆炸" : "下一階段"}
          />
        </div>
        {active && state.challenge && (
          <p className="mb-6 text-2xl font-bold text-white/90">{state.challenge.question}</p>
        )}
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {ids.map((id) => {
            const p = room.players[id];
            const out = state.eliminatedPlayers.includes(id);
            return (
              <PlayerChip
                key={id}
                avatar={p.avatar}
                nickname={p.nickname}
                score={state.currentScores[id] ?? 0}
                highlight={active && id === state.bombHolderId}
                out={out}
                status={
                  !p.isConnected ? "離線" : out ? "下局回歸" : state.roundWinnerId === id ? "本局倖存者" : undefined
                }
              />
            );
          })}
        </ul>
        <HostGameControls />
      </div>
    </HostShell>
  );
}
