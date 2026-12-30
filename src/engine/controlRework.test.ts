import { afterEach, describe, expect, it, vi } from "vitest";
import type { Room } from "@/types";
import { databaseRoundTrip, testRoom } from "@/test/fixtures";
import { getGameEngine } from "./index";
import {
  MOVE_SPEED,
  PICKUP_RADIUS,
  RealBattleEngine,
  normalizeHeading,
  projectPosition,
  settleArena,
  type BattleGameState,
} from "./realBattle";
import { BRUSH_WIDTHS, CANVAS_BG, DRAW_COLORS, ERASER_WIDTHS, type DrawGameState } from "./drawAndGuess";
import { dragHeading, screenTilt, tiltHeading } from "@/lib/tilt";

const T0 = 3_000_000_000_000;

afterEach(() => {
  vi.useRealTimers();
});

function battle(count = 4): Room<BattleGameState> {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  const room = testRoom("realbattle", count) as unknown as Room<BattleGameState>;
  room.gameState = RealBattleEngine.createGame(room);
  for (let i = 0; i < 3; i++) room.gameState = RealBattleEngine.updateGameState(room);
  expect(room.gameState.phase).toBe("battle");
  expect(room.gameState.settledAt).toBe(T0);
  const corners = [
    { x: 10, y: 10 },
    { x: 90, y: 10 },
    { x: 10, y: 90 },
    { x: 90, y: 90 },
  ];
  const positions: BattleGameState["positions"] = {};
  Object.keys(room.gameState.positions).forEach((id, i) => (positions[id] = { ...corners[i % 4], score: 0 }));
  room.gameState = { ...room.gameState, positions, items: [] };
  return room;
}

describe("大亂鬥: tilt steering moves smoothly and fairly", () => {
  it("keeps moving along the heading until the next steer, at a capped speed", () => {
    const room = battle();
    room.gameState = RealBattleEngine.handlePlayerAction(room, "p1", { type: "steer", dx: 1, dy: 0, at: T0 });
    expect(room.gameState.positions["p1"]).toMatchObject({ x: 10, y: 10, dx: 1, dy: 0 });

    vi.setSystemTime(T0 + 1000);
    room.gameState = RealBattleEngine.updateGameState(room);
    // One second at full tilt = MOVE_SPEED, no more (no teleporting by spamming actions).
    expect(room.gameState.positions["p1"].x).toBeCloseTo(10 + MOVE_SPEED, 1);
    expect(room.gameState.settledAt).toBe(T0 + 1000);

    // A heading longer than 1 is clamped, so a modded phone cannot outrun everyone.
    expect(normalizeHeading(5, 5)).toEqual({ dx: 0.71, dy: 0.71 });
    expect(normalizeHeading(Number.NaN, 0)).toBeNull();
    expect(normalizeHeading("1", 0)).toBeNull();
  });

  it("honours the tilt moment (tapTime) and stops at the wall", () => {
    const room = battle();
    room.gameState = RealBattleEngine.handlePlayerAction(room, "p1", { type: "steer", dx: 0, dy: 1, at: T0 });
    vi.setSystemTime(T0 + 1500);
    // The stop arrived late, but the player let go 500 ms earlier: replay to that moment.
    room.gameState = RealBattleEngine.handlePlayerAction(room, "p1", { type: "steer", dx: 0, dy: 0, at: T0 + 1000 });
    expect(room.gameState.positions["p1"].y).toBeCloseTo(10 + MOVE_SPEED, 1);
    expect(room.gameState.positions["p1"].dy).toBe(0);

    room.gameState = RealBattleEngine.handlePlayerAction(room, "p1", { type: "steer", dx: -1, dy: 0, at: T0 + 1500 });
    vi.setSystemTime(T0 + 5000);
    room.gameState = RealBattleEngine.updateGameState(room);
    expect(room.gameState.positions["p1"].x).toBe(5);
  });

  it("never skips a coin it runs straight through, even with sparse updates", () => {
    const room = battle();
    room.gameState = {
      ...room.gameState,
      items: [
        { id: "coin_mid", x: 30, y: 10, type: "coin", points: 2 },
        // Far-off items keep the count ≥ 3 so nothing respawns onto the path.
        ...[40, 50, 60].map((x) => ({ id: `far_${x}`, x, y: 60, type: "coin" as const, points: 2 })),
      ],
    };
    room.gameState = RealBattleEngine.handlePlayerAction(room, "p1", { type: "steer", dx: 1, dy: 0, at: T0 });
    // One update 3 s later: the character went from x=10 to the right wall, past the coin.
    vi.setSystemTime(T0 + 3000);
    room.gameState = RealBattleEngine.updateGameState(room);
    expect(room.gameState.currentScores["p1"]).toBe(2);
    expect(room.gameState.items.some((i) => i.id === "coin_mid")).toBe(false);
  });

  it("a disconnected phone stops instead of drifting", () => {
    const room = battle();
    room.gameState = RealBattleEngine.handlePlayerAction(room, "p2", { type: "steer", dx: -1, dy: 0, at: T0 });
    room.players["p2"] = { ...room.players["p2"], isConnected: false };
    vi.setSystemTime(T0 + 2000);
    room.gameState = RealBattleEngine.updateGameState(room);
    expect(room.gameState.positions["p2"].x).toBe(90);
    expect(projectPosition(room.gameState.positions["p2"], room.gameState.settledAt, T0 + 3000, false).x).toBe(90);
  });

  it("screens project the same straight line the engine settles", () => {
    const room = battle();
    room.gameState = RealBattleEngine.handlePlayerAction(room, "p4", { type: "steer", dx: -0.6, dy: -0.8, at: T0 });
    const drawn = projectPosition(room.gameState.positions["p4"], T0, T0 + 500);
    vi.setSystemTime(T0 + 500);
    const settled = settleArena(room.gameState, room, T0 + 500).positions["p4"];
    expect(drawn.x).toBeCloseTo(settled.x, 1);
    expect(drawn.y).toBeCloseTo(settled.y, 1);
    expect(Math.hypot(90 - drawn.x, 90 - drawn.y)).toBeCloseTo(MOVE_SPEED / 2, 1);
  });

  it("survives the database round trip and freezes everyone at the end", () => {
    const room = battle();
    room.gameState = RealBattleEngine.handlePlayerAction(room, "p1", { type: "steer", dx: 0.5, dy: 0.5, at: T0 });
    const back = databaseRoundTrip(room as unknown as Room) as unknown as Room<BattleGameState>;
    expect(back.gameState.positions["p1"]).toMatchObject({ dx: 0.5, dy: 0.5 });
    expect(back.gameState.settledAt).toBe(T0);
    room.gameState = { ...room.gameState, timeLeft: 1 };
    vi.setSystemTime(T0 + 200);
    const done = RealBattleEngine.updateGameState(room);
    expect(done.phase).toBe("result");
    expect(done.positions["p1"].dx).toBeUndefined();
    // Steering after the whistle does nothing.
    room.gameState = done;
    expect(RealBattleEngine.handlePlayerAction(room, "p1", { type: "steer", dx: 1, dy: 0 }).positions["p1"]).toEqual(
      done.positions["p1"],
    );
    expect(PICKUP_RADIUS).toBeGreaterThan(5);
  });
});

