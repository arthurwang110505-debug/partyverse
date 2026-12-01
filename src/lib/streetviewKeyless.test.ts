import { describe, expect, it } from "vitest";
import { bearingDeg, parseMeta, parseSearch, tileUpstreamUrl } from "./streetviewKeyless";

const PANO = "AbCdEfGhIjKlMnOpQrStUv";
const NEXT = "ZyXwVuTsRqPoNmLkJiHgFe";
const SIDE = "Side_Street-0123456789";

describe("keyless street view: response parsing", () => {
  it("reads the pano id, position and heading from a search hit", () => {
    const root: unknown[] = [];
    root[1] = [2, PANO];
    root[5] = [[null, [[null, null, 48.85, 2.29], null, [123.45]]]];
    expect(parseSearch([null, root], 0, 0)).toEqual({ panoid: PANO, lat: 48.85, lng: 2.29, heading: 123.5 });
  });

  it("returns null for no coverage or a malformed id", () => {
    expect(parseSearch([[5, "no results"]], 1, 2)).toBeNull();
    expect(parseSearch([null, [null, [2, "bad id!"]]], 1, 2)).toBeNull();
    expect(parseSearch("garbage", 1, 2)).toBeNull();
  });

  it("reads tile sizes, heading and road links from metadata", () => {
    const md: unknown[] = [];
    md[2] = [null, null, null, [[[[208, 416]], [[416, 832]], [[832, 1664]], [[1664, 3328]]]]];
    md[5] = [[null, [[null, null, 10, 20], null, [90]], null, [[[[2, NEXT]], [[2, SIDE]], [[3, "user-photo-xyz123"]]]], null, null, [[0, [null, null, null, 15]], [2, [null, null, null, 200]], [1, [null, null, null, -90]]]]];
    expect(parseMeta([null, [md]], PANO)).toEqual({
      panoid: PANO,
      baseW: 416,
      baseH: 208,
      maxZ: 3,
      headingDeg: 90,
      links: [
        { panoid: NEXT, bearingDeg: 15 },
        { panoid: SIDE, bearingDeg: 270 },
      ],
    });
  });

  it("falls back to defaults and nearest neighbours when parts are missing", () => {
    const md: unknown[] = [];
    md[5] = [[null, [[null, null, 0, 0]], null, [[[[2, NEXT], null, [[null, null, 0.001, 0]]]]]]];
    const meta = parseMeta([null, [md]], PANO)!;
    expect(meta).toMatchObject({ baseW: 416, baseH: 208, maxZ: 4, headingDeg: 0 });
    expect(meta.links).toHaveLength(1);
    expect(meta.links[0].bearingDeg).toBeCloseTo(0, 3);
    expect(parseMeta(null, PANO)).toBeNull();
  });

  it("computes compass bearings", () => {
    expect(bearingDeg(0, 0, 1, 0)).toBeCloseTo(0);
    expect(bearingDeg(0, 0, 0, 1)).toBeCloseTo(90);
    expect(bearingDeg(0, 0, -1, 0)).toBeCloseTo(180);
    expect(bearingDeg(0, 0, 0, -1)).toBeCloseTo(270);
  });
});

describe("keyless street view: tile proxy", () => {
  it("only builds upstream URLs for valid tiles", () => {
    expect(tileUpstreamUrl(PANO, "2", "3", "1")).toBe(
      `https://streetviewpixels-pa.googleapis.com/v1/tile?cb_client=apiv3&panoid=${PANO}&output=tile&x=3&y=1&zoom=2&nbt=0&fover=2`,
    );
    expect(tileUpstreamUrl("short", "0", "0", "0")).toBeNull();
    expect(tileUpstreamUrl(`${PANO}&x=1`, "0", "0", "0")).toBeNull();
    expect(tileUpstreamUrl(PANO, "6", "0", "0")).toBeNull();
    expect(tileUpstreamUrl(PANO, "0", "2", "0")).toBeNull();
    expect(tileUpstreamUrl(PANO, "1", "0", "2")).toBeNull();
    expect(tileUpstreamUrl(PANO, "1", "-1", "0")).toBeNull();
  });
});
