import type { Achievement, GameEngine, GameSummary, Room } from "@/types";
import { topScorers } from "./scoring";
import { serverNow, tapTime } from "./clock";

export const MOLES_GAME_ID = "whackmoles";

export type MolesPhase = "round_intro" | "hunting" | "round_reveal" | "result";

export interface MoleSpawn {
  cell: number;
  startAt: number;
  endAt: number;
  /** Who whacked it. RTDB drops empty values, so "not hit" is simply absent. */
  hitBy?: string | null;
  /** When (server-clock ms) the winning tap was made; an earlier tap that arrives later takes the mole. */
  hitAt?: number;
  /** Combo bonus the hit earned, so it can be taken back if the mole is taken. */
  hitBonus?: number;
}

/** Tolerate taps that land a moment early/late (network + human reaction). */
export const HIT_GRACE_BEFORE_MS = 250;
export const HIT_GRACE_AFTER_MS = 450;
/**
 * Whacking an empty hole costs a point and stuns the hand briefly, so
 * mashing every hole can no longer out-score aiming at the mole.
 */
export const MISS_PENALTY = 1;
export const MISS_STUN_MS = 800;
/**
 * A tap that names the mole it saw (spawn hint) but arrives just after the
 * grace window is network lag, not a miss: no point, but no penalty either.
 */
export const LATE_FORGIVE_MS = 1500;

export function isMoleUp(spawn: MoleSpawn, now: number): boolean {
  return !spawn.hitBy && now >= spawn.startAt && now < spawn.endAt;
}

export interface MolesGameState {
  phase: MolesPhase;
  timeLeft: number;
  currentRound: number;
  totalRounds: number;
  /** 3x3 grid. */
  grid: number;
  spawns: MoleSpawn[];
  roundStartedAt: number;
  roundDuration: number;
  hits: Record<string, number>;
  misses: Record<string, number>;
  streaks: Record<string, number>;
  /** playerId -> server time until which their taps are ignored (after a miss). */
  stunnedUntil: Record<string, number>;
  totalHits: Record<string, number>;
  currentScores: Record<string, number>;
  lastHitPlayerId: string | null;
  winnerId: string | null;
  winnerIds: string[];
}

export interface WhackAction {
  type: "whack";
  cell: number;
  /** Index of the spawn the phone saw; optional for older clients. */
  spawn?: number;
  /** Server-clock ms when the player tapped (see `tapTime`). */
  at?: number;
}

export type MolesAction = WhackAction;

const INTRO_SECONDS = 3;
const REVEAL_SECONDS = 3;
export const COMBO_SIZE = 5;
const COMBO_BONUS = 5;

function initialScores(players: Room["players"]): Record<string, number> {
  const scores: Record<string, number> = {};
  for (const id of Object.keys(players)) scores[id] = 0;
  return scores;
}

export function moleRoundDuration(round: number): number {
  return Math.max(15, 30 - (round - 1) * 5);
}

/**
 * Pre-generate the whole round as absolute-time spawn events. Phones validate
 * taps against this schedule (pure state), and the TV reveals the same events
 * with a local clock — no host race either way.
 */
export function generateSpawns(now: number, round: number, duration: number): MoleSpawn[] {
  const spawns: MoleSpawn[] = [];
  const baseInterval = 1150 - (round - 1) * 180;
  const windowMs = Math.max(550, 950 - (round - 1) * 120);
  const endAt = now + duration * 1000 - 1200;
  let t = 800;
  let prevCell = -1;
  while (now + t < endAt) {
    let cell = Math.floor(Math.random() * 9);
    if (cell === prevCell) cell = (cell + 1 + Math.floor(Math.random() * 8)) % 9;
    spawns.push({ cell, startAt: now + t, endAt: now + t + windowMs });
    prevCell = cell;
    t += baseInterval + Math.floor(Math.random() * 400 - 200);
  }
  return spawns;
}

