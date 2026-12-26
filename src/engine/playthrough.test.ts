import { describe, expect, it, vi } from "vitest";
import type { Room, RoomSettings } from "@/types";
import { advanceRoomGame, applyRoomAction, startRoomGame } from "@/lib/gameSession";
import { testRoom } from "@/test/fixtures";
import { playableGameIds } from "./index";
import { hydrateGameState } from "@/lib/privateState";
import { simonSequence } from "./simonSays";

/**
 * Full-match simulations: every game starts from a LOBBY and must reach
 * RESULTS with honest scores when its players behave. This is the headless
 * stand-in for a human playtest of all ten modes.
 */

interface Runner {
  room: Room;
  now: number;
  ticks: number;
  submit: (playerId: string, action: unknown) => void;
}

function expectedPhase(room: Room) {
  return {
    gameId: room.gameId,
    phase: room.gameState?.phase,
    round: room.gameState?.currentRound,
    startedAt: room.startedAt,
  };
}

/**
 * Play a whole match. `drive` runs before each 1s host tick and may submit
 * actions as any player through `runner.submit`. Returns the finished room
 * (status RESULTS).
 */
function playMatch(
  gameId: string,
  drive: (room: Room, runner: Runner) => void,
  options: { players?: number; settings?: Partial<RoomSettings>; maxSeconds?: number } = {},
): Room {
  const base = testRoom(gameId, options.players ?? 4);
  if (options.settings) {
    base.settings = { ...base.settings, ...options.settings };
  }
  const t0 = 1_700_000_000_000;
  const runner: Runner = { room: startRoomGame(base, t0), now: t0, ticks: 0, submit: () => {} };
  runner.submit = (playerId, action) => {
    runner.room = applyRoomAction(runner.room, playerId, action, expectedPhase(runner.room), runner.now);
  };
  for (const id of playerIds(runner.room)) runner.submit(id, { type: "readyRules" });
  expect(runner.room.gameState.phase).not.toBe("rules");
  const maxSeconds = options.maxSeconds ?? 600;
  for (let i = 0; i < maxSeconds && runner.room.status !== "RESULTS"; i++) {
    drive(runner.room, runner);
    runner.ticks += 1;
    runner.now += 1000;
    runner.room = advanceRoomGame(runner.room, runner.now);
  }
  expect(runner.room.status, `${gameId}: match did not finish within ${maxSeconds}s`).toBe("RESULTS");
  return runner.room;
}

function playerIds(room: Room): string[] {
  return Object.keys(room.players).filter((id) => room.players[id].role !== "display");
}

/** Engines publish secrets on privateHost; tests drive with the full hydrated state. */
function fullState<T = Record<string, unknown>>(room: Room): T {
  return hydrateGameState(room.gameState as Record<string, unknown>, room.privateHost ?? null) as T;
}

