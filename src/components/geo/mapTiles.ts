/**
 * Detailed, keyless map tiles for 環遊世界猜猜看 (as in the uploaded
 * WorldGuessr clone): CARTO Voyager raster tiles on OpenStreetMap data —
 * roads, towns and labels all the way down to street level. No API key; the
 * attribution shown on the map is required.
 */
import { wrapLng } from "@/engine/geoGuessr";

export interface GeoTileSource {
  url: string;
  attribution: string;
  subdomains: string;
  /** Highest zoom the server has real tiles for; Leaflet upscales beyond it. */
  maxNativeZoom: number;
}

export const GEO_MAP_MAX_ZOOM = 18;

export const GEO_MAP_TILES: GeoTileSource = {
  url: "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png",
  subdomains: "abcd",
  attribution:
    '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions" target="_blank" rel="noreferrer">CARTO</a>',
  maxNativeZoom: 18,
};

/**
 * Longitude to draw a line's far end at so it takes the short way round
 * (Tokyo → Hawaii crosses the Pacific, not Asia and Europe).
 */
export function shortestLineEnd(fromLng: number, toLng: number): number {
  return fromLng + wrapLng(toLng - fromLng);
}
