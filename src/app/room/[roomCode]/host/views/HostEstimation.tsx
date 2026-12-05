"use client";

import { useEffect, useState } from "react";
import { useRoom } from "@/providers/RoomContext";
import { useGameViewState } from "@/hooks/useGameViewState";
import { engineRoom } from "@/engine/participants";
import { errorLabel, formatEstimate, type EstimateQuestion, type EstimationGameState } from "@/engine/estimation";
import { HostGameControls } from "@/components/game/HostGameControls";
import { HostShell } from "@/components/game/HostShell";
import { PlayerChip } from "@/components/game/PlayerChip";
import { RoundTimer } from "@/components/game/RoundTimer";
import { Confetti } from "@/components/game/Confetti";
import { sfx } from "@/lib/sound";
import { cn } from "@/lib/utils";

interface LinePlayer {
  id: string;
  avatar: string;
  nickname: string;
  guess: number;
}

/**
 * Map values onto 0–100% of the line. Ratio questions use a log scale (so ×2
 * too high sits as far from the answer as ×2 too low); year/percentage
 * questions a linear one. Wild guesses are pinned to the edges.
 */
function lineScale(question: Pick<EstimateQuestion, "answer" | "span">, guesses: number[]) {
  const answer = question.answer;
  if (question.span) {
    const limit = question.span * 5;
    const vals = [answer, ...guesses.map((g) => Math.min(answer + limit, Math.max(answer - limit, g)))];
    let lo = Math.min(...vals);
    let hi = Math.max(...vals);
    const pad = Math.max((hi - lo) * 0.08, question.span * 0.2);
    lo -= pad;
    hi += pad;
    return {
      pos: (v: number) => Math.min(100, Math.max(0, ((v - lo) / (hi - lo)) * 100)),
      clipped: (v: number) => Math.abs(v - answer) > limit,
      lo,
      hi,
    };
  }
  const minAllowed = answer / 1000;
  const maxAllowed = answer * 1000;
  const logs = [answer, ...guesses]
    .map((v) => Math.min(maxAllowed, Math.max(minAllowed, v > 0 ? v : minAllowed)))
    .map((v) => Math.log10(v));
  let lo = Math.min(...logs);
  let hi = Math.max(...logs);
  const pad = Math.max((hi - lo) * 0.08, 0.15);
  lo -= pad;
  hi += pad;
  return {
    pos: (v: number) => {
      const clamped = Math.min(maxAllowed, Math.max(minAllowed, v > 0 ? v : minAllowed));
      return Math.min(100, Math.max(0, ((Math.log10(clamped) - lo) / (hi - lo)) * 100));
    },
    clipped: (v: number) => v <= minAllowed || v >= maxAllowed,
    lo: 10 ** lo,
    hi: 10 ** hi,
  };
}

/** Assign avatars to stacked lanes so close guesses don't hide each other. */
function lanes(items: { id: string; pos: number }[]): Record<string, number> {
  const out: Record<string, number> = {};
  const lastInLane: number[] = [];
  for (const item of [...items].sort((a, b) => a.pos - b.pos)) {
    let lane = lastInLane.findIndex((p) => item.pos - p >= 7);
    if (lane === -1) lane = lastInLane.length < 4 ? lastInLane.length : lastInLane.indexOf(Math.min(...lastInLane));
    lastInLane[lane] = item.pos;
    out[item.id] = lane;
  }
  return out;
}

function NumberLine({
  question,
  players,
  closestIds,
}: {
  question: EstimateQuestion;
  players: LinePlayer[];
  closestIds: string[];
}) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setShown(true), 900);
    return () => window.clearTimeout(t);
  }, [question.id]);
  const scale = lineScale(
    question,
    players.map((p) => p.guess),
  );
  const items = players.map((p) => ({ id: p.id, pos: scale.pos(p.guess) }));
  const lane = lanes(items);
  const answerPos = scale.pos(question.answer);
  return (
    <div className="relative mx-auto mb-6 mt-2 h-80 w-full max-w-4xl px-6" data-testid="estimation-line">
      {/* Player guesses above the line */}
      {players.map((p) => {
        const pos = scale.pos(p.guess);
        return (
          <div
            key={p.id}
            className="absolute flex -translate-x-1/2 flex-col items-center transition-all duration-700"
            style={{ left: `calc(1.5rem + (100% - 3rem) * ${pos / 100})`, bottom: "120px" }}
          >
            <div
              className={cn(
                "flex flex-col items-center rounded-xl border px-2 py-1 text-center",
                closestIds.includes(p.id) && shown
                  ? "border-amber-300 bg-amber-400/25"
                  : "border-white/15 bg-slate-900/80",
              )}
              style={{ transform: `translateY(${-lane[p.id] * 46}px)` }}
            >
              <span className="text-2xl leading-none" aria-hidden="true">
                {p.avatar}
              </span>
              <span className="max-w-24 truncate text-xs font-bold text-white">
                {scale.clipped(p.guess) ? (p.guess > question.answer ? "▶ " : "◀ ") : ""}
                {formatEstimate(p.guess)}
              </span>
            </div>
          </div>
        );
      })}
      {/* Axis */}
      <div className="absolute inset-x-6 bottom-[104px] h-1.5 rounded-full bg-white/25" />
      <span className="absolute bottom-[82px] left-6 text-xs text-white/40">{formatEstimate(scale.lo)}</span>
      <span className="absolute bottom-[82px] right-6 text-xs text-white/40">{formatEstimate(scale.hi)}</span>
      {/* The answer drops in after a beat */}
      <div
        className={cn(
          "absolute bottom-[30px] flex -translate-x-1/2 flex-col items-center transition-all duration-700",
          shown ? "opacity-100" : "-translate-y-6 opacity-0",
        )}
        style={{ left: `calc(1.5rem + (100% - 3rem) * ${answerPos / 100})` }}
      >
        {/* A pin through the axis, label underneath so it never covers a guess */}
        <div className="h-[72px] w-1 rounded bg-amber-300" />
        <div className="whitespace-nowrap rounded-xl bg-amber-400 px-3 py-1 text-lg font-black text-slate-900 shadow-lg">
          🎯 {formatEstimate(question.answer)} {question.unit}
        </div>
      </div>
    </div>
  );
}

