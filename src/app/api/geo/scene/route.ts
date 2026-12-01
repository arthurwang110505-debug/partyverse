import { NextRequest, NextResponse } from "next/server";
import { geoLocationById } from "@/engine/geoLocations";
import { findPano } from "@/lib/streetviewKeyless";
import { geoKeylessStreetViewEnabled } from "@/lib/geoStreetView";
import type { GeoSceneInfo } from "@/lib/geoScene";

export const dynamic = "force-dynamic";

/** Search radii (m): try close to the spot first, then widen. */
const RADII = [300, 2_000, 10_000];

/**
 * Resolve a round's opaque scene id to what the phones render: the nearest
 * outdoor panorama, the fallback photo and the clue cards. Coordinates and
 * names stay on the server, so nothing on a phone spells out the answer.
 */
export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id") ?? "";
  const loc = /^[a-z]\d{1,4}$/.test(id) ? geoLocationById(id) : undefined;
  if (!loc) return NextResponse.json({ error: "unknown scene" }, { status: 404 });

  const photos = loc.photos ?? [];
  const index = Number(req.nextUrl.searchParams.get("photo"));
  const chosen = Number.isInteger(index) && index >= 0 && index < photos.length ? photos[index] : photos[0];

  let pano: GeoSceneInfo["pano"] = null;
  let reachable = true;
  if (geoKeylessStreetViewEnabled()) {
    for (const radius of RADII) {
      try {
        const hit = await findPano(loc.lat, loc.lng, radius);
        if (hit) {
          pano = { panoid: hit.panoid, heading: hit.heading };
          break;
        }
      } catch {
        reachable = false;
        break;
      }
    }
  }

  const body: GeoSceneInfo = {
    pano,
    photo: chosen ? { url: chosen.url, credit: chosen.credit, license: chosen.license } : null,
    hints: loc.hints,
  };
  // Cache found panoramas for a day; retry soon when Google couldn't be reached.
  const cache = pano ? "public, max-age=3600, s-maxage=86400" : reachable ? "public, s-maxage=3600" : "no-store";
  return NextResponse.json(body, { headers: { "Cache-Control": cache } });
}
