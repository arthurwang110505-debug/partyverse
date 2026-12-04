import { describe, expect, it } from "vitest";
import type { Room } from "@/types";
import { testRoom } from "@/test/fixtures";
import { getGameEngine } from "./index";
import type { UndercoverGameState } from "./whoIsUndercover";
import {
  MAX_HINTS,
  MYSTERY_CASES,
  maskCode,
  MysteryRoomEngine,
  WRONG_CODE_PENALTY,
  HINT_TIME_PENALTY,
  type MysteryGameState,
} from "./mysteryRoom";
import {
  SONG_LIST,
  Song3SecondsEngine,
  initialLyricRevealed,
  lyricMask,
  type SongGameState,
  songOptions,
} from "./song3Seconds";
import { KingTonightEngine, MAX_TAP_BATCH, MINI_CHALLENGES, type KingGameState } from "./kingTonight";
import { BATTLE_GAME_ID, RealBattleEngine, type BattleGameState } from "./realBattle";
import { FireworkMasterEngine, sanitizeDesign } from "./fireworkMaster";

describe("whoisundercoveragent: tie and offline rules", () => {
  // The guarded registry engine is what production uses: it strips the
  // display-only seat so "everyone voted" never waits on the TV.
  const engine = getGameEngine("whoisundercoveragent")!;

  it("a tied vote eliminates nobody yet: the tied players face a runoff", () => {
    const room = testRoom("whoisundercoveragent", 4) as unknown as Room<UndercoverGameState>;
    const state = engine.createGame(room);
    room.gameState = { ...state, phase: "voting", votes: {} };

    // p2 and p3 each collect two votes -> stalemate
    let next = engine.handlePlayerAction(room, "p1", { type: "vote", targetPlayerId: "p2" });
    room.gameState = next;
    next = engine.handlePlayerAction(room, "p2", { type: "vote", targetPlayerId: "p3" });
    room.gameState = next;
    next = engine.handlePlayerAction(room, "p3", { type: "vote", targetPlayerId: "p2" });
    room.gameState = next;
    next = engine.handlePlayerAction(room, "p4", { type: "vote", targetPlayerId: "p3" });

    expect(next.phase).toBe("voting");
    expect(next.lastVotedOutId).toBeNull();
    expect(next.eliminatedPlayerIds).toEqual([]);
    expect([...next.runoffIds].sort()).toEqual(["p2", "p3"]);
  });

  it("forces an end when the only connected seat left is the spy", () => {
    const room = testRoom("whoisundercoveragent", 6) as unknown as Room<UndercoverGameState>;
    const state = engine.createGame(room);
    // The spy is p6; p1 and p2 are out; p3-p5 dropped the call.
    room.players.p3.isConnected = false;
    room.players.p4.isConnected = false;
    room.players.p5.isConnected = false;
    room.gameState = {
      ...state,
      phase: "voting",
      votes: {},
      eliminatedPlayerIds: ["p1", "p2"],
      undercoverPlayerId: "p6",
    };

    const next = engine.handlePlayerAction(room, "p6", { type: "vote", targetPlayerId: "p3" });
    expect(next.phase).toBe("result");
    expect(next.winnerTeam).toBe("undercover");
    expect(next.currentScores["p6"]).toBe(50);
  });

  it("gives the table the win when only a civilian is still connected", () => {
    const room = testRoom("whoisundercoveragent", 6) as unknown as Room<UndercoverGameState>;
    const state = engine.createGame(room);
    // Spy p6 disconnected; p1/p2 out; p4/p5 gone; only civilian p3 remains.
    room.players.p4.isConnected = false;
    room.players.p5.isConnected = false;
    room.players.p6.isConnected = false;
    room.gameState = {
      ...state,
      phase: "voting",
      votes: {},
      eliminatedPlayerIds: ["p1", "p2"],
      undercoverPlayerId: "p6",
    };

    const next = engine.handlePlayerAction(room, "p3", { type: "vote", targetPlayerId: "p4" });
    expect(next.phase).toBe("result");
    expect(next.winnerTeam).toBe("civilians");
    expect(next.currentScores["p3"]).toBe(20);
    expect(next.currentScores["p6"]).toBe(0);
  });
});

