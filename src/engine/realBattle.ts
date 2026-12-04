import type { Achievement, GameEngine, GameSummary, Room } from "@/types";
import { serverNow, tapTime } from "./clock";
import { participantIds } from "./participants";

export const BATTLE_GAME_ID = "realbattle";

export interface ArenaItem {
  id: string;
  x: number; // 0-100%
  y: number; // 0-100%
  type: "coin" | "star" | "mega";
  points: number;
}

/** Arena units (% of the side) a character covers per second at full tilt. */
export const MOVE_SPEED = 32;
/** Characters stay inside this band so they never sit half off the arena. */
export const ARENA_MIN = 5;
export const ARENA_MAX = 95;
/** Touching an item within this distance picks it up. */
export const PICKUP_RADIUS = 7;
/** Two characters closer than this collide; the faster one knocks the other back. */
export const BUMP_DISTANCE = 6;
export const BUMP_KNOCKBACK = 7;
/** Simulation resolution: fine enough that nothing is skipped at full speed. */
const SIM_STEP_MS = 50;
/** Never simulate more than this in one go (a host that slept for minutes). */
const MAX_SIM_MS = 120_000;

export interface PlayerPosition {
  x: number; // 0-100%, exact at `settledAt`
  y: number; // 0-100%, exact at `settledAt`
  score: number;
  /** Current heading, each -1..1 (|d| ≤ 1). Absent = standing still. */
  dx?: number;
  dy?: number;
}

export type BattlePhase = "countdown" | "battle" | "result";

export interface BattleGameState {
  phase: BattlePhase;
  currentRound: number;
  timeLeft: number;
  positions: Record<string, PlayerPosition>;
  /** Server-clock ms at which `positions` are exact; screens extrapolate from here. */
  settledAt: number;
  items: ArenaItem[];
  currentScores: Record<string, number>;
  winnerId: string | null;
}

/** Point the character in a direction (tilt or joystick). It keeps moving until the next steer. */
export interface SteerAction {
  type: "steer";
  dx: number;
  dy: number;
  /** Server-clock ms of the tilt (see `tapTime`). */
  at?: number;
}

export type BattleAction = SteerAction;

const clampArena = (v: number) => Math.max(ARENA_MIN, Math.min(ARENA_MAX, v));

/** Normalize a heading: finite, length ≤ 1, rounded so tiny jitters do not count as changes. */
export function normalizeHeading(dx: unknown, dy: unknown): { dx: number; dy: number } | null {
  if (typeof dx !== "number" || typeof dy !== "number" || !Number.isFinite(dx) || !Number.isFinite(dy)) return null;
  const len = Math.hypot(dx, dy);
  const k = len > 1 ? 1 / len : 1;
  const round = (v: number) => Math.round(v * k * 100) / 100 || 0;
  return { dx: round(dx), dy: round(dy) };
}

/** Where a character is at `now`, ignoring collisions (what screens draw between updates). */
export function projectPosition(
  pos: PlayerPosition,
  settledAt: number,
  now: number,
  moving = true,
): { x: number; y: number } {
  const secs = moving ? Math.max(0, Math.min(MAX_SIM_MS, now - settledAt)) / 1000 : 0;
  return {
    x: clampArena(pos.x + (pos.dx ?? 0) * MOVE_SPEED * secs),
    y: clampArena(pos.y + (pos.dy ?? 0) * MOVE_SPEED * secs),
  };
}

function initialPositions(pIds: string[]): Record<string, PlayerPosition> {
  const positions: Record<string, PlayerPosition> = {};
  pIds.forEach((id, idx) => {
    const angle = (idx / pIds.length) * 2 * Math.PI;
    positions[id] = {
      x: 50 + Math.cos(angle) * 35,
      y: 50 + Math.sin(angle) * 35,
      score: 0,
    };
  });
  return positions;
}

