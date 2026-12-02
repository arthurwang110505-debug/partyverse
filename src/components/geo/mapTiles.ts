/**
 * Detailed, keyless map tiles for 環遊世界猜猜看 (the uploaded WorldGuessr
 * clones use the same providers):
 *
 * - 地圖: CARTO Voyager raster tiles on OpenStreetMap data — roads, towns and
 *   labels all the way down to street level.
 * - 衛星: Esri World Imagery with Esri's boundaries & place-name overlay.
 *
 * Neither needs an API key; both require the attribution shown on the map.
 */
import { wrapLng } from "@/engine/geoGuessr";

export type GeoTileLayerId = "map" | "satellite";

export interface GeoTileSource {
  url: string;
  attribution: string;
  subdomains?: string;
  /** Highest zoom the server has real tiles for; Leaflet upscales beyond it. */
  maxNativeZoom: number;
  opacity?: number;
}

export interface GeoTileLayer {
  id: GeoTileLayerId;
  label: string;
  /** Drawn bottom to top. */
  sources: GeoTileSource[];
}

export const GEO_MAP_MAX_ZOOM = 18;

export function geoTileLayers(): GeoTileLayer[] {
  return [
    {
      id: "map",
      label: "地圖",
      sources: [
        {
          url: "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png",
          subdomains: "abcd",
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions" target="_blank" rel="noreferrer">CARTO</a>',
          maxNativeZoom: 18,
        },
      ],
    },
    {
      id: "satellite",
      label: "衛星",
      sources: [
        {
          url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
          attribution: "Tiles &copy; Esri — Esri, Maxar, Earthstar Geographics",
          maxNativeZoom: 17,
        },
        {
          url: "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
          attribution: "",
          maxNativeZoom: 16,
          opacity: 0.9,
        },
      ],
    },
  ];
}

/**
 * Longitude to draw a line's far end at so it takes the short way round
 * (Tokyo → Hawaii crosses the Pacific, not Asia and Europe).
 */
export function shortestLineEnd(fromLng: number, toLng: number): number {
  const delta = wrapLng(toLng - fromLng);
  return fromLng + delta;
}
