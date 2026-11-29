import { afterEach, describe, expect, it, vi } from "vitest";
import type { Room } from "@/types";
import { testRoom } from "@/test/fixtures";
import { isHiddenTimerPhase } from "@/components/game/HostShell";
import { getGameEngine } from "./index";
import { SIT_SECONDS, seatingOrder, type ChairsGameState } from "./musicalChairs";
import {
  LATE_FORGIVE_MS,
  MISS_STUN_MS,
  generateSpawns,
  type MoleSpawn,
  type MolesGameState,
} from "./whackMoles";

const T0 = 3_000_000_000_000;

function playing<T>(id: string, count = 4): Room<T> {
  const engine = getGameEngine(id)!;
  const room = testRoom(id, count) as unknown as Room<T>;
  room.gameState = engine.createGame(room) as T;
  room.gameState = engine.handlePlayerAction(room, "tv", { type: "skipRules" }) as T;
  return room;
}

/** A hunting state with a hand-made schedule, so timing is exact. */
function huntingRoom(spawns: MoleSpawn[], count = 4): Room<MolesGameState> {
  const room = playing<MolesGameState>("whackmoles", count);
  room.gameState = { ...room.gameState, phase: "hunting", timeLeft: 30, spawns };
  return room;
}

function at(ms: number) {
  vi.setSystemTime(ms);
}

afterEach(() => {
  vi.useRealTimers();
});

describe("whackmoles fairness: mashing must not beat aiming", () => {
  it("an empty whack costs a point (never below zero), resets the streak and stuns", () => {
    vi.useFakeTimers();
    const engine = getGameEngine("whackmoles")!;
    const room = huntingRoom([{ cell: 0, startAt: T0 + 1000, endAt: T0 + 2000 }]);

    at(T0 + 1100);
    room.gameState = engine.handlePlayerAction(room, "p1", { type: "whack", cell: 0 });
    expect(room.gameState.currentScores.p1).toBe(1);

    // p1 now whacks air: -1, streak 0, stunned.
    at(T0 + 3000);
    room.gameState = engine.handlePlayerAction(room, "p1", { type: "whack", cell: 5 });
    expect(room.gameState.currentScores.p1).toBe(0);
    expect(room.gameState.streaks.p1).toBe(0);
    expect(room.gameState.misses.p1).toBe(1);
    expect(room.gameState.stunnedUntil.p1).toBe(T0 + 3000 + MISS_STUN_MS);

    // While stunned, even a correct tap is ignored and nothing changes.
    const stunned = room.gameState;
    at(T0 + 3000 + MISS_STUN_MS - 1);
    expect(engine.handlePlayerAction(room, "p1", { type: "whack", cell: 5 })).toEqual(stunned);

    // After the stun another miss still cannot push the score below zero.
    at(T0 + 3000 + MISS_STUN_MS + 1);
    room.gameState = engine.handlePlayerAction(room, "p1", { type: "whack", cell: 5 });
    expect(room.gameState.currentScores.p1).toBe(0);
    expect(room.gameState.misses.p1).toBe(2);
  });

  it("losing a race to the same mole is 'too slow', not a miss", () => {
    vi.useFakeTimers();
    const engine = getGameEngine("whackmoles")!;
    const room = huntingRoom([{ cell: 4, startAt: T0 + 1000, endAt: T0 + 2000 }]);
    room.gameState = { ...room.gameState, currentScores: { ...room.gameState.currentScores, p2: 3 } };

    at(T0 + 1200);
    room.gameState = engine.handlePlayerAction(room, "p1", { type: "whack", cell: 4 });
    expect(room.gameState.spawns[0].hitBy).toBe("p1");
    const before = room.gameState;
    at(T0 + 1250);
    const after = engine.handlePlayerAction(room, "p2", { type: "whack", cell: 4, spawn: 0 });
    expect(after).toEqual(before);
    expect(after.currentScores.p2).toBe(3);
    expect(after.stunnedUntil.p2).toBeUndefined();
  });

  it("a hinted tap that arrives late (network lag) is forgiven, not penalized", () => {
    vi.useFakeTimers();
    const engine = getGameEngine("whackmoles")!;
    const room = huntingRoom([{ cell: 2, startAt: T0 + 1000, endAt: T0 + 2000 }]);
    room.gameState = { ...room.gameState, currentScores: { ...room.gameState.currentScores, p1: 4 } };
    at(T0 + 2000 + LATE_FORGIVE_MS - 100);
    const late = engine.handlePlayerAction(room, "p1", { type: "whack", cell: 2, spawn: 0 });
    expect(late.currentScores.p1).toBe(4);
    expect(late.misses.p1 ?? 0).toBe(0);
    expect(late.stunnedUntil.p1).toBeUndefined();
    expect(late.spawns[0].hitBy).toBeUndefined();
    // Without the hint (the phone saw nothing) the same tap is a miss.
    const miss = engine.handlePlayerAction(room, "p1", { type: "whack", cell: 2 });
    expect(miss.currentScores.p1).toBe(3);
  });

  it("an aiming player beats a masher who hammers every hole", () => {
    vi.useFakeTimers();
    const engine = getGameEngine("whackmoles")!;
    const spawns = generateSpawns(T0, 1, 30);
    const room = huntingRoom(spawns);

    // Masher: hits all 9 holes, one every 50ms, for the whole round.
    // Aimer: a human reacting 600ms after each mole appears.
    const events: Array<[number, string, number]> = [];
    for (let t = T0; t < T0 + 30_000; t += 450) {
      for (let c = 0; c < 9; c++) events.push([t + c * 50, "p1", c]);
    }
    for (const s of spawns) events.push([s.startAt + 600, "p2", s.cell]);
    events.sort((a, b) => a[0] - b[0]);
    for (const [t, id, cell] of events) {
      at(t);
      room.gameState = engine.handlePlayerAction(room, id, { type: "whack", cell });
    }
    const { currentScores } = room.gameState;
    expect(currentScores.p2).toBeGreaterThan(currentScores.p1);
    expect(currentScores.p2).toBeGreaterThanOrEqual(spawns.length / 2);
  });

  it("the stun clears between rounds", () => {
    vi.useFakeTimers();
    at(T0);
    const engine = getGameEngine("whackmoles")!;
    const room = huntingRoom([]);
    room.gameState = engine.handlePlayerAction(room, "p1", { type: "whack", cell: 1 });
    expect(room.gameState.stunnedUntil.p1).toBeGreaterThan(T0);
    room.gameState = { ...room.gameState, phase: "round_intro", timeLeft: 1 };
    room.gameState = engine.updateGameState(room);
    expect(room.gameState.phase).toBe("hunting");
    expect(room.gameState.stunnedUntil).toEqual({});
  });
});