function spawnItems(): ArenaItem[] {
  const items: ArenaItem[] = [];
  const stamp = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  for (let i = 0; i < 8; i++) {
    items.push({
      id: `item_${i}_${stamp}`,
      x: 12 + Math.random() * 76,
      y: 12 + Math.random() * 76,
      type: i % 3 === 0 ? "star" : "coin",
      points: i % 3 === 0 ? 5 : 2,
    });
  }
  return items;
}

/**
 * Advance the arena to `until`: move everyone along their heading in small
 * steps, resolve body checks, and hand each item to whoever reaches it first.
 * Every device that runs an action replays the same physics, and screens draw
 * the same straight-line motion in between, so movement looks continuous.
 */
export function settleArena(state: BattleGameState, room: Room<BattleGameState>, until: number): BattleGameState {
  if (state.phase !== "battle") return state;
  const from = typeof state.settledAt === "number" && Number.isFinite(state.settledAt) ? state.settledAt : until;
  if (until <= from) return state;
  const ids = Object.keys(state.positions).sort();
  const online = (id: string) => room.players[id]?.isConnected !== false;
  const positions: Record<string, PlayerPosition> = {};
  for (const id of ids) positions[id] = { ...state.positions[id] };
  let items = [...state.items];
  const scores = { ...state.currentScores };

  let t = Math.max(from, until - MAX_SIM_MS);
  while (t < until) {
    const dt = Math.min(SIM_STEP_MS, until - t);
    t += dt;
    const step = (MOVE_SPEED * dt) / 1000;
    for (const id of ids) {
      const p = positions[id];
      // A phone that dropped out stops steering instead of drifting forever.
      if (!online(id) || (!p.dx && !p.dy)) continue;
      p.x = clampArena(p.x + (p.dx ?? 0) * step);
      p.y = clampArena(p.y + (p.dy ?? 0) * step);
    }
    // Body checks: the faster character rams the slower one out of the way.
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = positions[ids[i]];
        const b = positions[ids[j]];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        if (dist >= BUMP_DISTANCE) continue;
        const angle = dist === 0 ? ((i + j) * 2.39996) % (Math.PI * 2) : Math.atan2(b.y - a.y, b.x - a.x);
        const speedA = online(ids[i]) ? Math.hypot(a.dx ?? 0, a.dy ?? 0) : 0;
        const speedB = online(ids[j]) ? Math.hypot(b.dx ?? 0, b.dy ?? 0) : 0;
        const pushB = Math.abs(speedA - speedB) < 0.05 ? BUMP_KNOCKBACK / 2 : speedA > speedB ? BUMP_KNOCKBACK : 0;
        const pushA = Math.abs(speedA - speedB) < 0.05 ? BUMP_KNOCKBACK / 2 : speedB > speedA ? BUMP_KNOCKBACK : 0;
        b.x = clampArena(b.x + Math.cos(angle) * pushB);
        b.y = clampArena(b.y + Math.sin(angle) * pushB);
        a.x = clampArena(a.x - Math.cos(angle) * pushA);
        a.y = clampArena(a.y - Math.sin(angle) * pushA);
      }
    }
    // Pickups: an item goes to the nearest character touching it.
    let picked = false;
    items = items.filter((item) => {
      let best: string | null = null;
      let bestDist = PICKUP_RADIUS;
      for (const id of ids) {
        const d = Math.hypot(positions[id].x - item.x, positions[id].y - item.y);
        if (d < bestDist) {
          best = id;
          bestDist = d;
        }
      }
      if (!best) return true;
      scores[best] = (scores[best] ?? 0) + item.points;
      positions[best].score = scores[best];
      picked = true;
      return false;
    });
    if (picked && items.length < 3) items = [...items, ...spawnItems()];
  }
  for (const id of ids) {
    const p = positions[id];
    p.x = Math.round(p.x * 100) / 100;
    p.y = Math.round(p.y * 100) / 100;
  }
  return { ...state, positions, items, currentScores: scores, settledAt: until };
}

