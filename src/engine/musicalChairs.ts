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
  /** Seconds of music this round. Host-only secret (see privateState): it would tell phones when the stop comes. */
  musicDuration: number;
  /** Seconds of music left. Host-only secret; the public `timeLeft` stays frozen while the music plays. */
  musicLeft?: number;
  /** Server-clock ms the music started (drives the TV's tempo ramp; reveals nothing about the stop). */
  musicStartedAt?: number;
  /** playerId -> server-clock time of a tap made while the music was still playing (搶坐: out this round). */
  falseStarts: Record<string, number>;
  /** Everyone who lost a chair this round (several when more than one person failed to sit). */
  roundEliminatedIds: string[];
  /** Points each player earned this round, for the phones' reveal screen. */
  roundPoints: Record<string, number>;
  /** "replay" = nobody sat, so the round is played again with nobody out. */
  roundOutcome: "eliminated" | "replay" | null;
  /** Consecutive rounds where nobody sat (an idle table eventually falls back to a random elimination). */
  idleRounds: number;
  /** playerId -> seat rank (1-based), ordered by tap time. */
  sitOrder: Record<string, number>;
  /** playerId -> server-clock tap time; ranks taps by when they happened, not when they arrived. */
  sitAt?: Record<string, number>;
  /** Server-clock moment the music stopped (no tap can be dated earlier). */
  sitStartedAt?: number;
  /** First of `roundEliminatedIds` (kept for older screens). */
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
/** A tap this close before the stop still counts (clock skew between phone and host). */
export const FALSE_START_TOLERANCE_MS = 150;
/** After this many rounds in a row with nobody sitting, someone is eliminated at random so the game ends. */
export const MAX_IDLE_ROUNDS = 3;
/** Public `timeLeft` while the music plays: a constant, so it says nothing about the stop. */
const MUSIC_PUBLIC_TIME = 0;
const SURVIVE_POINTS = 10;
const FINAL_POINTS = 50;

function initialScores(players: Room["players"]): Record<string, number> {
  const scores: Record<string, number> = {};
  for (const id of Object.keys(players)) scores[id] = 0;
  return scores;
}

/** Longest possible music phase; the TV tempo ramps over this, not the real length. */
export const MUSIC_MAX_SECONDS = 11;

export const MUSIC_MIN_SECONDS = 4;
/** The longest song never drops below this, so there are always ≥ 5 possible lengths. */
const MUSIC_MIN_CEILING = 8;

/** Possible music lengths for a round: 4-11 s at first, the ceiling creeping down to 4-8 s. */
export function musicDurationRange(round: number): [number, number] {
  const hi = Math.max(MUSIC_MIN_CEILING, MUSIC_MAX_SECONDS - Math.floor((Math.max(1, round) - 1) / 2));
  return [MUSIC_MIN_SECONDS, hi];
}

export function musicDurationFor(round: number, rnd: () => number = Math.random): number {
  const [lo, hi] = musicDurationRange(round);
  return lo + Math.floor(rnd() * (hi - lo + 1));
}

