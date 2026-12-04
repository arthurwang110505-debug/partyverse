import { describe, expect, it } from "vitest";
import { databaseRoundTrip, testRoom } from "@/test/fixtures";
import {
  advanceRoomSession,
  endRoomGame,
  leaveRoomSession,
  returnRoomToLobby,
  startRoomGame,
  startRoomSession,
} from "@/lib/gameSession";
import { buildPlaylist, toSessionPlan } from "@/lib/playlist";
import { normalizeRawRoom } from "@/lib/roomData";
import { sessionClock, sessionClockLabel } from "@/lib/sessionClock";
import type { PlayModeId, Room } from "@/types";

/**
 * Regression: in Firebase mode, transactions receive the *raw* snapshot. RTDB
 * drops empty arrays/objects, so `sessionPlan.played: []` and a lobby's
 * `gameState: {}` vanish — and "前往下一款" crashed with
 * "Cannot read properties of undefined (reading 'includes')".
 */
const MODES: PlayModeId[] = ["flash", "standard", "marathon", "battle"];

/** What the next transaction callback is handed after the write is stored. */
const stored = (room: Room): Room => databaseRoundTrip(room);
/** One transaction, exactly like RoomContext does it. */
const transact = (room: Room, apply: (current: Room) => Room | null): Room => {
  const next = apply(normalizeRawRoom(stored(room), room.id));
  if (!next) throw new Error("transaction aborted");
  return stored(next);
};

function sessionRoom(mode: PlayModeId): Room {
  const plan = toSessionPlan(buildPlaylist({ mode, playerCount: 4, random: () => 0.42 }));
  const base = testRoom(plan.entries[0].gameId, 4);
  return startRoomSession(base, plan);
}

describe.each(MODES)("random session over a Realtime Database round trip (%s)", (mode) => {
  it("plays every game in the playlist and ends the session", () => {
    let room = sessionRoom(mode);
    const total = room.sessionPlan!.entries.length;
    expect(total).toBeGreaterThanOrEqual(mode === "battle" ? 8 : 1);
    const played: string[] = [];

    for (let index = 0; index < total; index += 1) {
      const gameId = room.gameId;
      expect(normalizeRawRoom(room, room.id).sessionPlan?.entries[0]?.gameId).toBe(gameId);
      room = transact(room, (current) => startRoomGame(current));
      expect(room.status).toBe("PLAYING");
      room = transact(room, (current) => endRoomGame(current));
      expect(room.status).toBe("RESULTS");
      room = transact(room, (current) => advanceRoomSession(current));
      played.push(gameId);
      const plan = normalizeRawRoom(room, room.id).sessionPlan!;
      expect(plan.played).toEqual(played);
      if (index < total - 1) {
        expect(room.status).toBe("LOBBY");
        expect(room.gameId).toBe(plan.entries[0].gameId);
      }
    }

    const plan = normalizeRawRoom(room, room.id).sessionPlan!;
    expect(plan.entries).toEqual([]);
    expect(plan.completedAt).toBeTypeOf("number");
    expect(room.status).toBe("RESULTS");
  });

  it("game logic tolerates a raw snapshot even without normalisation", () => {
    const room = sessionRoom(mode);
    const raw = stored(room);
    expect(raw.sessionPlan?.played).toBeUndefined();
    expect(raw.gameState).toBeUndefined();
    expect(() => returnRoomToLobby(raw, "bombcountdown")).not.toThrow();
    expect(() => leaveRoomSession(raw, "bombcountdown")).not.toThrow();
    if (mode !== "battle") {
      const skipped = advanceRoomSession(raw)!;
      expect(skipped.sessionPlan?.played).toEqual([room.gameId]);
    }
    const results = stored(endRoomGame(stored(startRoomGame(normalizeRawRoom(raw, raw.id)))));
    expect(results.sessionPlan?.played).toBeUndefined();
    expect(advanceRoomSession(results)?.sessionPlan?.played).toEqual([room.gameId]);
  });
});

describe("normalizeRawRoom", () => {
  it("keeps every stored field while filling the holes RTDB leaves", () => {
    const room = sessionRoom("standard");
    const raw = { ...stored(room), lastRelayAt: 123, somethingNew: { kept: true } } as Room;
    const normalized = normalizeRawRoom(raw, room.id) as Room & { somethingNew?: unknown };
    expect(normalized.gameState).toEqual({});
    expect(normalized.sessionPlan?.played).toEqual([]);
    expect(normalized.lastRelayAt).toBe(123);
    expect(normalized.somethingNew).toEqual({ kept: true });
    expect(normalized.players).toEqual(raw.players);
  });

  it("drops an unusable session plan instead of crashing", () => {
    const raw = { ...stored(testRoom()), sessionPlan: { mode: "nope" } } as unknown as Room;
    expect(normalizeRawRoom(raw, "ABCD").sessionPlan).toBeUndefined();
  });
});

describe("time-box session clock", () => {
  it("starts counting at the first game, survives storage and freezes when the session ends", () => {
    let room = sessionRoom("flash");
    expect(room.sessionPlan?.clockStartedAt).toBeUndefined();
    expect(sessionClock(normalizeRawRoom(room, room.id).sessionPlan, 5_000)?.pending).toBe(true);

    const t0 = 1_000_000;
    room = transact(room, (current) => startRoomGame(current, t0));
    expect(normalizeRawRoom(room, room.id).sessionPlan?.clockStartedAt).toBe(t0);

    const live = sessionClock(normalizeRawRoom(room, room.id).sessionPlan, t0 + 65_000)!;
    expect(live).toMatchObject({ pending: false, remainingMs: 3 * 60_000 - 65_000, overtimeMs: 0 });
    expect(sessionClockLabel(live)).toBe("剩 1:55");

    // Later games keep the original start.
    room = transact(room, (current) => endRoomGame(current, t0 + 90_000));
    room = transact(room, (current) => advanceRoomSession(current, t0 + 95_000));
    if (room.status === "LOBBY") {
      room = transact(room, (current) => startRoomGame(current, t0 + 120_000));
      expect(normalizeRawRoom(room, room.id).sessionPlan?.clockStartedAt).toBe(t0);
    }

    // Running out of time only turns the clock into overtime.
    const over = sessionClock(normalizeRawRoom(room, room.id).sessionPlan, t0 + 3 * 60_000 + 83_000)!;
    expect(over).toMatchObject({ remainingMs: 0, overtimeMs: 83_000 });
    expect(sessionClockLabel(over)).toBe("超時 +1:23");
  });

  it("a new draw resets the clock", () => {
    const started = startRoomGame(sessionRoom("standard"), 42);
    expect(started.sessionPlan?.clockStartedAt).toBe(42);
    const redraw = startRoomSession(endRoomGame(started), toSessionPlan(buildPlaylist({ mode: "standard", playerCount: 4 })));
    expect(redraw.sessionPlan?.clockStartedAt).toBeUndefined();
  });

  it("battle mode has no clock", () => {
    const room = startRoomGame(sessionRoom("battle"), 42);
    expect(room.sessionPlan?.clockStartedAt).toBeUndefined();
    expect(sessionClock(room.sessionPlan, 100)).toBeNull();
  });
});
