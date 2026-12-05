import { afterEach, describe, expect, it, vi } from "vitest";
import type { Room } from "@/types";
import { databaseRoundTrip, testRoom } from "@/test/fixtures";
import { splitSecrets } from "@/lib/privateState";
import { getGameEngine } from "./index";
import {
  FALSE_START_TOLERANCE_MS,
  MAX_IDLE_ROUNDS,
  MUSIC_MIN_SECONDS,
  SIT_SECONDS,
  chairLosers,
  musicDurationFor,
  musicDurationRange,
  type ChairsGameState,
} from "./musicalChairs";

const T0 = 3_000_000_000_000;
const engine = getGameEngine("musicalchairs")!;

afterEach(() => vi.useRealTimers());

function room(count = 4): Room<ChairsGameState> {
  const r = testRoom("musicalchairs", count) as unknown as Room<ChairsGameState>;
  r.gameState = engine.createGame(r) as ChairsGameState;
  r.gameState = engine.handlePlayerAction(r, "tv", { type: "skipRules" }) as ChairsGameState;
  return r;
}
function toPhase(r: Room<ChairsGameState>, phase: ChairsGameState["phase"]) {
  for (let i = 0; i < 40 && r.gameState.phase !== phase; i++)
    r.gameState = engine.updateGameState(r) as ChairsGameState;
  expect(r.gameState.phase).toBe(phase);
}
function sitWindow(r: Room<ChairsGameState>, patch: Partial<ChairsGameState> = {}) {
  // Taps below are stamped T0 + <1 s; the clock sits just after them so they are trusted.
  vi.useFakeTimers();
  vi.setSystemTime(T0 + 1000);
  r.gameState = { ...r.gameState, phase: "sit", timeLeft: 1, sitStartedAt: T0, sitOrder: {}, sitAt: {}, ...patch };
}
const act = (r: Room<ChairsGameState>, id: string, at?: number) =>
  (r.gameState = engine.handlePlayerAction(r, id, { type: "sit", at }) as ChairsGameState);
const resolve = (r: Room<ChairsGameState>) => (r.gameState = engine.updateGameState(r) as ChairsGameState);

describe("音樂椅 #1: 搶坐 and slow connections", () => {
  it("a tap while the music plays is a false start: no seat this round, and it cannot be retried", () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0 - 2000);
    const r = room(4);
    toPhase(r, "music");
    act(r, "p1", T0 - 2100);
    expect(r.gameState.falseStarts).toEqual({ p1: T0 - 2100 });
    vi.setSystemTime(T0);
    r.gameState = { ...r.gameState, musicLeft: 1 };
    resolve(r); // music -> sit, false starts kept
    expect(r.gameState.phase).toBe("sit");
    expect(r.gameState.falseStarts.p1).toBeDefined();
    vi.setSystemTime(T0 + 300);
    act(r, "p1", T0 + 250); // too late to undo it
    expect(r.gameState.sitOrder.p1).toBeUndefined();
    for (const id of ["p2", "p3", "p4"]) act(r, id, T0 + 400);
    r.gameState = { ...r.gameState, timeLeft: 1 };
    resolve(r);
    expect(r.gameState.roundEliminatedIds).toEqual(["p1"]);
    expect(r.gameState.roundPoints.p1).toBeUndefined();
  });

  it("a phone that still showed the music can sit validly: only the tap time matters", () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0 + 900);
    const r = room(3);
    sitWindow(r);
    // p1's phone learned about the stop late, but they tapped 200 ms after it (heard the TV).
    act(r, "p1", T0 + 200);
    act(r, "p2", T0 + 600);
    expect(r.gameState.sitOrder).toEqual({ p1: 1, p2: 2 });
    // A hair before the stop is clock skew, not 搶坐.
    act(r, "p3", T0 - FALSE_START_TOLERANCE_MS + 20);
    expect(r.gameState.sitOrder.p3).toBe(1);
    // A tap stamped after the visible window never counts.
    const late = room(3);
    sitWindow(late);
    vi.setSystemTime(T0 + SIT_SECONDS * 1000 + 600);
    act(late, "p1", T0 + SIT_SECONDS * 1000 + 500);
    expect(late.gameState.sitOrder.p1).toBeUndefined();
  });
});

describe("音樂椅 #2 + #7: an unpredictable, secret stop", () => {
  it("always leaves at least five possible music lengths, never a fixed one", () => {
    for (let round = 1; round <= 30; round++) {
      const [lo, hi] = musicDurationRange(round);
      expect(lo).toBe(MUSIC_MIN_SECONDS);
      expect(hi - lo + 1).toBeGreaterThanOrEqual(5);
      const seen = new Set(Array.from({ length: 400 }, () => musicDurationFor(round)));
      expect(seen.size).toBeGreaterThanOrEqual(5);
      for (const d of seen) expect(d).toBeGreaterThanOrEqual(lo);
    }
    expect(musicDurationFor(1, () => 0.999)).toBe(11);
    expect(musicDurationFor(20, () => 0)).toBe(4);
  });

  it("the music length and countdown live only in host secrets; public timeLeft stays frozen", () => {
    const r = room(4);
    toPhase(r, "music");
    const publicTimes = new Set<number>();
    let ticks = 0;
    while (r.gameState.phase === "music" && ticks++ < 20) {
      const { publicState, hostSecrets } = splitSecrets(
        "musicalchairs",
        r.gameState as unknown as Record<string, unknown>,
      );
      expect(publicState.musicDuration).toBeUndefined();
      expect(publicState.musicLeft).toBeUndefined();
      expect(hostSecrets.musicLeft).toBeGreaterThan(0);
      publicTimes.add(publicState.timeLeft as number);
      resolve(r);
    }
    expect(r.gameState.phase).toBe("sit");
    expect(publicTimes.size).toBe(1);
    expect(ticks).toBe(r.gameState.musicDuration);
  });
});

