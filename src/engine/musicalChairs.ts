import type { Achievement, GameEngine, GameSummary, Room } from "@/types";
import { topScorers } from "./scoring";
import { serverNow, tapTime } from "./clock";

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
  /** playerId -> seat rank (1-based), ordered by tap time. */
  sitOrder: Record<string, number>;
  /** playerId -> server-clock tap time; ranks taps by when they happened, not when they arrived. */
  sitAt?: Record<string, number>;
  /** Server-clock moment the music stopped (no tap can be dated earlier). */
  sitStartedAt?: number;
  roundEliminatedId: string | null;
  lastStandId: string | null;
  currentScores: Record<string, number>;
  winnerId: string | null;
  winnerIds: string[];
}

export interface SitAction {
  type: "sit";
  /** Server-clock ms when the player tapped (see `tapTime`). */
  at?: number;
}

export type ChairsAction = SitAction;

const BRIEFING_SECONDS = 3;
/** The sit window players see. */
export const SIT_SECONDS = 3;
/**
 * A hidden extra second before the window resolves, so a tap made inside the
 * visible window but delivered late (slow network) still counts. Taps stamped
 * after the visible window are rejected.
 */
export const SIT_GRACE_SECONDS = 1;
/** What the engine actually runs for the sit phase. */
export const SIT_PHASE_SECONDS = SIT_SECONDS + SIT_GRACE_SECONDS;

/** Seconds left on the visible sit countdown (0 during the hidden grace second). */
export function visibleSitSeconds(timeLeft: number): number {
  return Math.max(0, timeLeft - SIT_GRACE_SECONDS);
}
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
    const at = tapTime(act, serverNow(), state.sitStartedAt ?? -Infinity);
    // Tapped after the visible window closed: the grace second is for late
    // deliveries, not late taps.
    if (state.sitStartedAt !== undefined && at > state.sitStartedAt + SIT_SECONDS * 1000) return state;
    // Legacy rooms without tap times keep their arrival order.
    const sitAt: Record<string, number> = { ...(state.sitAt ?? {}) };
    const legacyAt = state.sitStartedAt ?? 0;
    for (const id of Object.keys(state.sitOrder)) if (sitAt[id] === undefined) sitAt[id] = Math.min(legacyAt, at);
    sitAt[playerId] = at;
    return { ...state, sitAt, sitOrder: rankByTapTime(sitAt, state.sitOrder, playerId) };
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
      return { ...state, phase: "sit", timeLeft: SIT_PHASE_SECONDS, sitOrder: {}, sitAt: {}, sitStartedAt: serverNow() };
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

/**
 * Seat ranks (1 = first) from tap times. Equal times keep the earlier arrival
 * ahead; the newcomer goes after anyone who tapped at the same instant.
 */
function rankByTapTime(
  sitAt: Record<string, number>,
  previous: Record<string, number>,
  newcomer: string,
): Record<string, number> {
  const arrival = (id: string) => (id === newcomer ? Infinity : previous[id] ?? Infinity);
  const ids = Object.keys(sitAt).sort((a, b) => sitAt[a] - sitAt[b] || arrival(a) - arrival(b));
  return Object.fromEntries(ids.map((id, i) => [id, i + 1]));
}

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
