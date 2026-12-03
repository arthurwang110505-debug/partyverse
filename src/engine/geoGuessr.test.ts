import { describe, expect, it, vi } from "vitest";
import type { Room } from "@/types";
import { advanceRoomGame, applyRoomAction, startRoomGame } from "@/lib/gameSession";
import { hydrateGameState, splitSecrets, viewGameState } from "@/lib/privateState";
import { normalizeGameState } from "./state";
import { assertUniqueIds } from "@/lib/contentAudit";
import { testRoom } from "@/test/fixtures";
import { getGameEngine } from "./index";
import { GEO_LOCATIONS, GEO_PHOTO_LOCATIONS } from "./geoLocations";
import { GEO_PHOTO_SPOTS } from "./geoPhotoSpots";
import { geoStreetViewSource } from "@/lib/geoStreetView";
import { GEO_DEFAULT_SECONDS, GEO_GAME_ID, GEO_MAX_SECONDS, guessTime, geoLocationPool, geoPoints, haversineKm, roundPhoto, wrapLng, type GeoGameState } from "./geoGuessr";
import { fitView, fromMap, toMap } from "@/components/geo/WorldMapSvg";
import {
  GEO_MAP_HOSTS,
  GEO_MAP_MAX_ZOOM,
  GEO_RASTER_FALLBACK,
  GEO_VECTOR_ATTRIBUTION,
  GEO_VECTOR_STYLE_URL,
  shortestLineEnd,
} from "@/components/geo/mapTiles";
import { visibleHintCount } from "@/components/geo/geoUi";
import { GAMES } from "@/constants/games";
import { GAME_GUIDES } from "@/constants/gameGuides";

const T0 = 1_700_000_000_000;

function phaseOf(room: Room) {
  return { gameId: room.gameId, phase: room.gameState?.phase, round: room.gameState?.currentRound, startedAt: room.startedAt };
}

function full(room: Room): GeoGameState {
  return hydrateGameState(room.gameState as Record<string, unknown>, room.privateHost ?? null) as unknown as GeoGameState;
}

function players(room: Room): string[] {
  return Object.keys(room.players).filter((id) => room.players[id].role !== "display");
}

/** Start a room and clear the rules briefing. */
function started(count = 4, settings: Partial<Room["settings"]> = {}): { room: Room; now: number } {
  const base = testRoom(GEO_GAME_ID, count);
  base.settings = { ...base.settings, ...settings };
  let room = startRoomGame(base, T0);
  for (const id of players(room)) room = applyRoomAction(room, id, { type: "readyRules" }, phaseOf(room), T0);
  expect(room.gameState.phase).toBe("guessing");
  return { room, now: T0 };
}