describe("音樂椅 #3: everyone who did not sit is out; nobody sitting replays the round", () => {
  it("eliminates every non-sitter at once and can end the game early", () => {
    const r = room(5);
    sitWindow(r);
    act(r, "p2", T0 + 300);
    act(r, "p4", T0 + 500);
    resolve(r);
    expect([...r.gameState.roundEliminatedIds].sort()).toEqual(["p1", "p3", "p5"]);
    expect(r.gameState.survivors).toEqual(["p2", "p4"]);
    expect(r.gameState.roundPoints).toEqual({ p2: 10, p4: 10 });

    const solo = room(4);
    sitWindow(solo);
    act(solo, "p3", T0 + 300);
    resolve(solo);
    expect(solo.gameState.phase).toBe("result");
    expect(solo.gameState.lastStandId).toBe("p3");
    expect(solo.gameState.currentScores.p3).toBe(50);
  });

  it("when everyone sits, the slowest loses", () => {
    const r = room(3);
    sitWindow(r);
    act(r, "p3", T0 + 100);
    act(r, "p1", T0 + 900);
    act(r, "p2", T0 + 400);
    resolve(r);
    expect(r.gameState.roundEliminatedIds).toEqual(["p1"]);
  });

  it("nobody sat: the same round is replayed with nobody out and no points", () => {
    const r = room(3);
    toPhase(r, "music");
    const round = r.gameState.currentRound;
    sitWindow(r);
    resolve(r);
    expect(r.gameState.phase).toBe("round_reveal");
    expect(r.gameState.roundOutcome).toBe("replay");
    expect(r.gameState.roundEliminatedIds).toEqual([]);
    expect(r.gameState.survivors).toHaveLength(3);
    expect(Object.values(r.gameState.currentScores).every((v) => v === 0)).toBe(true);
    toPhase(r, "music");
    expect(r.gameState.currentRound).toBe(round);
    expect(r.gameState.falseStarts).toEqual({});
  });

  it("the final two both freeze: replayed, not decided by a coin flip", () => {
    const r = room(3);
    sitWindow(r, { survivors: ["p1", "p2"], eliminatedPlayerIds: ["p3"], currentRound: 2 });
    resolve(r);
    expect(r.gameState.phase).toBe("round_reveal");
    expect(r.gameState.roundOutcome).toBe("replay");
    expect(r.gameState.lastStandId).toBeNull();
  });

  it("nobody sat but someone has left: only the leaver is dropped", () => {
    const r = room(4);
    r.players.p4 = { ...r.players.p4, isConnected: false };
    sitWindow(r);
    resolve(r);
    expect(r.gameState.roundEliminatedIds).toEqual(["p4"]);
    expect(r.gameState.roundOutcome).toBe("eliminated");
    expect(r.gameState.survivors).toHaveLength(3);
  });

  it("an abandoned table still finishes: after repeated idle rounds one player is dropped", () => {
    const losers = chairLosers({ survivors: ["a", "b"], sitOrder: {}, idleRounds: MAX_IDLE_ROUNDS - 1 }, () => true);
    expect(losers.replay).toBe(false);
    expect(losers.eliminated).toHaveLength(1);
    const r = room(3);
    let guard = 0;
    while (r.gameState.phase !== "result" && guard++ < 400) resolve(r);
    expect(r.gameState.phase).toBe("result");
  });
});

describe("音樂椅 #4-#6: state survives the database, scores match what happened", () => {
  it("round-trips false starts, multi-eliminations and round points", () => {
    const r = room(4);
    sitWindow(r, { falseStarts: { p1: T0 - 900 } });
    act(r, "p2", T0 + 100);
    act(r, "p3", T0 + 200);
    resolve(r);
    const back = databaseRoundTrip(r as unknown as Room) as unknown as Room<ChairsGameState>;
    expect([...back.gameState.roundEliminatedIds].sort()).toEqual(["p1", "p4"]);
    expect(back.gameState.falseStarts).toEqual({ p1: T0 - 900 });
    expect(back.gameState.roundPoints).toEqual({ p2: 10, p3: 10 });
    // Next round: false starts and round points are cleared (and the empty maps survive RTDB).
    back.gameState = { ...back.gameState, timeLeft: 1 };
    back.gameState = engine.updateGameState(back) as ChairsGameState;
    const next = databaseRoundTrip(back as unknown as Room) as unknown as Room<ChairsGameState>;
    expect(next.gameState.phase).toBe("music");
    // RTDB drops empty collections; normalizeGameState restores them for the engine.
    expect(next.gameState.falseStarts ?? {}).toEqual({});
    expect(next.gameState.roundEliminatedIds ?? []).toEqual([]);
    // And the next sit action still works on the normalized state.
    next.gameState = { ...next.gameState, phase: "music" };
    next.gameState = engine.handlePlayerAction(next, "p2", { type: "sit", at: T0 + 1000 }) as ChairsGameState;
    expect(next.gameState.falseStarts).toEqual({ p2: T0 + 1000 });
  });

  it("eliminated players cannot sit or false-start", () => {
    const r = room(4);
    sitWindow(r, { survivors: ["p1", "p2", "p3"], eliminatedPlayerIds: ["p4"] });
    act(r, "p4", T0 + 100);
    expect(r.gameState.sitOrder.p4).toBeUndefined();
    r.gameState = { ...r.gameState, phase: "music" };
    act(r, "p4", T0 - 100);
    expect(r.gameState.falseStarts.p4).toBeUndefined();
  });
});
