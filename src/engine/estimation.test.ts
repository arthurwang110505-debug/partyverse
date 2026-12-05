import { describe, expect, it } from "vitest";
import type { Room } from "@/types";
import { advanceRoomGame, applyRoomAction, startRoomGame } from "@/lib/gameSession";
import { gameHasSecrets, hydrateGameState, splitSecrets, viewGameState } from "@/lib/privateState";
import { assertUniqueIds } from "@/lib/contentAudit";
import { databaseRoundTrip, testRoom } from "@/test/fixtures";
import { normalizeGameState } from "./state";
import { participantIds } from "./participants";
import {
  CLOSEST_BONUS,
  ESTIMATE_QUESTIONS,
  ESTIMATION_GAME_ID,
  EstimationEngine,
  errorLabel,
  estimatePoints,
  formatEstimate,
  questionById,
  REVEAL_SECONDS,
  type EstimationGameState,
} from "./estimation";
import { GAMES } from "@/constants/games";
import { GAME_GUIDES } from "@/constants/gameGuides";
import { gameSettingsProfile } from "@/constants/gameSettings";

const T0 = 1_700_000_000_000;

function phaseOf(room: Room) {
  return {
    gameId: room.gameId,
    phase: room.gameState?.phase,
    round: room.gameState?.currentRound,
    startedAt: room.startedAt,
  };
}

function full(room: Room): EstimationGameState {
  return hydrateGameState(
    normalizeGameState(room.gameId, room.gameState),
    room.privateHost ?? null,
  ) as unknown as EstimationGameState;
}

function started(count = 3, settings: Partial<Room["settings"]> = {}): Room {
  const base = testRoom(ESTIMATION_GAME_ID, count);
  base.settings = { ...base.settings, ...settings };
  let room = startRoomGame(base, T0);
  for (const id of participantIds(room)) room = applyRoomAction(room, id, { type: "readyRules" }, phaseOf(room), T0);
  expect(room.gameState.phase).toBe("question");
  return room;
}

function guess(room: Room, id: string, value: number, now = T0 + 1000): Room {
  return applyRoomAction(room, id, { type: "guess", value }, phaseOf(room), now);
}

describe("estimation: question bank", () => {
  it("has unique, well-formed questions", () => {
    assertUniqueIds(
      ESTIMATE_QUESTIONS.map((q) => q.id),
      "estimation questions",
    );
    expect(ESTIMATE_QUESTIONS.length).toBeGreaterThanOrEqual(60);
    for (const q of ESTIMATE_QUESTIONS) {
      expect(q.question.length, q.id).toBeGreaterThan(5);
      expect(q.unit, q.id).toBeTruthy();
      expect(q.explain, q.id).toBeTruthy();
      expect(q.answer, q.id).toBeGreaterThan(0);
      expect(Number.isFinite(q.answer), q.id).toBe(true);
      if (q.span !== undefined) expect(q.span, q.id).toBeGreaterThan(0);
    }
  });

  it("is listed with copy, guide and settings", () => {
    expect(GAMES.some((g) => g.id === ESTIMATION_GAME_ID)).toBe(true);
    expect(GAME_GUIDES[ESTIMATION_GAME_ID]).toBeDefined();
    const profile = gameSettingsProfile(ESTIMATION_GAME_ID);
    expect(profile.hasDifficulty).toBe(true);
    expect(profile.defaultRounds).toBe(8);
  });
});

