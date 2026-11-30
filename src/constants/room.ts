import type { RoomSettings } from "@/types";

/** Characters used for room codes. Ambiguous glyphs (0/O, 1/I/L) are excluded. */
export const ROOM_CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const ROOM_CODE_LENGTH = 5;

export const AVATARS = [
  "🦊",
  "🐻",
  "🦁",
  "🐼",
  "🐨",
  "🦄",
  "🐙",
  "🦋",
  "🐸",
  "🦈",
  "🐯",
  "🦉",
  "🎅",
  "🤶",
  "🦌",
  "⛄",
  "🎄",
  "🎁",
];

export const SESSION_KEY = "partyverse_session";
export const NICKNAME_KEY = "partyverse_nickname";

/** Idle rooms older than this may be swept. */
export const ROOM_TTL_MS = 6 * 60 * 60 * 1000;

/**
 * A host that has not ticked in this long can be replaced (the takeover
 * button). The clock itself never waits this long: see CLOCK_RELAY_AFTER_MS.
 */
export const HOST_STALE_MS = 10_000;

/**
 * If the host's clock has been silent this long (TV asleep, host phone
 * backgrounded), the first connected player phone keeps the game clock
 * running — no takeover needed, nobody's screen changes.
 */
export const CLOCK_RELAY_AFTER_MS = 3_000;
/** Each further backup phone waits this much longer, in case the one before it is asleep too. */
export const CLOCK_RELAY_STEP_MS = 2_000;

export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
  timer: 15,
  difficulty: "easy",
  rounds: 3,
  soundEnabled: true,
  ageMode: "family",
};

export const MAX_NICKNAME_LENGTH = 16;
