import { describe, it, expect } from "vitest";
import type { Room } from "@/types";
import { getGameEngine, isPlayable, playableGameIds } from "./index";
import { WerewolfEngine, WEREWOLF_GAME_ID } from "./werewolf";
import { ChristmasGiftEngine, CHRISTMAS_GAME_ID } from "./christmasGift";
import { AIBullshitEngine, AIBULLSHIT_GAME_ID } from "./aiBullshit";
import { WhoIsUndercoverEngine, UNDERCOVER_GAME_ID } from "./whoIsUndercover";
import { Song3SecondsEngine, SONG_GAME_ID } from "./song3Seconds";
import { KingTonightEngine, KING_GAME_ID, MINI_CHALLENGES } from "./kingTonight";
import { FireworkMasterEngine, FIREWORK_GAME_ID } from "./fireworkMaster";
import { DrawAndGuessEngine, DRAW_GAME_ID } from "./drawAndGuess";
import { RealBattleEngine, BATTLE_GAME_ID } from "./realBattle";
import { MysteryRoomEngine, MYSTERY_CASES, MYSTERY_GAME_ID } from "./mysteryRoom";
import { CHAIRS_GAME_ID } from "./musicalChairs";
import { MOLES_GAME_ID } from "./whackMoles";
import { SIMON_GAME_ID } from "./simonSays";
import { CHAIN_GAME_ID } from "./wordChain";
import { BRAIN_GAME_ID } from "./brainTeaser";
import { FOLLOW_GAME_ID } from "./followMe";
import { GEO_GAME_ID } from "./geoGuessr";
import { ESTIMATION_GAME_ID } from "./estimation";
import { PARTY_QUIZ_GAME_ID } from "./partyQuiz";

function createMockRoom(gameId: string): Room<any> {
  return {
    id: "TEST1",
    gameId,
    hostPlayerId: "p1",
    status: "PLAYING",
    createdAt: Date.now(),
    settings: {
      timer: 15,
      difficulty: "easy",
      rounds: 3,
      soundEnabled: true,
      ageMode: "family",
    },
    players: {
      p1: { id: "p1", nickname: "小明", avatar: "🐱", isHost: true, isConnected: true, score: 0 },
      p2: { id: "p2", nickname: "小美", avatar: "🐰", isHost: false, isConnected: true, score: 0 },
      p3: { id: "p3", nickname: "阿強", avatar: "🐻", isHost: false, isConnected: true, score: 0 },
    },
    gameState: {},
  };
}

describe("All 20 Games Engine Registry", () => {
  it("registers all 20 games as playable", () => {
    expect(playableGameIds()).toHaveLength(20);
    const ids = [
      "bombcountdown",
      WEREWOLF_GAME_ID,
      CHRISTMAS_GAME_ID,
      AIBULLSHIT_GAME_ID,
      UNDERCOVER_GAME_ID,
      SONG_GAME_ID,
      KING_GAME_ID,
      FIREWORK_GAME_ID,
      DRAW_GAME_ID,
      BATTLE_GAME_ID,
      MYSTERY_GAME_ID,
      CHAIRS_GAME_ID,
      MOLES_GAME_ID,
      SIMON_GAME_ID,
      CHAIN_GAME_ID,
      BRAIN_GAME_ID,
      FOLLOW_GAME_ID,
      GEO_GAME_ID,
      ESTIMATION_GAME_ID,
      PARTY_QUIZ_GAME_ID,
    ];
    for (const id of ids) {
      expect(isPlayable(id)).toBe(true);
      expect(getGameEngine(id)).not.toBeNull();
    }
  });
});

