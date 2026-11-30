/** Shared presentation helpers for 環遊世界猜猜看 views. */

export const GEO_PLAYER_COLORS = [
  "#f472b6",
  "#facc15",
  "#34d399",
  "#60a5fa",
  "#a78bfa",
  "#fb923c",
  "#f87171",
  "#2dd4bf",
  "#e879f9",
  "#a3e635",
];
export const GEO_ANSWER_COLOR = "#f8fafc";

/** Stable pin colour per player, by seat order. */
export function geoColorOf(ids: string[], id: string): string {
  return GEO_PLAYER_COLORS[Math.max(0, ids.indexOf(id)) % GEO_PLAYER_COLORS.length];
}

/** Fallback clue cards: one more hint every third of the round. */
export function visibleHintCount(timeLeft: number, total: number): number {
  const elapsed = Math.max(0, total - timeLeft);
  return Math.max(1, Math.min(3, 1 + Math.floor((elapsed / Math.max(1, total)) * 3)));
}
