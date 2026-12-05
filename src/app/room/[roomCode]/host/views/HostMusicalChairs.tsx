"use client";

import { useEffect } from "react";
import { useRoom } from "@/providers/RoomContext";
import { serverNow } from "@/engine/clock";
import { engineRoom } from "@/engine/participants";
import { MUSIC_MAX_SECONDS, SIT_SECONDS, visibleSitSeconds, type ChairsGameState } from "@/engine/musicalChairs";
import { HostGameControls } from "@/components/game/HostGameControls";
import { HostShell } from "@/components/game/HostShell";
import { PlayerChip } from "@/components/game/PlayerChip";
import { RoundTimer } from "@/components/game/RoundTimer";
import { Confetti } from "@/components/game/Confetti";
import { sfx } from "@/lib/sound";

export default function HostMusicalChairs() {
  const { room } = useRoom();
  const state = room?.gameState as ChairsGameState | undefined;
  const players = room ? engineRoom(room).players : {};

  const phase = state?.phase;
  // Accelerating metronome while the music phase runs (asset-free WebAudio).
  // The tempo ramps over the longest possible song, not this round's real
  // length, and every beat jitters — so the speed of the beat never tells the
  // room how close the stop is.
  useEffect(() => {
    if (phase !== "music" || !state) return;
    // Resume the ramp where it was (e.g. after a TV refresh) from the public start time.
    const elapsed0 = state.musicStartedAt ? Math.max(0, (serverNow() - state.musicStartedAt) / 1000) : 0;
    const start = performance.now() - elapsed0 * 1000;
    let timer: number | null = null;
    let stopped = false;
    const loop = () => {
      if (stopped) return;
      sfx.playTick(520 + Math.random() * 160, 0.12);
      const elapsed = (performance.now() - start) / 1000;
      const ramp = Math.min(1, elapsed / MUSIC_MAX_SECONDS);
      const next = Math.max(120, 340 - 200 * ramp + (Math.random() * 60 - 30));
      timer = window.setTimeout(loop, next);
    };
    loop();
    return () => {
      stopped = true;
      if (timer) window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, state?.currentRound, state?.musicStartedAt]);

  useEffect(() => {
    if (phase === "round_reveal" && state?.roundOutcome !== "replay" && state?.roundEliminatedId) sfx.playBuzzer();
    if (phase === "result" && state?.lastStandId) sfx.playFanfare();
  }, [phase, state?.roundOutcome, state?.roundEliminatedId, state?.lastStandId]);

  if (!state) return null;
  const ids = Object.keys(players);
  const chairs = Math.max(0, state.survivors.length - 1);
  const falseStarts = state.falseStarts ?? {};
  const seatedOrder = Object.entries(state.sitOrder)
    .filter(([id]) => falseStarts[id] === undefined)
    .sort((a, b) => a[1] - b[1])
    .map(([id]) => id);
  const roundOut = state.roundEliminatedIds?.length
    ? state.roundEliminatedIds
    : state.roundEliminatedId
      ? [state.roundEliminatedId]
      : [];
  const names = (list: string[]) =>
    list.map((id) => `${players[id]?.avatar ?? ""} ${players[id]?.nickname ?? ""}`).join("、");

  return (
    <HostShell>
      {state.phase === "result" && state.lastStandId && <Confetti />}
      <div className="mx-auto max-w-4xl text-center">
        <header className="mb-6">
          <p className="mb-2 text-sm font-semibold tracking-wider text-cyan-300">
            音樂椅 🪑 · 第 {state.currentRound} 回合 · 剩 {state.survivors.length} 人
          </p>

          {state.phase === "briefing" && (
            <>
              <h1 className="text-3xl font-black text-white md:text-5xl">準備坐椅子！</h1>
              <p className="mt-3 text-lg text-white/70">本回合有 {chairs} 把椅子。音樂停了才能坐，太早按算搶坐出局！</p>
            </>
          )}

          {state.phase === "music" && (
            <>
              <h1 className="text-3xl font-black text-white md:text-5xl">🎶 音樂進行中…</h1>
              <p className="mt-3 text-lg text-white/70">節拍越演越快——停了就快點「坐下」！</p>
            </>
          )}

          {state.phase === "sit" && (
            <>
              <h1 className="animate-pulse text-4xl font-black text-amber-300 md:text-6xl">音樂停了！</h1>
              <p className="mt-3 text-lg text-white/80">沒坐下的人全部出局；全員坐下就淘汰最慢的人！</p>
              <div className="mx-auto mt-5 flex max-w-2xl flex-wrap justify-center gap-2">
                {seatedOrder.length === 0 ? (
                  <span className="text-sm text-white/50">還在等玩家坐下…</span>
                ) : (
                  seatedOrder.map((id, i) => (
                    <span
                      key={id}
                      className="animate-scale-in rounded-full border border-cyan-400/40 bg-cyan-500/15 px-3 py-1 text-sm font-bold text-cyan-100"
                    >
                      {i + 1}. {players[id]?.avatar} {players[id]?.nickname}
                    </span>
                  ))
                )}
              </div>
            </>
          )}

          {state.phase === "round_reveal" && state.roundOutcome === "replay" && (
            <>
              <h1 className="text-3xl font-black text-amber-200 md:text-5xl">🔁 沒有人坐下，這回合重來！</h1>
              <p className="mt-3 text-lg text-white/70">音樂一停就按「坐下」，太早按算搶坐。</p>
            </>
          )}
          {state.phase === "round_reveal" && state.roundOutcome !== "replay" && roundOut.length > 0 && (
            <>
              <h1 className="text-3xl font-black text-red-400 md:text-5xl">{names(roundOut)} 出局！</h1>
              {roundOut.some((id) => falseStarts[id] !== undefined) && (
                <p className="mt-2 text-lg font-bold text-red-300">
                  🚫 搶坐：{names(roundOut.filter((id) => falseStarts[id] !== undefined))}
                </p>
              )}
              <p className="mt-3 text-lg text-white/70">有坐到椅子的人各 +10 分，下一把椅子馬上開始…</p>
            </>
          )}

          {state.phase === "result" && state.lastStandId && (
            <>
              <h1 className="text-4xl font-black text-yellow-300 md:text-6xl">
                👑 {players[state.lastStandId]?.nickname} 是音樂椅之王！
              </h1>
              <p className="mt-3 text-lg text-white/70">撐到最後一把椅子的人出現了！</p>
            </>
          )}
        </header>

        {/* No countdown while the music plays: the stop must be a surprise. */}
        {state.phase === "music" && (
          <div className="mx-auto mb-6 max-w-md" role="status">
            <p className="animate-pulse text-xl font-black text-cyan-200 md:text-2xl">🎵 音樂隨時會停…</p>
          </div>
        )}
        {state.phase !== "result" && state.phase !== "music" && (
          <div className="mx-auto mb-6 max-w-md">
            <RoundTimer
              timeLeft={state.phase === "sit" ? visibleSitSeconds(state.timeLeft) : state.timeLeft}
              total={state.phase === "sit" ? SIT_SECONDS : 3}
              endLabel={state.phase === "sit" ? "沒有椅子！" : "下一階段"}
            />
          </div>
        )}

        {state.phase === "music" && (
          <div className="mb-8 flex flex-wrap items-end justify-center gap-4" aria-label={`${chairs} 把椅子`}>
            {Array.from({ length: chairs }, (_, i) => (
              <span
                key={i}
                className="animate-bounce text-6xl md:text-7xl"
                style={{ animationDelay: `${i * 90}ms` }}
                aria-hidden="true"
              >
                🪑
              </span>
            ))}
          </div>
        )}

        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {ids.map((id) => {
            const out = state.eliminatedPlayerIds.includes(id);
            const seated = seatedOrder.indexOf(id);
            return (
              <PlayerChip
                key={id}
                avatar={players[id].avatar}
                nickname={players[id].nickname}
                score={state.currentScores[id] ?? 0}
                out={out || !players[id].isConnected}
                status={
                  !players[id].isConnected
                    ? "離線"
                    : out
                      ? "出局"
                      : (state.phase === "sit" || state.phase === "music") && falseStarts[id] !== undefined
                        ? "🚫 搶坐"
                        : state.phase === "sit" && seated >= 0
                          ? `已坐 #${seated + 1}`
                          : state.phase === "result" && state.lastStandId === id
                            ? "冠軍"
                            : undefined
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
