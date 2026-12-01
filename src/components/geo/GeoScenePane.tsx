"use client";

import { useEffect, useState } from "react";
import { KeylessStreetView, type KeylessStreetViewStatus } from "@/components/geo/KeylessStreetView";
import { PhotoScene, type PhotoSceneStatus } from "@/components/geo/PhotoScene";
import { visibleHintCount } from "@/components/geo/geoUi";
import { geoSceneUrl, type GeoSceneInfo } from "@/lib/geoScene";

interface Props {
  sceneId: string;
  photoIndex: number;
  heading: number;
  /** Round clock, to deal clue cards one by one in the last-resort fallback. */
  timeLeft: number;
  total: number;
  className?: string;
}

const FETCH_TIMEOUT_MS = 20_000;

/**
 * One round's scene on a phone: walkable 360° Street View, falling back to the
 * Wikimedia photo and then to clue cards. It only knows the opaque scene id.
 */
export function GeoScenePane({ sceneId, photoIndex, heading, timeLeft, total, className }: Props) {
  const [info, setInfo] = useState<GeoSceneInfo | null>(null);
  const [fetchFailed, setFetchFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [svStatus, setSvStatus] = useState<KeylessStreetViewStatus>("loading");
  const [photoStatus, setPhotoStatus] = useState<PhotoSceneStatus>("loading");

  useEffect(() => {
    const ctrl = new AbortController();
    let cancelled = false;
    const timer = window.setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    setInfo(null);
    setFetchFailed(false);
    setSvStatus("loading");
    setPhotoStatus("loading");
    fetch(geoSceneUrl(sceneId, photoIndex), { signal: ctrl.signal })
      .then((res) => (res.ok ? (res.json() as Promise<GeoSceneInfo>) : Promise.reject(new Error(String(res.status)))))
      .then((data) => {
        if (!cancelled) setInfo(data);
      })
      .catch(() => {
        if (!cancelled) setFetchFailed(true);
      })
      .finally(() => window.clearTimeout(timer));
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [sceneId, photoIndex, attempt]);

  const scene: "loading" | "failed" | "streetview" | "photo" | "hints" = !info
    ? fetchFailed
      ? "failed"
      : "loading"
    : info.pano && svStatus !== "unavailable"
      ? "streetview"
      : info.photo && photoStatus !== "failed"
        ? "photo"
        : "hints";

  return (
    <div className={`relative overflow-hidden bg-slate-900 ${className ?? ""}`} data-scene={scene}>
      {info?.pano && (
        <KeylessStreetView
          panoid={info.pano.panoid}
          heading={heading}
          onStatus={setSvStatus}
          className="absolute inset-0"
        />
      )}
      {scene === "photo" && info?.photo && (
        <PhotoScene photo={info.photo} roundKey={sceneId} onStatus={setPhotoStatus} className="absolute inset-0" />
      )}
      {(scene === "loading" || (scene === "streetview" && svStatus === "loading") || (scene === "photo" && photoStatus === "loading")) && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center bg-slate-900/80 text-base font-bold text-white/70">
          🛰️ 正在傳送到世界某處…
        </div>
      )}
      {scene === "hints" && info && (
        <div className="absolute inset-0 flex flex-col justify-center gap-3 bg-gradient-to-br from-sky-950 to-emerald-950 p-4">
          <p className="text-center text-xs font-semibold text-sky-200/80">🧭 這裡的畫面載入不了，改用線索卡（每過一段時間多一條）</p>
          <ol className="space-y-2 text-left">
            {info.hints.slice(0, visibleHintCount(timeLeft, total)).map((hint, i) => (
              <li key={hint} className="rounded-xl border border-white/15 bg-white/10 px-4 py-3 text-lg font-bold text-white">
                <span className="mr-2 text-sky-300">{i + 1}.</span>
                {hint}
              </li>
            ))}
          </ol>
        </div>
      )}
      {scene === "failed" && (
        <div className="absolute inset-0 grid place-items-center p-6 text-center">
          <div>
            <p className="mb-3 text-sm text-white/70">連不上伺服器，畫面載入失敗</p>
            <button
              type="button"
              onClick={() => setAttempt((n) => n + 1)}
              className="rounded-full bg-sky-400 px-5 py-2 font-black text-slate-950"
            >
              再試一次
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
