import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BombEngine,
  generateChallenge,
  holdLimitFor,
  holdTimeLeft,
  MIN_RECEIVE_SECONDS,
  survivorIds,
  type BombGameState,
} from "./bombCountdown";
import { advanceRoomGame, applyRoomAction } from "@/lib/gameSession";
import { testRoom } from "@/test/fixtures";
import type { Room } from "@/types";

function activeRoom(count = 4): Room<BombGameState> {
  for (let attempt = 0; attempt < 12; attempt++) {
    const room = testRoom("bombcountdown", count) as unknown as Room<BombGameState>;
    room.settings.timer = 10;
    room.gameState = BombEngine.createGame(room);
    for (let i = 0; i < 3; i++) room.gameState = BombEngine.updateGameState(room);
    // The "speed" challenge is a single GO button with no wrong option, so
    // re-roll until the fuse starts on a challenge with a choice.
    const c = room.gameState.challenge;
    if (c && c.options.some((option) => option !== c.correctAnswer)) return room;
  }
  throw new Error("could not roll a choice challenge");
}
function tick(room: Room<BombGameState>, count = 1) {
  for (let i = 0; i < count; i++) room.gameState = BombEngine.updateGameState(room);
  return room.gameState;
}
function answer(room: Room<BombGameState>, correct = true) {
  const state = room.gameState;
  const challenge = state.challenge!;
  return BombEngine.handlePlayerAction(room, state.bombHolderId, {
    type: "answer",
    challengeId: challenge.id,
    answer: correct ? challenge.correctAnswer : challenge.options.find((option) => option !== challenge.correctAnswer)!,
  });
}

beforeEach(() => vi.useFakeTimers().setSystemTime(100000));
afterEach(() => vi.useRealTimers());

