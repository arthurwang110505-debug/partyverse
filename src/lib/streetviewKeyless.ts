/**
 * Keyless Google Street View (server only), adapted from the uploaded
 * WorldGuessr clone (`clone-worldguessr-website.zip`).
 *
 * It talks to the same internal endpoints the Maps JS API uses
 * (`MapsJsInternalService` + `streetviewpixels-pa`) instead of the paid,
 * key-gated public API. These endpoints are undocumented: Google can change or
 * block them at any time, and using them outside the official API is against
 * the Google Maps Platform terms. Set `NEXT_PUBLIC_GEO_STREETVIEW=off` to turn
 * this off; the game then plays with Wikimedia photos.
 */

const RPC = "https://maps.googleapis.com/$rpc/google.internal.maps.mapsjs.v1.MapsJsInternalService";
const TIMEOUT_MS = 6_000;

export const PANO_ID_RE = /^[\w-]{10,64}$/;

export interface StreetViewLink {
  panoid: string;
  /** Compass bearing (degrees) from this panorama towards the linked one. */
  bearingDeg: number;
}

export interface PanoMeta {
  panoid: string;
  /** Size of the zoom-0 equirectangular image. */
  baseW: number;
  baseH: number;
  maxZ: number;
  /** Compass bearing of the image centre. */
  headingDeg: number;
  links: StreetViewLink[];
}

export interface PanoHit {
  panoid: string;
  lat: number;
  lng: number;
  heading: number;
}

async function rpc(method: string, body: unknown): Promise<unknown> {
  const res = await fetch(`${RPC}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json+protobuf" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`);
  return res.json();
}

/* The responses are positional protobuf-as-JSON arrays; walk them defensively. */
type Json = unknown;
function at(value: Json, ...path: number[]): Json {
  let cur = value;
  for (const i of path) {
    if (!Array.isArray(cur)) return undefined;
    cur = cur[i];
  }
  return cur;
}
const num = (value: Json): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

export function bearingDeg(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = Math.PI / 180;
  const p1 = lat1 * rad;
  const p2 = lat2 * rad;
  const dl = (lng2 - lng1) * rad;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/**
 * Nearest official (Google-captured, outdoor road) panorama within `radiusM`.
 * Resolves null when there is no coverage; rejects when Google can't be reached.
 */
export async function findPano(lat: number, lng: number, radiusM: number): Promise<PanoHit | null> {
  const data = await rpc("SingleImageSearch", [
    ["apiv3", null, null, null, "US", null, null, null, null, null, [[false]]],
    [[null, null, lat, lng], radiusM],
    [null, null, null, null, null, null, null, null, [2], null, [[[2, true, 2]]]],
    [[1, 2, 3, 4, 8, 6]],
  ]);
  return parseSearch(data, lat, lng);
}

export function parseSearch(data: Json, lat: number, lng: number): PanoHit | null {
  const root = at(data, 1);
  const panoid = at(root, 1, 1);
  if (typeof panoid !== "string" || !PANO_ID_RE.test(panoid)) return null;
  const coords = at(root, 5, 0, 1, 0);
  return {
    panoid,
    lat: num(at(coords, 2)) ?? lat,
    lng: num(at(coords, 3)) ?? lng,
    heading: Math.round((num(at(root, 5, 0, 1, 2, 0)) ?? 0) * 10) / 10,
  };
}

export async function fetchPanoMeta(panoid: string): Promise<PanoMeta | null> {
  if (!PANO_ID_RE.test(panoid)) return null;
  try {
    const data = await rpc("GetMetadata", [
      ["apiv3", null, null, null, "US", null, null, null, null, null, [[0]]],
      ["en", "US"],
      [[[2, panoid]]],
      [[1, 2, 3, 4, 8, 6]],
    ]);
    return parseMeta(data, panoid);
  } catch {
    return null;
  }
}

export function parseMeta(data: Json, panoid: string): PanoMeta | null {
  const md = at(data, 1, 0);
  if (!Array.isArray(md)) return null;

  let baseW = 416;
  let baseH = 208;
  let maxZ = 4;
  const sizes = at(md, 2, 3, 0);
  if (Array.isArray(sizes) && sizes.length > 0) {
    const h = num(at(sizes, 0, 0, 0));
    const w = num(at(sizes, 0, 0, 1));
    const mz = sizes.length - 1;
    const lastH = num(at(sizes, mz, 0, 0));
    const lastW = num(at(sizes, mz, 0, 1));
    if (w && h && lastW === w * 2 ** mz && lastH === h * 2 ** mz) {
      baseW = w;
      baseH = h;
      maxZ = Math.min(5, mz);
    }
  }

  const pos = at(md, 5, 0, 1);
  const selfLat = num(at(pos, 0, 2)) ?? 0;
  const selfLng = num(at(pos, 0, 3)) ?? 0;
  const headingDeg = num(at(pos, 2, 0)) ?? 0;

  const neighbours = at(md, 5, 0, 3, 0);
  const roadLinks = at(md, 5, 0, 6);
  const links: StreetViewLink[] = [];
  const seen = new Set([panoid]);
  const add = (target: Json, bearing: number) => {
    if (typeof target !== "string" || !PANO_ID_RE.test(target) || seen.has(target)) return;
    seen.add(target);
    links.push({ panoid: target, bearingDeg: ((bearing % 360) + 360) % 360 });
  };

  // Road-connected links reference entries of the neighbour list.
  if (Array.isArray(neighbours) && Array.isArray(roadLinks)) {
    for (const link of roadLinks) {
      const idx = num(at(link, 0));
      if (idx === null || at(neighbours, idx, 0, 0) !== 2) continue;
      add(at(neighbours, idx, 0, 1), num(at(link, 1, 3)) ?? 0);
    }
  }
  // No explicit road links: fall back to the nearest official neighbours.
  if (links.length === 0 && Array.isArray(neighbours)) {
    for (const n of neighbours.slice(0, 8)) {
      const nLat = num(at(n, 2, 0, 2));
      const nLng = num(at(n, 2, 0, 3));
      if (at(n, 0, 0) !== 2 || nLat === null || nLng === null) continue;
      add(at(n, 0, 1), bearingDeg(selfLat, selfLng, nLat, nLng));
      if (links.length >= 4) break;
    }
  }

  return { panoid, baseW, baseH, maxZ, headingDeg, links };
}

/** Validated upstream URL for one 512×512 tile, or null if the params are bad. */
export function tileUpstreamUrl(panoid: string, z: string, x: string, y: string): string | null {
  if (!PANO_ID_RE.test(panoid) || !/^[0-5]$/.test(z) || !/^\d{1,3}$/.test(x) || !/^\d{1,3}$/.test(y)) return null;
  const zoom = Number(z);
  // At zoom z the image is at most 2^z × 2^(z-1) tiles (16384 px wide at z=5).
  if (Number(x) >= 2 ** (zoom + 1) || Number(y) >= 2 ** zoom) return null;
  return (
    "https://streetviewpixels-pa.googleapis.com/v1/tile?cb_client=apiv3" +
    `&panoid=${encodeURIComponent(panoid)}&output=tile&x=${Number(x)}&y=${Number(y)}&zoom=${zoom}&nbt=0&fover=2`
  );
}