describe("geoguessr: maths", () => {
  it("measures great-circle distances", () => {
    const taipei = { lat: 25.033, lng: 121.5654 };
    const tokyo = { lat: 35.6762, lng: 139.6503 };
    expect(haversineKm(taipei, taipei)).toBe(0);
    expect(haversineKm(taipei, tokyo)).toBeGreaterThan(2050);
    expect(haversineKm(taipei, tokyo)).toBeLessThan(2150);
    // Across the antimeridian is short, not the long way round.
    expect(haversineKm({ lat: 0, lng: 179.5 }, { lat: 0, lng: -179.5 })).toBeLessThan(120);
  });

  it("scores 100 on the spot and falls off with distance", () => {
    expect(geoPoints(0)).toBe(100);
    expect(geoPoints(1000)).toBe(51);
    expect(geoPoints(20000)).toBe(0);
    expect(geoPoints(100)).toBeGreaterThan(geoPoints(500));
    expect(geoPoints(Number.NaN)).toBe(0);
  });

  it("wraps longitudes and round-trips the map projection", () => {
    expect(wrapLng(190)).toBe(-170);
    expect(wrapLng(-190)).toBe(170);
    const p = { lat: 25.04, lng: 121.5 };
    const back = fromMap(toMap(p).x, toMap(p).y);
    expect(back.lat).toBeCloseTo(p.lat, 6);
    expect(back.lng).toBeCloseTo(p.lng, 6);
    const v = fitView([p, { lat: 35.6, lng: 139.7 }], 0.5);
    expect(v.w).toBeLessThan(1000);
    expect(toMap(p).x).toBeGreaterThanOrEqual(v.x);
    expect(toMap(p).x).toBeLessThanOrEqual(v.x + v.w);
  });

  it("draws guess lines the short way round and uses keyless, non-Google street maps", () => {
    expect(shortestLineEnd(139.7, -157.8)).toBeCloseTo(202.2); // Tokyo → Honolulu over the Pacific
    expect(shortestLineEnd(-157.8, 139.7)).toBeCloseTo(-220.3);
    expect(shortestLineEnd(2.3, 121.5)).toBeCloseTo(121.5);
    // Non-Google, keyless base maps that reach street level (CARTO now needs a key).
    expect(GEO_VECTOR_STYLE_URL).toBe("https://tiles.openfreemap.org/styles/liberty");
    expect(GEO_RASTER_FALLBACK.url).toBe("https://tile.openstreetmap.org/{z}/{x}/{y}.png");
    for (const url of [GEO_VECTOR_STYLE_URL, GEO_RASTER_FALLBACK.url]) {
      expect(url).not.toMatch(/key=|token=|google|cartocdn|arcgis/i);
      expect(GEO_MAP_HOSTS).toContain(new URL(url.replace(/[{}]/g, "")).host);
    }
    expect(GEO_MAP_MAX_ZOOM).toBeGreaterThanOrEqual(18);
    expect(GEO_RASTER_FALLBACK.referrerPolicy).toBe("strict-origin-when-cross-origin");
    expect(GEO_VECTOR_ATTRIBUTION).toContain("OpenStreetMap");
    expect(GEO_RASTER_FALLBACK.attribution).toContain("OpenStreetMap");
  });

  it("reveals one more fallback hint every third of the round", () => {
    expect(visibleHintCount(45, 45)).toBe(1);
    expect(visibleHintCount(29, 45)).toBe(2);
    expect(visibleHintCount(14, 45)).toBe(3);
    expect(visibleHintCount(0, 45)).toBe(3);
  });
});