describe("Bomb Countdown match rules", () => {
  it("briefs players before starting and never gives the display a turn", () => {
    const room = testRoom() as unknown as Room<BombGameState>;
    const state = BombEngine.createGame(room);
    expect(state.phase).toBe("briefing");
    expect(state.challenge).toBeNull();
    expect(state.currentScores).not.toHaveProperty("tv");
    const active = activeRoom().gameState;
    expect(active.phase).toBe("challenge");
    expect(active.bombHolderId).not.toBe("tv");
    expect(active.challenge?.targetPlayerId).toBe(active.bombHolderId);
  });
  it("only accepts a valid answer from the current holder for the current challenge", () => {
    const room = activeRoom();
    const initial = room.gameState;
    const act = { type: "answer", answer: initial.challenge!.correctAnswer, challengeId: initial.challenge!.id };
    const other = survivorIds(room).find((id) => id !== initial.bombHolderId)!;
    expect(BombEngine.handlePlayerAction(room, other, act)).toBe(initial);
    expect(BombEngine.handlePlayerAction(room, "tv", act)).toBe(initial);
    expect(BombEngine.handlePlayerAction(room, initial.bombHolderId, { ...act, challengeId: "old" })).toBe(initial);
    expect(BombEngine.handlePlayerAction(room, initial.bombHolderId, { ...act, answer: {} })).toBe(initial);
  });
  it("keeps the shared fuse running when passing and awards 10 points once", () => {
    const room = activeRoom();
    room.gameState.bombTimeLeft = 7;
    const holder = room.gameState.bombHolderId;
    const before = structuredClone(room.gameState);
    const next = answer(room);
    expect(next.bombTimeLeft).toBe(7);
    expect(next.bombHolderId).not.toBe(holder);
    expect(next.currentScores[holder]).toBe(10);
    expect(next.correctAnswers[holder]).toBe(1);
    expect(next.passes).toBe(1);
    expect(room.gameState).toEqual(before);
    room.gameState = next;
    expect(
      BombEngine.handlePlayerAction(room, holder, {
        type: "answer",
        answer: before.challenge!.correctAnswer,
        challengeId: before.challenge!.id,
      }),
    ).toBe(next);
  });
  it("penalizes a wrong answer and enforces a short retry cooldown", () => {
    const room = activeRoom();
    const holder = room.gameState.bombHolderId;
    room.gameState = answer(room, false);
    expect(room.gameState.bombTimeLeft).toBe(9);
    expect(room.gameState.bombHolderId).toBe(holder);
    expect(room.gameState.lastAnswer?.correct).toBe(false);
    expect(answer(room, false)).toBe(room.gameState);
    vi.advanceTimersByTime(500);
    expect(answer(room, false).bombTimeLeft).toBe(8);
  });
  it("ignores disconnected and eliminated recipients", () => {
    const room = activeRoom();
    const holder = room.gameState.bombHolderId;
    const others = survivorIds(room).filter((id) => id !== holder);
    room.players[others[0]].isConnected = false;
    room.gameState.eliminatedPlayers = [others[1]];
    expect(survivorIds(room, room.gameState.eliminatedPlayers).sort()).toEqual([holder, others[2]].sort());
    expect(answer(room).bombHolderId).toBe(others[2]);
  });
  it("ticks normally, then gives an explosion a visible pause", () => {
    const room = activeRoom();
    const holder = room.gameState.bombHolderId;
    expect(tick(room).bombTimeLeft).toBe(9);
    room.gameState.bombTimeLeft = 1;
    expect(tick(room).phase).toBe("exploded");
    expect(room.gameState.lastEliminatedId).toBe(holder);
    expect(room.gameState.eliminatedPlayers).toContain(holder);
    expect(room.gameState.bombTimeLeft).toBe(3);
    tick(room, 3);
    expect(room.gameState.phase).toBe("challenge");
    expect(room.gameState.bombHolderId).not.toBe(holder);
    expect(room.gameState.fuseDuration).toBeLessThan(10);
  });
  it("advances when the holder disconnects instead of waiting on a dead turn", () => {
    const room = activeRoom();
    room.players[room.gameState.bombHolderId].isConnected = false;
    expect(tick(room).phase).toBe("exploded");
  });
  it("awards the survivor once and restores everyone for the next configured round", () => {
    const room = activeRoom(2);
    const holder = room.gameState.bombHolderId;
    const survivor = survivorIds(room).find((id) => id !== holder)!;
    room.gameState.bombTimeLeft = 1;
    tick(room, 4);
    expect(room.gameState.phase).toBe("round_reveal");
    expect(room.gameState.currentScores[survivor]).toBe(50);
    expect(room.gameState.roundWins[survivor]).toBe(1);
    tick(room, 5);
    expect(room.gameState.phase).toBe("briefing");
    expect(room.gameState.currentRound).toBe(2);
    expect(room.gameState.eliminatedPlayers).toEqual([]);
    expect(room.gameState.currentScores[survivor]).toBe(50);
  });
  it("finishes only after the configured round count", () => {
    const room = activeRoom(2);
    room.gameState.totalRounds = 1;
    room.gameState.bombTimeLeft = 1;
    tick(room, 9);
    expect(room.gameState.phase).toBe("result");
    expect(room.gameState.winnerIds).toHaveLength(1);
    expect(BombEngine.endGame(room).winnerId).toBe(room.gameState.winnerId);
  });
  it("reports tied champions instead of breaking ties by player id", () => {
    const room = activeRoom();
    room.gameState.currentScores = { p1: 50, p2: 50, p3: 10, p4: 0 };
    expect(BombEngine.endGame(room).winnerIds).toEqual(["p1", "p2"]);
  });
  it("does not invent a survivor if everyone disconnected", () => {
    const room = activeRoom(2);
    Object.values(room.players).forEach((p) => {
      p.isConnected = false;
    });
    tick(room, 4);
    expect(room.gameState.roundWinnerId).toBeNull();
    expect(Object.values(room.gameState.currentScores)).toEqual([0, 0]);
  });
  it("difficulty changes the fuse and generates valid shuffled challenges", () => {
    const room = activeRoom();
    room.settings.difficulty = "hard";
    room.gameState = BombEngine.createGame(room);
    tick(room, 3);
    expect(room.gameState.fuseDuration).toBe(7);
    for (const difficulty of ["easy", "medium", "hard"]) {
      const challenge = generateChallenge("p1", difficulty, () => 0.7);
      expect(challenge.options).toContain(challenge.correctAnswer);
      expect(new Set(challenge.options).size).toBe(challenge.options.length);
      expect(challenge.targetPlayerId).toBe("p1");
    }
  });
});

