/**
 * 跟著做 body-motion detectors. Pure functions over sensor samples so they can
 * be unit-tested with synthetic data; the hook feeds them real DeviceMotion
 * and microphone readings.
 *
 * Every detector is sign-agnostic: browsers disagree on axis signs (iOS vs
 * Android), so each one compares the phone only with itself (magnitudes,
 * or "how far has gravity turned since the command started").
 */

export type MotionKind = "shake" | "flip" | "spin" | "shout";

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

const len = (v: Vec3) => Math.hypot(v.x, v.y, v.z);
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;

/** 搖一搖: several hard jolts (acceleration without gravity) in quick succession. */
export const SHAKE_PEAK = 14; // m/s²
export const SHAKE_PEAKS = 3;
export const SHAKE_WINDOW_MS = 1200;
const SHAKE_GAP_MS = 90;

/** 翻面: gravity has swung more than this far from the pose at the start. */
export const FLIP_ANGLE_DEG = 130;

/** 轉一圈: rotation around the vertical axis (degrees) — a full turn with some slack. */
export const SPIN_DEGREES = 300;

/** 大喊: loud for this long, well above the room's background level. */
export const SHOUT_MS = 350;
export const SHOUT_MIN_LEVEL = 0.18;
export const SHOUT_OVER_AMBIENT = 3;

export interface DetectorState {
  startedAt: number;
  gravity0: Vec3 | null;
  peaks: number[];
  spin: number;
  lastSpinAt: number | null;
  loudSince: number | null;
  ambient: number;
}

export function armDetectors(now: number, ambient = 0.02): DetectorState {
  return { startedAt: now, gravity0: null, peaks: [], spin: 0, lastSpinAt: null, loudSince: null, ambient };
}

export interface MotionSample {
  t: number;
  /** Acceleration without gravity (m/s²); falls back to a high-pass of the gravity reading. */
  accel?: Vec3 | null;
  /** Acceleration including gravity (m/s²): its direction is "down" in device axes. */
  gravity?: Vec3 | null;
  /** Rotation rate in deg/s: alpha = around z, beta = around x, gamma = around y. */
  rotation?: { alpha: number; beta: number; gamma: number } | null;
}

/** Feed one DeviceMotion sample; returns the detected motion, if any. */
export function feedMotion(state: DetectorState, s: MotionSample): MotionKind | null {
  // Shake: count separated peaks inside the window.
  if (s.accel) {
    const a = len(s.accel);
    const last = state.peaks[state.peaks.length - 1];
    if (a >= SHAKE_PEAK && (last === undefined || s.t - last >= SHAKE_GAP_MS)) state.peaks.push(s.t);
    state.peaks = state.peaks.filter((t) => s.t - t <= SHAKE_WINDOW_MS);
    if (state.peaks.length >= SHAKE_PEAKS) return "shake";
  }
  if (s.gravity && len(s.gravity) > 4) {
    const g = s.gravity;
    if (!state.gravity0) state.gravity0 = { ...g };
    // Flip: angle between gravity now and at the start of the command.
    const cos = dot(g, state.gravity0) / (len(g) * len(state.gravity0));
    const angle = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
    if (angle >= FLIP_ANGLE_DEG) return "flip";
    // Spin: integrate the rotation rate around the vertical (gravity) axis.
    if (s.rotation) {
      const unit = len(g);
      const omega = (s.rotation.beta * g.x + s.rotation.gamma * g.y + s.rotation.alpha * g.z) / unit;
      if (state.lastSpinAt !== null) {
        const dt = Math.min(0.2, Math.max(0, (s.t - state.lastSpinAt) / 1000));
        state.spin += omega * dt;
      }
      state.lastSpinAt = s.t;
      if (Math.abs(state.spin) >= SPIN_DEGREES) return "spin";
    }
  }
  return null;
}

/** Feed a microphone loudness reading (RMS, 0..1); returns "shout" once it has been loud long enough. */
export function feedLoudness(state: DetectorState, t: number, level: number): MotionKind | null {
  const threshold = Math.max(SHOUT_MIN_LEVEL, state.ambient * SHOUT_OVER_AMBIENT);
  if (level >= threshold) {
    if (state.loudSince === null) state.loudSince = t;
    if (t - state.loudSince >= SHOUT_MS) return "shout";
  } else {
    state.loudSince = null;
  }
  return null;
}

/** Background level estimate for the shout threshold: a slow-moving average of quiet readings. */
export function updateAmbient(ambient: number, level: number): number {
  return level < ambient * SHOUT_OVER_AMBIENT ? ambient * 0.97 + level * 0.03 : ambient;
}

/** Shuffle the fallback buttons per command so muscle memory cannot replace watching the screen. */
export function buttonOrder(seed: string, count: number): number[] {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const order = Array.from({ length: count }, (_, i) => i);
  for (let i = count - 1; i > 0; i--) {
    h = Math.imul(h ^ (h >>> 13), 0x5bd1e995) >>> 0;
    const j = h % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}
