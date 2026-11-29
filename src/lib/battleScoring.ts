/**
 * Battle-mode scoring: every game is worth the same.
 *
 * Games score on wildly different scales (Whack-a-Mole ~1 point per hit, Brain
 * Teaser up to 25 per question, a 50-point bonus in Musical Chairs or
 * Undercover). Summing raw points let whichever high-scoring games were drawn
 * decide the whole battle. Instead, each game's top score is worth
 * BATTLE_POINTS_PER_GAME and everyone else scales in proportion, so margins
 * still matter but no single game outweighs another.
 */
export const BATTLE_POINTS_PER_GAME = 100;

function rawScore(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : 0;
}

/**
 * Convert one game's raw scores into battle points (0–100, top score = 100).
 * Every id in `participantIds` gets an entry (0 if they scored nothing); a
 * game where nobody scored gives everyone 0.
 */
export function battlePointsFor(scores: Record<string, unknown> | null | undefined, participantIds: string[]): Record<string, number> {
  const source = scores && typeof scores === "object" && !Array.isArray(scores) ? scores : {};
  const ids = Array.from(new Set([...participantIds, ...Object.keys(source).filter((id) => typeof source[id] === "number")]));
  const top = Math.max(0, ...ids.map((id) => rawScore(source[id])));
  return Object.fromEntries(
    ids.map((id) => [id, top > 0 ? Math.round((BATTLE_POINTS_PER_GAME * rawScore(source[id])) / top) : 0]),
  );
}

/** Add one game's battle points onto running totals (players never drop off the board). */
export function addBattlePoints(totals: Record<string, number> | undefined, points: Record<string, number>): Record<string, number> {
  const next = { ...(totals ?? {}) };
  for (const [id, value] of Object.entries(points)) next[id] = (next[id] ?? 0) + value;
  return next;
}