/** An earlier tap reached the room after a later one: move the hit (and its points) to the earlier tapper. */
function stealMole(state: MolesGameState, spawn: MoleSpawn, playerId: string, at: number): MolesGameState {
  const loser = spawn.hitBy as string;
  const lost = 1 + (spawn.hitBonus ?? 0);
  const streak = (state.streaks[playerId] ?? 0) + 1;
  const bonus = streak % COMBO_SIZE === 0 ? COMBO_BONUS : 0;
  const scores = {
    ...state.currentScores,
    [loser]: Math.max(0, (state.currentScores[loser] ?? 0) - lost),
  };
  scores[playerId] = (scores[playerId] ?? 0) + 1 + bonus;
  return {
    ...state,
    spawns: state.spawns.map((s) => (s === spawn ? { ...s, hitBy: playerId, hitAt: at, hitBonus: bonus } : s)),
    hits: {
      ...state.hits,
      [loser]: Math.max(0, (state.hits[loser] ?? 0) - 1),
      [playerId]: (state.hits[playerId] ?? 0) + 1,
    },
    totalHits: {
      ...state.totalHits,
      [loser]: Math.max(0, (state.totalHits[loser] ?? 0) - 1),
      [playerId]: (state.totalHits[playerId] ?? 0) + 1,
    },
    streaks: { ...state.streaks, [loser]: Math.max(0, (state.streaks[loser] ?? 0) - 1), [playerId]: streak },
    currentScores: scores,
    lastHitPlayerId: playerId,
  };
}

