/**
 * Base map for 環遊世界猜猜看 — non-Google, no API key, street-level detail.
 *
 * 1. OpenFreeMap "Liberty" vector style (OpenStreetMap data, rendered with
 *    MapLibre). Public instance: no keys, no registration, no request limits,
 *    commercial use allowed. Sharp at every zoom down to individual streets.
 * 2. Fallback when WebGL or OpenFreeMap is unavailable: the standard
 *    OpenStreetMap raster tiles (also keyless; they need a Referer header, so
 *    the layer forces `strict-origin-when-cross-origin`).
 * 3. Last resort, handled by WorldMap: the built-in offline SVG map.
 *
 * CARTO basemaps are not used: since 25 September 2026 they only serve an
 * "API KEY REQUIRED" image without a key.
 */
import { wrapLng } from "@/engine/geoGuessr";

/** Leaflet zoom 19 ≈ individual buildings. */
export const GEO_MAP_MAX_ZOOM = 19;

export const GEO_VECTOR_STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";
/** The style's sources carry their own attribution; this is shown if they don't. */
export const GEO_VECTOR_ATTRIBUTION =
  '<a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a> &copy; <a href="https://www.openmaptiles.org/" target="_blank" rel="noreferrer">OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';

export interface GeoRasterSource {
  url: string;
  attribution: string;
  /** Highest zoom the server has real tiles for; Leaflet upscales beyond it. */
  maxNativeZoom: number;
  referrerPolicy: Exclude<ReferrerPolicy, "">;
}

export const GEO_RASTER_FALLBACK: GeoRasterSource = {
  url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
  maxNativeZoom: 19,
  referrerPolicy: "strict-origin-when-cross-origin",
};

/** Hosts the map may load from — none of them Google, none needing a key. */
export const GEO_MAP_HOSTS = ["tiles.openfreemap.org", "tile.openstreetmap.org"];

/**
 * Longitude to draw a line's far end at so it takes the short way round
 * (Tokyo → Hawaii crosses the Pacific, not Asia and Europe).
 */
export function shortestLineEnd(fromLng: number, toLng: number): number {
  return fromLng + wrapLng(toLng - fromLng);
}
