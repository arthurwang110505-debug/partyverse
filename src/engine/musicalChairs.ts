import type { Achievement, GameEngine, GameSummary, Room } from "@/types";
import { topScorers } from "./scoring";

export const CHAIRS_GAME_ID = "musicalchairs";

export type ChairsPhase = "briefing" | "music" | "sit" | "round_reveal" | "result";

export interface ChairsGameState {
  phase: ChairsPhase;
  timeLeft: number;
  currentRound: number;
  totalRounds: number;
  /** Players still in the game, in seat order. */
  survivors: string[];
  eliminatedPlayerIds: string[];
  /** Seconds of music for the current/last round (for the TV metronome). */
  musicDuration: number;
  /** playerId -> tap sequence index (1-based). */
  sitOrder: Record<string, number>;
  roundEliminatedId: string | null;
  lastStandId: string | null;
  currentScores: Record<string, number>;
  winnerId: string | null;
  winnerIds: string[];
}

export interface SitAction {
  type: "sit";
}

export type ChairsAction = SitAction;

const BRIEFING_SECONDS = 3;
export const SIT_SECONDS = 3;
const REVEAL_SECONDS = 3;
const SURVIVE_POINTS = 10;
const FINAL_POINTS = 50;

function initialScores(players: Room["players"]): Record<string, number> {
  const scores: Record<string, number> = {};
  for (const id of Object.keys(players)) scores[id] = 0;
  return scores;
}

/** Longest possible music phase; the TV tempo ramps over this, not the real length. */
export const MUSIC_MAX_SECONDS = 11;

/** 5-11s of music, creeping shorter as the table shrinks. */
function musicDurationFor(round: number): number {
  const roll = 5 + Math.floor(Math.random() * (MUSIC_MAX_SECONDS - 4));
  return Math.max(4, roll - (round - 1));
}

export const MusicalChairsEngine: GameEngine<ChairsGameState> = {
  createGame(room) {
    const ids = Object.keys(room.players);
    return {
      phase: "briefing",
      timeLeft: BRIEFING_SECONDS,
      currentRound: 1,
      totalRounds: Math.max(1, ids.length - 1),
      survivors: [...ids],
      eliminatedPlayerIds: [],
      musicDuration: 0,
      sitOrder: {},
      roundEliminatedId: null,
      lastStandId: null,
      currentScores: initialScores(room.players),
      winnerId: null,
      winnerIds: [],
    };
  },

  startGame(room) {
    return this.createGame(room);
  },

  handlePlayerAction(room, playerId, action) {
    const state = room.gameState;
    if (!state || state.phase !== "sit") return state;
    const act = action as ChairsAction;
    if (act?.type !== "sit") return state;
    if (!state.survivors.includes(playerId)) return state;
    if (state.sitOrder[playerId] !== undefined) return state; // only the first tap counts
    const last = Math.max(0, ...Object.values(state.sitOrder));
    return { ...state, sitOrder: { ...state.sitOrder, [playerId]: last + 1 } };
  },

  updateGameState(room) {
    const state = room.gameState;
    if (!state) return state;

    if (state.phase === "briefing") {
      if (state.timeLeft > 1) return { ...state, timeLeft: state.timeLeft - 1 };
      const dur = musicDurationFor(state.currentRound);
      return { ...state, phase: "music", timeLeft: dur, musicDuration: dur };
    }

    if (state.phase === "music") {
      if (state.timeLeft > 1) return { ...state, timeLeft: state.timeLeft - 1 };
      return { ...state, phase: "sit", timeLeft: SIT_SECONDS, sitOrder: {} };
    }

    if (state.phase === "sit") {
      if (state.timeLeft > 1) return { ...state, timeLeft: state.timeLeft - 1 };
      return resolveSit(state, room);
    }

    if (state.phase === "round_reveal") {
      if (state.timeLeft > 1) return { ...state, timeLeft: state.timeLeft - 1 };
      const nextRound = state.currentRound + 1;
      const dur = musicDurationFor(nextRound);
      return {
        ...state,
        phase: "music",
        currentRound: nextRound,
        timeLeft: dur,
        musicDuration: dur,
        roundEliminatedId: null,
      };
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
    const winnerId = state?.lastStandId ?? winnerIds[0] ?? "";

    const achievements: Achievement[] = [];
    if (winnerId) {
      achievements.push({
        id: "last_stand",
        name: "音樂椅之王",
        icon: "🪑",
        description: "一路坐到最後一把椅子",
        playerId: winnerId,
      });
    }

    return { scores, achievements, winnerId, winnerIds };
  },

  calculateScores(room) {
    return room.gameState?.currentScores ?? {};
  },
};

/** Shuffle a copy (ties among non-tappers must not fall on seat/join order). */
function shuffled<T>(items: T[], rnd: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Seat order for the end of a sit window, best to worst:
 *  1. connected players who tapped, in tap order;
 *  2. connected players who did not tap, in random order;
 *  3. disconnected players (with or without a tap), in random order.
 * The last seat loses, so a dropped phone is always out before anyone still playing.
 */
export function seatingOrder(
  state: Pick<ChairsGameState, "survivors" | "sitOrder">,
  connected: (id: string) => boolean,
  rnd: () => number = Math.random,
): string[] {
  const online = state.survivors.filter(connected);
  const offline = state.survivors.filter((id) => !connected(id));
  const tappers = online
    .filter((id) => state.sitOrder[id] !== undefined)
    .sort((a, b) => state.sitOrder[a] - state.sitOrder[b]);
  const idle = online.filter((id) => state.sitOrder[id] === undefined);
  return [...tappers, ...shuffled(idle, rnd), ...shuffled(offline, rnd)];
}

function resolveSit(state: ChairsGameState, room: Room<ChairsGameState>): ChairsGameState {
  const connected = (id: string) => room.players[id]?.isConnected !== false;
  const seated = seatingOrder(state, connected);
  const chairs = seated.length - 1;
  const eliminated = seated[chairs] ?? null;
  const remaining = seated.slice(0, chairs);
  const scores = { ...state.currentScores };

  const isFinal = state.currentRound >= state.totalRounds;
  if (isFinal) {
    // seatingOrder puts connected players first, so a dropped phone never takes the crown
    // while someone still playing is left.
    const winner = remaining[0] ?? null;
    if (winner) scores[winner] = (scores[winner] ?? 0) + FINAL_POINTS;
    return {
      ...state,
      phase: "result",
      timeLeft: 0,
      roundEliminatedId: eliminated,
      lastStandId: winner,
      currentScores: scores,
      winnerId: winner,
      winnerIds: winner ? [winner] : [],
      survivors: remaining,
      eliminatedPlayerIds: eliminated ? [...state.eliminatedPlayerIds, eliminated] : state.eliminatedPlayerIds,
    };
  }

  // Only players who are actually still here earn the survival bonus.
  for (const id of remaining) if (connected(id)) scores[id] = (scores[id] ?? 0) + SURVIVE_POINTS;
  return {
    ...state,
    phase: "round_reveal",
    timeLeft: REVEAL_SECONDS,
    roundEliminatedId: eliminated,
    currentScores: scores,
    survivors: remaining,
    eliminatedPlayerIds: eliminated ? [...state.eliminatedPlayerIds, eliminated] : state.eliminatedPlayerIds,
  };
}