describe("mysteryroom: cases, hints and wrong codes", () => {
  it("ships eight solvable cases and picks one at random", () => {
    expect(MYSTERY_CASES).toHaveLength(8);
    const ids = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const room = testRoom("mysteryroom", 4) as unknown as Room<MysteryGameState>;
      const state = MysteryRoomEngine.createGame(room);
      ids.add(state.caseId);
      expect(MYSTERY_CASES).toContainEqual(MYSTERY_CASES.find((c) => c.id === state.caseId));
      expect(state.correctCode).toMatch(/^\d{4}$/);
      // Every participant holds a clue.
      for (const id of Object.keys(room.players)) {
        if (id !== "tv") expect(state.playerClues[id]).toBeDefined();
      }
    }
    // With 8 cases and 40 runs, effectively always more than one case shows up.
    expect(ids.size).toBeGreaterThan(1);
  });

  it("penalizes a wrong code with time and records the attempt", () => {
    const room = testRoom("mysteryroom", 4) as unknown as Room<MysteryGameState>;
    const state = MysteryRoomEngine.createGame(room);
    room.gameState = state;

    const wrong = state.correctCode.slice(0, 3) + ((Number(state.correctCode[3]) + 1) % 10);
    const next = MysteryRoomEngine.handlePlayerAction(room, "p1", { type: "submitCode", code: wrong });

    expect(next.phase).toBe("investigation");
    expect(next.isUnlocked).toBe(false);
    expect(next.wrongAttempts).toBe(1);
    expect(next.timeLeft).toBe(state.timeLeft - WRONG_CODE_PENALTY);
    expect(next.wrongFlash?.code).toBe(wrong);

    // Malformed codes are ignored entirely.
    room.gameState = next;
    expect(MysteryRoomEngine.handlePlayerAction(room, "p1", { type: "submitCode", code: "12" })).toBe(next);
    expect(MysteryRoomEngine.handlePlayerAction(room, "p1", { type: "submitCode", code: "abcd" })).toBe(next);
  });

  it("hints reveal one digit, cost time, and stop at the cap", () => {
    const room = testRoom("mysteryroom", 4) as unknown as Room<MysteryGameState>;
    const state = MysteryRoomEngine.createGame(room);
    room.gameState = { ...state, timeLeft: 120 };

    let next = MysteryRoomEngine.handlePlayerAction(room, "p1", { type: "requestHint" });
    expect(next.hintRevealed).toBe(1);
    expect(next.hintsUsed).toBe(1);
    expect(next.timeLeft).toBe(120 - HINT_TIME_PENALTY);
    expect(maskCode(next.correctCode, next.hintRevealed)).toBe(next.correctCode[0] + "•••");

    for (let i = 0; i < MAX_HINTS - 1; i++) {
      room.gameState = next;
      next = MysteryRoomEngine.handlePlayerAction(room, "p1", { type: "requestHint" });
    }
    expect(next.hintsUsed).toBe(MAX_HINTS);
    expect(next.timeLeft).toBe(120 - HINT_TIME_PENALTY * MAX_HINTS);

    room.gameState = next;
    expect(MysteryRoomEngine.handlePlayerAction(room, "p1", { type: "requestHint" })).toBe(next);
  });

  it("maskCode pads, caps and clamps safely", () => {
    expect(maskCode("1234", 0)).toBe("••••");
    expect(maskCode("1234", 4)).toBe("1234");
    expect(maskCode("1234", 99)).toBe("1234");
    expect(maskCode("1234", -2)).toBe("••••");
  });
});

