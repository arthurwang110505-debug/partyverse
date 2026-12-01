import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "./route";
import { GEO_LOCATIONS } from "@/engine/geoLocations";

const call = (query: string) => GET(new NextRequest(`http://localhost/api/geo/scene?${query}`));
const withPhotos = GEO_LOCATIONS.find((l) => (l.photos?.length ?? 0) > 1)!;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("/api/geo/scene", () => {
  it("resolves a scene to a panorama without leaking the answer", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json([null, [null, [2, "AbCdEfGhIjKlMnOpQrStUv"], null, null, null, [[null, [[null, null, 1, 2], null, [45]]]]]]),
    );
    vi.stubGlobal("fetch", fetchMock);
    const res = await call(`id=${withPhotos.id}&photo=1`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.pano).toEqual({ panoid: "AbCdEfGhIjKlMnOpQrStUv", heading: 45 });
    expect(body.photo.url).toBe(withPhotos.photos![1].url);
    expect(body.hints).toEqual(withPhotos.hints);
    const text = JSON.stringify(body);
    expect(text).not.toContain(withPhotos.name);
    expect(text).not.toContain(String(withPhotos.lat));
    // The server searched near the real coordinates.
    const sent = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(sent[1][0]).toEqual([null, null, withPhotos.lat, withPhotos.lng]);
    expect(res.headers.get("cache-control")).toContain("s-maxage=86400");
  });

  it("widens the search, then falls back to photo and hints when there is no coverage", async () => {
    const fetchMock = vi.fn(async () => Response.json([[5, "no results"]]));
    vi.stubGlobal("fetch", fetchMock);
    const body = await (await call(`id=${withPhotos.id}&photo=0`)).json();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(body.pano).toBeNull();
    expect(body.photo.url).toBe(withPhotos.photos![0].url);
  });

  it("stops at the first network error and doesn't cache it", async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    vi.stubGlobal("fetch", fetchMock);
    const res = await call(`id=${withPhotos.id}&photo=0`);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await res.json()).pano).toBeNull();
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("skips Street View when it is switched off, and rejects unknown ids", async () => {
    vi.stubEnv("NEXT_PUBLIC_GEO_STREETVIEW", "off");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const body = await (await call(`id=${withPhotos.id}&photo=0`)).json();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(body.pano).toBeNull();
    expect((await call("id=../etc")).status).toBe(404);
    expect((await call("id=z999")).status).toBe(404);
  });
});
