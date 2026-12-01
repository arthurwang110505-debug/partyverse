/**
 * Street View switch for 環遊世界猜猜看, shared by the server routes, the
 * phones and the engine's location dealer.
 *
 * - default → keyless walkable panoramas via /api/sv/* and /api/geo/scene.
 * - `NEXT_PUBLIC_GEO_STREETVIEW=off` → no Street View; Wikimedia photos only.
 */
export type GeoStreetViewSource = "keyless" | "off";

export function geoStreetViewSource(): GeoStreetViewSource {
  const flag = (process.env.NEXT_PUBLIC_GEO_STREETVIEW ?? "").trim().toLowerCase();
  return ["off", "0", "false", "no"].includes(flag) ? "off" : "keyless";
}

export function geoKeylessStreetViewEnabled(): boolean {
  return geoStreetViewSource() === "keyless";
}
