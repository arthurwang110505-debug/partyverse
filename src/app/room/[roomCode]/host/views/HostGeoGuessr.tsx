"use client";

import { useEffect } from "react";
import { useRoom } from "@/providers/RoomContext";
import { useGameViewState } from "@/hooks/useGameViewState";
import { engineRoom } from "@/engine/participants";
import { formatKm, guessTime, type GeoGameState } from "@/engine/geoGuessr";
import { HostGameControls } from "@/components/game/HostGameControls";
import { HostShell } from "@/components/game/HostShell";
import { PlayerChip } from "@/components/game/PlayerChip";
import { RoundTimer } from "@/components/game/RoundTimer";
import { Confetti } from "@/components/game/Confetti";
import { WorldMap, type MapLine, type MapMarker } from "@/components/geo/WorldMap";
import { GEO_ANSWER_COLOR, geoColorOf } from "@/components/geo/geoUi";
import { sfx } from "@/lib/sound";
import { cn } from "@/lib/utils";

/**
 * The shared screen is the scoreboard: everyone explores the scene on their own
 * phone, the TV shows who has pinned a guess, then reveals the answer, a photo
 * of the place and every guess on the world map.
 */
export default function HostGeoGuessr() {
  const { room } = useRoom();
  const state = useGameViewState<GeoGameState>();
  const players = room ? engineRoom(room).players : {};

  useEffect(() => {
    if (state?.phase === "reveal") sfx.playSuccess();
    if (state?.phase === "result" && state.winnerId) sfx.playFanfare();
  }, [state?.phase, state?.currentRound, state?.winnerId]);

  if (!state || !room) return null;
  const ids = Object.keys(players);
  const colorOf = (id: string) => geoColorOf(ids, id);
  const guessedCount = ids.filter((id) => state.guesses[id]).length;
  const total = guessTime(room);
  const loc = state.location;
  // At the reveal, show a photo of the place (the one phones fell back to, or the first).
  const revealPhoto = loc?.photos?.length ? loc.photos[Math.max(0, state.photoIndex)] ?? loc.photos[0] : null;

  const markers: MapMarker[] = [];
  const lines: MapLine[] = [];
  if (state.phase === "reveal" && loc) {
    for (const id of ids) {
      const g = state.guesses[id];
      if (!g) continue;
      markers.push({ id, lat: g.lat, lng: g.lng, label: players[id].avatar, color: colorOf(id) });
      lines.push({ id: `l-${id}`, from: g, to: loc, color: colorOf(id) });
    }
    markers.push({ id: "answer", lat: loc.lat, lng: loc.lng, label: loc.flag, color: GEO_ANSWER_COLOR, kind: "answer" });
  }
  const ranking = ids
    .filter((id) => state.distances[id] !== undefined)
    .sort((a, b) => state.distances[a] - state.distances[b]);

  return (
    <HostShell>
      {state.phase === "result" && state.winnerId && <Confetti />}
      <div className="mx-auto max-w-6xl text-center">
        <p className="mb-2 text-sm font-semibold tracking-wider text-sky-300">
          環遊世界猜猜看 🌍 · 第 {state.currentRound} / {state.totalRounds} 個地點
        </p>

        {state.phase === "guessing" && (
          <div className="mx-auto mb-8 max-w-3xl">
            <p className="mb-2 text-7xl md:text-8xl" aria-hidden="true">
              <span className="inline-block animate-[spin_12s_linear_infinite]">🌍</span>
            </p>
            <h1 className="mb-2 text-3xl font-black text-white md:text-5xl">大家正在手機上環遊世界</h1>
            <p className="mb-6 text-lg text-white/70 md:text-xl">在自己的手機裡逛 360° 街景，找線索、打開地圖插旗！</p>
            <RoundTimer timeLeft={state.timeLeft} total={total} endLabel="揭曉答案" />
            <div className="mx-auto mt-5 max-w-md">
              <div className="mb-2 flex justify-between text-sm text-white/70">
                <span>📍 已插旗</span>
                <span className="font-black tabular-nums text-white">
                  {guessedCount} / {ids.length}
                </span>
              </div>
              <div className="h-3 overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-sky-400 to-emerald-400 transition-all duration-500"
                  style={{ width: `${ids.length ? (guessedCount / ids.length) * 100 : 0}%` }}
                />
              </div>
            </div>
          </div>
        )}

        {state.phase === "reveal" && loc && (
          <>
            <h1 className="mb-4 text-3xl font-black text-white md:text-5xl">
              {loc.flag} {loc.name}
              <span className="ml-3 text-xl font-bold text-white/60 md:text-2xl">{loc.country}</span>
            </h1>
            <div className="mb-6 grid items-start gap-4 lg:grid-cols-[2fr_1fr]">
              <WorldMap aspect={0.5} markers={markers} lines={lines} focus={[loc, ...ranking.map((id) => state.guesses[id])]} />
              <div className="space-y-3">
                {revealPhoto && (
                  <figure className="overflow-hidden rounded-2xl border border-white/10 bg-black">
                    {/* eslint-disable-next-line @next/next/no-img-element -- hot-linked Commons photo */}
                    <img
                      src={revealPhoto.url}
                      alt={loc.name}
                      referrerPolicy="no-referrer"
                      className="aspect-video w-full object-cover"
                    />
                    <figcaption className="px-3 py-1.5 text-left text-[11px] text-white/50">
                      📷 {revealPhoto.credit} · {revealPhoto.license} · Wikimedia Commons
                    </figcaption>
                  </figure>
                )}
                <ol className="space-y-2 text-left">
                {ranking.length === 0 && <li className="text-white/60">這題沒有人插旗 😴</li>}
                {ranking.map((id, i) => (
                  <li
                    key={id}
                    className={cn(
                      "flex items-center gap-3 rounded-2xl border px-4 py-3",
                      i === 0 ? "border-yellow-300/60 bg-yellow-400/15" : "border-white/10 bg-white/5",
                    )}
                  >
                    <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: colorOf(id) }} />
                    <span className="text-2xl" aria-hidden="true">
                      {players[id].avatar}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-bold text-white">{players[id].nickname}</span>
                    <span className="text-sm text-white/70">{formatKm(state.distances[id])}</span>
                    <span className="w-14 text-right font-black text-emerald-300">+{state.roundPoints[id] ?? 0}</span>
                  </li>
                ))}
                </ol>
              </div>
            </div>
          </>
        )}

        {state.phase === "result" && (
          <h1 className="mb-8 text-4xl font-black text-yellow-300 md:text-6xl">
            🌍 {state.winnerId ? players[state.winnerId]?.nickname : "大家"} 是環遊世界達人！
          </h1>
        )}

        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {ids.map((id) => (
            <PlayerChip
              key={id}
              avatar={players[id].avatar}
              nickname={players[id].nickname}
              score={state.currentScores[id] ?? 0}
              highlight={state.phase === "reveal" && ranking[0] === id}
              status={
                state.phase === "guessing"
                  ? state.guesses[id]
                    ? "已插旗 📍"
                    : "探索中…"
                  : state.phase === "reveal"
                    ? state.guesses[id]
                      ? `+${state.roundPoints[id] ?? 0}`
                      : "沒插旗"
                    : undefined
              }
            />
          ))}
        </ul>
        <HostGameControls />
      </div>
    </HostShell>
  );
}
