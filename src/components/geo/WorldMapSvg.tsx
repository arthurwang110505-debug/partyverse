"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { wrapLng } from "@/engine/geoGuessr";
import { cn } from "@/lib/utils";

/**
 * Plain equirectangular world map: 1000 × 500 map units for 360° × 180°, so a
 * point is a straight linear conversion and no projection library ships to
 * phones. The coastline art is a pre-rendered SVG (Natural Earth 1:110m).
 */
export const MAP_W = 1000;
export const MAP_H = 500;
const MAP_SRC = "/geo/world-110m.svg";
const MIN_VIEW_W = MAP_W / 24;
const TAP_SLOP_PX = 8;

export interface LatLng {
  lat: number;
  lng: number;
}

export interface MapMarker extends LatLng {
  id: string;
  /** Emoji or short text drawn inside the pin. */
  label: string;
  color: string;
  /** The answer gets a larger, pulsing star pin. */
  kind?: "guess" | "answer" | "mine";
}

export interface MapLine {
  id: string;
  from: LatLng;
  to: LatLng;
  color: string;
}

interface View {
  x: number;
  y: number;
  w: number;
}

export function toMap({ lat, lng }: LatLng): { x: number; y: number } {
  return { x: ((wrapLng(lng) + 180) / 360) * MAP_W, y: ((90 - lat) / 180) * MAP_H };
}

export function fromMap(x: number, y: number): LatLng {
  const lat = Math.max(-85, Math.min(85, 90 - (y / MAP_H) * 180));
  return { lat, lng: wrapLng((x / MAP_W) * 360 - 180) };
}

