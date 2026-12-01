import { NextRequest, NextResponse } from "next/server";
import { tileUpstreamUrl } from "@/lib/streetviewKeyless";
import { geoKeylessStreetViewEnabled } from "@/lib/geoStreetView";

export const dynamic = "force-dynamic";

/**
 * Same-origin proxy for one panorama tile. WebGL needs CORS-clean images, and
 * the params are validated so this can't be used as an open proxy.
 */
export async function GET(req: NextRequest) {
  if (!geoKeylessStreetViewEnabled()) return new NextResponse("disabled", { status: 404 });
  const sp = req.nextUrl.searchParams;
  const url = tileUpstreamUrl(sp.get("panoid") ?? "", sp.get("z") ?? "", sp.get("x") ?? "", sp.get("y") ?? "");
  if (!url) return new NextResponse("bad tile params", { status: 400 });
  try {
    const upstream = await fetch(url, { signal: AbortSignal.timeout(8_000), cache: "no-store" });
    const type = upstream.headers.get("content-type") ?? "";
    if (!upstream.ok || !type.startsWith("image/")) {
      return new NextResponse("tile unavailable", { status: upstream.ok ? 404 : upstream.status });
    }
    return new NextResponse(await upstream.arrayBuffer(), {
      headers: { "Content-Type": type, "Cache-Control": "public, max-age=604800, s-maxage=604800, immutable" },
    });
  } catch {
    return new NextResponse("upstream error", { status: 502 });
  }
}
