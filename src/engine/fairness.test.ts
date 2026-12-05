import { afterEach, describe, expect, it, vi } from "vitest";
import type { Room, RoomSessionPlan } from "@/types";
import { addBattlePoints, battlePointsFor } from "@/lib/battleScoring";
import { BATTLE_GAME_COUNT } from "@/constants/playModes";
import { normalizeSettings } from "@/constants/gameSettings";
import { parseRoom } from "@/lib/roomData";
import { databaseRoundTrip, startPlayingRoom, testRoom } from "@/test/fixtures";
import {
  advanceRoomGame,
  advanceRoomSession,
  applyRoomAction,
  startRoomSession,
  claimRoomHost,
  clockRelayRank,
  relayRoomClock,
  shouldRelayClock,
} from "@/lib/gameSession";
import { CLOCK_RELAY_AFTER_MS, CLOCK_RELAY_STEP_MS, HOST_STALE_MS } from "@/constants/room";
import { isHiddenTimerPhase } from "@/components/game/HostShell";
import { getGameEngine, playableGameIds } from "./index";
import { MAX_TAP_LAG_MS, tapTime } from "./clock";
import { FIRST_CORRECT_BONUS, type BrainGameState } from "./brainTeaser";
import type { FollowGameState } from "./followMe";
import type { SongGameState } from "./song3Seconds";
import { SIT_PHASE_SECONDS, SIT_SECONDS, seatingOrder, visibleSitSeconds, type ChairsGameState } from "./musicalChairs";
import { LATE_FORGIVE_MS, MISS_STUN_MS, generateSpawns, type MoleSpawn, type MolesGameState } from "./whackMoles";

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

  it("double-tapping the mole you just whacked is neither a second hit nor a miss", () => {
    vi.useFakeTimers();
    const engine = getGameEngine("whackmoles")!;
    const room = huntingRoom([{ cell: 3, startAt: T0 + 1000, endAt: T0 + 2000 }]);
    at(T0 + 1100);
    room.gameState = engine.handlePlayerAction(room, "p1", { type: "whack", cell: 3, spawn: 0 });
    expect(room.gameState.currentScores.p1).toBe(1);
    const hit = room.gameState;
    // Second tap 80 ms later — with the hint (phone had not seen the hit yet) and without.
    at(T0 + 1180);
    expect(engine.handlePlayerAction(room, "p1", { type: "whack", cell: 3, spawn: 0 })).toEqual(hit);
    expect(engine.handlePlayerAction(room, "p1", { type: "whack", cell: 3 })).toEqual(hit);
    // Even just after the mole ducked (inside the grace window).
    at(T0 + 2300);
    const late = engine.handlePlayerAction(room, "p1", { type: "whack", cell: 3, spawn: 0 });
    expect(late.currentScores.p1).toBe(1);
    expect(late.misses.p1 ?? 0).toBe(0);
    expect(late.stunnedUntil.p1).toBeUndefined();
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
  it("seatingOrder: everyone who sat (even if they dropped since), then idle connected, then offline", () => {
    const order = seatingOrder(
      { survivors: ["a", "b", "c", "d", "e"], sitOrder: { c: 1, a: 2, e: 3 } },
      (id) => id !== "a" && id !== "b",
      () => 0,
    );
    // a tapped and then blipped offline: the valid tap proves they were there.
    expect(order).toEqual(["c", "a", "e", "d", "b"]);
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

  it("everyone who did not sit is out (connected or not), and nobody earns for not sitting", () => {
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
    expect([...next.roundEliminatedIds].sort()).toEqual(["p1", "p4"]);
    expect(next.survivors.sort()).toEqual(["p2", "p3"]);
    expect(next.currentScores.p1).toBe(0);
    expect(next.currentScores.p4).toBe(0);
    expect(next.currentScores.p2).toBe(10);
  });

  it("disconnected players beyond the one eliminated stay in but earn no survival points", () => {
    const engine = getGameEngine("musicalchairs")!;
    const room = playing<ChairsGameState>("musicalchairs", 5);
    room.players.p1 = { ...room.players.p1, isConnected: false };
    room.players.p2 = { ...room.players.p2, isConnected: false };
    room.gameState = { ...room.gameState, phase: "sit", timeLeft: 1, sitOrder: { p3: 1, p4: 2, p5: 3 } };
    const next = engine.updateGameState(room);
    expect([...next.roundEliminatedIds].sort()).toEqual(["p1", "p2"]);
    for (const id of ["p3", "p4", "p5"]) expect(next.currentScores[id]).toBe(10);
    expect(next.currentScores.p1 + next.currentScores.p2).toBe(0);
  });

  it("the final chair goes to whoever sat, even if their phone dropped right after the tap", () => {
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
    expect(next.lastStandId).toBe("p1");
    expect(next.roundEliminatedId).toBe("p2");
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
    room.gameState = {
      ...room.gameState,
      phase: "sit",
      timeLeft: SIT_SECONDS,
      sitOrder: {},
      sitAt: {},
      sitStartedAt: T0,
    };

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

  it("a tap dated before the music stopped is a false start; a hair early is clamped to the stop", () => {
    vi.useFakeTimers();
    at(T0);
    const engine = getGameEngine("musicalchairs")!;
    const room = playing<ChairsGameState>("musicalchairs", 3);
    room.gameState = {
      ...room.gameState,
      phase: "sit",
      timeLeft: SIT_SECONDS,
      sitOrder: {},
      sitAt: {},
      sitStartedAt: T0,
    };
    at(T0 + 300);
    room.gameState = engine.handlePlayerAction(room, "p1", { type: "sit", at: T0 + 200 });
    at(T0 + 500);
    // Tapped a second before the stop (the music was still playing): 搶坐.
    room.gameState = engine.handlePlayerAction(room, "p2", { type: "sit", at: T0 - 1_000 });
    expect(room.gameState.falseStarts.p2).toBe(T0 - 1_000);
    expect(room.gameState.sitOrder.p2).toBeUndefined();
    // Within the clock-skew tolerance: counts, dated at the stop itself.
    room.gameState = engine.handlePlayerAction(room, "p3", { type: "sit", at: T0 - 100 });
    expect(room.gameState.sitAt?.p3).toBe(T0);
    expect(room.gameState.sitOrder.p3).toBe(1);
  });

  it("the sit window records when the music stopped", () => {
    vi.useFakeTimers();
    at(T0);
    const engine = getGameEngine("musicalchairs")!;
    const room = playing<ChairsGameState>("musicalchairs", 3);
    room.gameState = { ...room.gameState, phase: "music", timeLeft: 0, musicLeft: 1, musicDuration: 5 };
    at(T0 + 5_000);
    const next = engine.updateGameState(room);
    expect(next.phase).toBe("sit");
    expect(next.sitStartedAt).toBe(T0 + 5_000);
    expect(next.sitAt).toEqual({});
  });
});

// ---------------------------------------------------------------------------
// Phase 3: a silent host (TV asleep, host phone backgrounded) must not freeze
// the game for everyone.
// ---------------------------------------------------------------------------

describe("clock relay: a player phone keeps time while the host is silent", () => {
  const started = () => startPlayingRoom(testRoom("brainteaser", 3), T0);

  it("nobody relays while the host is ticking", () => {
    const room = started();
    const now = T0 + CLOCK_RELAY_AFTER_MS;
    for (const id of ["tv", "p1", "p2", "p3"]) expect(shouldRelayClock(room, id, now)).toBe(false);
  });

  it("the first backup relays after a few silent seconds; the next waits for it", () => {
    const room = started();
    const now = T0 + CLOCK_RELAY_AFTER_MS + 500;
    expect(clockRelayRank(room, "p1")).toBe(0);
    expect(clockRelayRank(room, "p2")).toBe(1);
    expect(shouldRelayClock(room, "p1", now)).toBe(true);
    expect(shouldRelayClock(room, "p2", now)).toBe(false);
    expect(shouldRelayClock(room, "tv", now)).toBe(false); // the host itself uses its own tick
  });

  it("relays immediately when the host has disconnected", () => {
    const room = started();
    room.players.tv = { ...room.players.tv, isConnected: false };
    expect(shouldRelayClock(room, "p1", T0 + 100)).toBe(true);
  });

  it("if the first backup is asleep too, the next phone steps in", () => {
    const room = { ...started(), lastRelayAt: T0 + 4_000 };
    // p1 relayed at +4s and then went quiet.
    const quiet = T0 + 4_000;
    expect(shouldRelayClock(room, "p2", quiet + CLOCK_RELAY_AFTER_MS + CLOCK_RELAY_STEP_MS - 100)).toBe(false);
    expect(shouldRelayClock(room, "p2", quiet + CLOCK_RELAY_AFTER_MS + CLOCK_RELAY_STEP_MS + 100)).toBe(true);
    // p3 waits one more step.
    expect(shouldRelayClock(room, "p3", quiet + CLOCK_RELAY_AFTER_MS + CLOCK_RELAY_STEP_MS + 100)).toBe(false);
    expect(shouldRelayClock(room, "p3", quiet + CLOCK_RELAY_AFTER_MS + 2 * CLOCK_RELAY_STEP_MS + 100)).toBe(true);
  });

  it("disconnected players and late spectators are skipped as backups", () => {
    const room = started();
    room.players.p1 = { ...room.players.p1, isConnected: false };
    room.players.late = { ...room.players.p2, id: "late", nickname: "late" };
    expect(clockRelayRank(room, "p2")).toBe(0);
    expect(clockRelayRank(room, "late")).toBe(-1);
    expect(shouldRelayClock(room, "late", T0 + 60_000)).toBe(false);
  });

  it("relaying advances deadlines without touching host ownership or the host heartbeat", () => {
    vi.useFakeTimers();
    at(T0);
    const room = started();
    const deadline = (room.gameState as { phaseEndsAt: number }).phaseEndsAt;
    at(deadline + 1_000);
    const next = relayRoomClock(room, "p1", deadline + 1_000);
    expect((next.gameState as { phase: string }).phase).toBe("reveal");
    expect(next.lastRelayAt).toBe(deadline + 1_000);
    expect(next.lastTickAt).toBe(room.lastTickAt);
    expect(next.hostPlayerId).toBe("tv");
    // The host never relays for itself: nothing changes.
    expect(relayRoomClock(room, "tv", deadline + 1_000)).toBe(room);
    // While p1 keeps relaying, p2 stays quiet.
    expect(shouldRelayClock(next, "p2", deadline + 1_900)).toBe(false);
  });

  it("a returning host and a relay on the same deadline never double-advance", () => {
    vi.useFakeTimers();
    at(T0);
    const room = started();
    const deadline = (room.gameState as { phaseEndsAt: number }).phaseEndsAt;
    const now = deadline + 500;
    at(now);
    const relayed = relayRoomClock(room, "p1", now);
    const thenHost = advanceRoomGame(relayed, now, true);
    expect((thenHost.gameState as { phase: string; currentRound: number }).phase).toBe("reveal");
    expect((thenHost.gameState as { currentRound: number }).currentRound).toBe(1);
  });

  it("a whole match finishes on relayed ticks alone when the TV never comes back", () => {
    vi.useFakeTimers();
    at(T0);
    let room = startPlayingRoom(testRoom("brainteaser", 3), T0);
    room.players.tv = { ...room.players.tv, isConnected: false };
    let now = T0;
    for (let i = 0; i < 2_000 && room.status === "PLAYING"; i++) {
      now += 1_000;
      at(now);
      room = relayRoomClock(room, "p1", now);
    }
    expect(room.status).toBe("RESULTS");
    expect(room.hostPlayerId).toBe("tv");
  });

  it("the takeover button is offered after 10s of silence (was 20s)", () => {
    const room = started();
    expect(HOST_STALE_MS).toBe(10_000);
    expect(claimRoomHost(room, "p1", "tv", T0 + HOST_STALE_MS - 100)).toBeNull();
    expect(claimRoomHost(room, "p1", "tv", T0 + HOST_STALE_MS + 100)?.hostPlayerId).toBe("p1");
  });
});

describe("musicalchairs grace second: late delivery counts, late taps do not", () => {
  function sitRoom() {
    vi.useFakeTimers();
    at(T0);
    const room = playing<ChairsGameState>("musicalchairs", 3);
    room.gameState = {
      ...room.gameState,
      phase: "sit",
      timeLeft: SIT_PHASE_SECONDS,
      sitOrder: {},
      sitAt: {},
      sitStartedAt: T0,
    };
    return room;
  }

  it("the visible countdown ends a second before the phase resolves", () => {
    expect(SIT_PHASE_SECONDS).toBe(SIT_SECONDS + 1);
    expect(visibleSitSeconds(SIT_PHASE_SECONDS)).toBe(SIT_SECONDS);
    expect(visibleSitSeconds(1)).toBe(0);
  });

  it("a tap made at 2.9s that arrives at 3.6s still takes a seat", () => {
    const engine = getGameEngine("musicalchairs")!;
    const room = sitRoom();
    at(T0 + 3_600);
    room.gameState = engine.handlePlayerAction(room, "p1", { type: "sit", at: T0 + 2_900 });
    expect(room.gameState.sitOrder.p1).toBe(1);
  });

  it("a tap made after the visible window is rejected", () => {
    const engine = getGameEngine("musicalchairs")!;
    const room = sitRoom();
    at(T0 + 3_400);
    room.gameState = engine.handlePlayerAction(room, "p1", { type: "sit", at: T0 + 3_200 });
    expect(room.gameState.sitOrder.p1).toBeUndefined();
    // No stamp at all is judged at arrival, which is also too late here.
    room.gameState = engine.handlePlayerAction(room, "p2", { type: "sit" });
    expect(room.gameState.sitOrder.p2).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Phase 4: in battle mode every game is worth the same.
// ---------------------------------------------------------------------------

describe("battle scoring: each game's top score = 100 battle points", () => {
  it("scales to the top score, rounds, floors negatives, and keeps zero-scorers", () => {
    expect(battlePointsFor({ a: 40, b: 20, c: 0 }, ["a", "b", "c", "d"])).toEqual({ a: 100, b: 50, c: 0, d: 0 });
    expect(battlePointsFor({ a: 3, b: 1 }, ["a", "b"])).toEqual({ a: 100, b: 33 });
    expect(battlePointsFor({ a: -5, b: 10 }, ["a", "b"])).toEqual({ a: 0, b: 100 });
    // Nobody scored: nobody gets points (no division by zero).
    expect(battlePointsFor({ a: 0, b: 0 }, ["a", "b"])).toEqual({ a: 0, b: 0 });
    expect(battlePointsFor(undefined, ["a"])).toEqual({ a: 0 });
    // Ties at the top both get the full 100.
    expect(battlePointsFor({ a: 7, b: 7, c: 1 }, ["a", "b", "c"])).toEqual({ a: 100, b: 100, c: 14 });
    expect(addBattlePoints({ a: 150 }, { a: 100, b: 20 })).toEqual({ a: 250, b: 20 });
  });

  /** Play a two-game battle where p1 dominates a low-scoring game and p2 edges a high-scoring one. */
  function twoGameBattle(scaled: boolean) {
    const ids = playableGameIds().slice(0, BATTLE_GAME_COUNT);
    const plan: RoomSessionPlan = {
      mode: "battle",
      budgetMinutes: null,
      entries: ids.map((gameId) => ({ gameId, minutes: 3, settings: normalizeSettings(gameId) })),
      played: [],
      startedAt: 1,
    };
    let room = startRoomSession(testRoom(ids[0]), plan, 10);
    if (!scaled) room = { ...room, sessionPlan: { ...room.sessionPlan!, scoring: undefined } };
    const finish = (scores: Record<string, number>, at: number) => {
      room = advanceRoomSession(
        { ...room, status: "RESULTS", participantIds: ["p1", "p2", "p3"], gameState: { currentScores: scores } },
        at,
      )!;
    };
    // Whack-a-Mole style: p1 crushes it on a small scale.
    finish({ p1: 30, p2: 10, p3: 5 }, 20);
    // Brain Teaser style: p2 barely wins on a big scale.
    finish({ p1: 180, p2: 200, p3: 60 }, 30);
    return room.sessionPlan!;
  }

  it("a big-number game no longer outweighs a dominant win elsewhere", () => {
    const scaled = twoGameBattle(true);
    expect(scaled.scoring).toBe("scaled");
    // p1: 100 + 90 = 190; p2: 33 + 100 = 133; p3: 17 + 30 = 47.
    expect(scaled.totalScores).toEqual({ p1: 190, p2: 133, p3: 47 });
    const [g1, g2] = scaled.played;
    expect(scaled.gamePoints).toEqual({
      [g1]: { p1: 100, p2: 33, p3: 17 },
      [g2]: { p1: 90, p2: 100, p3: 30 },
    });
    // Under the old raw sum, p1's blowout was erased: a dead heat at 210–210.
    const legacy = twoGameBattle(false);
    expect(legacy.totalScores).toEqual({ p1: 210, p2: 210, p3: 65 });
    expect(legacy.gamePoints).toBeUndefined();
  });

  it("only battle sessions are marked as scaled", () => {
    const gameId = playableGameIds()[0];
    const plan: RoomSessionPlan = {
      mode: "standard",
      budgetMinutes: 5,
      entries: [{ gameId, minutes: 3, settings: normalizeSettings(gameId) }],
      played: [],
      startedAt: 1,
    };
    expect(startRoomSession(testRoom(gameId), plan, 10).sessionPlan?.scoring).toBeUndefined();
  });

  it("scaling and the per-game breakdown survive the database round trip", () => {
    const plan = twoGameBattle(true);
    const room = { ...testRoom(plan.entries[0].gameId), sessionPlan: plan };
    const parsed = parseRoom(databaseRoundTrip(room) as unknown as Record<string, unknown>, room.id)!;
    expect(parsed.sessionPlan?.scoring).toBe("scaled");
    expect(parsed.sessionPlan?.gamePoints).toEqual(plan.gamePoints);
    expect(parsed.sessionPlan?.totalScores).toEqual(plan.totalScores);
  });
});