/** Smallest view (at this aspect) that contains every point, with padding. */
export function fitView(points: LatLng[], aspect: number, minW = MAP_W / 10): View {
  if (!points.length) return homeView(aspect);
  const xs = points.map((p) => toMap(p).x);
  const ys = points.map((p) => toMap(p).y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const w = Math.min(MAP_W, Math.max(minW, (maxX - minX) * 1.35, ((maxY - minY) * 1.35) / aspect));
  return clampView({ x: (minX + maxX) / 2 - w / 2, y: (minY + maxY) / 2 - (w * aspect) / 2, w }, aspect);
}

function homeView(aspect: number): View {
  // Whole width; vertically centred a little north (few guesses land in Antarctica).
  const h = MAP_W * aspect;
  if (h >= MAP_H) return { x: 0, y: (MAP_H - h) / 2, w: MAP_W };
  return { x: 0, y: Math.max(0, Math.min(MAP_H - h, 0.44 * MAP_H - h / 2)), w: MAP_W };
}

function clampView(view: View, aspect: number): View {
  const w = Math.max(MIN_VIEW_W, Math.min(MAP_W, view.w));
  const h = w * aspect;
  const x = Math.max(0, Math.min(MAP_W - w, view.x));
  const y = h >= MAP_H ? (MAP_H - h) / 2 : Math.max(0, Math.min(MAP_H - h, view.y));
  return { x, y, w };
}

interface Props {
  /** Height ÷ width of the map box. */
  aspect?: number;
  interactive?: boolean;
  markers?: MapMarker[];
  lines?: MapLine[];
  /** Called with the tapped coordinates (interactive maps only). */
  onPick?: (point: LatLng) => void;
  /** Start zoomed to these points (e.g. the reveal). */
  focus?: LatLng[];
  className?: string;
  ariaLabel?: string;
}

export function WorldMapSvg({
  aspect = 0.5,
  interactive = false,
  markers = [],
  lines = [],
  onPick,
  focus,
  className,
  ariaLabel = "世界地圖",
}: Props) {
  const boxRef = useRef<HTMLDivElement>(null);
  const focusKey = focus?.map((p) => `${p.lat.toFixed(2)},${p.lng.toFixed(2)}`).join("|") ?? "";
  const initial = useMemo(
    () => (focus?.length ? fitView(focus, aspect) : homeView(aspect)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [focusKey, aspect],
  );
  const [view, setView] = useState<View>(initial);
  useEffect(() => setView(initial), [initial]);

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    start: View;
    startX: number;
    startY: number;
    startDist: number;
    multi: boolean;
    moved: boolean;
  } | null>(null);

  /** Client pixel → map units under the current view. */
  const toUnits = useCallback(
    (clientX: number, clientY: number, v: View) => {
      const rect = boxRef.current?.getBoundingClientRect();
      if (!rect || rect.width === 0) return { x: v.x, y: v.y };
      return {
        x: v.x + ((clientX - rect.left) / rect.width) * v.w,
        y: v.y + ((clientY - rect.top) / rect.height) * v.w * aspect,
      };
    },
    [aspect],
  );

  const zoomAt = useCallback(
    (factor: number, clientX?: number, clientY?: number) => {
      setView((v) => {
        const rect = boxRef.current?.getBoundingClientRect();
        const cx = clientX ?? (rect ? rect.left + rect.width / 2 : 0);
        const cy = clientY ?? (rect ? rect.top + rect.height / 2 : 0);
        const anchor = toUnits(cx, cy, v);
        const w = Math.max(MIN_VIEW_W, Math.min(MAP_W, v.w / factor));
        const k = w / v.w;
        return clampView({ x: anchor.x - (anchor.x - v.x) * k, y: anchor.y - (anchor.y - v.y) * k, w }, aspect);
      });
    },
    [aspect, toUnits],
  );

  useEffect(() => {
    const el = boxRef.current;
    if (!el || !interactive) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      zoomAt(event.deltaY < 0 ? 1.25 : 0.8, event.clientX, event.clientY);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [interactive, zoomAt]);

  const startGesture = (v: View) => {
    const pts = Array.from(pointers.current.values());
    const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
    const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
    const dist = pts.length > 1 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0;
    gesture.current = {
      start: v,
      startX: cx,
      startY: cy,
      startDist: dist,
      multi: (gesture.current?.multi ?? false) || pts.length > 1,
      moved: gesture.current?.moved ?? false,
    };
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!interactive) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    if (pointers.current.size === 0) gesture.current = null;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    startGesture(view);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!interactive || !pointers.current.has(event.pointerId) || !gesture.current) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const g = gesture.current;
    const pts = Array.from(pointers.current.values());
    const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
    const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
    if (Math.hypot(cx - g.startX, cy - g.startY) > TAP_SLOP_PX) g.moved = true;
    const rect = boxRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;

    let w = g.start.w;
    if (pts.length > 1 && g.startDist > 0) {
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      w = g.start.w * (g.startDist / Math.max(1, dist));
      g.moved = true;
    }
    w = Math.max(MIN_VIEW_W, Math.min(MAP_W, w));
    // Keep the map point that was under the gesture's start centre under the current centre.
    const anchorX = g.start.x + ((g.startX - rect.left) / rect.width) * g.start.w;
    const anchorY = g.start.y + ((g.startY - rect.top) / rect.height) * g.start.w * aspect;
    const x = anchorX - ((cx - rect.left) / rect.width) * w;
    const y = anchorY - ((cy - rect.top) / rect.height) * w * aspect;
    setView(clampView({ x, y, w }, aspect));
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!interactive || !pointers.current.has(event.pointerId)) return;
    pointers.current.delete(event.pointerId);
    const g = gesture.current;
    if (pointers.current.size === 0) {
      if (g && !g.moved && !g.multi && onPick) {
        const u = toUnits(event.clientX, event.clientY, view);
        onPick(fromMap(u.x, u.y));
      }
      gesture.current = null;
    } else {
      // One finger lifted from a pinch: continue as a pan from here.
      startGesture(view);
    }
  };

  const unit = view.w / MAP_W; // keeps pins the same on-screen size at any zoom
  const h = view.w * aspect;
  const graticule = useMemo(() => {
    const out: string[] = [];
    for (let lng = -150; lng <= 150; lng += 30) out.push(`M${((lng + 180) / 360) * MAP_W} 0V${MAP_H}`);
    for (let lat = -60; lat <= 60; lat += 30) out.push(`M0 ${((90 - lat) / 180) * MAP_H}H${MAP_W}`);
    return out.join("");
  }, []);

  return (
    <div className={cn("relative overflow-hidden rounded-2xl border border-white/10 bg-[#0b2a4a]", className)}>
      <div
        ref={boxRef}
        className={cn("w-full select-none", interactive && "cursor-crosshair touch-none")}
        style={{ aspectRatio: `${1} / ${aspect}` }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        role={interactive ? "application" : "img"}
        aria-label={ariaLabel}
      >
        <svg viewBox={`${view.x} ${view.y} ${view.w} ${h}`} className="block h-full w-full" preserveAspectRatio="none">
          <rect x={-MAP_W} y={-MAP_H} width={MAP_W * 3} height={MAP_H * 3} fill="#0b2a4a" />
          <path d={graticule} stroke="#ffffff" strokeOpacity={0.07} strokeWidth={0.6 * unit} fill="none" />
          <image href={MAP_SRC} x={0} y={0} width={MAP_W} height={MAP_H} preserveAspectRatio="none" />
          {lines.map((line) => {
            const a = toMap(line.from);
            const b = toMap(line.to);
            return (
              <line
                key={line.id}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke={line.color}
                strokeWidth={2 * unit}
                strokeDasharray={`${6 * unit} ${4 * unit}`}
                strokeLinecap="round"
              />
            );
          })}
          {markers.map((m) => {
            const p = toMap(m);
            const big = m.kind === "answer";
            const r = (big ? 13 : m.kind === "mine" ? 11 : 10) * unit;
            return (
              <g key={m.id} transform={`translate(${p.x} ${p.y})`}>
                {big && (
                  <circle r={r * 1.9} fill={m.color} opacity={0.25}>
                    <animate attributeName="r" values={`${r * 1.2};${r * 2.4};${r * 1.2}`} dur="1.8s" repeatCount="indefinite" />
                  </circle>
                )}
                <path
                  d={`M0 0 L${-r * 0.55} ${-r * 1.25} A${r} ${r} 0 1 1 ${r * 0.55} ${-r * 1.25} Z`}
                  fill={m.color}
                  stroke="#0f172a"
                  strokeWidth={1.5 * unit}
                />
                <text
                  y={-r * 2.05}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize={r * 1.15}
                  style={{ pointerEvents: "none" }}
                >
                  {m.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      {interactive && (
        <div className="absolute right-2 top-2 flex flex-col gap-1.5">
          {[
            { label: "放大", text: "＋", act: () => zoomAt(1.6) },
            { label: "縮小", text: "－", act: () => zoomAt(1 / 1.6) },
            { label: "看全世界", text: "🌐", act: () => setView(homeView(aspect)) },
          ].map((b) => (
            <button
              key={b.label}
              type="button"
              aria-label={b.label}
              onClick={b.act}
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/20 bg-slate-900/80 text-lg font-black text-white shadow active:scale-95"
            >
              {b.text}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