/** A fresh music phase (also clears the last sit window). */
function startMusic(state: ChairsGameState, round: number): ChairsGameState {
  const dur = musicDurationFor(round);
  return {
    ...state,
    phase: "music",
    currentRound: round,
    timeLeft: MUSIC_PUBLIC_TIME,
    musicDuration: dur,
    musicLeft: dur,
    musicStartedAt: serverNow(),
    sitOrder: {},
    sitAt: {},
    falseStarts: {},
    roundPoints: {},
    roundEliminatedId: null,
    roundEliminatedIds: [],
    roundOutcome: null,
  };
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
      falseStarts: {},
      roundEliminatedId: null,
      roundEliminatedIds: [],
      roundPoints: {},
      roundOutcome: null,
      idleRounds: 0,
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
    if (!state || (state.phase !== "sit" && state.phase !== "music")) return state;
    const act = action as ChairsAction;
    if (act?.type !== "sit") return state;
    if (!state.survivors.includes(playerId)) return state;
    // Only the first tap counts, and a false start cannot be taken back.
    if (state.sitOrder[playerId] !== undefined || state.falseStarts?.[playerId] !== undefined) return state;
    const falseStart = (at: number) => ({ ...state, falseStarts: { ...(state.falseStarts ?? {}), [playerId]: at } });
    // The music is still playing: sitting now is 搶坐.
    if (state.phase === "music") return falseStart(tapTime(act, serverNow()));
    // Judge by when the player tapped, not when the phone learned the music had
    // stopped: a slow connection must not cost reaction time.
    const raw = tapTime(act, serverNow());
    if (state.sitStartedAt !== undefined && raw < state.sitStartedAt - FALSE_START_TOLERANCE_MS) return falseStart(raw);
    const at = Math.max(raw, state.sitStartedAt ?? -Infinity);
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
      return startMusic(state, state.currentRound);
    }

    if (state.phase === "music") {
      const left = state.musicLeft ?? state.musicDuration ?? 0;
      if (left > 1) return { ...state, timeLeft: MUSIC_PUBLIC_TIME, musicLeft: left - 1 };
      // Keep this round's false starts; sit taps start fresh.
      return {
        ...state,
        phase: "sit",
        timeLeft: SIT_PHASE_SECONDS,
        musicLeft: 0,
        sitOrder: {},
        sitAt: {},
        sitStartedAt: serverNow(),
      };
    }

    if (state.phase === "sit") {
      if (state.timeLeft > 1) return { ...state, timeLeft: state.timeLeft - 1 };
      return resolveSit(state, room);
    }

    if (state.phase === "round_reveal") {
      if (state.timeLeft > 1) return { ...state, timeLeft: state.timeLeft - 1 };
      // A replayed round keeps its number: it is the same chair, played again.
      return startMusic(state, state.roundOutcome === "replay" ? state.currentRound : state.currentRound + 1);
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
  const arrival = (id: string) => (id === newcomer ? Infinity : (previous[id] ?? Infinity));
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
 *  1. players who sat in time (connected or not: a valid tap proves they were
 *     there, even if the phone blipped offline afterwards), in tap order;
 *  2. connected players who did not sit (or 搶坐), in random order;
 *  3. disconnected players who did not sit, in random order.
 */
export function seatingOrder(
  state: Pick<ChairsGameState, "survivors" | "sitOrder"> & { falseStarts?: Record<string, number> },
  connected: (id: string) => boolean,
  rnd: () => number = Math.random,
): string[] {
  const sat = (id: string) => state.sitOrder[id] !== undefined && state.falseStarts?.[id] === undefined;
  const tappers = state.survivors.filter(sat).sort((a, b) => state.sitOrder[a] - state.sitOrder[b]);
  const idle = state.survivors.filter((id) => !sat(id) && connected(id));
  const offline = state.survivors.filter((id) => !sat(id) && !connected(id));
  return [...tappers, ...shuffled(idle, rnd), ...shuffled(offline, rnd)];
}

/**
 * Who loses a chair:
 *  - everyone who did not sit in time (no tap, too late, or 搶坐) — all of them;
 *  - if everyone sat, the slowest one;
 *  - if nobody sat, nobody (the round is replayed), except players who have
 *    left; after MAX_IDLE_ROUNDS idle rounds in a row, one at random so an
 *    abandoned table still finishes.
 */
export function chairLosers(
  state: Pick<ChairsGameState, "survivors" | "sitOrder" | "idleRounds"> & { falseStarts?: Record<string, number> },
  connected: (id: string) => boolean,
  rnd: () => number = Math.random,
): { eliminated: string[]; replay: boolean } {
  const order = seatingOrder(state, connected, rnd);
  const sat = order.filter((id) => state.sitOrder[id] !== undefined && state.falseStarts?.[id] === undefined);
  const notSat = order.filter((id) => !sat.includes(id));
  if (sat.length > 0) return { eliminated: notSat.length ? notSat : [sat[sat.length - 1]], replay: false };
  const gone = notSat.filter((id) => !connected(id));
  if (gone.length > 0 && gone.length < notSat.length) return { eliminated: gone, replay: false };
  if ((state.idleRounds ?? 0) + 1 >= MAX_IDLE_ROUNDS) return { eliminated: [order[order.length - 1]], replay: false };
  return { eliminated: [], replay: true };
}

function resolveSit(state: ChairsGameState, room: Room<ChairsGameState>): ChairsGameState {
  const connected = (id: string) => room.players[id]?.isConnected !== false;
  const { eliminated, replay } = chairLosers(state, connected);
  const remaining = state.survivors.filter((id) => !eliminated.includes(id));
  const sat = (id: string) => state.sitOrder[id] !== undefined && state.falseStarts?.[id] === undefined;
  const nobodySat = !state.survivors.some(sat);
  const scores = { ...state.currentScores };
  const roundPoints: Record<string, number> = {};
  const base = {
    ...state,
    roundEliminatedId: eliminated[0] ?? null,
    roundEliminatedIds: eliminated,
    eliminatedPlayerIds: [...state.eliminatedPlayerIds, ...eliminated],
    survivors: remaining,
    idleRounds: nobodySat ? (state.idleRounds ?? 0) + 1 : 0,
  };

  if (remaining.length <= 1) {
    const winner = remaining[0] ?? null;
    if (winner) {
      scores[winner] = (scores[winner] ?? 0) + FINAL_POINTS;
      roundPoints[winner] = FINAL_POINTS;
    }
    return {
      ...base,
      phase: "result",
      timeLeft: 0,
      roundOutcome: "eliminated",
      lastStandId: winner,
      currentScores: scores,
      roundPoints,
      winnerId: winner,
      winnerIds: winner ? [winner] : [],
    };
  }

  // Survival points only for players who actually sat down this round.
  for (const id of remaining) {
    if (!sat(id)) continue;
    scores[id] = (scores[id] ?? 0) + SURVIVE_POINTS;
    roundPoints[id] = SURVIVE_POINTS;
  }
  return {
    ...base,
    phase: "round_reveal",
    timeLeft: REVEAL_SECONDS,
    roundOutcome: replay ? "replay" : "eliminated",
    currentScores: scores,
    roundPoints,
  };
}
