"use client";

import "leaflet/dist/leaflet.css";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import type * as Leaflet from "leaflet";
import { wrapLng } from "@/engine/geoGuessr";
import { cn } from "@/lib/utils";
import {
  GEO_MAP_MAX_ZOOM,
  GEO_RASTER_FALLBACK,
  GEO_VECTOR_ATTRIBUTION,
  GEO_VECTOR_STYLE_URL,
  shortestLineEnd,
} from "./mapTiles";
import { WorldMapSvg, type LatLng, type MapLine, type MapMarker } from "./WorldMapSvg";

export type { LatLng, MapLine, MapMarker } from "./WorldMapSvg";

interface Props {
  /** Height ÷ width of the map box. */
  aspect?: number;
  /** Pan, zoom and tap to pick. Non-interactive maps are a fixed picture (e.g. the reveal). */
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

/** Vector style not drawn after this long → OSM raster tiles instead. */
const VECTOR_GIVE_UP_MS = 10_000;
/** No raster tile at all after this long (or this many errors) → offline SVG map. */
const TILE_GIVE_UP_MS = 12_000;
const TILE_GIVE_UP_ERRORS = 8;

export type BaseMapKind = "vector" | "raster";
/** Never zoom a fit closer than this: the area around the answer stays readable. */
const FIT_MAX_ZOOM = 7;

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function pinHtml(marker: MapMarker): { html: string; size: number } {
  const size = marker.kind === "answer" ? 40 : marker.kind === "mine" ? 34 : 30;
  const ring =
    marker.kind === "answer"
      ? `<span class="absolute rounded-full animate-ping" style="left:${size / 2 - size * 0.45}px;top:${size - size * 0.45}px;width:${size * 0.9}px;height:${size * 0.9}px;background:${marker.color};opacity:.35"></span>`
      : "";
  const html = `<div class="relative" style="width:${size}px;height:${size}px">${ring}<div style="position:absolute;inset:0;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:${marker.color};border:2px solid #0f172a;box-shadow:0 3px 10px rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center"><span style="transform:rotate(45deg);font-size:${Math.round(size * 0.5)}px;line-height:1">${escapeHtml(marker.label)}</span></div></div>`;
  return { html, size };
}

/**
 * Detailed slippy world map (Leaflet, as in the uploaded WorldGuessr clones)
 * on a non-Google, keyless base map: OpenFreeMap vector tiles via MapLibre,
 * falling back to OpenStreetMap raster tiles and finally to the built-in
 * offline SVG map. Pinch / drag / wheel down to individual streets.
 */
export function WorldMap(props: Props) {
  const { aspect = 0.5, interactive = false, markers = [], lines = [], focus, className, ariaLabel = "世界地圖" } = props;
  const boxRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<Leaflet.Map | null>(null);
  const libRef = useRef<typeof Leaflet | null>(null);
  const drawRef = useRef<Leaflet.LayerGroup | null>(null);
  /** Zoom the ＋/－ buttons are heading to while an animation is still running. */
  const zoomTarget = useRef<number | null>(null);
  const [ready, setReady] = useState(false);
  const [offline, setOffline] = useState(false);
  const [base, setBase] = useState<BaseMapKind>("vector");
  const onPickRef = useRef(props.onPick);
  onPickRef.current = props.onPick;
  const interactiveRef = useRef(interactive);
  interactiveRef.current = interactive;
  const focusKey = focus?.map((p) => `${p.lat.toFixed(3)},${p.lng.toFixed(3)}`).join("|") ?? "";

  // Create the map once (Leaflet needs `window`, so it is imported on the client).
  useEffect(() => {
    let cancelled = false;
    let ro: ResizeObserver | null = null;
    void import("leaflet").then((mod) => {
      const L = (mod.default ?? mod) as typeof Leaflet;
      const el = boxRef.current;
      if (cancelled || !el || mapRef.current) return;
      libRef.current = L;
      const map = L.map(el, {
        zoomControl: false,
        attributionControl: true,
        worldCopyJump: true,
        minZoom: 1,
        maxZoom: GEO_MAP_MAX_ZOOM,
        zoomSnap: 0.5,
        wheelPxPerZoomLevel: 120,
        maxBounds: [
          [-85, -540],
          [85, 540],
        ],
        maxBoundsViscosity: 0.8,
      });
      map.attributionControl.setPrefix(false);
      map.fitBounds(
        [
          [-50, -170],
          [70, 170],
        ],
        { animate: false },
      );
      drawRef.current = L.layerGroup().addTo(map);
      map.on("click", (event: Leaflet.LeafletMouseEvent) => {
        if (!interactiveRef.current || !onPickRef.current) return;
        onPickRef.current({ lat: Math.max(-85, Math.min(85, event.latlng.lat)), lng: wrapLng(event.latlng.lng) });
      });
      // Leaflet drops a zoom request made mid-animation; finish the ＋/－ presses afterwards.
      map.on("zoomend", () => {
        const target = zoomTarget.current;
        if (target !== null && target !== map.getZoom()) map.setZoom(target);
        else zoomTarget.current = null;
      });
      ro = new ResizeObserver(() => map.invalidateSize({ animate: false }));
      ro.observe(el);
      mapRef.current = map;
      setReady(true);
    });
    return () => {
      cancelled = true;
      ro?.disconnect();
      mapRef.current?.remove();
      mapRef.current = null;
      drawRef.current = null;
    };
  }, []);

  // Base map: OpenFreeMap vector tiles, or OSM raster tiles when that fails.
  useEffect(() => {
    const L = libRef.current;
    const map = mapRef.current;
    if (!ready || !L || !map) return;
    let disposed = false;
    let timer = 0;
    let layer: Leaflet.Layer | null = null;

    if (base === "vector") {
      void import("@maplibre/maplibre-gl-leaflet")
        .then(({ maplibreGL }) => {
          if (disposed) return;
          const gl = maplibreGL({ style: GEO_VECTOR_STYLE_URL, attributionControl: { customAttribution: GEO_VECTOR_ATTRIBUTION } });
          gl.addTo(map); // throws when WebGL is unavailable
          layer = gl;
          const glMap = gl.getMaplibreMap();
          let drawn = false;
          glMap.once("load", () => {
            drawn = true;
          });
          // A broken style or unreachable server shows up as an error before the first draw.
          glMap.on("error", () => {
            if (!drawn && !disposed) setBase("raster");
          });
          timer = window.setTimeout(() => {
            if (!drawn && !disposed) setBase("raster");
          }, VECTOR_GIVE_UP_MS);
        })
        .catch(() => {
          if (!disposed) setBase("raster");
        });
    } else {
      let loaded = 0;
      let errors = 0;
      const tiles = L.tileLayer(GEO_RASTER_FALLBACK.url, {
        attribution: GEO_RASTER_FALLBACK.attribution,
        maxNativeZoom: GEO_RASTER_FALLBACK.maxNativeZoom,
        maxZoom: GEO_MAP_MAX_ZOOM,
        referrerPolicy: GEO_RASTER_FALLBACK.referrerPolicy,
      });
      tiles.on("tileload", () => loaded++);
      tiles.on("tileerror", () => {
        errors++;
        if (loaded === 0 && errors >= TILE_GIVE_UP_ERRORS) setOffline(true);
      });
      tiles.addTo(map);
      layer = tiles;
      timer = window.setTimeout(() => {
        if (loaded === 0) setOffline(true);
      }, TILE_GIVE_UP_MS);
    }

    return () => {
      disposed = true;
      window.clearTimeout(timer);
      if (layer) {
        try {
          layer.remove();
        } catch {
          // a half-initialised GL layer may throw on removal
        }
      }
    };
  }, [ready, base]);

  // Interaction on/off (the guess map locks after submitting).
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const handlers = [map.dragging, map.touchZoom, map.scrollWheelZoom, map.doubleClickZoom, map.boxZoom, map.keyboard];
    for (const h of handlers) {
      if (interactive) h.enable();
      else h.disable();
    }
    boxRef.current?.classList.toggle("cursor-crosshair", interactive);
  }, [ready, interactive]);

  // Zoom to the focus points (e.g. the answer and every guess at the reveal).
  useEffect(() => {
    const map = mapRef.current;
    const L = libRef.current;
    if (!ready || !map || !L || !focus?.length) return;
    if (focus.length === 1) {
      map.setView([focus[0].lat, focus[0].lng], 5, { animate: false });
    } else {
      const ref = focus[0].lng;
      const pts = focus.map((p) => L.latLng(p.lat, shortestLineEnd(ref, p.lng)));
      map.fitBounds(L.latLngBounds(pts), { padding: [36, 36], maxZoom: FIT_MAX_ZOOM, animate: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, focusKey]);

  // Pins and dashed guess → answer lines.
  const drawKey = JSON.stringify([markers, lines]);
  useEffect(() => {
    const L = libRef.current;
    const group = drawRef.current;
    if (!ready || !L || !group) return;
    group.clearLayers();
    for (const line of lines) {
      const endLng = shortestLineEnd(line.from.lng, line.to.lng);
      const style = { color: line.color, weight: 3, opacity: 0.95, dashArray: "6 7", lineCap: "round" as const, interactive: false };
      L.polyline(
        [
          [line.from.lat, line.from.lng],
          [line.to.lat, endLng],
        ],
        style,
      ).addTo(group);
      // Crossing the date line: draw the same segment again ending at the real pin.
      if (endLng !== line.to.lng) {
        const shift = line.to.lng - endLng;
        L.polyline(
          [
            [line.from.lat, line.from.lng + shift],
            [line.to.lat, line.to.lng],
          ],
          style,
        ).addTo(group);
      }
    }
    for (const m of markers) {
      const { html, size } = pinHtml(m);
      L.marker([m.lat, m.lng], {
        icon: L.divIcon({ html, className: "", iconSize: [size, size], iconAnchor: [size / 2, size] }),
        interactive: false,
        keyboard: false,
        zIndexOffset: m.kind === "answer" ? 1000 : m.kind === "mine" ? 500 : 0,
      }).addTo(group);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, drawKey]);

  // Tile servers unreachable: drop Leaflet and show the offline map.
  useEffect(() => {
    if (!offline) return;
    mapRef.current?.remove();
    mapRef.current = null;
  }, [offline]);

  if (offline) return <WorldMapSvg {...props} />;

  const zoomBy = (delta: number) => {
    const map = mapRef.current;
    if (!map) return;
    const next = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), Math.round((zoomTarget.current ?? map.getZoom()) + delta)));
    zoomTarget.current = next;
    map.setZoom(next);
  };
  return (
    <div className={cn("relative isolate overflow-hidden rounded-2xl border border-white/10 bg-[#aad3df]", className)}>
      <div
        ref={boxRef}
        className={cn("w-full bg-[#aad3df]", interactive && "touch-none")}
        style={{ aspectRatio: `1 / ${aspect}` }}
        role={interactive ? "application" : "img"}
        aria-label={ariaLabel}
        data-map="tiles"
        data-base={base}
      />
      {interactive && (
        <div className="absolute right-2 top-2 z-[1000] flex flex-col gap-1.5">
          {[
            { label: "放大", text: "＋", act: () => zoomBy(1) },
            { label: "縮小", text: "－", act: () => zoomBy(-1) },
            {
              label: "看全世界",
              text: "🌐",
              act: () =>
                mapRef.current?.fitBounds(
                  [
                    [-50, -170],
                    [70, 170],
                  ],
                  { animate: true },
                ),
            },
          ].map((b) => (
            <button
              key={b.label}
              type="button"
              aria-label={b.label}
              onClick={b.act}
              className="flex h-10 w-10 items-center justify-center self-end rounded-xl border border-white/20 bg-slate-900/85 text-lg font-black text-white shadow active:scale-95"
            >
              {b.text}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
