import { afterEach, describe, expect, it, vi } from "vitest";
import type { Room } from "@/types";
import { startPlayingRoom, testRoom } from "@/test/fixtures";
import { applyRoomAction } from "@/lib/gameSession";
import { isHiddenTimerPhase } from "@/components/game/HostShell";
import { getGameEngine } from "./index";
import { MAX_TAP_LAG_MS, tapTime } from "./clock";
import { FIRST_CORRECT_BONUS, type BrainGameState } from "./brainTeaser";
import type { FollowGameState } from "./followMe";
import type { SongGameState } from "./song3Seconds";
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

// ---------------------------------------------------------------------------
// Phase 2: speed and ordering are judged by when the player tapped, not by
// when their write happened to land in the room.
// ---------------------------------------------------------------------------

describe("tapTime: trusting the phone's tap stamp within a tight window", () => {
  it("uses a plausible stamp and falls back to the apply time otherwise", () => {
    const now = 10_000;
    expect(tapTime({ at: 9_000 }, now)).toBe(9_000);
    expect(tapTime({ at: now - MAX_TAP_LAG_MS }, now)).toBe(now - MAX_TAP_LAG_MS);
    // Too old (back-dating) or too far in the future: ignore the claim.
    expect(tapTime({ at: now - MAX_TAP_LAG_MS - 1 }, now)).toBe(now);
    expect(tapTime({ at: now + 5_000 }, now)).toBe(now);
    // Small clock skew into the future is tolerated but capped at now.
    expect(tapTime({ at: now + 100 }, now)).toBe(now);
    // Missing / junk stamps (older clients) use the apply time.
    expect(tapTime({}, now)).toBe(now);
    expect(tapTime({ at: "9000" }, now)).toBe(now);
    expect(tapTime(null, now)).toBe(now);
    // Never earlier than the moment the window opened.
    expect(tapTime({ at: 8_500 }, now, 9_200)).toBe(9_200);
  });
});

describe("brainteaser: speed points and first-correct bonus follow the tap", () => {
  it("an earlier tap that arrives later still earns more speed points and the +5", () => {
    vi.useFakeTimers();
    at(T0);
    const engine = getGameEngine("brainteaser")!;
    const room = playing<BrainGameState>("brainteaser", 3);
    room.gameState = { ...room.gameState, questionStartedAt: T0 };
    const answer = room.gameState.riddle.answer;

    // p2 tapped at +3.8s and their write landed first, at +4s...
    at(T0 + 4_000);
    room.gameState = engine.handlePlayerAction(room, "p2", { type: "answer", choice: answer, at: T0 + 3_800 });
    // ...p1 tapped at +2.5s but a slow hop landed it at +4.4s.
    at(T0 + 4_400);
    room.gameState = engine.handlePlayerAction(room, "p1", { type: "answer", choice: answer, at: T0 + 2_500 });
    expect(room.gameState.roundPoints.p1).toBeGreaterThan(room.gameState.roundPoints.p2);
    const wrong = room.gameState.options.find((o) => o !== answer)!;
    room.gameState = engine.handlePlayerAction(room, "p3", { type: "answer", choice: wrong, at: T0 + 4_500 });

    expect(room.gameState.phase).toBe("reveal");
    const before = { p1: room.gameState.roundPoints.p1, p2: room.gameState.roundPoints.p2 };
    // Re-derive the expected bonus: p1 (earliest tap) gets +5, p2 does not.
    const total = Math.max(10, room.settings.timer ?? 20) * 1000;
    const speed = (ms: number) => Math.max(0, Math.round(10 * (1 - ms / total)));
    expect(before.p1).toBe(10 + speed(2_500) + FIRST_CORRECT_BONUS);
    expect(before.p2).toBe(10 + speed(3_800));
    expect(room.gameState.currentScores.p1).toBe(before.p1);
    expect(room.gameState.roundPoints.p3).toBe(0);
  });

  it("a retried transaction (same action applied later) scores identically", () => {
    vi.useFakeTimers();
    const now = T0;
    at(now);
    const base = startPlayingRoom(testRoom("brainteaser", 3), now);
    const answer = (base.privateHost?.riddle as { answer: string } | undefined)?.answer;
    expect(answer).toBeTruthy();
    const expected = {
      gameId: base.gameId,
      phase: base.gameState.phase,
      round: base.gameState.currentRound,
      startedAt: base.startedAt,
    };
    const action = { type: "answer", choice: answer, at: now + 1_500 };
    const score = (applyAt: number) => {
      at(applyAt);
      const room = applyRoomAction(base, "p1", action, expected, applyAt);
      return (room.gameState as { currentScores: Record<string, number> }).currentScores.p1;
    };
    // First attempt lands at +1.6s; a contended retry lands at +3.2s.
    expect(score(now + 1_600)).toBe(score(now + 3_200));
    expect(score(now + 1_600)).toBeGreaterThan(10);
  });
});

