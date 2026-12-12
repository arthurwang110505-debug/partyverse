import { parseQuizDeck, QUIZ_MAX_ROUNDS, type QuizDeck, type SavedQuizDeck } from "./quizDeck";

/** Browser-local library of user-authored 派對搶答王 question banks. */
const QUIZ_DECKS_KEY = "partyverse_quiz_decks";
export const QUIZ_DECK_LIMIT = 30;

function isBrowser(): boolean {
  return typeof window !== "undefined";
}

/** Read every saved deck, silently dropping anything corrupted. */
export function loadQuizDecks(): SavedQuizDeck[] {
  if (!isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(QUIZ_DECKS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const decks: SavedQuizDeck[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const record = item as Partial<SavedQuizDeck>;
      if (typeof record.id !== "string" || !record.id) continue;
      try {
        decks.push({ id: record.id, ...parseQuizDeck(record, true) });
      } catch {
        // Skip unreadable entries rather than losing the whole library.
      }
    }
    return decks.slice(0, QUIZ_DECK_LIMIT);
  } catch {
    return [];
  }
}

function persist(decks: SavedQuizDeck[]): void {
  if (!isBrowser()) return;
  window.localStorage.setItem(QUIZ_DECKS_KEY, JSON.stringify(decks));
}

/** Save (or update) one deck. Drafts may be incomplete — validation happens at play time. */
export function saveQuizDeck(deck: QuizDeck, id?: string): SavedQuizDeck {
  const decks = loadQuizDecks();
  const saved: SavedQuizDeck = {
    id: id ?? `deck_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    ...parseQuizDeck(deck, true),
  };
  const index = decks.findIndex((item) => item.id === saved.id);
  if (index >= 0) decks[index] = saved;
  else {
    if (decks.length >= QUIZ_DECK_LIMIT) throw new Error(`最多只保存 ${QUIZ_DECK_LIMIT} 份題庫，請先刪除一份再新增`);
    decks.push(saved);
  }
  persist(decks);
  return saved;
}

export function deleteQuizDeck(id: string): void {
  persist(loadQuizDecks().filter((deck) => deck.id !== id));
}

/** Duplicate a saved deck under a new id. */
export function duplicateQuizDeck(id: string): SavedQuizDeck | null {
  const source = loadQuizDecks().find((deck) => deck.id === id);
  if (!source) return null;
  const { id: _old, ...rest } = source;
  return saveQuizDeck({ ...rest, title: `${rest.title}（副本）`.slice(0, 36) });
}

/** Export a deck as pretty JSON for sharing as a file. */
export function exportQuizDeck(deck: QuizDeck): string {
  return JSON.stringify({ format: "partyverse-quiz-deck", version: 1, ...parseQuizDeck(deck, true) }, null, 2);
}

/** Parse imported JSON (or a pasted string) into a deck. Throws with a friendly message. */
export function importQuizDeck(json: string): QuizDeck {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error("檔案不是有效的 JSON，請確認後再試");
  }
  // Accept both the raw deck shape and our own exported wrapper.
  const record = parsed as Record<string, unknown>;
  const body =
    record && typeof record === "object" && record.format === "partyverse-quiz-deck" ? (record as Partial<QuizDeck>) : parsed;
  return parseQuizDeck(body, false);
}

/** A valid, ready-to-play deck has at least one fully-answered question. */
export function quizDeckIsPlayable(deck: QuizDeck): boolean {
  try {
    parseQuizDeck(deck, false);
    return deck.questions.length > 0 && deck.questions.length <= QUIZ_MAX_ROUNDS;
  } catch {
    return false;
  }
}
