import { afterEach, describe, expect, it, vi } from "vitest";
import type { Room } from "@/types";
import { databaseRoundTrip, startPlayingRoom, testRoom } from "@/test/fixtures";
import { returnRoomToLobby } from "@/lib/gameSession";
import { getGameEngine } from "./index";
import { COMBO_SIZE, type MolesGameState, type MoleSpawn } from "./whackMoles";
import {
  HINT_TIME_PENALTY,
  MYSTERY_CASES,
  WRONG_CODE_PENALTY,
  canAffordHint,
  chooseMysteryCase,
  type MysteryGameState,
} from "./mysteryRoom";
import { RUNOFF_SECONDS, type UndercoverGameState } from "./whoIsUndercover";
import { simonSequence, type SimonGameState } from "./simonSays";

const T0 = 3_000_000_000_000;

function playing<T>(id: string, count = 4): Room<T> {
  const engine = getGameEngine(id)!;
  const room = testRoom(id, count) as unknown as Room<T>;
  room.gameState = engine.createGame(room) as T;
  room.gameState = engine.handlePlayerAction(room, "tv", { type: "skipRules" }) as T;
  return room;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("敲木頭: a contested mole goes to whoever tapped first", () => {
  const engine = getGameEngine("whackmoles")!;
  function hunting(spawns: MoleSpawn[]): Room<MolesGameState> {
    const room = playing<MolesGameState>("whackmoles");
    room.gameState = { ...room.gameState, phase: "hunting", timeLeft: 30, roundStartedAt: T0, spawns };
    return room;
  }

  it("an earlier tap that reaches the room later takes the mole and its point", () => {
    vi.useFakeTimers();
    const room = hunting([{ cell: 4, startAt: T0 + 1000, endAt: T0 + 2000 }]);
    vi.setSystemTime(T0 + 1300);
    room.gameState = engine.handlePlayerAction(room, "p1", { type: "whack", cell: 4, spawn: 0, at: T0 + 1300 });
    expect(room.gameState.spawns[0].hitBy).toBe("p1");
    expect(room.gameState.currentScores.p1).toBe(1);

    // p2 tapped at +1200 but on a slower connection: its write lands at +1500.
    vi.setSystemTime(T0 + 1500);
    room.gameState = databaseRoundTrip(room.gameState);
    room.gameState = engine.handlePlayerAction(room, "p2", { type: "whack", cell: 4, at: T0 + 1200 });
    const s = room.gameState;
    expect(s.spawns[0].hitBy).toBe("p2");
    expect(s.currentScores).toMatchObject({ p1: 0, p2: 1 });
    expect(s.hits).toMatchObject({ p1: 0, p2: 1 });
    expect(s.totalHits).toMatchObject({ p1: 0, p2: 1 });
    expect(s.lastHitPlayerId).toBe("p2");
    // Neither is punished as a miss.
    expect(s.misses.p1 ?? 0).toBe(0);
    expect(s.misses.p2 ?? 0).toBe(0);
  });

  it("a later (or equal) tap never takes the mole and is not a miss", () => {
    vi.useFakeTimers();
    const room = hunting([{ cell: 2, startAt: T0 + 1000, endAt: T0 + 2000 }]);
    vi.setSystemTime(T0 + 1300);
    room.gameState = engine.handlePlayerAction(room, "p1", { type: "whack", cell: 2, at: T0 + 1300 });
    for (const tap of [T0 + 1300, T0 + 1350]) {
      vi.setSystemTime(T0 + 1400);
      const after = engine.handlePlayerAction(room, "p2", { type: "whack", cell: 2, at: tap });
      expect(after.spawns[0].hitBy).toBe("p1");
      expect(after.currentScores).toMatchObject({ p1: 1, p2: 0 });
      expect(after.stunnedUntil.p2).toBeUndefined();
    }
  });

  it("taking a mole also takes back the combo bonus it paid out", () => {
    vi.useFakeTimers();
    const spawns: MoleSpawn[] = Array.from({ length: COMBO_SIZE }, (_, i) => ({
      cell: i,
      startAt: T0 + 1000 + i * 1000,
      endAt: T0 + 1900 + i * 1000,
    }));
    const room = hunting(spawns);
    for (let i = 0; i < COMBO_SIZE; i++) {
      const tap = T0 + 1300 + i * 1000;
      vi.setSystemTime(tap);
      room.gameState = engine.handlePlayerAction(room, "p1", { type: "whack", cell: i, spawn: i, at: tap });
    }
    expect(room.gameState.currentScores.p1).toBe(COMBO_SIZE + 5); // five hits + combo
    const last = COMBO_SIZE - 1;
    vi.setSystemTime(T0 + 1500 + last * 1000);
    room.gameState = engine.handlePlayerAction(room, "p2", { type: "whack", cell: last, at: T0 + 1100 + last * 1000 });
    expect(room.gameState.currentScores).toMatchObject({ p1: COMBO_SIZE - 1, p2: 1 });
    expect(room.gameState.streaks).toMatchObject({ p1: COMBO_SIZE - 1, p2: 1 });
  });
});

describe("密室推理: cases are drawn at random without repeats", () => {
  it("cycles through every case before any repeats, and never repeats back to back", () => {
    let history: string[] = [];
    const seen: string[] = [];
    for (let game = 0; game < MYSTERY_CASES.length * 3; game++) {
      const { caseData, used } = chooseMysteryCase(history);
      if (seen.length) expect(caseData.id).not.toBe(seen[seen.length - 1]);
      seen.push(caseData.id);
      history = used;
    }
    for (let cycle = 0; cycle < 3; cycle++) {
      const block = seen.slice(cycle * MYSTERY_CASES.length, (cycle + 1) * MYSTERY_CASES.length);
      expect(new Set(block).size).toBe(MYSTERY_CASES.length);
    }
  });

  it("the first case is random, not always the same one", () => {
    const firsts = new Set(Array.from({ length: 200 }, () => chooseMysteryCase([]).caseData.id));
    expect(firsts.size).toBeGreaterThan(3);
    expect(chooseMysteryCase([], () => 0).caseData.id).not.toBe(chooseMysteryCase([], () => 0.99).caseData.id);
  });

  it("rematches in the same room keep drawing unplayed cases", () => {
    let room = startPlayingRoom(testRoom("mysteryroom"), T0);
    const ids = [room.gameState.caseId as string];
    for (let i = 1; i < MYSTERY_CASES.length; i++) {
      // 再來一局: back to the lobby (carrying the case history) and start again.
      room = startPlayingRoom(databaseRoundTrip(returnRoomToLobby(room)), T0 + i * 1000);
      ids.push(room.gameState.caseId as string);
    }
    expect(new Set(ids).size).toBe(MYSTERY_CASES.length);
  });

  it("penalties only ever take time away", () => {
    const engine = getGameEngine("mysteryroom")!;
    const room = playing<MysteryGameState>("mysteryroom");
    const code = room.gameState.correctCode;
    const wrong = code === "0000" ? "1111" : "0000";

    room.gameState = { ...room.gameState, timeLeft: 2 };
    room.gameState = engine.handlePlayerAction(room, "p1", { type: "submitCode", code: wrong });
    expect(room.gameState.timeLeft).toBe(1);
    room.gameState = engine.handlePlayerAction(room, "p1", { type: "submitCode", code: wrong });
    expect(room.gameState.timeLeft).toBe(1); // was raised to 3 before

    room.gameState = { ...room.gameState, timeLeft: 30 };
    room.gameState = engine.handlePlayerAction(room, "p1", { type: "submitCode", code: wrong });
    expect(room.gameState.timeLeft).toBe(30 - WRONG_CODE_PENALTY);

    // A hint the clock cannot pay for is refused (it used to *add* time below 5 s).
    room.gameState = { ...room.gameState, timeLeft: HINT_TIME_PENALTY };
    expect(canAffordHint(room.gameState)).toBe(false);
    const refused = engine.handlePlayerAction(room, "p1", { type: "requestHint" });
    expect(refused.timeLeft).toBe(HINT_TIME_PENALTY);
    expect(refused.hintsUsed).toBe(0);

    room.gameState = { ...room.gameState, timeLeft: HINT_TIME_PENALTY + 4 };
    room.gameState = engine.handlePlayerAction(room, "p1", { type: "requestHint" });
    expect(room.gameState.timeLeft).toBe(4);
    expect(room.gameState.hintsUsed).toBe(1);
  });
});

describe("誰是臥底: ties re-vote, then draw; offline seats do not count", () => {
  const engine = getGameEngine("whoisundercoveragent")!;
  function voting(count = 4, spy = "p1"): Room<UndercoverGameState> {
    const room = playing<UndercoverGameState>("whoisundercoveragent", count);
    room.gameState = { ...room.gameState, phase: "voting", timeLeft: 20, votes: {}, undercoverPlayerId: spy };
    return room;
  }
  function vote(room: Room<UndercoverGameState>, from: string, to: string) {
    room.gameState = engine.handlePlayerAction(room, from, { type: "vote", targetPlayerId: to });
  }
  function tickUntilResolved(room: Room<UndercoverGameState>) {
    const start = room.gameState.runoffIds?.length ?? 0;
    for (
      let i = 0;
      i < 30 && room.gameState.phase === "voting" && (room.gameState.runoffIds?.length ?? 0) === start;
      i++
    ) {
      room.gameState = engine.updateGameState(room);
    }
  }

  it("a tie re-votes between the tied players only", () => {
    const room = voting(4);
    vote(room, "p1", "p2");
    vote(room, "p2", "p1");
    vote(room, "p3", "p1");
    vote(room, "p4", "p2");
    const s = room.gameState;
    expect(s.phase).toBe("voting");
    expect([...s.runoffIds].sort()).toEqual(["p1", "p2"]);
    expect(s.timeLeft).toBe(RUNOFF_SECONDS);
    expect(s.votes).toEqual({});
    expect(s.eliminatedPlayerIds).toEqual([]);
    // Only the tied players can be accused, and never yourself.
    vote(room, "p3", "p4");
    vote(room, "p1", "p1");
    expect(room.gameState.votes).toEqual({});
    // The runoff has a clear result.
    vote(room, "p1", "p2");
    vote(room, "p2", "p1");
    vote(room, "p3", "p2");
    vote(room, "p4", "p2");
    expect(room.gameState.phase).toBe("eliminated");
    expect(room.gameState.lastVotedOutId).toBe("p2");
    expect(room.gameState.lastOutBy).toBe("vote");
    expect(room.gameState.runoffIds).toEqual([]);
  });

  it("a runoff that ties again draws one of the tied players, so it never loops", () => {
    vi.spyOn(Math, "random").mockReturnValue(0.99);
    const room = voting(4);
    for (const [a, b] of [
      ["p1", "p2"],
      ["p2", "p1"],
      ["p3", "p1"],
      ["p4", "p2"],
    ])
      vote(room, a, b);
    for (const [a, b] of [
      ["p1", "p2"],
      ["p2", "p1"],
      ["p3", "p1"],
      ["p4", "p2"],
    ])
      vote(room, a, b);
    const s = room.gameState;
    expect(["p1", "p2"]).toContain(s.lastVotedOutId);
    expect(s.lastOutBy).toBe("draw");
    expect(s.phase === "eliminated" || s.phase === "result").toBe(true);
  });

  it("nobody voting counts as a tie: a re-vote among everyone, then a draw", () => {
    const room = voting(4);
    tickUntilResolved(room);
    expect(room.gameState.phase).toBe("voting");
    expect(room.gameState.runoffIds).toHaveLength(4);
    for (let i = 0; i < RUNOFF_SECONDS + 1 && room.gameState.phase === "voting"; i++) {
      room.gameState = engine.updateGameState(room);
    }
    expect(room.gameState.phase).not.toBe("voting");
    expect(room.gameState.lastOutBy).toBe("draw");
    expect(room.gameState.eliminatedPlayerIds).toHaveLength(1);
  });

  it("the spy wins once only two online players are left, even with offline seats", () => {
    const room = voting(5, "p1");
    room.players.p4.isConnected = false;
    room.players.p5.isConnected = false;
    // Only online voters are waited for.
    vote(room, "p1", "p3");
    vote(room, "p2", "p3");
    expect(room.gameState.phase).toBe("voting");
    vote(room, "p3", "p2");
    const s = room.gameState;
    expect(s.eliminatedPlayerIds).toEqual(["p3"]);
    expect(s.phase).toBe("result");
    expect(s.winnerTeam).toBe("undercover");
  });

  it("does not wait for a voter who drops out mid-vote", () => {
    const room = voting(4);
    vote(room, "p1", "p2");
    vote(room, "p2", "p3");
    vote(room, "p3", "p2");
    room.players.p4.isConnected = false;
    room.gameState = engine.updateGameState(room);
    expect(room.gameState.lastVotedOutId).toBe("p2");
  });
});

describe("Simon Says: offline players never hold up a level", () => {
  const engine = getGameEngine("simonsays")!;
  function repeating(count = 4): Room<SimonGameState> {
    const room = playing<SimonGameState>("simonsays", count);
    room.gameState = { ...room.gameState, phase: "repeat", timeLeft: 16, playerProgress: {} };
    return room;
  }
  const answer = (s: SimonGameState) => simonSequence(s.seqSeed, s.level);
  const wrong = (s: SimonGameState) => answer(s).map((q) => (q + 1) % 4);

  it("advances as soon as every online player is done, and the offline one is out", () => {
    const room = repeating(4);
    room.players.p4.isConnected = false;
    for (const id of ["p1", "p2", "p3"]) {
      room.gameState = engine.handlePlayerAction(room, id, { type: "submitSequence", taps: answer(room.gameState) });
    }
    expect(room.gameState.phase).toBe("learning");
    expect(room.gameState.level).toBe(4);
    expect(room.gameState.outThisRound).toEqual(["p4"]);
  });

  it("ends the round at once when every online player has failed", () => {
    const room = repeating(4);
    room.players.p4.isConnected = false;
    for (const id of ["p1", "p2", "p3"]) {
      room.gameState = engine.handlePlayerAction(room, id, { type: "submitSequence", taps: wrong(room.gameState) });
    }
    expect(room.gameState.phase).toBe("round_reveal");
  });

  it("a player dropping out mid-level lets the next tick move on", () => {
    const room = repeating(3);
    for (const id of ["p1", "p2"]) {
      room.gameState = engine.handlePlayerAction(room, id, { type: "submitSequence", taps: answer(room.gameState) });
    }
    expect(room.gameState.phase).toBe("repeat");
    room.players.p3.isConnected = false;
    room.gameState = engine.updateGameState(room);
    expect(room.gameState.phase).toBe("learning");
    expect(room.gameState.outThisRound).toEqual(["p3"]);
  });
});
