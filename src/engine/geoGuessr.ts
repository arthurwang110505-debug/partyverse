import type { Achievement, GameEngine, GameSummary, Room } from "@/types";
import { topScorers } from "./scoring";
import { GEO_LOCATIONS, geoLocationById, type GeoLocation } from "./geoLocations";

export const GEO_GAME_ID = "geoguessr";
export type { GeoLocation } from "./geoLocations";

/** Round points fall off with distance: 0 km = 100, 1000 km ≈ 51, 3000 km ≈ 14. */
export const GEO_MAX_POINTS = 100;
export const GEO_FALLOFF_KM = 1500;
const EARTH_RADIUS_KM = 6371;
const REVEAL_SECONDS = 9;

export type GeoPhase = "guessing" | "reveal" | "result";

export interface GeoGuess {
  lat: number;
  lng: number;
}

export interface GeoBestGuess {
  playerId: string;
  km: number;
  place: string;
}

export interface GeoGameState {
  phase: GeoPhase;
  currentRound: number;
  totalRounds: number;
  timeLeft: number;
  /** The answer. Host-only until the reveal (see privateState). */
  location: GeoLocation;
  /** Starting camera direction for the Street View panorama. */
  heading: number;
  /** Upcoming location ids. Always host-only: it would leak every answer. */
  locationOrder: string[];
  /** Ids of *revealed* locations, carried into the room's content history. */
  usedPromptIds: string[];
  /** playerId -> locked-in guess for this round. */
  guesses: Record<string, GeoGuess>;
  /** playerId -> km from the answer, filled at the reveal. */
  distances: Record<string, number>;
  /** playerId -> points earned this round. */
  roundPoints: Record<string, number>;
  /** Closest single guess of the whole game (for the achievement). */
  bestGuess: GeoBestGuess | null;
  currentScores: Record<string, number>;
  winnerId: string | null;
  winnerIds: string[];
}

export interface GeoGuessAction {
  type: "guess";
  lat: number;
  lng: number;
}

/** Great-circle distance in km. */
export function haversineKm(a: GeoGuess, b: GeoGuess): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function geoPoints(km: number): number {
  if (!Number.isFinite(km) || km < 0) return 0;
  return Math.round(GEO_MAX_POINTS * Math.exp(-km / GEO_FALLOFF_KM));
}

