import { NextRequest, NextResponse } from "next/server";
import { fetchPanoMeta, PANO_ID_RE } from "@/lib/streetviewKeyless";
import { geoKeylessStreetViewEnabled } from "@/lib/geoStreetView";

export const dynamic = "force-dynamic";

/** Tile layout, heading and walkable neighbours of one panorama. */
export async function GET(req: NextRequest) {
  if (!geoKeylessStreetViewEnabled()) return NextResponse.json({ error: "disabled" }, { status: 404 });
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!PANO_ID_RE.test(id)) return NextResponse.json({ error: "bad panoid" }, { status: 400 });
  const meta = await fetchPanoMeta(id);
  if (!meta) return NextResponse.json({ error: "metadata unavailable" }, { status: 404 });
  return NextResponse.json(meta, { headers: { "Cache-Control": "public, max-age=86400, s-maxage=86400" } });
}
