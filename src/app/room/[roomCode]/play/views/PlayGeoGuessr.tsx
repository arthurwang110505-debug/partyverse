"use client";

import { useEffect, useState } from "react";
import { useRoom } from "@/providers/RoomContext";
import { useGameViewState } from "@/hooks/useGameViewState";
import { useToast } from "@/providers/ToastProvider";
import { engineRoom } from "@/engine/participants";
import { formatKm, guessTime, type GeoGameState } from "@/engine/geoGuessr";
import { PlayShell } from "@/components/game/PlayShell";
import { RoundTimer } from "@/components/game/RoundTimer";
import { WorldMap, type LatLng, type MapLine, type MapMarker } from "@/components/geo/WorldMap";
import { GeoScenePane } from "@/components/geo/GeoScenePane";
import { GEO_ANSWER_COLOR, geoColorOf } from "@/components/geo/geoUi";
import { vibrate, sfx } from "@/lib/sound";
import { cn } from "@/lib/utils";
import { screenNoun } from "@/lib/hostMode";

export default function PlayGeoGuessr() {
  const { room, player, submitAction } = useRoom();
  const { toast } = useToast();
  const state = useGameViewState<GeoGameState>();
  const [pin, setPin] = useState<LatLng | null>(null);
  const [sending, setSending] = useState(false);
  const [tab, setTab] = useState<"scene" | "map">("scene");
  const round = state?.currentRound;

  // A new location clears the draft pin and goes back to exploring.
  useEffect(() => {
    setPin(null);
    setTab("scene");
  }, [round]);

  if (!state || !room || !player) return null;
  const ids = Object.keys(engineRoom(room).players);
  const myColor = geoColorOf(ids, player.id);
  const locked = state.guesses[player.id];
  const points = state.roundPoints[player.id];
  const km = state.distances[player.id];
  const loc = state.phase !== "guessing" ? state.location : undefined;

  const send = async () => {
    if (!pin || locked || sending) return;
    setSending(true);
    vibrate(30);
    try {
      await submitAction({ type: "guess", lat: pin.lat, lng: pin.lng });
      sfx.playPop();
    } catch {
      toast("送出失敗，請再試一次");
    } finally {
      setSending(false);
    }
  };

  const shown = locked ?? pin;
  const markers: MapMarker[] = [];
  const lines: MapLine[] = [];
  if (shown) markers.push({ id: "me", ...shown, label: player.avatar, color: myColor, kind: "mine" });
  if (loc) {
    markers.push({ id: "answer", lat: loc.lat, lng: loc.lng, label: loc.flag, color: GEO_ANSWER_COLOR, kind: "answer" });
    if (locked) lines.push({ id: "line", from: locked, to: loc, color: myColor });
  }

  return (
    <PlayShell className="sm:max-w-xl" round={`第 ${state.currentRound} / ${state.totalRounds} 個地點`}>
      <div className="text-center">
        <p className="mb-1 mt-2 text-xs font-bold uppercase tracking-wider text-sky-300">🌍 環遊世界猜猜看</p>

        {state.phase === "guessing" && (
          <>
            <div className="mb-2 flex items-center gap-2">
              <div className="grid flex-1 grid-cols-2 rounded-2xl bg-white/5 p-1" role="tablist" aria-label="街景或地圖">
                {(
                  [
                    { id: "scene", label: "👀 街景" },
                    { id: "map", label: locked ? "🗺️ 地圖 ✓" : pin ? "🗺️ 地圖 📍" : "🗺️ 地圖" },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={tab === t.id}
                    onClick={() => setTab(t.id)}
                    className={cn(
                      "min-h-11 rounded-xl text-sm font-black transition",
                      tab === t.id ? "bg-sky-400 text-slate-950" : "text-white/70",
                    )}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <span
                className={cn(
                  "w-14 shrink-0 rounded-xl bg-white/5 py-2.5 text-center text-lg font-black tabular-nums",
                  state.timeLeft <= 10 ? "text-red-400" : "text-white",
                )}
                aria-label={`剩 ${state.timeLeft} 秒`}
              >
                {state.timeLeft}
              </span>
            </div>

            {/* Kept mounted while the map is open so the walk isn't lost. */}
            <div className={cn(tab !== "scene" && "hidden")}>
              <GeoScenePane
                key={`scene-${state.currentRound}-${state.sceneId}`}
                sceneId={state.sceneId}
                photoIndex={state.photoIndex}
                heading={state.heading}
                timeLeft={state.timeLeft}
                total={guessTime(room)}
                className="h-[60vh] min-h-[320px] w-full rounded-2xl border border-sky-400/30"
              />
              <button
                type="button"
                onClick={() => setTab("map")}
                className={cn(
                  "mt-3 min-h-14 w-full rounded-2xl text-lg font-black transition-all active:scale-95",
                  locked ? "bg-white/10 text-white/80" : "bg-sky-400 text-slate-950 shadow-lg shadow-sky-500/30",
                )}
              >
                {locked ? "✓ 已插旗，可以繼續逛" : pin ? "🗺️ 回地圖送出" : "🗺️ 打開地圖插旗"}
              </button>
              <p className="mt-2 text-xs text-white/50">拖曳環顧、雙指或滾輪縮放，點箭頭沿著路走。</p>
            </div>

            {tab === "map" && (
              <>
                <p className="mb-2 text-sm text-white/80">{locked ? "已插旗！等其他人送出 👀" : "在地圖上點一下插旗"}</p>
                <WorldMap
                  key={`map-${state.currentRound}`}
                  aspect={0.9}
                  interactive={!locked}
                  markers={markers}
                  onPick={(point) => {
                    setPin(point);
                    vibrate(10);
                  }}
                  focus={locked ? [locked] : undefined}
                  ariaLabel="點一下地圖選擇你猜的位置；雙指縮放、拖曳移動"
                />
                {!locked && (
                  <button
                    type="button"
                    disabled={!pin || sending}
                    onClick={() => void send()}
                    className={cn(
                      "mt-3 min-h-14 w-full rounded-2xl text-lg font-black transition-all active:scale-95",
                      pin && !sending ? "bg-sky-400 text-slate-950 shadow-lg shadow-sky-500/30" : "bg-white/10 text-white/40",
                    )}
                  >
                    {sending ? "送出中…" : pin ? "📍 確定送出" : "先在地圖上點一下"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setTab("scene")}
                  className="mt-2 min-h-12 w-full rounded-2xl bg-white/10 font-bold text-white/80"
                >
                  👀 回街景再看看
                </button>
                <p className="mt-2 text-xs text-white/50">雙指、滾輪或按＋縮放，拖曳移動地圖。送出後不能改。</p>
              </>
            )}
            <div className="mt-3">
              <RoundTimer timeLeft={state.timeLeft} total={guessTime(room)} endLabel="揭曉" compact haptic />
            </div>
          </>
        )}

        {state.phase === "reveal" && loc && (
          <div className="py-2">
            <p className="mb-1 text-5xl" aria-hidden="true">
              {points === undefined ? "⌛" : points >= 80 ? "🎯" : points >= 40 ? "👍" : "🧭"}
            </p>
            <h2 className={cn("text-2xl font-black", points ? "text-emerald-300" : "text-white")}>
              {points === undefined ? "這題沒有插旗" : `+${points} 分`}
            </h2>
            {km !== undefined && <p className="mt-1 text-white/70">差了 {formatKm(km)}</p>}
            <p className="mb-3 mt-2 text-lg text-white">
              答案：
              <span className="font-black text-yellow-300">
                {loc.flag} {loc.name}
              </span>
              <span className="ml-1 text-sm text-white/60">（{loc.country}）</span>
            </p>
            <WorldMap aspect={0.75} markers={markers} lines={lines} focus={locked ? [locked, loc] : [loc]} />
          </div>
        )}

        {state.phase === "result" && (
          <div className="py-10">
            <p className="mb-3 text-6xl" aria-hidden="true">
              {state.winnerIds.includes(player.id) ? "👑" : "🌍"}
            </p>
            <h2 className="text-2xl font-black text-white">
              {state.winnerIds.includes(player.id) ? "你是環遊世界達人！" : "旅程結束！"}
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