describe("Werewolf Engine", () => {
  it("assigns roles and lets good team win when werewolf is exiled", () => {
    const room = createMockRoom(WEREWOLF_GAME_ID);
    const state = WerewolfEngine.createGame(room);
    expect(state.phase).toBe("role_reveal");
    const wolfId = Object.entries(state.roles).find(([, r]) => r === "werewolf")![0];
    const goodIds = Object.keys(room.players).filter((id) => id !== wolfId);

    room.gameState = { ...state, phase: "day_voting", timeLeft: 20, votes: {} };
    let next = room.gameState;
    for (const id of Object.keys(room.players)) {
      next = WerewolfEngine.handlePlayerAction(room, id, { type: "vote", targetPlayerId: wolfId });
      room.gameState = next;
    }

    expect(next.phase).toBe("result");
    expect(next.winnerTeam).toBe("good");
    expect(next.currentScores[goodIds[0]]).toBeGreaterThanOrEqual(30);
  });
});

describe("Christmas Gift Engine", () => {
  it("creates gift boxes, records picks, and scores reveal", () => {
    const room = createMockRoom(CHRISTMAS_GAME_ID);
    const state = ChristmasGiftEngine.createGame(room);
    expect(state.phase).toBe("picking");
    expect(state.boxes).toHaveLength(5);

    room.gameState = state;
    let next = ChristmasGiftEngine.handlePlayerAction(room, "p1", { type: "pickBox", boxId: state.boxes[0].id });
    room.gameState = next;
    next = ChristmasGiftEngine.handlePlayerAction(room, "p2", { type: "pickBox", boxId: state.boxes[1].id });
    room.gameState = next;
    next = ChristmasGiftEngine.handlePlayerAction(room, "p3", { type: "pickBox", boxId: state.boxes[2].id });

    expect(next.phase).toBe("reveal");
    expect(Object.values(next.currentScores).some((v) => v > 0)).toBe(true);
  });
});

describe("AI Bullshit Engine", () => {
  it("progresses through submitting, voting, and scoring", () => {
    const room = createMockRoom(AIBULLSHIT_GAME_ID);
    const state = AIBullshitEngine.createGame(room);
    expect(state.phase).toBe("submitting");

    room.gameState = state;
    let next = AIBullshitEngine.handlePlayerAction(room, "p1", { type: "submitBluff", text: "把頭放在水裡" });
    room.gameState = next;
    next = AIBullshitEngine.handlePlayerAction(room, "p1", { type: "submitBluff", text: "吃三顆檸檬" });
    room.gameState = next;
    next = AIBullshitEngine.handlePlayerAction(room, "p2", { type: "submitBluff", text: "倒立吃香蕉" });
    room.gameState = next;
    next = AIBullshitEngine.handlePlayerAction(room, "p2", { type: "finishBluffs" });
    room.gameState = next;
    next = AIBullshitEngine.handlePlayerAction(room, "p3", { type: "submitBluff", text: "敲鑼打鼓" });
    room.gameState = next;
    expect(next.phase).toBe("submitting"); // p3 may still add a second bluff
    next = AIBullshitEngine.handlePlayerAction(room, "p3", { type: "finishBluffs" });

    expect(next.phase).toBe("voting");
    expect(next.options.length).toBe(5); // 4 player bluffs + 1 real

    // Now players vote. Ballot ids are opaque, so locate choices by metadata.
    room.gameState = next;
    const realId = next.options.find((o) => o.isReal)!.id;
    const p1FakeId = next.options.find((o) => o.authorPlayerId === "p1")!.id;
    // p1 votes for real
    next = AIBullshitEngine.handlePlayerAction(room, "p1", { type: "voteAnswer", optionId: realId });
    room.gameState = next;
    // p2 votes for p1's fake
    next = AIBullshitEngine.handlePlayerAction(room, "p2", { type: "voteAnswer", optionId: p1FakeId });
    room.gameState = next;
    // p3 votes for real
    next = AIBullshitEngine.handlePlayerAction(room, "p3", { type: "voteAnswer", optionId: realId });

    expect(next.phase).toBe("reveal");
    expect(next.currentScores["p1"]).toBe(15); // 10 for real + 5 for fooling p2
    expect(next.currentScores["p2"]).toBe(0);
    expect(next.currentScores["p3"]).toBe(10); // 10 for real
  });
});

