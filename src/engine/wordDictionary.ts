/**
 * 文字接龍's machine judge: a CC-CEDICT word list (Traditional, 2–4 characters)
 * plus per-character readings for 同音接龍.
 *
 * The lists are static files (public/wordchain/*.txt) fetched once per device;
 * the engine reads them synchronously. Engines run inside each player's own
 * room transaction, so whoever submits a word judges it with their copy — the
 * phone waits for the dictionary before it lets anyone submit. A device that
 * could not load it simply sends every word to the table vote.
 */

export type LinkMode = "same" | "homophone" | "homophoneTone";
export type WordLookup = "known" | "unknown" | "unavailable";

let words: Set<string> | null = null;
/** char -> numbered syllables, e.g. 行 -> ["hang2", "heng2", "xing2"] */
let readings: Map<string, string[]> | null = null;
/** syllable (toneless or numbered) -> chars, most word-starting first */
let bySound: Map<string, string[]> | null = null;

/** Load the two text lists (see scripts/build-wordchain-dict.mjs). */
export function setWordDictionary(wordsText: string, pinyinText = ""): void {
  words = new Set(
    wordsText
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean),
  );
  readings = new Map();
  for (const line of pinyinText.split("\n")) {
    const [char, ...syllables] = line.trim().split(/\s+/);
    if (char && syllables.length) readings.set(char, syllables);
  }
  // How many words start with each character: a cheap "how common is it" rank
  // for picking homophone examples people actually know.
  const starts = new Map<string, number>();
  for (const word of words) starts.set(word[0], (starts.get(word[0]) ?? 0) + 1);
  bySound = new Map();
  for (const [char, syllables] of readings) {
    for (const key of new Set(syllables.flatMap((s) => [s, toneless(s)]))) {
      if (!bySound.has(key)) bySound.set(key, []);
      bySound.get(key)!.push(char);
    }
  }
  for (const list of bySound.values()) list.sort((a, b) => (starts.get(b) ?? 0) - (starts.get(a) ?? 0));
}

/** Forget the loaded lists (tests). */
export function clearWordDictionary(): void {
  words = null;
  readings = null;
  bySound = null;
}

export function isWordDictionaryLoaded(): boolean {
  return words !== null;
}

/** Is this a real word according to the dictionary? */
export function lookupWord(word: string): WordLookup {
  if (!words) return "unavailable";
  return words.has(word) ? "known" : "unknown";
}

function toneless(syllable: string): string {
  return syllable.replace(/[1-5]$/, "");
}

/** Room difficulty doubles as the link rule: 輕鬆 = 同音可接, 普通 = 同音同調, 挑戰 = 同字. */
export function linkModeFor(difficulty: string | undefined): LinkMode {
  if (difficulty === "hard") return "same";
  if (difficulty === "medium") return "homophoneTone";
  return "homophone";
}

export const LINK_MODE_LABELS: Record<LinkMode, string> = {
  homophone: "同音可接（不分聲調）",
  homophoneTone: "同音同調可接",
  same: "必須同字",
};

/**
 * Does `first` (a word's first character) link to `required` (the previous
 * word's last character)? The same character always does; homophone modes also
 * accept any shared reading. Without readings only the same character links.
 */
export function charsLink(first: string, required: string, mode: LinkMode): boolean {
  if (first === required) return true;
  if (mode === "same" || !readings) return false;
  const a = readings.get(first);
  const b = readings.get(required);
  if (!a || !b) return false;
  if (mode === "homophoneTone") return a.some((s) => b.includes(s));
  const bt = b.map(toneless);
  return a.some((s) => bt.includes(toneless(s)));
}

/** A few well-known characters that also link to `required` (for the hint line). */
export function homophoneExamples(required: string, mode: LinkMode, limit = 4): string[] {
  if (mode === "same" || !readings || !bySound) return [];
  const own = readings.get(required) ?? [];
  const keys = mode === "homophone" ? [...new Set(own.map(toneless))] : own;
  const out: string[] = [];
  for (const key of keys) {
    for (const char of bySound.get(key) ?? []) {
      if (char !== required && !out.includes(char)) out.push(char);
      if (out.length >= limit * 3) break;
    }
  }
  return out.slice(0, limit);
}