describe("followme: the crown and speed points follow the tap", () => {
  it("the earliest correct tap takes fastestId even when it arrives second", () => {
    vi.useFakeTimers();
    at(T0);
    const engine = getGameEngine("followme")!;
    const room = playing<FollowGameState>("followme", 3);
    room.gameState = { ...room.gameState, commandStartedAt: T0 };
    const command = room.gameState.command;

    at(T0 + 1_500);
    room.gameState = engine.handlePlayerAction(room, "p1", { type: "act", choice: command, at: T0 + 1_200 });
    expect(room.gameState.fastestId).toBe("p1");
    at(T0 + 1_700);
    room.gameState = engine.handlePlayerAction(room, "p2", { type: "act", choice: command, at: T0 + 600 });
    expect(room.gameState.fastestId).toBe("p2");
    expect(room.gameState.roundPoints.p2).toBeGreaterThan(room.gameState.roundPoints.p1);
  });
});

describe("song3seconds: the speed bonus follows the tap", () => {
  it("records the response time from the tap stamp", () => {
    vi.useFakeTimers();
    at(T0);
    const engine = getGameEngine("song3seconds")!;
    const room = playing<SongGameState>("song3seconds", 3);
    room.gameState = { ...room.gameState, phase: "answering", roundStartTime: T0, timeLeft: 8 };
    at(T0 + 3_000);
    const choice = room.gameState.currentSong.options[0];
    room.gameState = engine.handlePlayerAction(room, "p1", { type: "answer", choice, at: T0 + 1_400 });
    expect(room.gameState.answerTimes.p1).toBe(1_400);
  });
});

describe("whackmoles: a real hit is not lost to network lag", () => {
  it("judges the hit window at the tap, even when it is applied after the window closed", () => {
    vi.useFakeTimers();
    const engine = getGameEngine("whackmoles")!;
    const room = huntingRoom([{ cell: 6, startAt: T0 + 1_000, endAt: T0 + 2_000 }]);
    room.gameState = { ...room.gameState, roundStartedAt: T0 };
    // Tapped at +1.9s (in the window); a retried write applied it at +3.4s.
    at(T0 + 3_400);
    room.gameState = engine.handlePlayerAction(room, "p1", { type: "whack", cell: 6, at: T0 + 1_900 });
    expect(room.gameState.spawns[0].hitBy).toBe("p1");
    expect(room.gameState.currentScores.p1).toBe(1);
  });
});

describe("musicalchairs: seats are ranked by tap time, not arrival", () => {
  it("an earlier tap that arrives later still gets the better seat", () => {
    vi.useFakeTimers();
    at(T0);
    const engine = getGameEngine("musicalchairs")!;
    const room = playing<ChairsGameState>("musicalchairs", 3);
    room.gameState = { ...room.gameState, phase: "sit", timeLeft: SIT_SECONDS, sitOrder: {}, sitAt: {}, sitStartedAt: T0 };

    at(T0 + 700);
    room.gameState = engine.handlePlayerAction(room, "p1", { type: "sit", at: T0 + 600 });
    at(T0 + 900);
    room.gameState = engine.handlePlayerAction(room, "p3", { type: "sit", at: T0 + 800 });
    // p2's tap was the fastest of all, but their phone was slowest to deliver it.
    at(T0 + 1_100);
    room.gameState = engine.handlePlayerAction(room, "p2", { type: "sit", at: T0 + 400 });
    expect(room.gameState.sitOrder).toEqual({ p2: 1, p1: 2, p3: 3 });

    room.gameState = { ...room.gameState, timeLeft: 1 };
    const next = engine.updateGameState(room);
    expect(next.roundEliminatedId).toBe("p3");
  });

  it("a tap cannot be dated before the music stopped", () => {
    vi.useFakeTimers();
    at(T0);
    const engine = getGameEngine("musicalchairs")!;
    const room = playing<ChairsGameState>("musicalchairs", 3);
    room.gameState = { ...room.gameState, phase: "sit", timeLeft: SIT_SECONDS, sitOrder: {}, sitAt: {}, sitStartedAt: T0 };
    at(T0 + 300);
    room.gameState = engine.handlePlayerAction(room, "p1", { type: "sit", at: T0 + 200 });
    at(T0 + 500);
    // Claims to have tapped a second before the stop: clamped to the stop itself.
    room.gameState = engine.handlePlayerAction(room, "p2", { type: "sit", at: T0 - 1_000 });
    expect(room.gameState.sitAt?.p2).toBe(T0);
    expect(room.gameState.sitOrder.p2).toBe(1);
  });

  it("the sit window records when the music stopped", () => {
    vi.useFakeTimers();
    at(T0);
    const engine = getGameEngine("musicalchairs")!;
    const room = playing<ChairsGameState>("musicalchairs", 3);
    room.gameState = { ...room.gameState, phase: "music", timeLeft: 1, musicDuration: 5 };
    at(T0 + 5_000);
    const next = engine.updateGameState(room);
    expect(next.phase).toBe("sit");
    expect(next.sitStartedAt).toBe(T0 + 5_000);
    expect(next.sitAt).toEqual({});
  });
});
