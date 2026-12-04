"use client";

import { useEffect, useState } from "react";
import { useRoom } from "@/providers/RoomContext";
import { serverNow } from "@/engine/clock";
import { useSubmitAction } from "@/hooks/useSubmitAction";
import { FOLLOW_ACTIONS, type FollowGameState } from "@/engine/followMe";
import { enableFollowSensors, useFollowSensors } from "@/hooks/useFollowSensors";
import { buttonOrder, type MotionKind } from "@/lib/motionDetect";
import { PlayShell } from "@/components/game/PlayShell";
import { RoundTimer } from "@/components/game/RoundTimer";
import { Button } from "@/components/ui/Button";
import { vibrate } from "@/lib/sound";
import { cn } from "@/lib/utils";
import { screenNoun } from "@/lib/hostMode";

const BUTTON_STYLES = [
  "border-cyan-300 bg-cyan-400/90 active:bg-cyan-300",
  "border-pink-400 bg-pink-500/90 active:bg-pink-400",
  "border-amber-300 bg-amber-400/90 active:bg-amber-300",
  "border-emerald-300 bg-emerald-400/90 active:bg-emerald-300",
];
const MODE_KEY = "partyverse_followme_mode";

type Mode = "setup" | "motion" | "buttons";

export default function PlayFollowMe() {
  const { room, player } = useRoom();
  const submit = useSubmitAction();
  const state = room?.gameState as FollowGameState | undefined;
  const [sending, setSending] = useState(false);
  const [enabling, setEnabling] = useState(false);
  const [mode, setModeState] = useState<Mode>(() => {
    if (typeof window === "undefined") return "setup";
    return window.sessionStorage.getItem(MODE_KEY) === "buttons" ? "buttons" : "setup";
  });
  const setMode = (next: Mode) => {
    setModeState(next);
    if (next !== "setup") window.sessionStorage.setItem(MODE_KEY, next);
  };
  const roundKey = `${room?.startedAt}-${state?.currentRound}-${state?.phase}`;
  useEffect(() => {
    setSending(false);
  }, [roundKey]);

  const answered = state && player ? state.answers[player.id] !== undefined : false;
  const listening = state?.phase === "command" && mode === "motion" && !answered;

  const act = async (choice: number) => {
    if (!state || state.phase !== "command" || answered || sending) return;
    // Stamp the move on the shared clock before any await: speed is judged from here.
    const at = serverNow();
    setSending(true);
    vibrate(25);
    const ok = await submit({ type: "act", choice, at }, { failMessage: "送出失敗，請再試一次", throttleMs: 3000 });
    if (!ok) setSending(false);
  };

  const sensors = useFollowSensors(listening ? roundKey : null, (kind: MotionKind) => {
    const choice = FOLLOW_ACTIONS.findIndex((a) => a.id === kind);
    if (choice >= 0) void act(choice);
  });
  // Sensors were granted earlier in this page session (e.g. a rematch): skip setup.
  useEffect(() => {
    if (mode === "setup" && sensors.motion === "on") setModeState("motion");
  }, [mode, sensors.motion]);

  if (!state || !player) return null;
  const myAnswer = state.answers[player.id];
  const myPoints = state.roundPoints[player.id];
  const streak = state.streaks[player.id] ?? 0;
  const command = FOLLOW_ACTIONS[state.command] ?? FOLLOW_ACTIONS[0];
  const order = buttonOrder(`${room?.startedAt}-${state.currentRound}-${player.id}`, FOLLOW_ACTIONS.length);

  const enable = async () => {
    setEnabling(true);
    const result = await enableFollowSensors();
    setEnabling(false);
    setMode(result.motion === "on" ? "motion" : "buttons");
  };

  const setup = (
    <section className="w-full max-w-xs space-y-3 rounded-2xl border border-amber-400/40 bg-amber-500/10 p-4">
      <p className="text-sm font-bold text-amber-100">這個遊戲要真的做動作：搖一搖、翻面、轉一圈、大喊！</p>
      <Button variant="accent" className="w-full" loading={enabling} onClick={() => void enable()}>
        開啟動作感應和麥克風
      </Button>
      <button type="button" className="text-xs text-white/55 underline" onClick={() => setMode("buttons")}>
        這支手機沒辦法，改用按鈕
      </button>
    </section>
  );

  return (
    <PlayShell round={`第 ${state.currentRound} / ${state.totalRounds} 題${streak >= 2 ? ` · 🔥x${streak}` : ""}`}>
      <div className="flex flex-1 flex-col items-center px-4 py-5 text-center">
        {state.phase === "command" && (
          <>
            <p className="mb-3 text-lg font-black text-amber-200">👀 看{screenNoun(room)}！</p>
            <p className="mb-4 text-xs text-white/60">有說「老師說」才做；沒說就千萬別動！</p>

            {answered ? (
              myPoints !== undefined && myPoints < 0 ? (
                <p className="mt-2 w-full max-w-xs rounded-2xl bg-red-500/20 px-4 py-4 text-base font-bold text-red-300">
                  ❌ {FOLLOW_ACTIONS[myAnswer]?.label}… {myPoints} 分
                </p>
              ) : (
                <p className="mt-2 w-full max-w-xs rounded-2xl bg-emerald-500/20 px-4 py-4 text-base font-bold text-emerald-300">
                  ⚡ {FOLLOW_ACTIONS[myAnswer]?.label}！+{myPoints}
                </p>
              )
            ) : mode === "setup" ? (
              setup
            ) : mode === "motion" ? (
              <section className="w-full max-w-xs space-y-3">
                <div className="rounded-3xl border-2 border-amber-300/50 bg-amber-500/10 px-4 py-6">
                  <p className="animate-pulse text-5xl" aria-hidden="true">
                    🤸
                  </p>
                  <p className="mt-2 text-base font-black text-white">拿著手機照做</p>
                  <p className="mt-1 text-[11px] text-white/55">
                    搖一搖・翻面・轉一圈{sensors.mic === "on" ? "・大喊" : ""}都會自動感應
                  </p>
                </div>
                {sensors.mic !== "on" && (
                  <button
                    type="button"
                    className="w-full rounded-2xl border border-white/20 bg-white/5 py-3 text-sm font-bold text-white/80"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      void act(FOLLOW_ACTIONS.findIndex((a) => a.id === "shout"));
                    }}
                  >
                    📣 麥克風沒開：喊完按這裡
                  </button>
                )}
                <button type="button" className="text-xs text-white/50 underline" onClick={() => setMode("buttons")}>
                  感應不到？改用按鈕
                </button>
              </section>
            ) : (
              <div className="w-full max-w-xs space-y-2.5">
                {order.map((q, slot) => {
                  const a = FOLLOW_ACTIONS[q];
                  return (
                    <button
                      key={a.id}
                      type="button"
                      aria-label={a.label}
                      onPointerDown={(e) => {
                        e.preventDefault();
                        void act(q);
                      }}
                      className={cn(
                        "flex w-full touch-manipulation select-none items-center justify-center gap-3 rounded-2xl border-4 py-5 text-2xl font-black text-black/60 transition-all active:scale-95",
                        BUTTON_STYLES[slot],
                        sending && "opacity-50",
                      )}
                    >
                      <span aria-hidden="true">{a.emoji}</span>
                      {a.label}
                    </button>
                  );
                })}
                <button type="button" className="text-xs text-white/50 underline" onClick={() => setMode("setup")}>
                  改用動作感應
                </button>
              </div>
            )}

            {!answered && (
              <div className="mt-4">
                <RoundTimer
                  timeLeft={state.timeLeft}
                  total={state.commandDuration}
                  endLabel="這題結束"
                  compact
                  haptic
                />
              </div>
            )}
          </>
        )}

        {state.phase === "reveal" && (
          <>
            <p className="mb-3 text-6xl" aria-hidden="true">
              {myPoints === undefined ? "😴" : myPoints < 0 ? "💥" : "⚡"}
            </p>
            <h1 className="text-2xl font-black text-white">
              {myPoints === undefined
                ? "這題沒做到！"
                : myPoints < 0
                  ? state.simonSays === false
                    ? "老師沒說！你被騙了"
                    : "做錯動作了！"
                  : state.simonSays === false
                    ? `穩住了！+${myPoints} 分`
                    : `漂亮！+${myPoints} 分`}
            </h1>
            <p className="mt-2 text-sm text-white/60">
              {state.simonSays === false ? "這題沒有「老師說」，" : "這題是「老師說 "}
              {command.emoji} {command.label}
              {state.simonSays === false ? "」，不能動！" : "」"}
              {state.fastestId ? ` · 最快：${state.fastestId === player.id ? "就是你！" : "有人比你更快…"}` : ""}
            </p>
            {streak >= 2 && (
              <p className="mt-4 rounded-xl bg-orange-500/20 px-4 py-2 text-sm font-bold text-orange-300">
                🔥 連擊 x{streak}
                {streak >= 3 ? " · 加分中！" : " · 再對一題開始加分！"}
              </p>
            )}
            {mode === "setup" && <div className="mt-6 flex w-full justify-center">{setup}</div>}
          </>
        )}

        {state.phase === "result" && (
          <>
            <p className="mb-3 text-6xl" aria-hidden="true">
              {state.winnerId === player.id ? "⚡" : "👏"}
            </p>
            <h1 className="text-2xl font-black text-white">
              {state.winnerId === player.id ? "你就是手感之王！" : "比賽結束！"}
            </h1>
            <p className="mt-2 text-sm text-white/60">排名看{screenNoun(room)}。</p>
          </>
        )}
      </div>
    </PlayShell>
  );
}
