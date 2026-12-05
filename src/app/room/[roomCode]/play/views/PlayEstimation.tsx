"use client";

import { useEffect, useState } from "react";
import { Delete } from "lucide-react";
import { useRoom } from "@/providers/RoomContext";
import { useGameViewState } from "@/hooks/useGameViewState";
import { useToast } from "@/providers/ToastProvider";
import { errorLabel, formatEstimate, MAX_GUESS, type EstimationGameState } from "@/engine/estimation";
import { PlayShell } from "@/components/game/PlayShell";
import { RoundTimer } from "@/components/game/RoundTimer";
import { vibrate, sfx } from "@/lib/sound";
import { cn } from "@/lib/utils";
import { screenNoun } from "@/lib/hostMode";

const MULTIPLIERS = [
  { id: "1", label: "個", value: 1 },
  { id: "1e4", label: "萬", value: 1e4 },
  { id: "1e8", label: "億", value: 1e8 },
] as const;
const MAX_DIGITS = 12;

export default function PlayEstimation() {
  const { room, player, submitAction } = useRoom();
  const state = useGameViewState<EstimationGameState>();
  const { toast } = useToast();
  const [entry, setEntry] = useState("");
  const [multiplier, setMultiplier] = useState(1);
  const [pending, setPending] = useState(false);

  // Fresh keypad every question.
  const questionId = state?.question?.id;
  const round = state?.currentRound;
  useEffect(() => {
    setEntry("");
    setMultiplier(1);
  }, [questionId, round]);

  if (!state?.question || !player) return null;
  const q = state.question;
  const mine = state.guesses?.[player.id];
  const locked = typeof mine === "number" || Boolean(state.guessed?.[player.id]);
  const isSpan = Boolean(q.span);
  const value = entry && entry !== "." ? Number(entry) * multiplier : NaN;
  const valid = Number.isFinite(value) && value >= 0 && value <= MAX_GUESS;

  const press = (key: string) => {
    if (locked || pending) return;
    vibrate(8);
    setEntry((cur) => {
      if (key === "⌫") return cur.slice(0, -1);
      if (key === ".") return cur.includes(".") || cur.length >= MAX_DIGITS ? cur : (cur || "0") + ".";
      if (cur.replace(".", "").length >= MAX_DIGITS) return cur;
      if (cur === "0") return key;
      return cur + key;
    });
  };

  const submit = async () => {
    if (!valid || locked || pending) return;
    setPending(true);
    vibrate(20);
    try {
      await submitAction({ type: "guess", value });
      sfx.playPop();
    } catch {
      toast("送出失敗，請再試一次");
    } finally {
      setPending(false);
    }
  };

  const points = state.roundPoints?.[player.id];
  const closest = state.closestIds?.includes(player.id);

  return (
    <PlayShell round={`第 ${state.currentRound} / ${state.totalRounds} 題`}>
      <div className="text-center">
        <p className="mb-1 mt-2 text-xs font-bold uppercase tracking-wider text-amber-300">🎯 估算王 · {q.category}</p>
        {state.phase !== "result" && <h1 className="mb-1 text-xl font-black leading-snug text-white">{q.question}</h1>}
        {state.phase !== "result" && <p className="mb-3 text-sm text-white/60">單位：{q.unit}</p>}

        {state.phase === "question" && !locked && (
          <>
            <div
              className="mb-3 min-h-20 rounded-2xl border-2 border-amber-300/40 bg-black/30 px-4 py-3"
              data-testid="estimation-display"
            >
              <p className="break-all text-3xl font-black tabular-nums text-white">
                {entry || <span className="text-white/25">輸入數字</span>}
                {entry && multiplier > 1 && (
                  <span className="text-amber-300"> {MULTIPLIERS.find((m) => m.value === multiplier)?.label}</span>
                )}
              </p>
              {valid && (
                <p className="mt-1 text-sm text-amber-200">
                  ＝ {formatEstimate(value)} {q.unit}
                </p>
              )}
            </div>
            {!isSpan && (
              <div className="mb-3 grid grid-cols-3 gap-2" role="radiogroup" aria-label="數量級">
                {MULTIPLIERS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    role="radio"
                    aria-checked={multiplier === m.value}
                    onClick={() => setMultiplier(m.value)}
                    className={cn(
                      "min-h-11 rounded-xl border-2 text-base font-bold transition-all active:scale-95",
                      multiplier === m.value
                        ? "border-amber-300 bg-amber-400/25 text-amber-100"
                        : "border-white/15 bg-white/5 text-white/70",
                    )}
                  >
                    {m.value === 1 ? "原數字" : `× ${m.label}`}
                  </button>
                ))}
              </div>
            )}
            <div className="grid grid-cols-3 gap-2">
              {["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "⌫"].map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-label={key === "⌫" ? "刪除" : key === "." ? "小數點" : key}
                  onClick={() => press(key)}
                  className="min-h-14 rounded-2xl border border-white/10 bg-white/10 text-2xl font-bold text-white transition-all active:scale-95 active:bg-white/20"
                >
                  {key === "⌫" ? <Delete className="mx-auto h-7 w-7" aria-hidden="true" /> : key}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={!valid || pending}
              onClick={() => void submit()}
              className="mt-3 min-h-14 w-full rounded-2xl bg-amber-400 text-lg font-black text-slate-900 transition-all active:scale-95 disabled:opacity-40"
            >
              {pending ? "送出中…" : "確定送出"}
            </button>
            <p className="mt-2 text-xs text-white/50">送出後不能修改</p>
            <div className="mt-3">
              <RoundTimer
                timeLeft={state.timeLeft}
                total={Math.max(10, room?.settings?.timer ?? 25)}
                endLabel="揭曉"
                compact
                haptic
              />
            </div>
          </>
        )}

        {state.phase === "question" && locked && (
          <div className="py-6">
            <p className="mb-2 text-5xl" aria-hidden="true">
              🤫
            </p>
            <p className="text-white/70">你猜的是</p>
            <p className="my-1 text-3xl font-black text-amber-200">
              {typeof mine === "number" ? `${formatEstimate(mine)} ${q.unit}` : "已送出"}
            </p>
            <p className="mt-3 text-sm text-white/60">別人看不到你的數字，看{screenNoun(room)}等揭曉 👀</p>
            <div className="mt-4">
              <RoundTimer
                timeLeft={state.timeLeft}
                total={Math.max(10, room?.settings?.timer ?? 25)}
                endLabel="揭曉"
                compact
              />
            </div>
          </div>
        )}

        {state.phase === "reveal" && (
          <div className="py-4">
            <p className="mb-2 text-5xl" aria-hidden="true">
              {closest ? "🎯" : typeof mine !== "number" ? "⌛" : (points ?? 0) >= 50 ? "👍" : "😅"}
            </p>
            <p className="text-white/70">答案</p>
            <p className="text-3xl font-black text-amber-300">
              {formatEstimate(q.answer)} {q.unit}
            </p>
            {typeof mine === "number" ? (
              <p className="mt-2 text-white">
                你猜 {formatEstimate(mine)} · {errorLabel(q, mine)}
              </p>
            ) : (
              <p className="mt-2 text-white/60">這題沒有作答</p>
            )}
            <p className={cn("mt-2 text-2xl font-black", (points ?? 0) > 0 ? "text-emerald-300" : "text-white/50")}>
              +{points ?? 0} {closest && <span className="text-base text-amber-300">（最接近！）</span>}
            </p>
            {q.explain && <p className="mt-3 text-sm text-white/60">{q.explain}</p>}
          </div>
        )}

        {state.phase === "result" && (
          <div className="py-10">
            <p className="mb-3 text-6xl" aria-hidden="true">
              {state.winnerIds.includes(player.id) ? "👑" : "🎯"}
            </p>
            <h2 className="text-2xl font-black text-white">
              {state.winnerIds.includes(player.id) ? "你是估算王！" : "比賽結束！"}
            </h2>
            <p className="mt-2 text-sm text-white/60">
              總分 {state.currentScores[player.id] ?? 0}，排名看{screenNoun(room)}。
            </p>
          </div>
        )}
      </div>
    </PlayShell>
  );
}
