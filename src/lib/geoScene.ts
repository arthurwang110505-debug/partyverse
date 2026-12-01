/** What a phone needs to show one round of 環遊世界猜猜看 — never the answer. */
export interface GeoSceneInfo {
  /** Walkable panorama to start from, or null when Street View is off / unreachable / absent. */
  pano: { panoid: string; heading: number } | null;
  /** Fallback photo (hot-linked from Wikimedia). */
  photo: { url: string; credit: string; license: string } | null;
  /** Last-resort clue cards; never name the place. */
  hints: string[];
}

export function geoSceneUrl(sceneId: string, photoIndex: number): string {
  return `/api/geo/scene?id=${encodeURIComponent(sceneId)}&photo=${photoIndex}`;
}