export const WhackMolesEngine: GameEngine<MolesGameState> = {
  createGame(room) {
    const rounds = room.settings?.rounds ?? 3;
    return {
      phase: "round_intro",
      timeLeft: INTRO_SECONDS,
      currentRound: 1,
      totalRounds: Math.max(1, Math.min(5, rounds)),
      grid: 3,
      spawns: [],
      roundStartedAt: 0,
      roundDuration: moleRoundDuration(1),
      hits: {},
      misses: {},
      streaks: {},
      stunnedUntil: {},
      totalHits: {},
      currentScores: initialScores(room.players),
      lastHitPlayerId: null,
      winnerId: null,
      winnerIds: [],
    };
  },

  startGame(room) {
    return this.createGame(room);
  },

  handlePlayerAction(room, playerId, action) {
    const state = room.gameState;
    if (!state || state.phase !== "hunting") return state;
    const act = action as MolesAction;
    if (act?.type !== "whack" || typeof act.cell !== "number" || !Number.isInteger(act.cell) || act.cell < 0 || act.cell > 8) {
      return state;
    }
    // Judge the tap against the mole windows at the moment it was made, so a
    // slow hop or a retried transaction cannot turn a real hit into a miss.
    const now = tapTime(act, serverNow(), state.roundStartedAt || -Infinity);
    const stunnedUntil = state.stunnedUntil ?? {};
    // Still dizzy from the last miss: the tap is ignored entirely.
    if (now < (stunnedUntil[playerId] ?? 0)) return state;
    const spawns = Array.isArray(state.spawns) ? state.spawns : [];
    const nearNow = (s: MoleSpawn | undefined): s is MoleSpawn =>
      Boolean(s) && s!.cell === act.cell && now >= s!.startAt - HIT_GRACE_BEFORE_MS && now < s!.endAt + HIT_GRACE_AFTER_MS;
    const inWindow = (s: MoleSpawn | undefined): s is MoleSpawn => nearNow(s) && !s!.hitBy;
    const hinted = typeof act.spawn === "number" ? spawns[act.spawn] : undefined;
    const spawn = inWindow(hinted) ? hinted : spawns.find(inWindow);
    if (!spawn) {
      // Two players went for the same mole: whoever *tapped* first gets it,
      // not whoever's write happened to reach the room first.
      const contested = [hinted, ...spawns].find(
        (s): s is MoleSpawn =>
          nearNow(s) && Boolean(s!.hitBy) && s!.hitBy !== playerId && typeof s!.hitAt === "number" && now < s!.hitAt,
      );
      if (contested) return stealMole(state, contested, playerId, now);
      // A second tap on the mole you just whacked (double tap, or the phone had
      // not seen your hit land yet) is not whacking air.
      if (spawns.some((s) => nearNow(s) && s.hitBy === playerId)) return state;
      if (hinted && hinted.cell === act.cell && hinted.hitBy === playerId) return state;
      // Someone else whacked this mole first: too slow, not a miss.
      if (spawns.some((s) => nearNow(s) && s.hitBy && s.hitBy !== playerId)) return state;
      // The phone saw a live mole here, but the tap arrived late (network lag).
      if (hinted && hinted.cell === act.cell && !hinted.hitBy && now >= hinted.startAt && now < hinted.endAt + LATE_FORGIVE_MS) {
        return state;
      }
      // Whacking air: lose a point (never below zero), reset the streak, and get stunned.
      return {
        ...state,
        misses: { ...state.misses, [playerId]: (state.misses[playerId] ?? 0) + 1 },
        streaks: { ...state.streaks, [playerId]: 0 },
        stunnedUntil: { ...stunnedUntil, [playerId]: now + MISS_STUN_MS },
        currentScores: {
          ...state.currentScores,
          [playerId]: Math.max(0, (state.currentScores[playerId] ?? 0) - MISS_PENALTY),
        },
      };
    }
    const streak = (state.streaks[playerId] ?? 0) + 1;
    const bonus = streak % COMBO_SIZE === 0 ? COMBO_BONUS : 0;
    return {
      ...state,
      spawns: spawns.map((s) => (s === spawn ? { ...s, hitBy: playerId, hitAt: now, hitBonus: bonus } : s)),
      hits: { ...state.hits, [playerId]: (state.hits[playerId] ?? 0) + 1 },
      totalHits: { ...state.totalHits, [playerId]: (state.totalHits[playerId] ?? 0) + 1 },
      streaks: { ...state.streaks, [playerId]: streak },
      currentScores: { ...state.currentScores, [playerId]: (state.currentScores[playerId] ?? 0) + 1 + bonus },
      lastHitPlayerId: playerId,
    };
  },

  updateGameState(room) {
    const state = room.gameState;
    if (!state) return state;

    if (state.phase === "round_intro") {
      if (state.timeLeft > 1) return { ...state, timeLeft: state.timeLeft - 1 };
      // Schedule slightly ahead so every phone has the spawns before mole #1.
      const now = serverNow() + 1000;
      const duration = moleRoundDuration(state.currentRound);
      return {
        ...state,
        phase: "hunting",
        timeLeft: duration,
        spawns: generateSpawns(now, state.currentRound, duration),
        roundStartedAt: now,
        roundDuration: duration,
        hits: {},
        misses: {},
        streaks: {},
        stunnedUntil: {},
        lastHitPlayerId: null,
      };
    }

    if (state.phase === "hunting") {
      if (state.timeLeft > 1) return { ...state, timeLeft: state.timeLeft - 1 };
      return { ...state, phase: "round_reveal", timeLeft: REVEAL_SECONDS };
    }

    if (state.phase === "round_reveal") {
      if (state.timeLeft > 1) return { ...state, timeLeft: state.timeLeft - 1 };
      if (state.currentRound >= state.totalRounds) {
        const winnerIds = topScorers(state.currentScores);
        return { ...state, phase: "result", timeLeft: 0, winnerId: winnerIds[0] ?? null, winnerIds };
      }
      const nextRound = state.currentRound + 1;
      return { ...state, phase: "round_intro", currentRound: nextRound, timeLeft: INTRO_SECONDS, roundDuration: moleRoundDuration(nextRound) };
    }

    return state;
  },

  endRound(room) {
    return this.createGame(room);
  },

  endGame(room): GameSummary {
    const state = room.gameState;
    const scores = state?.currentScores ?? {};
    const winnerIds = topScorers(scores);
    const winnerId = state?.winnerId ?? winnerIds[0] ?? "";

    const achievements: Achievement[] = [];
    if (winnerIds.length === 1 && winnerId) {
      achievements.push({
        id: "whack_champion",
        name: "敲木頭之王",
        icon: "🐹",
        description: "全場敲中最多的木頭",
        playerId: winnerId,
      });
    }

    return { scores, achievements, winnerId, winnerIds };
  },

  calculateScores(room) {
    return room.gameState?.currentScores ?? {};
  },
};
