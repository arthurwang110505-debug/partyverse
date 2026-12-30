import { describe, expect, it } from "vitest";
import type { Room, RoomSettings } from "@/types";
import { normalizeSettings } from "@/constants/gameSettings";
import { testRoom } from "@/test/fixtures";
import { PartyQuizEngine, rankIn, streakBonus, type QuizGameState } from "./partyQuiz";

function quizRoom(count = 3, patch: Partial<RoomSettings> = {}, deck?: unknown): Room<QuizGameState> {
  const room = testRoom("partyquiz", count) as unknown as Room<QuizGameState>;
  room.settings = normalizeSettings("partyquiz", patch);
  if (deck) room.privateHost = { quizDeck: deck };
  room.gameState = PartyQuizEngine.createGame(room);
  return room;
}

function answerAll(room: Room<QuizGameState>, correctFor: (id: string) => boolean): void {
  const state = room.gameState;
  for (const id of ["p1", "p2", "p3"]) {
    const choice = correctFor(id)
      ? state.answerKey.correctIndex
      : (state.answerKey.correctIndex + 1) % state.options.length;
    room.gameState = PartyQuizEngine.handlePlayerAction(room, id, { type: "answer", choice });
  }
}

function tickTo(room: Room<QuizGameState>, phase: string, maxTicks = 30): void {
  for (let i = 0; i < maxTicks && room.gameState.phase !== phase; i++) {
    room.gameState = PartyQuizEngine.updateGameState(room);
  }
  expect(room.gameState.phase).toBe(phase);
}

