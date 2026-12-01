"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { GeoPhoto } from "@/engine/geoGuessr";

export type PhotoSceneStatus = "loading" | "ready" | "failed";

interface Props {
  photo: Pick<GeoPhoto, "url" | "credit" | "license">;
  /** Changes every round so the view resets. */
  roundKey: string | number;
  onStatus?: (status: PhotoSceneStatus) => void;
  className?: string;
}

const MIN_ZOOM = 1.05;
const MAX_ZOOM = 3.4;
const START_ZOOM = 1.35;
/** After a drag/zoom, wait this long before the slow drift takes over again. */
const IDLE_RESUME_MS = 8_000;
/** One drift sweep (left → right → left) takes this long. */
const DRIFT_PERIOD_MS = 48_000;

/**
 * Keyless "look around" scene: a freely licensed Wikimedia Commons photo you
 * can drag and zoom (adapted from the reference WorldGuessr clone's
 * StreetExplorer). Left alone — the usual case on a TV — it drifts slowly from
 * side to side so the room gets to see the whole picture.
 */
export function PhotoScene({ photo, roundKey, onStatus, className }: Props) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<PhotoSceneStatus>("loading");
  const [zoom, setZoom] = useState(START_ZOOM);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const drag = useRef<{ px: number; py: number; ox: number; oy: number } | null>(null);
  const lastTouch = useRef(0);
  const statusCb = useRef(onStatus);
  statusCb.current = onStatus;

  useEffect(() => {
    setStatus("loading");
    setZoom(START_ZOOM);
    setOffset({ x: 0, y: 0 });
    lastTouch.current = 0;
  }, [roundKey, photo.url]);

  useEffect(() => {
    statusCb.current?.(status);
  }, [status]);

  const clamp = useCallback((x: number, y: number, z: number) => {
    const el = boxRef.current;
    if (!el) return { x, y };
    const maxX = (el.clientWidth * (z - 1)) / 2;
    const maxY = (el.clientHeight * (z - 1)) / 2;
    return { x: Math.max(-maxX, Math.min(maxX, x)), y: Math.max(-maxY, Math.min(maxY, y)) };
  }, []);

  const zoomBy = useCallback(
    (factor: number) => {
      lastTouch.current = Date.now();
      setZoom((z) => {
        const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z * factor));
        setOffset((o) => clamp(o.x, o.y, next));
        return next;
      });
    },
    [clamp],
  );

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      zoomBy(event.deltaY > 0 ? 0.88 : 1.14);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomBy]);

  // Idle drift: a slow sine sweep across the photo's hidden width.
  useEffect(() => {
    if (status !== "ready") return;
    let frame = 0;
    const started = performance.now();
    const step = (now: number) => {
      frame = requestAnimationFrame(step);
      if (drag.current || Date.now() - lastTouch.current < IDLE_RESUME_MS) return;
      const el = boxRef.current;
      if (!el) return;
      const maxX = (el.clientWidth * (zoom - 1)) / 2;
      const target = Math.sin(((now - started) / DRIFT_PERIOD_MS) * Math.PI * 2) * maxX * 0.9;
      setOffset((o) => {
        const x = o.x + (target - o.x) * 0.02;
        const y = o.y * 0.98;
        return Math.abs(x - o.x) < 0.05 && Math.abs(y - o.y) < 0.05 ? o : { x, y };
      });
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [status, zoom]);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (status !== "ready") return;
    (event.target as HTMLElement).setPointerCapture?.(event.pointerId);
    drag.current = { px: event.clientX, py: event.clientY, ox: offset.x, oy: offset.y };
    lastTouch.current = Date.now();
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    lastTouch.current = Date.now();
    setOffset(clamp(d.ox + (event.clientX - d.px), d.oy + (event.clientY - d.py), zoom));
  };
  const endDrag = () => {
    drag.current = null;
  };

  return (
    <div
      ref={boxRef}
      className={`touch-none select-none overflow-hidden bg-black ${className ?? "relative h-full w-full"}`}
      style={{ cursor: status === "ready" ? "grab" : "default" }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onPointerLeave={endDrag}
      onDoubleClick={() => zoomBy(1.5)}
      onContextMenu={(event) => event.preventDefault()}
      data-status={status}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- hot-linked Commons photo, no optimizer needed */}
      <img
        key={photo.url}
        src={photo.url}
        alt="神秘地點的照片，觀察看看這是哪裡"
        draggable={false}
        referrerPolicy="no-referrer"
        onLoad={() => setStatus("ready")}
        onError={() => setStatus("failed")}
        className="absolute inset-0 h-full w-full object-cover will-change-transform"
        style={{
          transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${zoom})`,
          opacity: status === "ready" ? 1 : 0,
          transition: drag.current ? "none" : "transform 140ms ease-out, opacity 600ms ease",
        }}
      />
      <div
        className="pointer-events-none absolute inset-0"
        style={{ background: "radial-gradient(ellipse at center, transparent 58%, rgba(0,0,0,0.45) 100%)" }}
      />
      {status === "ready" && (
        <>
          <div className="absolute bottom-3 right-3 flex flex-col overflow-hidden rounded-xl border border-white/15 bg-black/55 backdrop-blur">
            {[
              { label: "放大照片", text: "＋", factor: 1.3 },
              { label: "縮小照片", text: "－", factor: 0.77 },
            ].map((b) => (
              <button
                key={b.label}
                type="button"
                aria-label={b.label}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  zoomBy(b.factor);
                }}
                className="grid h-10 w-10 place-items-center text-lg font-black text-white hover:bg-white/10"
              >
                {b.text}
              </button>
            ))}
          </div>
          <p className="pointer-events-none absolute bottom-3 left-3 rounded-full bg-black/55 px-3 py-1 text-xs text-white/70 backdrop-blur">
            📷 Wikimedia Commons · {photo.license}
          </p>
        </>
      )}
    </div>
  );
}
