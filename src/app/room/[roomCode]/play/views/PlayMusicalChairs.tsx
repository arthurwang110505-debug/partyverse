"use client";

import { useEffect, useState } from "react";
import { useRoom } from "@/providers/RoomContext";
import { serverNow } from "@/engine/clock";
import { useSubmitAction } from "@/hooks/useSubmitAction";
import { engineRoom } from "@/engine/participants";
import type { ChairsGameState } from "@/engine/musicalChairs";
import { SIT_SECONDS, visibleSitSeconds } from "@/engine/musicalChairs";
import { PlayShell } from "@/components/game/PlayShell";
import { RoundTimer } from "@/components/game/RoundTimer";
import { vibrate } from "@/lib/sound";
import { cn } from "@/lib/utils";
import { screenNoun } from "@/lib/hostMode";

export default function PlayMusicalChairs() {
  const { room, player } = useRoom();
  const submit = useSubmitAction();
  const state = room?.gameState as ChairsGameState | undefined;
  const players = room ? engineRoom(room).players : {};
  const [pending, setPending] = useState(false);
  /** Local result of my tap this round, shown before the room confirms it. */
  const [tapped, setTapped] = useState<"sat" | "early" | null>(null);

  // A new round (music starts) clears the local tap. Music -> sit keeps it:
  // a tap during the music is a false start for the whole round.
  const roundKey = state ? `${state.currentRound}-${state.musicStartedAt ?? ""}` : "idle";
  const [lastKey, setLastKey] = useState(roundKey);
  if (lastKey !== roundKey) {
    setLastKey(roundKey);
    setTapped(null);
  }

  // Local shared-clock check, so the button closes on time even if the
  // countdown tick from the host arrives late.
  const sitting = state?.phase === "sit";
  const [clock, setClock] = useState(() => serverNow());
  useEffect(() => {
    if (!sitting) return;
    const t = setInterval(() => setClock(serverNow()), 200);
    return () => clearInterval(t);
  }, [sitting]);

  if (!state || !player) return null;
  const survivors = state.survivors ?? [];
  const chairs = Math.max(0, survivors.length - 1);
  const windowEndsAt = state.sitStartedAt !== undefined ? state.sitStartedAt + SIT_SECONDS * 1000 : Infinity;
  const falseStarted = tapped === "early" || state.falseStarts?.[player.id] !== undefined;
  const seated = !falseStarted && (tapped === "sat" || state.sitOrder?.[player.id] !== undefined);
  const sitClosed = sitting && !seated && (visibleSitSeconds(state.timeLeft) === 0 || clock > windowEndsAt);
  const iAmOut = state.eliminatedPlayerIds.includes(player.id);
  const outThisRound = (state.roundEliminatedIds ?? []).includes(player.id);
  const iAmLastStand = state.lastStandId === player.id;
  const myPoints = state.roundPoints?.[player.id];
  const round = `第 ${state.currentRound} 回合 · 剩 ${survivors.length} 人`;

  const sit = async () => {
    if (seated || falseStarted || pending || sitClosed) return;
    // Seats are ranked by this tap time, not by which write reaches the room first.
    // Tapping while this phone still shows the music is fine: if the music had
    // already stopped on the TV, the tap time proves it.
    const at = serverNow();
    if (sitting && at > windowEndsAt) {
      setClock(at);
      return;
    }
    vibrate(40);
    setPending(true);
    const early = state.phase === "music";
    const ok = await submit({ type: "sit", at }, { failMessage: "坐下失敗，請再試一次", throttleMs: 1500 });
    // A tap from the "music" screen may still be valid (the TV had already
    // stopped): the room's verdict (falseStarts / sitOrder) decides.
    if (ok && !early) setTapped("sat");
    setPending(false);
  };

  // Out of the game: a calm spectator screen, never a live seat button.
  if (iAmOut && !outThisRound && state.phase !== "result") {
    return (
      <PlayShell round={round}>
        <div className="flex flex-1 flex-col items-center px-4 py-10 text-center">
          <p className="mb-3 text-6xl" aria-hidden="true">
            👀
          </p>
          <h1 className="text-2xl font-black text-white">你已出局</h1>
          <p className="mt-2 text-sm text-white/60">看{screenNoun(room)}，誰能撐到最後一把椅子？</p>
          <p className="mt-6 text-sm font-bold text-cyan-200">目前 {state.currentScores[player.id] ?? 0} 分</p>
        </div>
      </PlayShell>
    );
  }

  const seatButton = (
    <button
      type="button"
      onPointerDown={(e) => {
        e.preventDefault();
        void sit();
      }}
      disabled={seated || falseStarted || pending || sitClosed}
      className={cn(
        "mt-8 flex h-44 w-44 touch-manipulation select-none items-center justify-center rounded-full border-4 text-3xl font-black transition-all active:scale-90",
        falseStarted
          ? "border-red-400 bg-red-500/20 text-red-300"
          : seated
            ? "border-emerald-400 bg-emerald-500/20 text-emerald-300"
            : sitClosed
              ? "border-white/20 bg-white/5 text-white/50"
              : sitting
                ? "animate-pulse border-amber-300 bg-amber-400/90 text-black shadow-[0_0_40px_rgba(251,191,36,0.5)]"
                : "border-amber-300/60 bg-amber-400/25 text-amber-100",
      )}
    >
      {falseStarted ? "🚫 搶坐" : seated ? "✓ 已坐下" : sitClosed ? "時間到" : "坐下！"}
    </button>
  );

  return (
    <PlayShell round={round}>
      <div className="flex flex-1 flex-col items-center px-4 py-6 text-center">
        {state.phase === "briefing" && (
          <>
            <p className="mb-3 text-6xl" aria-hidden="true">
              🪑
            </p>
            <h1 className="text-2xl font-black text-white">準備坐椅子！</h1>
            <p className="mt-2 text-sm text-white/60">本回合 {chairs} 把椅子。音樂一停立刻坐下，太早按算搶坐出局！</p>
          </>
        )}

        {state.phase === "music" && (
          <>
            <h1 className="text-2xl font-black text-white">🎶 音樂進行中…</h1>
            <p className="mt-2 text-sm text-white/60">
              聽{screenNoun(room)}的音樂，<b className="text-amber-200">停了才按</b>；音樂還在播就按＝搶坐出局！
            </p>
            {seatButton}
            {falseStarted && <p className="mt-4 text-sm font-bold text-red-300">音樂還沒停！這回合你沒有椅子了…</p>}
          </>
        )}

        {state.phase === "sit" && (
          <>
            <h1 className="text-3xl font-black text-amber-300">音樂停了！</h1>
            <p className="mt-1 text-sm text-white/70">快坐下！沒坐到的人全部出局</p>
            {seatButton}
            {falseStarted ? (
              <p className="mt-4 text-sm font-bold text-red-300">你在音樂停之前就按了（搶坐）</p>
            ) : (
              <div className="mt-6">
                <RoundTimer
                  timeLeft={visibleSitSeconds(state.timeLeft)}
                  total={SIT_SECONDS}
                  endLabel="沒有椅子！"
                  compact
                  haptic
                />
              </div>
            )}
          </>
        )}

        {state.phase === "round_reveal" &&
          (state.roundOutcome === "replay" ? (
            <>
              <p className="mb-2 text-6xl" aria-hidden="true">
                🔁
              </p>
              <h1 className="text-2xl font-black text-amber-200">沒有人坐下，這回合重來！</h1>
              <p className="mt-2 text-sm text-white/60">聽到音樂停就按「坐下」。</p>
            </>
          ) : outThisRound ? (
            <>
              <p className="mb-2 text-6xl" aria-hidden="true">
                💀
              </p>
              <h1 className="text-2xl font-black text-red-400">
                {state.falseStarts?.[player.id] !== undefined ? "搶坐犯規，出局！" : "你沒搶到椅子，出局！"}
              </h1>
              <p className="mt-2 text-sm text-white/60">分數保留，繼續觀戰。</p>
            </>
          ) : (
            <>
              <p className="mb-2 text-6xl" aria-hidden="true">
                🎉
              </p>
              <h1 className="text-2xl font-black text-emerald-300">
                {myPoints ? `你坐到了椅子！+${myPoints} 分` : "你還在場上！"}
              </h1>
              <p className="mt-2 text-sm text-white/60">
                {(state.roundEliminatedIds ?? []).map((id) => players[id]?.nickname).join("、")} 這回合出局
              </p>
            </>
          ))}

        {state.phase === "result" && (
          <>
            <p className="mb-2 text-6xl" aria-hidden="true">
              {iAmLastStand ? "👑" : "🪑"}
            </p>
            <h1 className="text-2xl font-black text-white">
              {iAmLastStand
                ? `你就是音樂椅之王！+${myPoints ?? 0}`
                : `${players[state.lastStandId ?? ""]?.nickname ?? "倖存者"} 是音樂椅之王`}
            </h1>
            <p className="mt-2 text-sm text-white/60">最終分數見{screenNoun(room)}。</p>
          </>
        )}
      </div>
    </PlayShell>
  );
}
