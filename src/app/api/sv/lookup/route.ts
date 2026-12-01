import { NextRequest, NextResponse } from "next/server";
import { findPano } from "@/lib/streetviewKeyless";
import { geoKeylessStreetViewEnabled } from "@/lib/geoStreetView";

export const dynamic = "force-dynamic";

/** Search radii (m): try close to the spot first, then widen. */
const RADII = [300, 2_000, 10_000];

/** Nearest outdoor Street View panorama to `lat,lng` — no API key needed. */
export async function GET(req: NextRequest) {
  if (!geoKeylessStreetViewEnabled()) return NextResponse.json({ error: "disabled" }, { status: 404 });
  const lat = Number(req.nextUrl.searchParams.get("lat"));
  const lng = Number(req.nextUrl.searchParams.get("lng"));
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return NextResponse.json({ error: "bad coordinates" }, { status: 400 });
  }
  for (const radius of RADII) {
    let hit;
    try {
      hit = await findPano(lat, lng, radius);
    } catch {
      return NextResponse.json({ error: "street view unreachable" }, { status: 502 });
    }
    if (hit) {
      return NextResponse.json(hit, { headers: { "Cache-Control": "public, max-age=3600, s-maxage=86400" } });
    }
  }
  return NextResponse.json({ error: "no coverage" }, { status: 404, headers: { "Cache-Control": "public, s-maxage=3600" } });
}