describe("Bomb Countdown hold limit (no stalling, no last-second frame-ups)", () => {
  it("the first holder gets a personal hold limit inside the shared fuse", () => {
    const room = activeRoom();
    const state = room.gameState;
    expect(state.bombTimeLeft).toBe(10);
    expect(state.holdLimit).toBe(6);
    expect(state.holdUntil).toBe(4);
    expect(holdTimeLeft(state)).toBe(6);
  });

  it("sitting on the bomb past the hold limit blows it up in the holder's hands", () => {
    const room = activeRoom();
    const holder = room.gameState.bombHolderId;
    tick(room, 5);
    expect(room.gameState.phase).toBe("challenge");
    expect(holdTimeLeft(room.gameState)).toBe(1);
    tick(room);
    expect(room.gameState.phase).toBe("exploded");
    expect(room.gameState.explodeReason).toBe("hold");
    expect(room.gameState.lastEliminatedId).toBe(holder);
  });

  it("a pass in the final second still gives the receiver a fair fuse and a fresh hold limit", () => {
    const room = activeRoom();
    const holder = room.gameState.bombHolderId;
    room.gameState = { ...room.gameState, bombTimeLeft: 1, holdUntil: 0 };
    const next = answer(room);
    expect(next.bombHolderId).not.toBe(holder);
    expect(next.bombTimeLeft).toBe(MIN_RECEIVE_SECONDS);
    expect(holdTimeLeft(next)).toBe(MIN_RECEIVE_SECONDS);
    room.gameState = next;
    tick(room, MIN_RECEIVE_SECONDS - 1);
    expect(room.gameState.phase).toBe("challenge");
  });

  it("burning the fuse with deliberate wrong answers is not charged to the receiver either", () => {
    const room = activeRoom();
    for (let i = 0; i < 6; i++) {
      room.gameState = answer(room, false);
      vi.advanceTimersByTime(500);
    }
    expect(room.gameState.bombTimeLeft).toBe(4);
    expect(answer(room).bombTimeLeft).toBe(MIN_RECEIVE_SECONDS);
  });

  it("no top-up when the passer was handed little time or answered quickly — every round still ends", () => {
    const room = activeRoom();
    // Handed 3 s and passed at 1 s: they had no time to stall, so nothing is refunded.
    room.gameState = { ...room.gameState, bombTimeLeft: 1, holdUntil: 0, holdLimit: 3 };
    expect(answer(room).bombTimeLeft).toBe(1);

    // Everyone answers within a second: the fuse runs down and the bomb goes off.
    const fresh = activeRoom();
    let exploded = false;
    for (let i = 0; i < 40 && !exploded; i++) {
      fresh.gameState = answer(fresh);
      tick(fresh);
      exploded = fresh.gameState.phase === "exploded";
    }
    expect(exploded).toBe(true);
    expect(fresh.gameState.explodeReason).toBe("fuse");
  });

  it("a normal pass keeps the shared fuse and resets only the personal limit", () => {
    const room = activeRoom();
    tick(room, 4); // fuse 6, holder has 2 s left
    const next = answer(room);
    expect(next.bombTimeLeft).toBe(6);
    expect(next.holdLimit).toBe(6);
    expect(holdTimeLeft(next)).toBe(6);
  });

  it("the hold limit tightens as the bomb heats up, down to 3 s", () => {
    expect([0, 4, 8, 12, 40].map((passes) => holdLimitFor("easy", passes))).toEqual([6, 5, 4, 3, 3]);
    expect(holdLimitFor("medium", 0)).toBe(5);
    expect(holdLimitFor("hard", 0)).toBe(4);
    expect(holdLimitFor("hard", 99)).toBe(3);
  });

  it("the room clock extends the real deadline when a last-second pass tops up the fuse", () => {
    const base = testRoom("bombcountdown", 4) as unknown as Room<BombGameState>;
    base.settings.timer = 10;
    let room = base as unknown as Room;
    room.gameState = BombEngine.createGame(base) as unknown as Room["gameState"];
    room.status = "PLAYING";
    room.startedAt = 1;
    let now = 1_000_000;
    room.gameState = { ...room.gameState, phaseEndsAt: now + 3000 };
    for (let i = 0; i < 4 && (room.gameState as unknown as BombGameState).phase !== "challenge"; i++) {
      now += 1000;
      room = advanceRoomGame(room, now);
    }
    let state = room.gameState as unknown as BombGameState;
    expect(state.phase).toBe("challenge");
    // Stall until the very last second of the hold window, with the fuse almost out.
    room.gameState = { ...state, holdUntil: 0, phaseEndsAt: now + 900 };
    state = room.gameState as unknown as BombGameState;
    room = applyRoomAction(
      room,
      state.bombHolderId,
      { type: "answer", answer: state.challenge!.correctAnswer, challengeId: state.challenge!.id },
      { gameId: room.gameId, phase: "challenge", round: state.currentRound, startedAt: room.startedAt },
      now,
    );
    const after = room.gameState as unknown as BombGameState & { phaseEndsAt: number };
    expect(after.bombHolderId).not.toBe(state.bombHolderId);
    expect(after.bombTimeLeft).toBe(MIN_RECEIVE_SECONDS);
    expect(after.phaseEndsAt - now).toBeGreaterThanOrEqual((MIN_RECEIVE_SECONDS - 1) * 1000);
    // ~3 real seconds later the receiver is still holding a live bomb.
    room = advanceRoomGame(room, now + (MIN_RECEIVE_SECONDS - 1) * 1000 - 100);
    expect((room.gameState as unknown as BombGameState).phase).toBe("challenge");
  });
});