describe("Who Is Undercover Engine", () => {
  it("assigns secret words and calculates elimination", () => {
    const room = createMockRoom(UNDERCOVER_GAME_ID);
    const state = WhoIsUndercoverEngine.createGame(room);
    expect(state.phase).toBe("viewing_words");
    expect(state.undercoverPlayerId).toBeDefined();

    const undercoverId = state.undercoverPlayerId;
    const civilianIds = Object.keys(room.players).filter((id) => id !== undercoverId);

    expect(state.playerWords[undercoverId]).toBe(state.undercoverWord);
    expect(state.playerWords[civilianIds[0]]).toBe(state.civilianWord);

    // Skip to voting
    state.phase = "voting";
    room.gameState = state;

    // Everyone accuses the undercover (who cannot vote for themselves).
    let next = state;
    for (const id of Object.keys(room.players)) {
      const target = id === undercoverId ? civilianIds[0] : undercoverId;
      next = WhoIsUndercoverEngine.handlePlayerAction(room, id, { type: "vote", targetPlayerId: target });
      room.gameState = next;
    }

    expect(next.phase).toBe("result");
    expect(next.winnerTeam).toBe("civilians");
    expect(next.currentScores[civilianIds[0]]).toBe(20);
  });
});

describe("Song 3 Seconds Engine", () => {
  it("handles fast answers with speed bonus", () => {
    const room = createMockRoom(SONG_GAME_ID);
    const state = Song3SecondsEngine.createGame(room);
    expect(state.phase).toBe("listen");

    state.phase = "answering";
    state.roundStartTime = Date.now() - 500; // 500ms elapsed
    room.gameState = state;

    const correctTitle = state.currentSong.title;
    let next = Song3SecondsEngine.handlePlayerAction(room, "p1", { type: "answer", choice: correctTitle });
    room.gameState = next;
    next = Song3SecondsEngine.handlePlayerAction(room, "p2", { type: "answer", choice: "Wrong Choice" });
    room.gameState = next;
    next = Song3SecondsEngine.handlePlayerAction(room, "p3", { type: "answer", choice: correctTitle });

    expect(next.phase).toBe("reveal");
    expect(next.currentScores["p1"]).toBeGreaterThanOrEqual(10);
    expect(next.currentScores["p2"]).toBe(0);
  });
});

describe("King Tonight Engine", () => {
  it("counts taps in tap_mash mini challenge", () => {
    const room = createMockRoom(KING_GAME_ID);
    const state = KingTonightEngine.createGame(room);
    expect(state.phase).toBe("briefing");

    state.phase = "action";
    state.challenge = MINI_CHALLENGES[0];
    room.gameState = state;

    let next = state;
    for (let i = 0; i < 5; i++) {
      next = KingTonightEngine.handlePlayerAction(room, "p1", { type: "tap" });
      room.gameState = next;
    }

    expect(next.playerInputs["p1"]).toBe(5);
  });
});

describe("Firework Master Engine", () => {
  it("submits designs and counts votes for best fireworks", () => {
    const room = createMockRoom(FIREWORK_GAME_ID);
    const state = FireworkMasterEngine.createGame(room);
    expect(state.phase).toBe("designing");

    room.gameState = state;
    let next = FireworkMasterEngine.handlePlayerAction(room, "p1", {
      type: "submitDesign",
      design: { strokes: [{ c: "#ff0000", w: 6, p: [100, 100, 300, 300] }] },
    });
    room.gameState = next;
    next = FireworkMasterEngine.handlePlayerAction(room, "p2", {
      type: "submitDesign",
      design: { strokes: [{ c: "#ff0000", w: 6, p: [100, 100, 300, 300] }] },
    });
    room.gameState = next;
    next = FireworkMasterEngine.handlePlayerAction(room, "p3", {
      type: "submitDesign",
      design: { strokes: [{ c: "#ff0000", w: 6, p: [100, 100, 300, 300] }] },
    });

    expect(next.phase).toBe("show");

    // Transition to voting
    next.phase = "voting";
    room.gameState = next;
    // p1 votes p2, p2 votes p1, p3 votes p1
    next = FireworkMasterEngine.handlePlayerAction(room, "p1", { type: "voteDesign", targetPlayerId: "p2" });
    room.gameState = next;
    next = FireworkMasterEngine.handlePlayerAction(room, "p2", { type: "voteDesign", targetPlayerId: "p1" });
    room.gameState = next;
    next = FireworkMasterEngine.handlePlayerAction(room, "p3", { type: "voteDesign", targetPlayerId: "p1" });

    expect(next.phase).toBe("result");
    expect(next.winnerId).toBe("p1");
    expect(next.currentScores["p1"]).toBe(30); // 2 votes * 15 pts
  });
});

