/**
 * Which Street View source 環遊世界猜猜看 uses (shared by server routes,
 * the host screen and the engine's location dealer).
 *
 * - `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` set → official Maps JavaScript API.
 * - otherwise → keyless panoramas via `/api/sv/*` (on by default).
 * - `NEXT_PUBLIC_GEO_STREETVIEW=off` → no Street View; Wikimedia photos only.
 */
export type GeoStreetViewSource = "google-key" | "keyless" | "off";

export function geoStreetViewSource(): GeoStreetViewSource {
  const flag = (process.env.NEXT_PUBLIC_GEO_STREETVIEW ?? "").trim().toLowerCase();
  if (["off", "0", "false", "no"].includes(flag)) return "off";
  if ((process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? "").trim()) return "google-key";
  return "keyless";
}

export function geoKeylessStreetViewEnabled(): boolean {
  return geoStreetViewSource() === "keyless";
}
