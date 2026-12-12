import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  deleteQuizDeck,
  duplicateQuizDeck,
  exportQuizDeck,
  importQuizDeck,
  loadQuizDecks,
  QUIZ_DECK_LIMIT,
  saveQuizDeck,
  quizDeckIsPlayable,
} from "./quizStorage";
import type { QuizDeck } from "./quizDeck";

const deck: QuizDeck = {
  title: "測試題庫",
  questions: [
    { prompt: "1 + 1 = ?", options: ["2", "3", "4", "5"], correctIndex: 0, explain: "基礎算術。" },
    { prompt: "太陽從東邊升起。", options: ["是", "否"], correctIndex: 0, explain: "太陽東昇西落。" },
  ],
};

// The default environment is node: mirror localRoomStore.test and hand the
// module a localStorage mock before each case.
let store: Record<string, string> = {};

beforeEach(() => {
  store = {};
  const mockStorage = {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => {
      store[key] = value;
    },
    removeItem: (key: string) => {
      delete store[key];
    },
    clear: () => {
      store = {};
    },
  };
  (global as unknown as { window: unknown }).window = { localStorage: mockStorage };
});

afterEach(() => {
  delete (global as { window?: unknown }).window;
});

describe("quizStorage", () => {
  it("saves, reloads, duplicates and deletes decks", () => {
    expect(loadQuizDecks()).toEqual([]);

    const saved = saveQuizDeck(deck);
    expect(saved.id).toBeTruthy();
    expect(loadQuizDecks()).toHaveLength(1);
    expect(loadQuizDecks()[0].title).toBe("測試題庫");

    // Saving under the same id updates in place.
    saveQuizDeck({ ...deck, title: "改名了" }, saved.id);
    expect(loadQuizDecks()).toHaveLength(1);
    expect(loadQuizDecks()[0].title).toBe("改名了");

    const copy = duplicateQuizDeck(saved.id)!;
    expect(copy.id).not.toBe(saved.id);
    expect(copy.title).toContain("副本");
    expect(loadQuizDecks()).toHaveLength(2);

    deleteQuizDeck(saved.id);
    expect(loadQuizDecks().map((d) => d.id)).toEqual([copy.id]);
  });

  it("keeps drafts that are not yet playable", () => {
    const draft: QuizDeck = { title: "草稿", questions: [{ prompt: "", options: ["", "", "", ""], correctIndex: -1, explain: "" }] };
    const saved = saveQuizDeck(draft);
    expect(loadQuizDecks()[0].id).toBe(saved.id);
    expect(quizDeckIsPlayable(saved)).toBe(false);
    expect(quizDeckIsPlayable(deck)).toBe(true);
  });

  it("round-trips a deck through export / import", () => {
    const restored = importQuizDeck(exportQuizDeck(deck));
    expect(restored).toEqual(deck);
    // The raw deck shape works too.
    expect(importQuizDeck(JSON.stringify(deck))).toEqual(deck);
    expect(() => importQuizDeck("not json")).toThrow(/JSON/);
    expect(() => importQuizDeck('{"title":"x","questions":[]}')).toThrow(/1–30 題/);
  });

  it("drops corrupted library entries instead of losing everything", () => {
    saveQuizDeck(deck);
    const raw = JSON.parse(store.partyverse_quiz_decks) as unknown[];
    raw.push({ id: "broken", title: 42, questions: "nope" });
    store.partyverse_quiz_decks = JSON.stringify(raw);
    const decks = loadQuizDecks();
    expect(decks).toHaveLength(1);
    expect(decks[0].title).toBe("測試題庫");
  });

  it("caps the local library", () => {
    for (let i = 0; i < QUIZ_DECK_LIMIT; i++) saveQuizDeck({ ...deck, title: `題庫 ${i}` });
    expect(loadQuizDecks()).toHaveLength(QUIZ_DECK_LIMIT);
    expect(() => saveQuizDeck({ ...deck, title: "塞不下" })).toThrow(/最多/);
  });
});