describe("full match playthroughs (all games reach results)", () => {
  it("werewolf: night actions complete and village exiles the wolf", () => {
    const room = playMatch(
      "werewolf",
      (r, runner) => {
        const s = fullState<{
          phase: string;
          roles: Record<string, string>;
          eliminatedPlayerIds: string[];
          wolfVotes: Record<string, string>;
          votes: Record<string, string>;
          seerCheckedThisNight: boolean;
          witchAntidoteLeft: boolean;
          nightVictimId: string | null;
        }>(r);
        const living = playerIds(r).filter((id) => !s.eliminatedPlayerIds.includes(id));
        const wolfId = Object.entries(s.roles).find(([, role]) => role === "werewolf")![0];
        const goodTarget = living.find((id) => id !== wolfId)!;

        if (s.phase === "night_werewolf" && !s.wolfVotes[wolfId]) {
          runner.submit(wolfId, { type: "wolfVote", targetPlayerId: goodTarget });
        }
        if (s.phase === "night_seer" && !s.seerCheckedThisNight) {
          const seerId = living.find((id) => s.roles[id] === "seer");
          if (seerId) runner.submit(seerId, { type: "seerCheck", targetPlayerId: wolfId });
        }
        if (s.phase === "night_witch") {
          const witchId = living.find((id) => s.roles[id] === "witch");
          if (witchId)
            runner.submit(witchId, {
              type: "witchAction",
              choice: s.nightVictimId && s.witchAntidoteLeft ? "save" : "skip",
            });
        }
        if (s.phase === "day_discussion") {
          for (const id of living) runner.submit(id, { type: "readyVote" });
        }
        if (s.phase === "day_voting") {
          for (const id of living) {
            if (!s.votes[id]) runner.submit(id, { type: "vote", targetPlayerId: wolfId });
          }
        }
      },
      { maxSeconds: 200 },
    );
    expect((room.gameState as { winnerTeam: string }).winnerTeam).toBe("good");
    expect((room.gameState as { phase: string }).phase).toBe("result");
  });

  it("redpacket: players pick packets across rounds until final results", () => {
    const room = playMatch(
      "redpacket",
      (r, runner) => {
        const s = r.gameState as {
          phase: string;
          packets: Array<{ id: string }>;
          picks: Record<string, string>;
        };
        if (s.phase !== "picking") return;
        playerIds(r).forEach((id, idx) => {
          if (!s.picks[id]) runner.submit(id, { type: "pickPacket", packetId: s.packets[idx % s.packets.length].id });
        });
      },
      { settings: { rounds: 2, timer: 8 } },
    );
    const scores = (room.gameState as { currentScores: Record<string, number> }).currentScores;
    expect(Object.values(scores).some((v) => v > 0)).toBe(true);
  });

  it("aibullshit: bluffs, votes for the real answer, accumulates points", () => {
    const room = playMatch(
      "aibullshit",
      (r, runner) => {
        const s = hydrateGameState(r.gameState, r.privateHost) as {
          phase: string;
          submissions: Record<string, string>;
          votes: Record<string, string>;
          options: Array<{ id: string; isReal: boolean }>;
        };
        for (const id of playerIds(r)) {
          if (s.phase === "submitting" && !s.submissions[id]) {
            runner.submit(id, { type: "submitBluff", text: `唬爛答案 ${id}` });
            runner.submit(id, { type: "finishBluffs" });
          }
          if (s.phase === "voting" && !s.votes[id]) {
            const realId = s.options.find((o) => o.isReal)!.id;
            runner.submit(id, { type: "voteAnswer", optionId: realId });
          }
        }
      },
      { settings: { rounds: 2 } },
    );
    const scores = (room.gameState as { currentScores: Record<string, number> }).currentScores;
    // All four voted for the real answer: everyone banked +10 per round.
    for (const id of playerIds(room)) expect(scores[id]).toBeGreaterThanOrEqual(20);
  });

  it("whoisundercoveragent: table outvotes the spy, civilians take the win", () => {
    const room = playMatch(
      "whoisundercoveragent",
      (r, runner) => {
        const s = fullState<{ phase: string; votes: Record<string, string>; undercoverPlayerId: string }>(r);
        if (s.phase !== "voting") return;
        for (const id of playerIds(r)) {
          if (!s.votes[id]) runner.submit(id, { type: "vote", targetPlayerId: s.undercoverPlayerId });
        }
      },
      { maxSeconds: 300 },
    );
    expect((room.gameState as { winnerTeam: string }).winnerTeam).toBe("civilians");
    expect((room.gameState as { phase: string }).phase).toBe("result");
  });

  it("bombcountdown: bomb gets passed on correct answers until a round winner", () => {
    let passesSeen = 0;
    const room = playMatch(
      "bombcountdown",
      (r, runner) => {
        const s = r.gameState as {
          phase: string;
          challenge: { correctAnswer: string; id: string } | null;
          bombHolderId: string;
          passes: number;
        };
        if (s.phase !== "challenge" || !s.challenge) return;
        passesSeen = Math.max(passesSeen, s.passes);
        runner.submit(s.bombHolderId, {
          type: "answer",
          challengeId: s.challenge.id,
          answer: s.challenge.correctAnswer,
        });
      },
      { players: 3, settings: { rounds: 2, timer: 12 } },
    );
    expect(passesSeen).toBeGreaterThan(0);
    const scores = (room.gameState as { currentScores: Record<string, number> }).currentScores;
    expect(Math.max(...Object.values(scores))).toBeGreaterThanOrEqual(50); // a survivor got +50
  });

  it("song3seconds: correct answers score, rounds advance to the final result", () => {
    const room = playMatch(
      "song3seconds",
      (r, runner) => {
        const s = hydrateGameState(r.gameState, r.privateHost) as {
          phase: string;
          currentSong: { title: string };
          playerAnswers: Record<string, string>;
        };
        if (s.phase !== "answering") return;
        for (const id of playerIds(r)) {
          if (!s.playerAnswers[id]) runner.submit(id, { type: "answer", choice: s.currentSong.title });
        }
      },
      { settings: { rounds: 3 } },
    );
    const scores = (room.gameState as { currentScores: Record<string, number> }).currentScores;
    for (const id of playerIds(room)) expect(scores[id]).toBeGreaterThanOrEqual(30); // 3 rounds x 10+
  });

  it("kingtonight: tap, react and solve; a king is crowned each round", () => {
    const room = playMatch(
      "kingtonight",
      (r, runner) => {
        const s = r.gameState as {
          phase: string;
          challenge: { type: string; correctAnswer?: string };
          playerInputs: Record<string, number | string>;
        };
        if (s.phase !== "action") return;
        for (const id of playerIds(r)) {
          if (s.challenge.type === "tap_mash" && Number(s.playerInputs[id] ?? 0) < 5) {
            runner.submit(id, { type: "taps", count: 5 });
          }
          if (s.challenge.type === "reaction_tap" && s.playerInputs[id] === undefined) {
            runner.submit(id, { type: "react", reactionTimeMs: 150 });
          }
          if (s.challenge.type === "emoji_math" && s.playerInputs[id] === undefined) {
            runner.submit(id, { type: "choice", answer: s.challenge.correctAnswer });
          }
        }
      },
      { settings: { rounds: 3 } },
    );
    const scores = (room.gameState as { currentScores: Record<string, number> }).currentScores;
    expect(Math.max(...Object.values(scores))).toBeGreaterThanOrEqual(25);
  });

  it("fireworkmaster: designs, the show, then a vote winner", () => {
    const room = playMatch(
      "fireworkmaster",
      (r, runner) => {
        const s = r.gameState as {
          phase: string;
          designs: Record<string, unknown>;
          votes: Record<string, string>;
        };
        for (const id of playerIds(r)) {
          if (s.phase === "designing" && !s.designs[id]) {
            runner.submit(id, {
              type: "submitDesign",
              design: { strokes: [{ c: "#ff0000", w: 6, p: [100, 100, 300, 300] }] },
            });
          }
          if (s.phase === "voting" && !s.votes[id]) {
            const target = playerIds(r).find((other) => other !== id)!;
            runner.submit(id, { type: "voteDesign", targetPlayerId: target });
          }
        }
      },
      { settings: { timer: 30 } },
    );
    const s = room.gameState as { winnerId: string | null; currentScores: Record<string, number> };
    expect(s.winnerId).toBeTruthy();
    expect(s.currentScores[s.winnerId ?? ""]).toBeGreaterThan(0);
  });

  it("drawandguess: turns rotate through every drawer and guesses score", () => {
    let turnsSeen = 0;
    const room = playMatch(
      "drawandguess",
      (r, runner) => {
        const s = fullState<{
          phase: string;
          currentRound: number;
          drawerPlayerId: string;
          prompt: { word: string };
          guesses: Record<string, string>;
          strokes: unknown[];
          canvasVersion: number;
        }>(r);
        if (s.phase !== "drawing") return;
        turnsSeen = Math.max(turnsSeen, s.currentRound);
        const drawer = s.drawerPlayerId;
        if (s.strokes.length === 0) {
          runner.submit(drawer, {
            type: "addStroke",
            canvasVersion: s.canvasVersion,
            stroke: {
              id: `sim-${s.canvasVersion}`,
              revision: 1,
              color: "#ffffff",
              width: 6,
              points: [10, 10, 90, 90],
            },
          });
        }
        for (const id of playerIds(r)) {
          if (id === drawer || s.guesses[id]) continue;
          runner.submit(id, { type: "guessWord", word: s.prompt.word });
        }
      },
      { settings: { timer: 30, rounds: 1 } },
    );
    expect(turnsSeen).toBeGreaterThanOrEqual(4); // every one of the 4 players drew
    const scores = (room.gameState as { currentScores: Record<string, number> }).currentScores;
    expect(Math.max(...Object.values(scores))).toBeGreaterThan(0);
  });

  it("realbattle: players steer toward items and a champion emerges", () => {
    // The arena integrates motion on the wall clock: keep it in step with the host ticks.
    vi.useFakeTimers().setSystemTime(Date.now());
    try {
      const room = playMatch(
        "realbattle",
        (r, runner) => {
          vi.setSystemTime(runner.now);
          const s = r.gameState as {
            phase: string;
            positions: Record<string, { x: number; y: number }>;
            items: Array<{ x: number; y: number }>;
          };
          if (s.phase !== "battle") return;
          for (const id of playerIds(r)) {
            const pos = s.positions[id];
            if (!pos) continue;
            let best: { x: number; y: number } | null = null;
            let bestDist = Infinity;
            for (const item of s.items) {
              const d = Math.hypot(item.x - pos.x, item.y - pos.y);
              if (d < bestDist) {
                bestDist = d;
                best = item;
              }
            }
            if (!best) continue;
            runner.submit(id, {
              type: "steer",
              dx: (best.x - pos.x) / (bestDist || 1),
              dy: (best.y - pos.y) / (bestDist || 1),
              at: runner.now,
            });
          }
        },
        { settings: { timer: 20 } },
      );
      const s = room.gameState as { winnerId: string | null; currentScores: Record<string, number> };
      expect(s.winnerId).toBeTruthy();
      expect(s.currentScores[s.winnerId ?? ""]).toBeGreaterThan(0);
      expect(Object.keys(s.currentScores)).not.toContain("tv");
    } finally {
      vi.useRealTimers();
    }
  });

  it("mysteryroom: the table deduces the code, submits it and escapes", () => {
    const room = playMatch(
      "mysteryroom",
      (r, runner) => {
        const s = fullState<{ phase: string; correctCode: string; submittedCode: string }>(r);
        if (s.phase !== "investigation") return;
        // "Discuss" for a few seconds, then the sharpest player types it in.
        if (runner.ticks > 5 && !s.submittedCode) {
          runner.submit("p1", { type: "submitCode", code: s.correctCode });
        }
      },
      { settings: { timer: 60 } },
    );
    expect((room.gameState as { isUnlocked: boolean }).isUnlocked).toBe(true);
    const scores = (room.gameState as { currentScores: Record<string, number> }).currentScores;
    expect(scores["p1"]).toBe(35); // 20 team + 15 finder
  });

  it("musicalchairs: slowest tapper falls each round, last stand wins", () => {
    const room = playMatch("musicalchairs", (r, runner) => {
      const s = r.gameState as { phase: string; survivors: string[]; sitOrder: Record<string, number> };
      if (s.phase !== "sit") return;
      for (const id of playerIds(r)) {
        if (s.survivors.includes(id) && s.sitOrder[id] === undefined) runner.submit(id, { type: "sit" });
      }
    });
    const s = room.gameState as { lastStandId: string | null; currentScores: Record<string, number> };
    // p1-p4 tap in seat order, so p4, p3, p2 fall in turn and p1 stays.
    expect(s.lastStandId).toBe("p1");
    expect(s.currentScores["p1"]).toBe(70); // +10, +10, +50
    expect(s.currentScores["p4"]).toBe(0);
  });

  it("whackmoles: players whack the active mole and the best hand wins", () => {
    // The mole windows live on the wall clock, so run this match on fake
    // time that advances in lock-step with the host ticks.
    const realNow = Date.now();
    vi.useFakeTimers().setSystemTime(realNow);
    try {
      const room = playMatch(
        "whackmoles",
        (r, runner) => {
          // Keep the (frozen) wall clock in lock-step with the host ticks so
          // the engine's Date.now()-based spawn windows line up.
          vi.setSystemTime(runner.now);
          const s = r.gameState as {
            phase: string;
            spawns: Array<{ cell: number; startAt: number; endAt: number; hitBy?: string }>;
            hits: Record<string, number>;
          };
          if (s.phase !== "hunting") return;
          const now = runner.now;
          const spawn = s.spawns.find((sp) => now >= sp.startAt && now < sp.endAt && !sp.hitBy);
          if (!spawn) return;
          const whacker = playerIds(r).find((id) => (s.hits[id] ?? 0) < 5) ?? playerIds(r)[0];
          runner.submit(whacker, { type: "whack", cell: spawn.cell });
        },
        { settings: { rounds: 2 } },
      );
      const scores = (room.gameState as { currentScores: Record<string, number>; winnerId: string | null })
        .currentScores;
      const winner = (room.gameState as { winnerId: string | null }).winnerId;
      expect(Math.max(...Object.values(scores))).toBeGreaterThan(0);
      expect(winner).toBeTruthy();
      expect(scores[winner ?? ""]).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("simonsays: everyone repeats the sequence, levels grow, a brain wins", () => {
    const room = playMatch(
      "simonsays",
      (r, runner) => {
        const s = r.gameState as {
          phase: string;
          seqSeed: number;
          level: number;
          playerProgress: Record<string, number>;
          outThisRound: string[];
        };
        if (s.phase !== "repeat") return;
        const seq = simonSequence(s.seqSeed, s.level);
        for (const id of playerIds(r)) {
          if (s.outThisRound.includes(id) || (s.playerProgress[id] ?? 0) >= s.level) continue;
          runner.submit(id, { type: "submitSequence", taps: seq });
        }
      },
      { settings: { rounds: 2 } },
    );
    const scores = (room.gameState as { currentScores: Record<string, number> }).currentScores;
    // Each player at least completed level 3 in both rounds: 3+3 points minimum.
    for (const id of playerIds(room)) expect(scores[id]).toBeGreaterThanOrEqual(6);
  });

  it("wordchain: voted links score, one rejected word costs points, rounds roll on", () => {
    // No dictionary is loaded in tests, so every word goes to the table vote.
    let rejected = false;
    const room = playMatch(
      "wordchain",
      (r, runner) => {
        const s = r.gameState as {
          phase: string;
          requiredChar: string;
          chain: string[];
          pending: { playerId: string; word: string } | null;
          votes: Record<string, boolean>;
          currentRound: number;
        };
        if (s.phase === "chaining") {
          const word = s.requiredChar + String.fromCharCode(0x4e00 + ((runner.ticks * 131) % 20000));
          if (!s.chain.includes(word)) runner.submit("p1", { type: "submitWord", word });
          return;
        }
        if (s.phase === "voting" && s.pending) {
          const valid = rejected || s.currentRound !== 2;
          if (!valid) rejected = true;
          for (const id of playerIds(r)) {
            if (id === s.pending.playerId || s.votes[id] !== undefined) continue;
            runner.submit(id, { type: "voteWord", valid });
          }
        }
      },
      { settings: { rounds: 3, timer: 12 } },
    );
    const s = room.gameState as { currentScores: Record<string, number>; winnerId: string | null };
    expect(rejected).toBe(true);
    expect(s.currentScores["p1"]).toBeGreaterThan(10); // many accepted links
    expect(s.currentScores["p1"] % 10).toBe(7); // exactly one −3
    expect(s.currentScores["p2"]).toBe(0);
    expect(s.winnerId).toBe("p1");
  });

  it("brainteaser: everyone answers, the right answer scores, a champion emerges", () => {
    const room = playMatch(
      "brainteaser",
      (r, runner) => {
        const s = hydrateGameState(r.gameState, r.privateHost) as {
          phase: string;
          answers: Record<string, string>;
          riddle: { answer: string };
          options: string[];
        };
        if (s.phase !== "question") return;
        for (const id of playerIds(r)) {
          if (s.answers[id] !== undefined) continue;
          const wrong = s.options.find((o) => o !== s.riddle.answer)!;
          runner.submit(id, { type: "answer", choice: id === "p1" ? s.riddle.answer : wrong });
        }
      },
      { settings: { rounds: 4 } },
    );
    const s = room.gameState as { currentScores: Record<string, number>; winnerId: string };
    expect(s.currentScores["p1"]).toBeGreaterThanOrEqual(4 * 15);
    expect(s.currentScores["p2"]).toBe(0);
    expect(s.winnerId).toBe("p1");
  });

  it("partyquiz: everyone locks an answer each round, correct taps score, a champion emerges", () => {
    const room = playMatch(
      "partyquiz",
      (r, runner) => {
        const s = fullState<{
          phase: string;
          answerKey: { correctIndex: number };
          submitted: Record<string, boolean>;
          options: string[];
        }>(r);
        if (s.phase !== "question") return;
        for (const id of playerIds(r)) {
          if (s.submitted[id]) continue;
          const choice = id === "p1" ? s.answerKey.correctIndex : (s.answerKey.correctIndex + 1) % s.options.length;
          runner.submit(id, { type: "answer", choice, at: runner.now - 400 });
        }
      },
      { settings: { rounds: 4, timer: 10 } },
    );
    const s = room.gameState as {
      currentScores: Record<string, number>;
      winnerId: string | null;
      winnerIds: string[];
      phase: string;
    };
    expect(s.phase).toBe("result");
    expect(s.winnerIds).toEqual(["p1"]);
    expect(s.currentScores["p1"]).toBeGreaterThanOrEqual(4 * 500);
    expect(s.currentScores["p2"]).toBe(0);
  });

  it("followme: everyone follows every command, streaks climb, a champion emerges", () => {
    const rounds = new Map<number, boolean>();
    const room = playMatch(
      "followme",
      (r, runner) => {
        const s = r.gameState as {
          phase: string;
          command: number;
          simonSays: boolean;
          currentRound: number;
          answers: Record<string, number>;
        };
        if (s.phase !== "command") return;
        rounds.set(s.currentRound, s.simonSays);
        if (!s.simonSays) return; // 老師沒說：hold still
        for (const id of playerIds(r)) {
          if (s.answers[id] === undefined) runner.submit(id, { type: "act", choice: s.command });
        }
      },
      { settings: { rounds: 6, timer: 3 } },
    );
    const s = room.gameState as {
      currentScores: Record<string, number>;
      winnerId: string;
      streaks: Record<string, number>;
    };
    const real = [...rounds.values()].filter(Boolean).length;
    // Six perfect commands: base 10 (+speed/streak) on each real one, +5 for each trap held.
    expect(rounds.size).toBe(6);
    for (const id of playerIds(room)) {
      expect(s.currentScores[id]).toBeGreaterThanOrEqual(real * 10 + (6 - real) * 5);
      expect(s.streaks[id]).toBeGreaterThanOrEqual(3);
    }
    expect(s.winnerId).toBeTruthy();
  });

  it("followme: wrong moves bleed points and streaks while no-shows only earn on traps", () => {
    const rounds = new Map<number, boolean>();
    const room = playMatch(
      "followme",
      (r, runner) => {
        const s = r.gameState as {
          phase: string;
          command: number;
          simonSays: boolean;
          answers: Record<string, number>;
          currentRound: number;
        };
        if (s.phase !== "command") return;
        rounds.set(s.currentRound, s.simonSays);
        // p1 obeys 老師說 perfectly, p2 always does the wrong move, p3/p4 never move.
        if (s.simonSays && s.answers["p1"] === undefined) runner.submit("p1", { type: "act", choice: s.command });
        if (s.answers["p2"] === undefined) runner.submit("p2", { type: "act", choice: (s.command + 1) % 4 });
      },
      { settings: { rounds: 12, timer: 3 } },
    );
    const s = room.gameState as { currentScores: Record<string, number>; winnerId: string };
    const real = [...rounds.values()].filter(Boolean).length;
    const traps = rounds.size - real;
    expect(rounds.size).toBe(12);
    expect(real).toBeGreaterThanOrEqual(2);
    expect(s.currentScores["p1"]).toBeGreaterThanOrEqual(real * 10 + traps * 5);
    expect(s.currentScores["p2"]).toBe(0); // wrong moves clamp at zero, streak dead
    expect(s.currentScores["p3"]).toBe(traps * 5); // holding still on a trap is the only thing p3 did right
    expect(s.winnerId).toBe("p1");
  });

  it("registers exactly the twenty games", () => {
    expect(playableGameIds().sort()).toEqual(
      [
        "aibullshit",
        "bombcountdown",
        "redpacket",
        "drawandguess",
        "fireworkmaster",
        "kingtonight",
        "mysteryroom",
        "partyquiz",
        "realbattle",
        "song3seconds",
        "werewolf",
        "whoisundercoveragent",
        "musicalchairs",
        "whackmoles",
        "simonsays",
        "wordchain",
        "brainteaser",
        "followme",
        "geoguessr",
        "estimation",
      ].sort(),
    );
  });
});