describe("Draw and Guess Engine", () => {
  it("accepts live strokes and rewards correct guesses", () => {
    const room = createMockRoom(DRAW_GAME_ID);
    room.gameState = DrawAndGuessEngine.createGame(room);
    for (let i = 0; i < 3; i++) room.gameState = DrawAndGuessEngine.updateGameState(room);
    const state = room.gameState;
    const drawer = state.drawerPlayerId;
    const guesser = Object.keys(room.players).find((id) => id !== drawer)!;
    room.gameState = DrawAndGuessEngine.handlePlayerAction(room, drawer, {
      type: "addStroke",
      canvasVersion: 0,
      stroke: { id: "live-1", revision: 1, color: "#ffffff", width: 6, points: [10, 20, 30, 40] },
    });
    expect(room.gameState.strokes).toHaveLength(1);
    const next = DrawAndGuessEngine.handlePlayerAction(room, guesser, { type: "guessWord", word: state.prompt.word });
    expect(next.correctPlayerIds).toContain(guesser);
    expect(next.currentScores[guesser]).toBe(25);
    expect(next.currentScores[drawer]).toBe(5);
  });
});

describe("Real Battle Engine", () => {
  it("moves players and collects arena items", () => {
    const room = createMockRoom(BATTLE_GAME_ID);
    const state = RealBattleEngine.createGame(room);
    expect(state.phase).toBe("countdown");

    state.phase = "battle";
    // Place item directly on p1's position
    const p1Pos = state.positions["p1"];
    // Plus far-off coins so the pickup does not trigger a random respawn next to p1.
    state.items = [
      { id: "star_1", x: p1Pos.x + 1, y: p1Pos.y, type: "star", points: 5 },
      ...[0, 1, 2].map((i) => ({
        id: `far_${i}`,
        x: p1Pos.x > 50 ? 6 + i : 94 - i,
        y: p1Pos.y > 50 ? 6 : 94,
        type: "coin" as const,
        points: 2,
      })),
    ];
    state.settledAt = Date.now() - 100;
    room.gameState = state;

    const next = RealBattleEngine.handlePlayerAction(room, "p1", { type: "steer", dx: 0.1, dy: 0 });
    expect(next.currentScores["p1"]).toBe(5);
  });
});

describe("Mystery Room Engine", () => {
  it("distributes clues and solves with the case's correct passcode", () => {
    const room = createMockRoom(MYSTERY_GAME_ID);
    const state = MysteryRoomEngine.createGame(room);
    expect(state.phase).toBe("investigation");
    expect(state.playerClues["p1"]).toBeDefined();
    expect(MYSTERY_CASES.some((c) => c.id === state.caseId)).toBe(true);

    room.gameState = state;
    const next = MysteryRoomEngine.handlePlayerAction(room, "p1", {
      type: "submitCode",
      code: state.correctCode,
    });

    expect(next.isUnlocked).toBe(true);
    expect(next.phase).toBe("result");
    expect(next.currentScores["p1"]).toBe(35); // 20 base + 15 solver bonus
    expect(next.currentScores["p2"]).toBe(20);
  });
});