describe("estimation: scoring maths", () => {
  const moon = { answer: 384_400 };
  const year = { answer: 1969, span: 40 };

  it("gives 100 for an exact guess and judges by ratio, symmetric both ways", () => {
    expect(estimatePoints(moon, 384_400)).toBe(100);
    expect(estimatePoints(moon, 384_400 * 2)).toBe(estimatePoints(moon, 384_400 / 2));
    expect(estimatePoints(moon, 384_400 * 2, "medium")).toBe(57);
    expect(estimatePoints(moon, 384_400 * 5, "medium")).toBe(0);
    expect(estimatePoints(moon, 384_400 * 50, "medium")).toBe(0);
  });

  it("is scale-free: 10% off is the same score for any size of answer", () => {
    expect(estimatePoints({ answer: 3 }, 3.3)).toBe(estimatePoints({ answer: 8e9 }, 8.8e9));
  });

  it("gets stricter with difficulty", () => {
    const g = 384_400 * 1.5;
    expect(estimatePoints(moon, g, "easy")).toBeGreaterThan(estimatePoints(moon, g, "medium"));
    expect(estimatePoints(moon, g, "medium")).toBeGreaterThan(estimatePoints(moon, g, "hard"));
  });

  it("gives zero for zero on a ratio question", () => {
    expect(estimatePoints(moon, 0)).toBe(0);
  });

  it("judges year questions by difference, not ratio", () => {
    expect(estimatePoints(year, 1969)).toBe(100);
    expect(estimatePoints(year, 1989, "medium")).toBe(50);
    expect(estimatePoints(year, 1949, "medium")).toBe(50);
    expect(estimatePoints(year, 1900, "medium")).toBe(0);
    // A ratio would call 1950 "only 1% off" — the span rule doesn't.
    expect(estimatePoints(year, 1950, "medium")).toBeLessThan(60);
  });

  it("labels the miss in plain words", () => {
    expect(errorLabel({ answer: 100, unit: "公尺" }, 100)).toBe("完全正確！");
    expect(errorLabel({ answer: 100, unit: "公尺" }, 105)).toBe("差 5%");
    expect(errorLabel({ answer: 100, unit: "公尺" }, 300)).toBe("多了 3.0 倍");
    expect(errorLabel({ answer: 100, unit: "公尺" }, 25)).toBe("少了 4.0 倍");
    expect(errorLabel({ answer: 1969, span: 40, unit: "年" }, 1959)).toBe("少了 10 年");
  });

  it("formats big numbers the Chinese way", () => {
    expect(formatEstimate(508)).toBe("508");
    expect(formatEstimate(42.195)).toBe("42.195");
    expect(formatEstimate(23_400_000)).toBe("2,340 萬");
    expect(formatEstimate(384_400)).toBe("38.4 萬");
    expect(formatEstimate(8_000_000_000)).toBe("80 億");
    expect(formatEstimate(149_600_000)).toBe("1.5 億");
  });
});

describe("estimation: gameplay", () => {
  it("plays a whole game: hidden guesses, early reveal, closest bonus, winner", () => {
    let room = started(3, { rounds: 2, difficulty: "medium" });
    const [a, b, c] = participantIds(room);
    const q1 = full(room).question;
    expect(full(room).totalRounds).toBe(2);

    room = guess(room, a, q1.answer); // exact
    room = guess(room, b, q1.answer * 2);
    expect(full(room).phase).toBe("question");
    room = guess(room, c, q1.answer * 10);
    // Everyone online locked in → reveal straight away.
    let s = full(room);
    expect(s.phase).toBe("reveal");
    expect(s.closestIds).toEqual([a]);
    expect(s.roundPoints[a]).toBe(100 + CLOSEST_BONUS);
    expect(s.roundPoints[b]).toBe(estimatePoints(q1, q1.answer * 2, "medium"));
    expect(s.roundPoints[c]).toBe(0);
    expect(s.currentScores[a]).toBe(120);

    room = advanceRoomGame(room, T0 + 1000 + REVEAL_SECONDS * 1000 + 500);
    s = full(room);
    expect(s.phase).toBe("question");
    expect(s.currentRound).toBe(2);
    expect(s.question.id).not.toBe(q1.id);
    expect(s.guesses).toEqual({});

    // Round 2: nobody answers → the timer reveals with no points.
    const t2 = T0 + 1000 + REVEAL_SECONDS * 1000 + 500;
    room = advanceRoomGame(room, t2 + 26_000);
    s = full(room);
    expect(s.phase).toBe("reveal");
    expect(s.closestIds).toEqual([]);
    room = advanceRoomGame(room, t2 + 26_000 + REVEAL_SECONDS * 1000 + 500);
    expect(room.status).toBe("RESULTS");
    expect(room.gameState.winnerIds).toEqual([a]);
  });

  it("locks in one guess per question and rejects junk", () => {
    let room = started(3);
    const [a] = participantIds(room);
    for (const bad of [-1, Number.NaN, Infinity, 1e16, "500" as unknown as number]) {
      room = guess(room, a, bad);
      expect(full(room).guesses[a]).toBeUndefined();
    }
    room = guess(room, a, 500);
    room = guess(room, a, 900);
    expect(full(room).guesses[a]).toBe(500);
  });

  it("lets tied closest guesses share the bonus", () => {
    let room = started(2, { difficulty: "medium" });
    const [a, b] = participantIds(room);
    const q = full(room).question;
    // Same ratio on either side of the answer.
    room = guess(room, a, q.span ? q.answer + 5 : q.answer * 2);
    room = guess(room, b, q.span ? q.answer - 5 : q.answer / 2);
    const s = full(room);
    expect([...s.closestIds].sort()).toEqual([a, b].sort());
    expect(s.roundPoints[a]).toBe(s.roundPoints[b]);
  });

  it("does not wait for a disconnected player", () => {
    let room = started(3);
    const [a, b, c] = participantIds(room);
    room = { ...room, players: { ...room.players, [c]: { ...room.players[c], isConnected: false } } };
    room = guess(room, a, 10);
    room = guess(room, b, 20);
    expect(full(room).phase).toBe("reveal");
  });

  it("avoids questions seen in recent games", () => {
    const base = testRoom(ESTIMATION_GAME_ID, 3);
    const seen = ESTIMATE_QUESTIONS.slice(0, ESTIMATE_QUESTIONS.length - 10).map((q) => q.id);
    base.contentHistory = { [ESTIMATION_GAME_ID]: seen };
    base.settings = { ...base.settings, rounds: 8 };
    const state = EstimationEngine.createGame(base as unknown as Room<EstimationGameState>);
    const firstEight = state.questionOrder.slice(0, 8);
    expect(firstEight.every((id) => !seen.includes(id))).toBe(true);
    // Even when the fresh pool is short, the deck still covers every round.
    base.settings = { ...base.settings, rounds: 20 };
    const long = EstimationEngine.createGame(base as unknown as Room<EstimationGameState>);
    expect(long.questionOrder.length).toBeGreaterThanOrEqual(20);
    expect(long.questionOrder.slice(0, 10).every((id) => !seen.includes(id))).toBe(true);
    expect(questionById(long.questionOrder[0]).id).toBe(long.questionOrder[0]);
  });
});

