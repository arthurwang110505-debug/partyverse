"use client";

import { useEffect } from "react";
import { useRoom } from "@/providers/RoomContext";
import { engineRoom } from "@/engine/participants";
import type { QuizGameState } from "@/engine/partyQuiz";
import { HostGameControls } from "@/components/game/HostGameControls";
import { HostShell } from "@/components/game/HostShell";
import { PlayerChip } from "@/components/game/PlayerChip";
import { RoundTimer } from "@/components/game/RoundTimer";
import { Confetti } from "@/components/game/Confetti";
import { QUIZ_OPTION_COLORS } from "@/lib/quizDeck";
import { sfx } from "@/lib/sound";
import { cn } from "@/lib/utils";

function medal(rank: number): string {
  return rank === 1 ? "🥇" : rank === 2 ? "🥈" : rank === 3 ? "🥉" : `${rank}.`;
}

export default function HostPartyQuiz() {
  const { room } = useRoom();
  const state = room?.gameState as QuizGameState | undefined;
  const players = room ? engineRoom(room).players : {};

  useEffect(() => {
    if (state?.phase === "result" && state.winnerId) sfx.playFanfare();
  }, [state?.phase, state?.winnerId]);

  if (!state?.prompt) return null;
  const ids = Object.keys(players);
  const answered = ids.filter((id) => state.submitted?.[id]).length;
  const total = Math.max(10, room?.settings?.timer ?? 20);
  const stats = state.stats ?? {};
  const bestStreak = Math.max(0, ...Object.values(stats).map((s) => s.bestStreak));
  const streakHolders = Object.entries(stats)
    .filter(([, s]) => s.bestStreak === bestStreak && bestStreak > 0)
    .map(([id]) => players[id]?.nickname ?? "？");
  const ranked = [...ids].sort(
    (a, b) => (state.currentScores?.[b] ?? 0) - (state.currentScores?.[a] ?? 0) || a.localeCompare(b),
  );

  return (
    <HostShell>
      {state.phase === "result" && state.winnerId && <Confetti />}
      <div className="mx-auto max-w-4xl text-center">
        <p className="mb-2 text-sm font-semibold tracking-wider text-fuchsia-300">
          ⚡ 派對搶答王 · {state.category} · 第 {state.currentRound} / {state.totalRounds} 題
        </p>

        {state.phase !== "result" ? (
          <h1 className="mb-6 px-4 text-2xl font-black leading-tight text-white md:text-4xl">{state.prompt}</h1>
        ) : (
          <>
            <h1 className="mb-3 text-3xl font-black text-yellow-300 md:text-5xl">
              👑 {state.winnerIds.length > 1 ? "多人並列搶答王！" : `${players[state.winnerId!]?.nickname ?? "大家"} 是搶答王！`}
            </h1>
            <p className="mb-6 text-sm text-white/50">總分與獎項看結算畫面</p>
          </>
        )}

        {state.phase !== "result" && (
          <div
            className={cn(
              "mx-auto mb-6 grid max-w-3xl gap-3",
              state.options.length === 4 ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1 sm:grid-cols-2",
            )}
          >
            {state.options.map((option, index) => {
              const revealed = state.phase === "reveal" || state.phase === "leaderboard";
              const correct = revealed && state.review?.correctIndex === index;
              const pickers = revealed ? ids.filter((id) => state.answers?.[id]?.choice === index) : [];
              return (
                <div
                  key={`${index}-${option}`}
                  className={cn(
                    "relative rounded-2xl border-2 p-4 text-left transition-all md:p-5",
                    correct
                      ? "scale-105 border-emerald-300 bg-emerald-500/25"
                      : revealed
                        ? "border-white/5 bg-white/5 opacity-60"
                        : "border-white/15 bg-white/5",
                  )}
                >
                  <span
                    className="mr-2 inline-flex h-8 w-8 items-center justify-center rounded-lg text-sm font-black text-white"
                    style={{ background: QUIZ_OPTION_COLORS[index] ?? "#a855f7" }}
                    aria-hidden="true"
                  >
                    {"ABCD"[index]}
                  </span>
                  <span className={cn("text-lg font-black md:text-2xl", revealed && !correct && "text-white/50")}>
                    {option}
                  </span>
                  {correct && <span className="float-right text-xl">✅</span>}
                  {revealed && (
                    <p className="mt-2 flex flex-wrap items-center gap-1.5 text-sm font-bold text-white/70">
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-xs",
                          correct ? "bg-emerald-400/20 text-emerald-200" : "bg-white/10 text-white/50",
                        )}
                      >
                        {pickers.length} 人
                      </span>
                      {pickers.map((id) => (
                        <span key={id} aria-hidden="true">
                          {players[id]?.avatar}
                        </span>
                      ))}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {state.phase === "question" && (
          <div className="mx-auto mb-5 max-w-md">
            <RoundTimer timeLeft={state.timeLeft} total={total} endLabel="揭曉答案" />
            <p className="mt-3 text-white/60">
              已作答 {answered} / {ids.length}
            </p>
          </div>
        )}

        {state.phase === "reveal" && state.review && (
          <div className="mx-auto mb-5 max-w-2xl space-y-2">
            <p className="text-lg font-bold text-emerald-200">💡 {state.review.explain || "答對了！"}</p>
            <p className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-sm text-white/70">
              {state.review.fastest && (
                <span>
                  ⚡ 最快答對：{players[state.review.fastest.id]?.nickname ?? "？"}（
                  {(state.review.fastest.ms / 1000).toFixed(1)} 秒）
                </span>
              )}
              {bestStreak > 0 && (
                <span>
                  🔥 最長連勝：{streakHolders.join("、")}（連對 {bestStreak} 題）
                </span>
              )}
            </p>
          </div>
        )}

        {state.phase === "leaderboard" && (
          <div className="mx-auto mb-5 max-w-xl">
            <p className="mb-2 text-sm font-bold uppercase tracking-wider text-yellow-300">📋 即時排行榜</p>
            <RoundTimer timeLeft={state.timeLeft} total={4} endLabel="下一題" compact />
            <ol className="mt-3 space-y-1.5 text-left">
              {ranked.slice(0, 8).map((id, index) => {
                const move = state.rankChanges?.[id] ?? 0;
                return (
                  <li
                    key={id}
                    className={cn(
                      "flex items-center gap-3 rounded-xl border px-3 py-2",
                      index < 3 ? "border-yellow-400/30 bg-yellow-400/10" : "border-white/10 bg-white/5",
                    )}
                  >
                    <span className="w-8 text-lg font-black">{medal(index + 1)}</span>
                    <span aria-hidden="true" className="text-xl">
                      {players[id]?.avatar}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold">{players[id]?.nickname}</span>
                    <span
                      className={cn(
                        "text-xs font-bold",
                        move > 0 ? "text-emerald-300" : move < 0 ? "text-red-300" : "text-white/35",
                      )}
                    >
                      {move > 0 ? `▲${move}` : move < 0 ? `▼${-move}` : "─"}
                    </span>
                    <span className="tabular-nums text-sm font-black text-yellow-200">
                      {state.currentScores?.[id] ?? 0}
                    </span>
                  </li>
                );
              })}
            </ol>
          </div>
        )}

        {state.phase === "result" && (
          <div className="mx-auto mb-6 max-w-xl">
            <ol className="space-y-1.5 text-left">
              {ranked.slice(0, 3).map((id, index) => (
                <li key={id} className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3">
                  <span className="text-2xl">{medal(index + 1)}</span>
                  <span aria-hidden="true" className="text-xl">
                    {players[id]?.avatar}
                  </span>
                  <span className="flex-1 truncate font-semibold">{players[id]?.nickname}</span>
                  <span className="tabular-nums font-black text-yellow-200">{state.currentScores?.[id] ?? 0} 分</span>
                </li>
              ))}
            </ol>
          </div>
        )}

        {state.phase !== "leaderboard" && (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {ids.map((id) => (
              <PlayerChip
                key={id}
                avatar={players[id].avatar}
                nickname={players[id].nickname}
                score={state.currentScores?.[id] ?? 0}
                highlight={state.phase === "reveal" && (state.roundPoints?.[id] ?? 0) > 0}
                status={
                  state.phase === "question"
                    ? state.submitted?.[id]
                      ? "已作答 ✅"
                      : "思考中…"
                    : state.phase === "reveal"
                      ? (state.roundPoints?.[id] ?? 0) > 0
                        ? `+${state.roundPoints[id]}`
                        : "沒答對"
                      : state.phase === "result"
                        ? state.winnerIds.includes(id)
                          ? "👑 搶答王"
                          : undefined
                        : undefined
                }
              />
            ))}
          </ul>
        )}
        <HostGameControls />
      </div>
    </HostShell>
  );
}