export default function HostEstimation() {
  const { room } = useRoom();
  const state = useGameViewState<EstimationGameState>();
  const players = room ? engineRoom(room).players : {};

  useEffect(() => {
    if (state?.phase === "result" && state.winnerId) sfx.playFanfare();
    if (state?.phase === "reveal") sfx.playPop();
  }, [state?.phase, state?.winnerId, state?.currentRound]);

  if (!state?.question) return null;
  const q = state.question;
  const ids = Object.keys(players);
  const guessed = ids.filter((id) => state.guessed?.[id]).length;
  const total = Math.max(10, room?.settings?.timer ?? 25);
  const guesses = state.guesses ?? {};
  const linePlayers: LinePlayer[] = ids
    .filter((id) => typeof guesses[id] === "number")
    .map((id) => ({ id, avatar: players[id].avatar, nickname: players[id].nickname, guess: guesses[id] }));
  const ranked = [...ids].sort(
    (a, b) =>
      (state.roundPoints[b] ?? -1) - (state.roundPoints[a] ?? -1) ||
      players[a].nickname.localeCompare(players[b].nickname),
  );

  return (
    <HostShell>
      {state.phase === "result" && state.winnerId && <Confetti />}
      <div className="mx-auto max-w-5xl text-center">
        <p className="mb-2 text-sm font-semibold tracking-wider text-amber-300">
          估算王 🎯 · 第 {state.currentRound} / {state.totalRounds} 題 · {q.category}
        </p>

        {state.phase === "result" ? (
          <h1 className="mb-8 text-4xl font-black text-amber-300 md:text-6xl">
            👑{" "}
            {state.winnerIds.length > 1
              ? state.winnerIds.map((id) => players[id]?.nickname).join("、")
              : state.winnerId
                ? players[state.winnerId]?.nickname
                : "大家"}{" "}
            是估算王！
          </h1>
        ) : (
          <>
            <h1 className="mb-3 px-4 text-3xl font-black leading-tight text-white md:text-5xl">{q.question}</h1>
            <p className="mb-6 text-lg text-white/60">
              單位：<span className="font-bold text-amber-200">{q.unit}</span>
            </p>
          </>
        )}

        {state.phase === "question" && (
          <div className="mx-auto mb-8 max-w-md">
            <RoundTimer timeLeft={state.timeLeft} total={total} endLabel="揭曉答案" />
            <p className="mt-3 text-white/60">
              已送出 {guessed} / {ids.length} · 猜的數字揭曉前保密
            </p>
          </div>
        )}

        {state.phase === "reveal" && (
          <>
            <NumberLine question={q} players={linePlayers} closestIds={state.closestIds} />
            <p className="mb-6 text-xl font-bold text-amber-100">💡 {q.explain}</p>
            <ol className="mx-auto mb-8 grid max-w-4xl gap-2 text-left sm:grid-cols-2">
              {ranked.map((id) => {
                const guess = guesses[id];
                const pts = state.roundPoints[id];
                const closest = state.closestIds.includes(id);
                return (
                  <li
                    key={id}
                    className={cn(
                      "flex items-center gap-3 rounded-xl border px-3 py-2",
                      closest ? "border-amber-300/70 bg-amber-400/15" : "border-white/10 bg-white/5",
                    )}
                  >
                    <span className="text-2xl" aria-hidden="true">
                      {players[id].avatar}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-bold text-white">
                        {players[id].nickname} {closest && <span className="text-amber-300">🎯 最接近</span>}
                      </span>
                      <span className="block truncate text-sm text-white/60">
                        {typeof guess === "number"
                          ? `${formatEstimate(guess)} ${q.unit} · ${errorLabel(q, guess)}`
                          : "沒有作答"}
                      </span>
                    </span>
                    <span className={cn("text-xl font-black tabular-nums", pts ? "text-emerald-300" : "text-white/40")}>
                      +{pts ?? 0}
                    </span>
                  </li>
                );
              })}
            </ol>
          </>
        )}

        {state.phase !== "reveal" && (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {ids.map((id) => (
              <PlayerChip
                key={id}
                avatar={players[id].avatar}
                nickname={players[id].nickname}
                score={state.currentScores[id] ?? 0}
                highlight={state.phase === "result" ? state.winnerIds.includes(id) : Boolean(state.guessed?.[id])}
                status={state.phase === "question" ? (state.guessed?.[id] ? "已送出 ✅" : "思考中…") : undefined}
              />
            ))}
          </ul>
        )}
        <HostGameControls />
      </div>
    </HostShell>
  );
}
