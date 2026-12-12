"use client";

import { useState } from "react";
import { useRoom } from "@/providers/RoomContext";
import { useGameViewState } from "@/hooks/useGameViewState";
import { useToast } from "@/providers/ToastProvider";
import { serverNow } from "@/engine/clock";
import type { QuizGameState } from "@/engine/partyQuiz";
import { PlayShell } from "@/components/game/PlayShell";
import { RoundTimer } from "@/components/game/RoundTimer";
import { QUIZ_OPTION_COLORS } from "@/lib/quizDeck";
import { vibrate, sfx } from "@/lib/sound";
import { cn } from "@/lib/utils";
import { screenNoun } from "@/lib/hostMode";

export default function PlayPartyQuiz() {
  const { room, player, submitAction } = useRoom();
  const { toast } = useToast();
  const state = useGameViewState<QuizGameState>();
  const [pending, setPending] = useState<number | null>(null);
  // Local echo so a double-tap right after the write still feels locked.
  const [sent, setSent] = useState<{ round: number; choice: number } | null>(null);

  if (!state?.prompt || !player) return null;

  const mine = state.answers?.[player.id];
  const lockedChoice = mine?.choice ?? (sent?.round === state.currentRound ? sent.choice : null);
  const points = state.roundPoints?.[player.id] ?? 0;
  const isTrueFalse = state.options.length === 2;

  const choose = async (choice: number) => {
    if (state.phase !== "question" || lockedChoice !== null || pending !== null) return;
    // Stamp the tap on the shared clock before any await: speed is judged from here.
    const at = serverNow();
    setPending(choice);
    vibrate(20);
    try {
      await submitAction({ type: "answer", choice, at });
      setSent({ round: state.currentRound, choice });
      sfx.playPop();
    } catch {
      toast("送出失敗，請再試一次");
    } finally {
      setPending(null);
    }
  };

  const myAnswered = mine !== undefined;
  const myCorrect = state.review ? mine?.choice === state.review.correctIndex : false;
  const myRank =
    state.phase === "leaderboard" || state.phase === "result"
      ? 1 + Object.values(state.currentScores ?? {}).filter((score) => score > (state.currentScores?.[player.id] ?? 0)).length
      : null;

  return (
    <PlayShell round={`第 ${state.currentRound} / ${state.totalRounds} 題`}>
      <div className="text-center">
        <p className="mb-1 mt-2 text-xs font-bold uppercase tracking-wider text-fuchsia-300">
          ⚡ {state.category}
        </p>
        {state.phase !== "result" && (
          <h1 className="mb-4 text-xl font-black leading-snug text-white">{state.prompt}</h1>
        )}

        {state.phase === "question" && (
          <>
            <div className={cn("grid gap-3", isTrueFalse ? "grid-cols-2" : "grid-cols-1 sm:grid-cols-2")}>
              {state.options.map((option, index) => {
                const locked = lockedChoice !== null;
                const isMine = lockedChoice === index;
                return (
                  <button
                    key={`${index}-${option}`}
                    type="button"
                    disabled={locked || pending !== null}
                    aria-pressed={isMine}
                    onClick={() => void choose(index)}
                    className={cn(
                      "min-h-16 rounded-2xl px-4 py-4 text-left text-lg font-black text-white transition-all active:scale-95",
                      isMine
                        ? "ring-4 ring-white/70 brightness-125"
                        : locked
                          ? "opacity-40"
                          : "hover:brightness-110",
                    )}
                    style={{ background: QUIZ_OPTION_COLORS[index] ?? "#a855f7" }}
                  >
                    {!isTrueFalse && (
                      <span className="mr-2 inline-flex h-7 w-7 items-center justify-center rounded-md bg-black/25 text-sm">
                        {"ABCD"[index]}
                      </span>
                    )}
                    {option}
                  </button>
                );
              })}
            </div>
            <div className="mt-4">
              <RoundTimer
                timeLeft={state.timeLeft}
                total={Math.max(10, room?.settings?.timer ?? 20)}
                endLabel="揭曉"
                compact
                haptic
              />
            </div>
            {lockedChoice !== null && (
              <p className="mt-3 text-sm text-white/70">已送出！看{screenNoun(room)}等揭曉 👀</p>
            )}
          </>
        )}

        {(state.phase === "reveal" || state.phase === "leaderboard") && state.review && (
          <div className="py-4">
            <p className="mb-2 text-5xl" aria-hidden="true">
              {myAnswered ? (myCorrect ? "🎉" : "😵") : "⌛"}
            </p>
            <h2 className={cn("text-2xl font-black", myCorrect ? "text-emerald-300" : "text-red-300")}>
              {myAnswered
                ? myCorrect
                  ? `答對了！+${points}`
                  : "答錯了…"
                : "來不及作答"}
            </h2>
            <p className="mt-2 text-base text-white">
              答案：<span className="font-black text-yellow-300">{state.options[state.review.correctIndex]}</span>
              {myAnswered && !myCorrect && (
                <span className="ml-2 text-white/50">你選：{state.options[mine.choice]}</span>
              )}
            </p>
            {state.review.explain && <p className="mt-1 text-sm text-white/60">{state.review.explain}</p>}
            {state.phase === "reveal" && state.review.fastest && (
              <p className="mt-2 text-xs text-white/50">
                ⚡ 最快 {state.review.fastest && (state.review.fastest.ms / 1000).toFixed(1)} 秒
              </p>
            )}
          </div>
        )}

        {state.phase === "leaderboard" && (
          <div className="mx-auto mt-2 max-w-sm">
            <RoundTimer timeLeft={state.timeLeft} total={4} endLabel="下一題" compact />
            {myRank !== null && (
              <p className="mt-3 text-lg font-black text-yellow-200">
                目前第 {myRank} 名 · {state.currentScores?.[player.id] ?? 0} 分
                {(state.rankChanges?.[player.id] ?? 0) !== 0 && (
                  <span
                    className={cn(
                      "ml-2 text-sm",
                      (state.rankChanges[player.id] ?? 0) > 0 ? "text-emerald-300" : "text-red-300",
                    )}
                  >
                    {(state.rankChanges[player.id] ?? 0) > 0 ? "▲" : "▼"}
                    {Math.abs(state.rankChanges[player.id])}
                  </span>
                )}
              </p>
            )}
          </div>
        )}

        {state.phase === "result" && (
          <div className="py-10">
            <p className="mb-3 text-6xl" aria-hidden="true">
              {state.winnerIds.includes(player.id) ? "👑" : "⚡"}
            </p>
            <h2 className="text-2xl font-black text-white">
              {state.winnerIds.includes(player.id) ? "你是搶答王！" : "比賽結束！"}
            </h2>
            <p className="mt-2 text-sm text-white/60">
              總分 {state.currentScores?.[player.id] ?? 0}，排名與獎項看{screenNoun(room)}。
            </p>
          </div>
        )}
      </div>
    </PlayShell>
  );
}