/** Wrap any longitude into [-180, 180). */
export function wrapLng(lng: number): number {
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

export function formatKm(km: number): string {
  if (km < 1) return `${Math.round(km * 1000)} 公尺`;
  if (km < 100) return `${km.toFixed(1)} 公里`;
  return `${Math.round(km).toLocaleString("en-US")} 公里`;
}

export function guessTime(room: Pick<Room, "settings">): number {
  return Math.min(120, Math.max(20, room.settings?.timer ?? 45));
}

function shuffle<T>(items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function onlineIds(room: Room<GeoGameState>): string[] {
  return Object.keys(room.players).filter((id) => room.players[id]?.isConnected !== false);
}

function roundState(state: GeoGameState, round: number, room: Room<GeoGameState>): GeoGameState {
  const id = state.locationOrder[(round - 1) % Math.max(1, state.locationOrder.length)];
  return {
    ...state,
    phase: "guessing",
    currentRound: round,
    timeLeft: guessTime(room),
    location: geoLocationById(id) ?? GEO_LOCATIONS[(round - 1) % GEO_LOCATIONS.length],
    heading: Math.floor(Math.random() * 360),
    guesses: {},
    distances: {},
    roundPoints: {},
  };
}

/** Score every locked-in guess against the answer. No guess, no points. */
function reveal(state: GeoGameState): GeoGameState {
  const answer = state.location;
  const distances: Record<string, number> = {};
  const roundPoints: Record<string, number> = {};
  const scores = { ...state.currentScores };
  let best = state.bestGuess ?? null;
  for (const [id, guess] of Object.entries(state.guesses ?? {})) {
    const km = Math.round(haversineKm(guess, answer) * 10) / 10;
    const pts = geoPoints(km);
    distances[id] = km;
    roundPoints[id] = pts;
    scores[id] = (scores[id] ?? 0) + pts;
    if (!best || km < best.km) best = { playerId: id, km, place: answer.name };
  }
  return {
    ...state,
    phase: "reveal",
    timeLeft: REVEAL_SECONDS,
    distances,
    roundPoints,
    currentScores: scores,
    bestGuess: best,
    usedPromptIds: Array.from(new Set([...(state.usedPromptIds ?? []), answer.id])),
  };
}

export const GeoGuessrEngine: GameEngine<GeoGameState> = {
  createGame(room) {
    const history = room.contentHistory?.[GEO_GAME_ID] ?? [];
    const fresh = GEO_LOCATIONS.filter((loc) => !history.includes(loc.id));
    const pool = fresh.length >= 10 ? fresh : GEO_LOCATIONS;
    const locationOrder = shuffle(pool.map((loc) => loc.id));
    const scores: Record<string, number> = {};
    for (const id of Object.keys(room.players)) scores[id] = 0;
    const base: GeoGameState = {
      phase: "guessing",
      currentRound: 1,
      totalRounds: Math.max(1, Math.min(room.settings?.rounds ?? 5, 10, locationOrder.length)),
      timeLeft: guessTime(room),
      location: GEO_LOCATIONS[0],
      heading: 0,
      locationOrder,
      usedPromptIds: [],
      guesses: {},
      distances: {},
      roundPoints: {},
      bestGuess: null,
      currentScores: scores,
      winnerId: null,
      winnerIds: [],
    };
    return roundState(base, 1, room);
  },

  startGame(room) {
    return this.createGame(room);
  },

  handlePlayerAction(room, playerId, action) {
    const state = room.gameState;
    if (!state || state.phase !== "guessing" || !state.location) return state;
    const act = action as GeoGuessAction;
    if (act?.type !== "guess" || typeof act.lat !== "number" || typeof act.lng !== "number") return state;
    if (!Number.isFinite(act.lat) || !Number.isFinite(act.lng) || Math.abs(act.lat) > 90) return state;
    if (state.guesses[playerId]) return state; // One locked-in guess per round.

    const guess = { lat: Math.round(act.lat * 1e4) / 1e4, lng: Math.round(wrapLng(act.lng) * 1e4) / 1e4 };
    const next = { ...state, guesses: { ...state.guesses, [playerId]: guess } };
    return onlineIds(room).every((id) => next.guesses[id]) ? reveal(next) : next;
  },

  updateGameState(room) {
    const state = room.gameState;
    if (!state || !state.location) return state;
    if (state.phase === "guessing") {
      if (state.timeLeft > 1) return { ...state, timeLeft: state.timeLeft - 1 };
      return reveal(state);
    }
    if (state.phase === "reveal") {
      if (state.timeLeft > 1) return { ...state, timeLeft: state.timeLeft - 1 };
      if (state.currentRound >= state.totalRounds) {
        const winnerIds = topScorers(state.currentScores);
        return { ...state, phase: "result", timeLeft: 0, winnerId: winnerIds[0] ?? null, winnerIds };
      }
      return roundState(state, state.currentRound + 1, room);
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
    const winnerId = winnerIds[0] ?? "";
    const achievements: Achievement[] = [];
    if (winnerIds.length === 1 && winnerId) {
      achievements.push({ id: "geo_master", name: "環遊世界達人", icon: "🌍", description: "走遍世界，哪裡都認得", playerId: winnerId });
    }
    const best = state?.bestGuess;
    if (best && best.km <= 100) {
      achievements.push({
        id: "geo_pinpoint",
        name: "神準定位",
        icon: "📍",
        description: `${best.place} 只差 ${formatKm(best.km)}`,
        playerId: best.playerId,
      });
    }
    return { scores, achievements, winnerId, winnerIds };
  },

  calculateScores(room) {
    return room.gameState?.currentScores ?? {};
  },
};