describe("estimation: secrets", () => {
  it("hides the answer, the deck and other players' guesses until the reveal", () => {
    expect(gameHasSecrets(ESTIMATION_GAME_ID)).toBe(true);
    let room = started(3);
    const [a, b] = participantIds(room);
    room = guess(room, a, 123);

    const publicState = room.gameState as unknown as Record<string, unknown>;
    const blob = JSON.stringify(publicState);
    const q = full(room).question;
    expect((publicState.question as Record<string, unknown>).answer).toBeUndefined();
    expect((publicState.question as Record<string, unknown>).explain).toBeUndefined();
    expect(publicState.questionOrder).toBeUndefined();
    expect(blob).not.toContain(q.explain);
    expect(blob).not.toContain("123");
    expect((publicState.guessed as Record<string, boolean>)[a]).toBe(true);

    // a sees their own number, b sees nothing.
    const viewA = viewGameState(room, a, { myPrivate: room.private?.[a] ?? null });
    const viewB = viewGameState(room, b, { myPrivate: room.private?.[b] ?? null });
    expect(viewA.guesses).toEqual({ [a]: 123 });
    expect(viewB.guesses ?? {}).toEqual({});
    expect(JSON.stringify(viewB)).not.toContain("123");
    expect(JSON.stringify(room.private?.[b] ?? {})).not.toContain("123");

    // The host still sees everything.
    const host = viewGameState(room, "tv", { asHost: true, hostSecrets: room.privateHost ?? null });
    expect((host.guesses as Record<string, number>)[a]).toBe(123);
    expect((host.question as { answer: number }).answer).toBe(q.answer);
  });

  it("publishes answer and all guesses at the reveal, and survives an RTDB round trip", () => {
    let room = started(2);
    const [a, b] = participantIds(room);
    room = guess(room, a, 50);
    room = databaseRoundTrip(room);
    room = guess(room, b, 70);
    room = databaseRoundTrip(room);
    const s = normalizeGameState(room.gameId, room.gameState) as unknown as EstimationGameState;
    expect(s.phase).toBe("reveal");
    expect(s.question.answer).toBeGreaterThan(0);
    expect(s.guesses).toEqual({ [a]: 50, [b]: 70 });
    expect(s.closestIds.length).toBeGreaterThan(0);
    const split = splitSecrets(ESTIMATION_GAME_ID, s as unknown as Record<string, unknown>);
    expect(split.publicState.guesses).toEqual({ [a]: 50, [b]: 70 });
  });
});