describe("PartyQuizEngine", () => {
  it("scores a correct answer with speed points and rejects a duplicate tap", () => {
    const room = quizRoom();
    const state = room.gameState;
    const correct = state.answerKey.correctIndex;
    const wrong = (correct + 1) % state.options.length;

    const first = PartyQuizEngine.handlePlayerAction(room, "p1", { type: "answer", choice: correct });
    expect(first.phase).toBe("question"); // two players still thinking
    expect(first.submitted.p1).toBe(true);

    const duplicate = PartyQuizEngine.handlePlayerAction({ ...room, gameState: first }, "p1", {
      type: "answer",
      choice: wrong,
    });
    expect(duplicate.answers.p1.choice).toBe(correct); // first tap stands
    expect(duplicate.submitted.p1).toBe(true);

    const outOfRange = PartyQuizEngine.handlePlayerAction({ ...room, gameState: first }, "p2", {
      type: "answer",
      choice: state.options.length,
    });
    expect(outOfRange.submitted.p2).toBeUndefined();
  });

  it("reveals early once every connected player has answered, splitting points by correctness", () => {
    const room = quizRoom();
    answerAll(room, (id) => id !== "p2");
    const state = room.gameState;
    expect(state.phase).toBe("reveal");
    expect(state.currentScores.p1).toBeGreaterThanOrEqual(500);
    expect(state.currentScores.p3).toBeGreaterThanOrEqual(500);
    expect(state.currentScores.p2).toBe(0);
    expect(state.review?.counts.reduce((sum, n) => sum + n, 0)).toBe(3);
    expect(state.review?.fastest?.id).toBeTruthy();
    expect(state.roundPoints.p1).toBe(state.currentScores.p1); // first round, score == round points
    // Everyone started joint-first at 0, so p2 alone dropping is −2.
    expect(state.rankChanges.p2).toBe(-2);
  });

  it("reveals on timeout even when someone never answers", () => {
    const room = quizRoom();
    room.gameState = { ...room.gameState, timeLeft: 1 };
    const next = PartyQuizEngine.updateGameState(room);
    expect(next.phase).toBe("reveal");
    expect(next.review?.counts.reduce((sum, n) => sum + n, 0)).toBe(0);
    expect(next.currentScores.p1).toBe(0);
  });

  it("walks reveal → leaderboard → next question and stacks streak bonuses", () => {
    const room = quizRoom();
    answerAll(room, (id) => id === "p1");
    expect(room.gameState.stats.p1.streak).toBe(1);

    tickTo(room, "leaderboard");
    const ranked = room.gameState;
    // First reveal: everyone began tied at rank 1, so the leader holds rank 1
    // and the wrong answerers slip one place.
    expect(ranked.rankChanges.p1).toBe(0);
    expect(ranked.rankChanges.p2).toBe(-1);
    expect(ranked.timeLeft).toBeGreaterThan(0);

    tickTo(room, "question");
    expect(room.gameState.currentRound).toBe(2);

    // Round 2: p1 answers correctly again — the streak must survive the gap.
    answerAll(room, (id) => id === "p1");
    tickTo(room, "leaderboard");
    tickTo(room, "question");
    answerAll(room, (id) => id === "p1");
    const third = room.gameState;
    expect(third.phase).toBe("reveal");
    expect(third.stats.p1.streak).toBe(3);
    // 500 base + speed + the 100-point streak bonus.
    expect(third.roundPoints.p1).toBeGreaterThanOrEqual(600);
    expect(third.roundPoints.p2).toBe(0);
  });

  it("finishes after the chosen question count with winners and awards", () => {
    const room = quizRoom(3, { rounds: 5, timer: 10 });
    for (let round = 1; round <= 5; round++) {
      answerAll(room, (id) => id === "p1");
      if (round === 5) break;
      tickTo(room, "leaderboard");
      tickTo(room, "question");
    }
    tickTo(room, "leaderboard");
    tickTo(room, "result");
    const result = room.gameState;
    expect(result.phase).toBe("result");
    expect(result.winnerIds).toEqual(["p1"]);

    room.gameState = result;
    const summary = PartyQuizEngine.endGame(room);
    expect(summary.scores.p1).toBeGreaterThan(0);
    expect(summary.winnerId).toBe("p1");
    expect(summary.achievements.some((a) => a.id === "quiz_correct")).toBe(true);
    expect(summary.achievements.find((a) => a.id === "quiz_correct")?.playerId).toBe("p1");
    expect(summary.achievements.some((a) => a.id === "quiz_perfect")).toBe(true);
  });

  it("plays a host-supplied custom deck instead of the built-in bank", () => {
    const deck = {
      title: "我的題庫",
      questions: [
        { prompt: "1 + 1 = ?", options: ["2", "3", "4", "5"], correctIndex: 0, explain: "一加一等於二。" },
        { prompt: "太陽從哪邊升起？", options: ["東", "西", "南", "北"], correctIndex: 0, explain: "太陽東昇西落。" },
      ],
    };
    const room = quizRoom(2, { quizBank: "custom", rounds: 5 }, deck);
    expect(room.gameState.totalRounds).toBe(2); // deck is smaller than 題數
    expect(["1 + 1 = ?", "太陽從哪邊升起？"]).toContain(room.gameState.prompt);
    const expected = room.gameState.prompt.startsWith("1 + 1") ? "2" : "東";
    expect(room.gameState.options[room.gameState.answerKey.correctIndex]).toBe(expected);
    expect(room.gameState.quizDeck?.title).toBe("我的題庫");
  });

  it("plays only the 2026 year-review bank when it is selected", () => {
    const room = quizRoom(2, { quizBank: "yearreview", rounds: 5 });
    const state = room.gameState;
    expect(state.category).toBe("2026 年度回顧");
    expect(state.questionOrder).toHaveLength(5);
    expect(state.questionOrder.every((id) => id.startsWith("yearreview-"))).toBe(true);
    expect(state.prompt).toBeTruthy();
  });

  it("refuses to start a custom-bank room whose deck is missing", () => {
    const room = testRoom("partyquiz", 2) as unknown as Room<QuizGameState>;
    room.settings = normalizeSettings("partyquiz", { quizBank: "custom" });
    expect(() => PartyQuizEngine.createGame(room)).toThrow(/找不到自訂題庫/);
  });

  it("uses built-in questions when a session plan overrides the bank", () => {
    const room = testRoom("partyquiz", 2) as unknown as Room<QuizGameState>;
    room.settings = normalizeSettings("partyquiz", { quizBank: "custom" });
    room.privateHost = { quizDeck: { title: "deck", questions: [] } };
    room.sessionPlan = {
      mode: "standard",
      budgetMinutes: 5,
      entries: [],
      played: [],
      startedAt: Date.now(),
    };
    // A session draw never carries custom decks — an empty deck would break
    // play, so the engine must fall back to the built-in pool.
    const state = PartyQuizEngine.createGame(room);
    expect(state.totalRounds).toBeGreaterThan(0);
    expect(state.questionOrder.length).toBeGreaterThan(0);
    expect(state.prompt).toBeTruthy();
  });
});

describe("quiz helpers", () => {
  it("streak bonuses only kick in from the third consecutive correct", () => {
    expect(streakBonus(1)).toBe(0);
    expect(streakBonus(2)).toBe(0);
    expect(streakBonus(3)).toBe(100);
    expect(streakBonus(4)).toBe(100);
    expect(streakBonus(5)).toBe(200);
    expect(streakBonus(12)).toBe(200);
  });

  it("ranks with competition scoring (ties share a rank)", () => {
    const scores = { a: 100, b: 100, c: 50, d: 0 };
    expect(rankIn(scores, "a")).toBe(1);
    expect(rankIn(scores, "b")).toBe(1);
    expect(rankIn(scores, "c")).toBe(3);
    expect(rankIn(scores, "d")).toBe(4);
  });
});