describe("geoguessr: content", () => {
  it("has a valid, unique location bank", () => {
    assertUniqueIds(GEO_LOCATIONS.map((l) => l.id), "geo locations");
    expect(GEO_LOCATIONS.length).toBeGreaterThanOrEqual(40);
    for (const loc of GEO_LOCATIONS) {
      expect(Math.abs(loc.lat)).toBeLessThanOrEqual(90);
      expect(Math.abs(loc.lng)).toBeLessThanOrEqual(180);
      expect(loc.hints).toHaveLength(3);
      // Fallback hints must not give the place away by name.
      const city = loc.name.split("・")[0];
      for (const hint of loc.hints) expect(hint, `${loc.id} hint names the city`).not.toContain(city);
    }
  });

  it("has a keyless photo for well over a hundred places, with attribution", () => {
    expect(GEO_PHOTO_LOCATIONS.length).toBeGreaterThanOrEqual(100);
    for (const loc of GEO_PHOTO_LOCATIONS) {
      for (const photo of loc.photos ?? []) {
        expect(photo.url, loc.id).toMatch(/^https:\/\/[a-z]+\.wikimedia\.org\//);
        expect(photo.page, loc.id).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
        expect(photo.credit.trim(), `${loc.id} credit`).not.toBe("");
        expect(photo.license, `${loc.id} licence`).toMatch(/^(CC|Public domain|PD|GFDL|FAL|Attribution|No restrictions)/i);
        expect(photo.credit, `${loc.id} credit has markup`).not.toMatch(/[<>]/);
      }
    }
  });

  it("folds landmark photos into the nearby hand-written city spot instead of duplicating it", () => {
    const total = GEO_LOCATIONS.reduce((n, loc) => n + (loc.photos?.length ?? 0), 0);
    expect(total).toBe(GEO_PHOTO_SPOTS.reduce((n, loc) => n + (loc.photos?.length ?? 0), 0));
    for (let i = 0; i < GEO_LOCATIONS.length; i++) {
      for (let j = i + 1; j < GEO_LOCATIONS.length; j++) {
        const a = GEO_LOCATIONS[i];
        const b = GEO_LOCATIONS[j];
        if (a.id.startsWith("w") && b.id.startsWith("w")) continue; // two landmarks in one city is fine
        if (a.country !== b.country) continue;
        expect(haversineKm(a, b), `${a.name} / ${b.name}`).toBeGreaterThan(5);
      }
    }
  });

  it("deals every location with Street View, and only photo locations with it switched off", () => {
    expect(geoLocationPool(false)).toBe(GEO_PHOTO_LOCATIONS);
    expect(geoLocationPool(true)).toBe(GEO_LOCATIONS);
    expect(geoStreetViewSource()).toBe("keyless");
    vi.stubEnv("NEXT_PUBLIC_GEO_STREETVIEW", "off");
    try {
      expect(geoStreetViewSource()).toBe("off");
      const { room } = started(3, { rounds: 8 });
      const s = full(room);
      for (const id of s.locationOrder) expect(GEO_PHOTO_LOCATIONS.some((l) => l.id === id), id).toBe(true);
      expect(roundPhoto(s)).toEqual(s.location.photos?.[s.photoIndex]);
      expect(roundPhoto(s)).not.toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("is listed with rules and a guide", () => {
    const game = GAMES.find((g) => g.id === GEO_GAME_ID);
    expect(game?.name).toBe("環遊世界猜猜看");
    expect(game?.nameEn).toBe("GeoGuess");
    expect(GAME_GUIDES[GEO_GAME_ID]?.scoring).toContain("100");
  });
});

describe("geoguessr: engine", () => {
  it("scores each locked-in guess by distance and reveals early when everyone guessed", () => {
    const start = started(3, { rounds: 2, timer: 45 });
    let room = start.room;
    const now = start.now;
    const answer = full(room).location;
    const [a, b, c] = players(room);
    room = applyRoomAction(room, a, { type: "guess", lat: answer.lat, lng: answer.lng }, phaseOf(room), now);
    // A second guess from the same player is ignored.
    room = applyRoomAction(room, a, { type: "guess", lat: -answer.lat, lng: answer.lng + 90 }, phaseOf(room), now);
    room = applyRoomAction(room, b, { type: "guess", lat: answer.lat + 9, lng: answer.lng }, phaseOf(room), now);
    expect(full(room).phase).toBe("guessing");
    room = applyRoomAction(room, c, { type: "guess", lat: -answer.lat, lng: answer.lng + 180 }, phaseOf(room), now);

    const s = full(room);
    expect(s.phase).toBe("reveal");
    expect(s.roundPoints[a]).toBe(100);
    expect(s.distances[a]).toBe(0);
    expect(s.distances[b]).toBeGreaterThan(950);
    expect(s.distances[b]).toBeLessThan(1050);
    expect(s.roundPoints[b]).toBeGreaterThan(45);
    expect(s.roundPoints[b]).toBeLessThan(55);
    expect(s.roundPoints[c]).toBe(0); // antipode
    expect(s.currentScores[a]).toBe(100);
    expect(s.usedPromptIds).toEqual([answer.id]);
  });

  it("rejects malformed guesses", () => {
    const { room, now } = started(3);
    const [a] = players(room);
    for (const bad of [
      { type: "guess", lat: 91, lng: 0 },
      { type: "guess", lat: Number.NaN, lng: 0 },
      { type: "guess", lat: "25", lng: 121 },
      { type: "pin", lat: 0, lng: 0 },
    ]) {
      const next = applyRoomAction(room, a, bad, phaseOf(room), now);
      expect(full(next).guesses[a]).toBeUndefined();
    }
  });

  it("gives no points to players who never guess and finishes after the set rounds", () => {
    let { room, now } = started(4, { rounds: 2, timer: 20 });
    const [a] = players(room);
    for (let i = 0; i < 200 && room.status !== "RESULTS"; i++) {
      const s = full(room);
      if (s.phase === "guessing" && !s.guesses[a]) {
        room = applyRoomAction(room, a, { type: "guess", lat: s.location.lat + 0.5, lng: s.location.lng }, phaseOf(room), now);
      }
      now += 1000;
      room = advanceRoomGame(room, now);
    }
    expect(room.status).toBe("RESULTS");
    const s = full(room);
    expect(s.currentRound).toBe(2);
    expect(s.currentScores[a]).toBeGreaterThan(180);
    for (const id of players(room).slice(1)) expect(s.currentScores[id]).toBe(0);
    expect(s.winnerId).toBe(a);
    expect(s.usedPromptIds).toHaveLength(2);
    const summary = getGameEngine(GEO_GAME_ID)!.endGame({ ...room, gameState: s } as Room<any>);
    expect(summary.achievements.map((x) => x.id)).toEqual(["geo_master", "geo_pinpoint"]);
  });

  it("survives a database round trip that drops empty collections", () => {
    const { room } = started(3);
    const s = full(room) as unknown as Record<string, unknown>;
    const stripped = { ...s, guesses: undefined, distances: undefined, bestGuess: undefined };
    const normal = normalizeGameState(GEO_GAME_ID, stripped);
    expect(normal.guesses).toEqual({});
    expect(normal.distances).toEqual({});
    expect(normal.bestGuess).toBeNull();
  });
});

describe("geoguessr: round length", () => {
  it("gives players time to walk around on their phones", () => {
    const { room } = started(2);
    expect(guessTime(room)).toBe(GEO_DEFAULT_SECONDS);
    expect(room.gameState.timeLeft).toBeGreaterThanOrEqual(GEO_DEFAULT_SECONDS - 1);
    expect(guessTime({ settings: { ...room.settings, timer: 999 } })).toBe(GEO_MAX_SECONDS);
  });
});

describe("geoguessr: secrets", () => {
  it("keeps the answer and the deck off phones until the reveal", () => {
    const { room } = started(3);
    const s = full(room) as unknown as Record<string, unknown>;
    const { publicState, hostSecrets } = splitSecrets(GEO_GAME_ID, s);
    expect(publicState.location).toBeUndefined();
    expect(publicState.locationOrder).toBeUndefined();
    expect(JSON.stringify(publicState)).not.toContain(String((s.location as { lat: number }).lat));
    expect(hostSecrets.location).toEqual(s.location);
    expect(hostSecrets.locationOrder).toEqual(s.locationOrder);
    // usedPromptIds only lists revealed places, so it cannot leak the current one.
    expect(publicState.usedPromptIds).toEqual([]);

    const phone = viewGameState({ ...room, gameState: publicState } as Room, "p2");
    expect(phone.location).toBeUndefined();
    // Phones explore the scene themselves: they get its opaque id, never the name.
    const loc = s.location as { id: string; name: string; country: string };
    expect(phone.sceneId).toBe(loc.id);
    expect(phone.sceneId).toMatch(/^[gw]\d+$/);
    expect(JSON.stringify(publicState)).not.toContain(loc.name);

    const revealed = splitSecrets(GEO_GAME_ID, { ...s, phase: "reveal" });
    expect(revealed.publicState.location).toEqual(s.location);
    expect(revealed.publicState.locationOrder).toBeUndefined();
  });
});