describe("song3seconds: masked-lyric flash", () => {
  it("keeps the answer option honest and masks by difficulty", () => {
    expect(SONG_LIST.length).toBeGreaterThanOrEqual(20);
    for (const song of SONG_LIST) {
      const options = songOptions(song);
      expect(options).toContain(song.title);
      expect(options).toHaveLength(4);
      expect(new Set(options).size).toBe(options.length);
      expect(song.lyric.length).toBeGreaterThan(3);
    }
    const song = SONG_LIST[0];
    const letters = Array.from(song.lyric).length;
    expect(initialLyricRevealed(song, "easy")).toBeGreaterThan(initialLyricRevealed(song, "hard"));
    expect(initialLyricRevealed(song, "easy")).toBe(Math.max(1, Math.floor(letters * 0.4)));
    expect(initialLyricRevealed(song, "hard")).toBe(Math.max(1, Math.floor(letters * 0.15)));

    const mask = lyricMask(song, 2);
    expect(mask).toHaveLength(letters);
    expect(mask.slice(0, 2).every((m) => m.shown)).toBe(true);
    expect(mask.slice(2).every((m) => !m.shown)).toBe(true);
  });

  it("un-masks one lyric character every two seconds while answering", () => {
    const room = testRoom("song3seconds", 4) as unknown as Room<SongGameState>;
    const state = Song3SecondsEngine.createGame(room);
    room.gameState = { ...state, phase: "answering", timeLeft: 10, roundStartTime: Date.now() };
    const revealed0 = state.lyricRevealed;

    // 10 -> 9 (odd, no reveal) -> 8 (even, reveal)
    let next = Song3SecondsEngine.updateGameState(room);
    expect(next.timeLeft).toBe(9);
    expect(next.lyricRevealed).toBe(revealed0);
    room.gameState = next;
    next = Song3SecondsEngine.updateGameState(room);
    expect(next.timeLeft).toBe(8);
    expect(next.lyricRevealed).toBe(revealed0 + 1);

    // Reveals never overshoot the lyric length.
    const full = Array.from(state.currentSong.lyric).length;
    room.gameState = { ...next, lyricRevealed: full, timeLeft: 6 };
    next = Song3SecondsEngine.updateGameState(room);
    room.gameState = next;
    next = Song3SecondsEngine.updateGameState(room);
    expect(next.lyricRevealed).toBe(full);
  });

  it("plays the configured number of rounds", () => {
    const room = testRoom("song3seconds", 4) as unknown as Room<SongGameState>;
    room.settings.rounds = 2;
    const state = Song3SecondsEngine.createGame(room);
    expect(state.totalRounds).toBe(2);
    expect(state.totalRounds).toBeLessThanOrEqual(SONG_LIST.length);
  });
});

describe("kingtonight: batched tap-mash", () => {
  it("adds a batch of taps in one action", () => {
    const room = testRoom("kingtonight", 4) as unknown as Room<KingGameState>;
    const state = KingTonightEngine.createGame(room);
    room.gameState = { ...state, phase: "action", challenge: MINI_CHALLENGES[0] };

    const next = KingTonightEngine.handlePlayerAction(room, "p1", { type: "taps", count: 7 });
    expect(next.playerInputs["p1"]).toBe(7);

    room.gameState = next;
    const again = KingTonightEngine.handlePlayerAction(room, "p1", { type: "taps", count: 3 });
    expect(again.playerInputs["p1"]).toBe(10);
  });

  it("caps a batch and ignores garbage", () => {
    const room = testRoom("kingtonight", 4) as unknown as Room<KingGameState>;
    const state = KingTonightEngine.createGame(room);
    room.gameState = { ...state, phase: "action", challenge: MINI_CHALLENGES[0] };

    const next = KingTonightEngine.handlePlayerAction(room, "p1", { type: "taps", count: 999 });
    expect(next.playerInputs["p1"]).toBe(MAX_TAP_BATCH);

    room.gameState = next;
    expect(KingTonightEngine.handlePlayerAction(room, "p1", { type: "taps", count: -5 })).toBe(next);
    expect(KingTonightEngine.handlePlayerAction(room, "p1", { type: "taps", count: 1.5 })).toBe(next);
  });
});