export const RealBattleEngine: GameEngine<BattleGameState> = {
  createGame(room) {
    // Only people holding a controller get a character (not the TV host).
    const ids = participantIds(room);
    const pos = initialPositions(ids);
    const scores: Record<string, number> = {};
    for (const id of ids) scores[id] = 0;

    return {
      phase: "countdown",
      currentRound: 1,
      timeLeft: 3, // 3s countdown
      positions: pos,
      settledAt: 0,
      items: spawnItems(),
      currentScores: scores,
      winnerId: null,
    };
  },

  startGame(room) {
    return this.createGame(room);
  },

  handlePlayerAction(room, playerId, action) {
    const state = room.gameState;
    if (!state || state.phase !== "battle") return state;
    const act = action as SteerAction;
    if (act?.type !== "steer" || !state.positions[playerId]) return state;
    const heading = normalizeHeading(act.dx, act.dy);
    if (!heading) return state;
    // Replay the arena up to the moment the player tilted, then turn them.
    const settled = settleArena(state, room, tapTime(act, serverNow(), state.settledAt));
    const cur = settled.positions[playerId];
    if ((cur.dx ?? 0) === heading.dx && (cur.dy ?? 0) === heading.dy) return settled;
    return {
      ...settled,
      positions: { ...settled.positions, [playerId]: { ...cur, dx: heading.dx, dy: heading.dy } },
    };
  },

  updateGameState(room) {
    const state = room.gameState;
    if (!state) return state;

    if (state.phase === "countdown") {
      const nextTime = state.timeLeft - 1;
      if (nextTime <= 0) {
        const positions: Record<string, PlayerPosition> = {};
        for (const [id, p] of Object.entries(state.positions)) positions[id] = { x: p.x, y: p.y, score: p.score };
        return {
          ...state,
          phase: "battle",
          positions,
          settledAt: serverNow(),
          timeLeft: Math.max(20, room.settings?.timer ?? 25),
        };
      }
      return { ...state, timeLeft: nextTime };
    }

    if (state.phase === "battle") {
      const settled = settleArena(state, room, serverNow());
      const nextTime = settled.timeLeft - 1;
      if (nextTime <= 0) {
        const scores = settled.currentScores;
        const entries = Object.entries(scores).sort((a, b) => b[1] - a[1]);
        const positions: Record<string, PlayerPosition> = {};
        for (const [id, p] of Object.entries(settled.positions)) positions[id] = { x: p.x, y: p.y, score: p.score };
        return {
          ...settled,
          phase: "result",
          positions,
          winnerId: entries[0]?.[0] ?? null,
          timeLeft: 0,
        };
      }
      // Every 8 seconds a 10-point mega star drops and the table scrambles.
      let items = settled.items;
      if (nextTime % 8 === 0) {
        const id = `mega_${nextTime}`;
        if (!items.some((item) => item.id === id)) {
          items = [
            ...items,
            {
              id,
              x: 10 + Math.random() * 80,
              y: 10 + Math.random() * 80,
              type: "mega",
              points: 10,
            },
          ];
        }
      }
      return { ...settled, timeLeft: nextTime, items };
    }

    return state;
  },

  endRound(room) {
    return this.createGame(room);
  },

  endGame(room): GameSummary {
    const state = room.gameState;
    const scores = state?.currentScores ?? {};
    const entries = Object.entries(scores).sort((a, b) => b[1] - a[1]);
    const winnerId = state?.winnerId ?? entries[0]?.[0] ?? "";

    const achievements: Achievement[] = [];
    if (winnerId) {
      achievements.push({
        id: "battle_champion",
        name: "亂鬥之王",
        icon: "⚔️",
        description: "在激烈的戰場搶奪中席捲全場星星",
        playerId: winnerId,
      });
    }

    return { scores, achievements, winnerId };
  },

  calculateScores(room) {
    return room.gameState?.currentScores ?? {};
  },
};