describe("musicalchairs fairness: disconnected players and ties", () => {
  it("seatingOrder: tappers, then idle connected players, then disconnected players", () => {
    const order = seatingOrder(
      { survivors: ["a", "b", "c", "d", "e"], sitOrder: { c: 1, a: 2, e: 3 } },
      (id) => id !== "a" && id !== "b",
      () => 0,
    );
    // a tapped but dropped, so it ranks with the offline players.
    expect(order.slice(0, 2)).toEqual(["c", "e"]);
    expect(order[2]).toBe("d");
    expect(order.slice(3).sort()).toEqual(["a", "b"]);
  });

  it("idle connected players are tie-broken randomly, not by join order", () => {
    const losers = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const order = seatingOrder({ survivors: ["p1", "p2", "p3", "p4"], sitOrder: { p1: 1 } }, () => true);
      losers.add(order[order.length - 1]);
    }
    expect(losers.size).toBeGreaterThan(1);
    expect(losers.has("p1")).toBe(false);
  });

  it("a disconnected survivor is eliminated before a connected non-tapper and earns nothing", () => {
    const engine = getGameEngine("musicalchairs")!;
    const room = playing<ChairsGameState>("musicalchairs", 4);
    room.players.p1 = { ...room.players.p1, isConnected: false };
    room.gameState = { ...room.gameState, phase: "sit", timeLeft: SIT_SECONDS, sitOrder: { p2: 1, p3: 2 } };
    let next = room.gameState;
    for (let i = 0; i < SIT_SECONDS; i++) {
      next = engine.updateGameState(room);
      room.gameState = next;
    }
    expect(next.phase).toBe("round_reveal");
    expect(next.roundEliminatedId).toBe("p1");
    expect(next.survivors.sort()).toEqual(["p2", "p3", "p4"]);
    expect(next.currentScores.p1).toBe(0);
    expect(next.currentScores.p4).toBe(10);
  });

  it("disconnected players beyond the one eliminated stay in but earn no survival points", () => {
    const engine = getGameEngine("musicalchairs")!;
    const room = playing<ChairsGameState>("musicalchairs", 5);
    room.players.p1 = { ...room.players.p1, isConnected: false };
    room.players.p2 = { ...room.players.p2, isConnected: false };
    room.gameState = { ...room.gameState, phase: "sit", timeLeft: 1, sitOrder: { p3: 1, p4: 2, p5: 3 } };
    const next = engine.updateGameState(room);
    expect(["p1", "p2"]).toContain(next.roundEliminatedId);
    for (const id of ["p3", "p4", "p5"]) expect(next.currentScores[id]).toBe(10);
    expect(next.currentScores.p1 + next.currentScores.p2).toBe(0);
  });

  it("the final chair goes to the connected player even if the rival dropped after tapping first", () => {
    const engine = getGameEngine("musicalchairs")!;
    const room = playing<ChairsGameState>("musicalchairs", 3);
    room.players.p1 = { ...room.players.p1, isConnected: false };
    room.gameState = {
      ...room.gameState,
      phase: "sit",
      timeLeft: 1,
      currentRound: 2,
      totalRounds: 2,
      survivors: ["p1", "p2"],
      eliminatedPlayerIds: ["p3"],
      sitOrder: { p1: 1 },
    };
    const next = engine.updateGameState(room);
    expect(next.phase).toBe("result");
    expect(next.lastStandId).toBe("p2");
    expect(next.roundEliminatedId).toBe("p1");
  });

  it("the TV hides the musical-chairs countdown only while the music plays", () => {
    expect(isHiddenTimerPhase("musicalchairs", "music")).toBe(true);
    expect(isHiddenTimerPhase("musicalchairs", "sit")).toBe(false);
    expect(isHiddenTimerPhase("whackmoles", "hunting")).toBe(false);
    expect(isHiddenTimerPhase(undefined, "music")).toBe(false);
  });
});