describe("realbattle: body checks and the mega star", () => {
  function battleRoom(count = 4): Room<BattleGameState> {
    const room = testRoom(BATTLE_GAME_ID, count) as unknown as Room<BattleGameState>;
    room.gameState = RealBattleEngine.createGame(room);
    for (let i = 0; i < 3; i++) room.gameState = RealBattleEngine.updateGameState(room);
    return room;
  }

  it("knocks an opponent back on a body check without scoring", () => {
    const room = battleRoom();
    const state = room.gameState;
    // Park p2 8% ahead of p1 on the same row, p1 charging right at full tilt:
    // half a second later p1 has closed the gap and rammed the standing p2.
    const p1 = { ...state.positions["p1"], x: 30, y: 50 };
    state.positions["p1"] = { ...p1, dx: 1, dy: 0 };
    state.positions["p2"] = { ...p1, x: p1.x + 8, y: p1.y, score: 0 };
    state.positions["p3"] = { x: 50, y: 90, score: 0 };
    state.positions["p4"] = { x: 90, y: 10, score: 0 };
    state.items = [];
    state.settledAt = Date.now() - 500;
    room.gameState = state;

    const next = RealBattleEngine.handlePlayerAction(room, "p1", { type: "steer", dx: 0, dy: 0 });
    const p2 = next.positions["p2"];
    // p2 must end up shoved further right than its starting spot.
    expect(p2.x).toBeGreaterThan(p1.x + 8 + 1);
    expect(next.currentScores["p1"]).toBe(0);
    expect(next.currentScores["p2"]).toBe(0);
  });

  it("drops a 10-point mega star every 8 seconds and it can be collected", () => {
    const room = battleRoom();
    // Force the next tick to land on a mega-spawn second (timeLeft 9 -> 8).
    room.gameState = { ...room.gameState, timeLeft: 9, items: [] };
    const next = RealBattleEngine.updateGameState(room);
    expect(next.items).toHaveLength(1);
    const mega = next.items[0];
    expect(mega.type).toBe("mega");
    expect(mega.points).toBe(10);

    // Steer p1 straight at it, a quarter second at a time, until the mega star
    // itself is gone. Everyone else is parked far away in a corner.
    const others = { x: 95, y: 95, score: 0 };
    next.positions = { p1: next.positions["p1"], p2: others, p3: { ...others, x: 5 }, p4: { ...others, y: 5 } };
    let moved = next;
    for (let i = 0; i < 40 && moved.items.some((it) => it.id === mega.id); i++) {
      const pos = moved.positions["p1"];
      const len = Math.hypot(mega.x - pos.x, mega.y - pos.y) || 1;
      room.gameState = { ...moved, settledAt: Date.now() - 250 };
      moved = RealBattleEngine.handlePlayerAction(room, "p1", {
        type: "steer",
        dx: (mega.x - pos.x) / len,
        dy: (mega.y - pos.y) / len,
      });
    }
    room.gameState = { ...moved, settledAt: Date.now() - 250 };
    moved = RealBattleEngine.handlePlayerAction(room, "p1", { type: "steer", dx: 0, dy: 0 });
    expect(moved.items.some((it) => it.id === mega.id)).toBe(false);
    expect(moved.currentScores["p1"]).toBeGreaterThanOrEqual(10);
  });
});

describe("fireworkmaster: hand-drawn designs", () => {
  it("keeps valid strokes and repairs bad ones", () => {
    const good = sanitizeDesign({ strokes: [{ c: "#123abc", w: 6, p: [10, 10, 50, 60] }] });
    expect(good).toEqual({ strokes: [{ c: "#123abc", w: 6, p: [10, 10, 50, 60] }] });

    const repaired = sanitizeDesign({ strokes: [{ c: "banana", w: 99, p: [-5, 500, 20, 30, 7] }] });
    expect(repaired.strokes[0]).toEqual({ c: "#ff3b6b", w: 16, p: [0, 400, 20, 30] });

    // RTDB may hand arrays back as index-keyed objects.
    const roundTrip = sanitizeDesign({ strokes: { 0: { c: "#ffffff", w: 3, p: { 0: 1, 1: 2 } } } });
    expect(roundTrip.strokes[0].p).toEqual([1, 2]);

    expect(sanitizeDesign(null).strokes).toEqual([]);
    expect(sanitizeDesign({ strokes: [{ c: "#ffffff", w: 3, p: [1] }] }).strokes).toEqual([]);
  });

  it("rejects an empty drawing and gives no-shows a fallback at the deadline", () => {
    const room = testRoom("fireworkmaster", 4) as unknown as Room<
      Awaited<ReturnType<typeof FireworkMasterEngine.createGame>>
    >;
    room.gameState = FireworkMasterEngine.createGame(room);
    const empty = FireworkMasterEngine.handlePlayerAction(room, "p1", {
      type: "submitDesign",
      design: { strokes: [] },
    });
    expect(empty.designs["p1"]).toBeUndefined();
    room.gameState = { ...room.gameState, timeLeft: 1 };
    const shown = FireworkMasterEngine.updateGameState(room);
    expect(shown.phase).toBe("show");
    expect(shown.designs["p1"].strokes.length).toBeGreaterThan(0);
  });
});
