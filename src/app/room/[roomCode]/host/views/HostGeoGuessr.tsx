"use client";

import { useEffect, useState } from "react";
import { useRoom } from "@/providers/RoomContext";
import { useGameViewState } from "@/hooks/useGameViewState";
import { engineRoom } from "@/engine/participants";
import { formatKm, guessTime, roundPhoto, type GeoGameState } from "@/engine/geoGuessr";
import { HostGameControls } from "@/components/game/HostGameControls";
import { HostShell } from "@/components/game/HostShell";
import { PlayerChip } from "@/components/game/PlayerChip";
import { RoundTimer } from "@/components/game/RoundTimer";
import { Confetti } from "@/components/game/Confetti";
import { StreetViewPane, type StreetViewStatus } from "@/components/geo/StreetViewPane";
import { PhotoScene, type PhotoSceneStatus } from "@/components/geo/PhotoScene";
import { KeylessStreetView } from "@/components/geo/KeylessStreetView";
import { geoStreetViewSource } from "@/lib/geoStreetView";
import { WorldMap, type MapLine, type MapMarker } from "@/components/geo/WorldMap";
import { GEO_ANSWER_COLOR, geoColorOf, visibleHintCount } from "@/components/geo/geoUi";
import { sfx } from "@/lib/sound";
import { cn } from "@/lib/utils";

export default function HostGeoGuessr() {
  const { room } = useRoom();
  const state = useGameViewState<GeoGameState>();
  const players = room ? engineRoom(room).players : {};
  const svSource = geoStreetViewSource();
  const streetViewOn = svSource !== "off";
  const [svStatus, setSvStatus] = useState<StreetViewStatus>(streetViewOn ? "loading" : "unavailable");
  const [photoStatus, setPhotoStatus] = useState<PhotoSceneStatus>("loading");

  useEffect(() => {
    setPhotoStatus("loading");
    if (geoStreetViewSource() !== "off") setSvStatus("loading");
  }, [state?.currentRound]);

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
  const photo = loc ? roundPhoto(state) : null;
  // Scene priority: 360° Street View (keyless, or official with a key) → Commons photo → clue cards.
  const scene: "streetview" | "photo" | "hints" =
    streetViewOn && svStatus !== "unavailable" ? "streetview" : photo && photoStatus !== "failed" ? "photo" : "hints";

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

        {state.phase === "guessing" && loc && (
          <>
            <div className="relative mx-auto mb-4 h-[58vh] min-h-[280px] w-full overflow-hidden rounded-3xl border-2 border-sky-400/30 bg-slate-900">
              {svSource === "keyless" && (
                <KeylessStreetView
                  key={`${state.currentRound}-${loc.id}`}
                  lat={loc.lat}
                  lng={loc.lng}
                  heading={state.heading}
                  onStatus={setSvStatus}
                  className="absolute inset-0"
                />
              )}
              {svSource === "google-key" && (
                <StreetViewPane
                  key={`${state.currentRound}-${loc.id}`}
                  lat={loc.lat}
                  lng={loc.lng}
                  heading={state.heading}
                  onStatus={setSvStatus}
                  className="absolute inset-0"
                />
              )}
              {scene === "streetview" && svStatus === "loading" && (
                <div className="absolute inset-0 flex items-center justify-center bg-slate-900 text-xl font-bold text-white/70">
                  🛰️ 正在傳送到世界某處…
                </div>
              )}
              {scene === "photo" && photo && (
                <>
                  <PhotoScene
                    key={`${state.currentRound}-${photo.url}`}
                    photo={photo}
                    roundKey={state.currentRound}
                    onStatus={setPhotoStatus}
                    className="absolute inset-0 h-full w-full"
                  />
                  {photoStatus === "loading" && (
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xl font-bold text-white/70">
                      🛰️ 正在傳送到世界某處…
                    </div>
                  )}
                </>
              )}
              {scene === "hints" && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-gradient-to-br from-sky-950 to-emerald-950 p-6">
                  <p className="text-sm font-semibold text-sky-200/80">🧭 線索卡（每過一段時間多一條）</p>
                  <ol className="w-full max-w-2xl space-y-3 text-left">
                    {loc.hints.slice(0, visibleHintCount(state.timeLeft, total)).map((hint, i) => (
                      <li
                        key={hint}
                        className="rounded-2xl border border-white/15 bg-white/10 px-5 py-4 text-2xl font-bold text-white md:text-3xl"
                      >
                        <span className="mr-3 text-sky-300">{i + 1}.</span>
                        {hint}
                      </li>
                    ))}
                  </ol>
                  <p className="text-xs text-white/40">這個地點的畫面暫時載入不了，改用線索卡。</p>
                </div>
              )}
            </div>
            <div className="mx-auto mb-6 max-w-md">
              <RoundTimer timeLeft={state.timeLeft} total={total} endLabel="揭曉答案" />
              <p className="mt-3 text-white/60">
                📍 已插旗 {guessedCount} / {ids.length}
              </p>
            </div>
          </>
        )}

        {state.phase === "reveal" && loc && (
          <>
            <h1 className="mb-4 text-3xl font-black text-white md:text-5xl">
              {loc.flag} {loc.name}
              <span className="ml-3 text-xl font-bold text-white/60 md:text-2xl">{loc.country}</span>
            </h1>
            {photo && scene === "photo" && (
              <p className="-mt-2 mb-4 text-xs text-white/50">
                📷 {photo.credit} · {photo.license} · Wikimedia Commons
              </p>
            )}
            <div className="mb-6 grid items-start gap-4 lg:grid-cols-[2fr_1fr]">
              <WorldMap aspect={0.5} markers={markers} lines={lines} focus={[loc, ...ranking.map((id) => state.guesses[id])]} />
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
                    : "觀察中…"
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