describe("tilt + joystick input mapping", () => {
  it("maps tilt relative to the calibrated pose, with a dead zone", () => {
    const neutral = screenTilt(30, 0); // held like a tray, tipped toward the face
    expect(tiltHeading(screenTilt(32, 2), neutral)).toEqual({ dx: 0, dy: 0 });
    expect(tiltHeading(screenTilt(30, 40), neutral)).toEqual({ dx: 1, dy: 0 });
    expect(tiltHeading(screenTilt(5, 0), neutral)).toEqual({ dx: 0, dy: -1 });
    const diag = tiltHeading(screenTilt(70, 40), neutral);
    expect(Math.hypot(diag.dx, diag.dy)).toBeLessThanOrEqual(1.01);
    // Landscape: the device axes swap.
    expect(screenTilt(10, 20, 90)).toEqual({ x: 10, y: -20 });
    expect(screenTilt(10, 20, -90)).toEqual({ x: -10, y: 20 });
  });

  it("maps joystick drags", () => {
    expect(dragHeading(3, 3, 70)).toEqual({ dx: 0, dy: 0 });
    expect(dragHeading(140, 0, 70)).toEqual({ dx: 1, dy: 0 });
    expect(dragHeading(0, -35, 70)).toEqual({ dx: 0, dy: -0.5 });
  });
});

describe("你畫我猜: eraser", () => {
  function drawing(): Room<DrawGameState> {
    const engine = getGameEngine("drawandguess")!;
    const room = testRoom("drawandguess", 4) as unknown as Room<DrawGameState>;
    room.gameState = engine.createGame(room) as DrawGameState;
    room.gameState = { ...room.gameState, phase: "drawing", timeLeft: 60 };
    return room;
  }
  const stroke = (color: string, width: number) => ({
    type: "addStroke",
    canvasVersion: 0,
    stroke: { id: `s-${color}-${width}`, revision: 1, color, width, points: [10, 10, 50, 50] },
  });

  it("accepts eraser strokes in the canvas color with eraser widths only", () => {
    const engine = getGameEngine("drawandguess")!;
    const room = drawing();
    const drawer = room.gameState.drawerPlayerId;
    room.gameState = { ...room.gameState, canvasVersion: 0 };
    for (const w of ERASER_WIDTHS) {
      room.gameState = engine.handlePlayerAction(room, drawer, stroke(CANVAS_BG, w)) as DrawGameState;
    }
    expect(room.gameState.strokes).toHaveLength(ERASER_WIDTHS.length);
    for (const w of BRUSH_WIDTHS) {
      room.gameState = engine.handlePlayerAction(room, drawer, stroke(DRAW_COLORS[1], w)) as DrawGameState;
    }
    expect(room.gameState.strokes).toHaveLength(ERASER_WIDTHS.length + BRUSH_WIDTHS.length);
    // Off-palette colors and odd widths are still refused.
    const before = room.gameState.strokes.length;
    room.gameState = engine.handlePlayerAction(room, drawer, stroke(DRAW_COLORS[1], 40)) as DrawGameState;
    room.gameState = engine.handlePlayerAction(room, drawer, stroke("#123456", 6)) as DrawGameState;
    room.gameState = engine.handlePlayerAction(room, drawer, stroke(CANVAS_BG, 7)) as DrawGameState;
    expect(room.gameState.strokes).toHaveLength(before);
  });
});
