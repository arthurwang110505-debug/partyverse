/**
 * Tilt steering for 大亂鬥: turn DeviceOrientation angles into a heading.
 *
 * `beta` (front/back) and `gamma` (left/right) are measured against the
 * device, so they are first rotated to match the screen orientation, then
 * compared with the pose captured when the player calibrated ("hold it the
 * way you like, tap 校正"). Small wobbles inside the dead zone are ignored.
 */
export const MAX_TILT_DEG = 22;
export const DEAD_ZONE_DEG = 4;

export interface Tilt {
  x: number; // + = tilt right
  y: number; // + = tilt toward the player's body bottom (screen down)
}

/** Device angles -> screen-aligned tilt (degrees). */
export function screenTilt(beta: number, gamma: number, screenAngle = 0): Tilt {
  const angle = (((Math.round(screenAngle / 90) * 90) % 360) + 360) % 360;
  if (angle === 90) return { x: beta, y: -gamma };
  if (angle === 270) return { x: -beta, y: gamma };
  if (angle === 180) return { x: -gamma, y: -beta };
  return { x: gamma, y: beta };
}

function axis(delta: number): number {
  const mag = Math.abs(delta);
  if (mag <= DEAD_ZONE_DEG) return 0;
  const scaled = Math.min(1, (mag - DEAD_ZONE_DEG) / (MAX_TILT_DEG - DEAD_ZONE_DEG));
  return Math.sign(delta) * scaled;
}

/** Tilt relative to the calibrated pose -> heading with each axis in -1..1, length ≤ 1, in 0.1 steps. */
export function tiltHeading(current: Tilt, neutral: Tilt): { dx: number; dy: number } {
  let dx = axis(current.x - neutral.x);
  let dy = axis(current.y - neutral.y);
  const len = Math.hypot(dx, dy);
  if (len > 1) {
    dx /= len;
    dy /= len;
  }
  const q = (v: number) => Math.round(v * 10) / 10 || 0;
  return { dx: q(dx), dy: q(dy) };
}

/** Joystick fallback: drag offset (px) from the touch-down point -> heading. */
export function dragHeading(offsetX: number, offsetY: number, radius: number): { dx: number; dy: number } {
  const len = Math.hypot(offsetX, offsetY);
  if (len < radius * 0.15) return { dx: 0, dy: 0 };
  const k = Math.min(1, len / radius) / len;
  const q = (v: number) => Math.round(v * 10) / 10 || 0;
  return { dx: q(offsetX * k), dy: q(offsetY * k) };
}

type PermissionFn = () => Promise<"granted" | "denied" | "default">;

/** iOS asks for motion permission from a tap; other browsers just need the event. */
export async function requestOrientationPermission(): Promise<boolean> {
  if (typeof window === "undefined" || typeof DeviceOrientationEvent === "undefined") return false;
  const request = (DeviceOrientationEvent as unknown as { requestPermission?: PermissionFn }).requestPermission;
  if (typeof request !== "function") return true;
  try {
    return (await request()) === "granted";
  } catch {
    return false;
  }
}

export function currentScreenAngle(): number {
  if (typeof window === "undefined") return 0;
  const angle = window.screen?.orientation?.angle;
  if (typeof angle === "number") return angle;
  const legacy = (window as unknown as { orientation?: number }).orientation;
  return typeof legacy === "number" ? legacy : 0;
}
