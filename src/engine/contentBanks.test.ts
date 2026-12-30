import { describe, expect, it } from "vitest";
import { assertNonEmptyString, assertUniqueIds, isFourDigitCode } from "@/lib/contentAudit";
import { BUILTIN_BANKS, parseQuizDeck, QUIZ_LIMITS, QUIZ_MAX_ROUNDS, type QuizTopic } from "@/lib/quizDeck";
import { SONG_LIST, songOptions } from "./song3Seconds";
import { RIDDLES } from "./brainTeaser";
import { MYSTERY_CASES } from "./mysteryRoom";
import { DRAW_PROMPTS } from "./drawAndGuess";
import { WORD_PAIRS, pickWordPair } from "./whoIsUndercover";
import { QUIZ_QUESTIONS, quizPool } from "./partyQuizQuestions";

describe("content banks", () => {
  it("songs have unique ids, lyrics, and four distinct options", () => {
    assertUniqueIds(
      SONG_LIST.map((s) => s.id),
      "SONG_LIST",
    );
    expect(SONG_LIST.length).toBeGreaterThanOrEqual(50);
    for (const song of SONG_LIST) {
      assertNonEmptyString(song.title, song.id);
      assertNonEmptyString(song.artist, song.id);
      assertNonEmptyString(song.lyric, song.id);
      assertNonEmptyString(song.category, song.id);
      const opts = songOptions(song, () => 0.42);
      expect(opts).toHaveLength(4);
      expect(new Set(opts).size).toBe(4);
      expect(opts).toContain(song.title);
    }
  });

  it("riddles have unique ids and one correct answer not in wrongs", () => {
    assertUniqueIds(
      RIDDLES.map((r) => r.id),
      "RIDDLES",
    );
    expect(RIDDLES.length).toBeGreaterThanOrEqual(40);
    for (const r of RIDDLES) {
      assertNonEmptyString(r.question, r.id);
      assertNonEmptyString(r.answer, r.id);
      assertNonEmptyString(r.explain, r.id);
      expect(r.wrong).toHaveLength(3);
      expect(r.wrong).not.toContain(r.answer);
      expect(new Set(r.wrong).size).toBe(3);
    }
  });

  it("draw prompts are unique and non-empty", () => {
    assertUniqueIds(
      DRAW_PROMPTS.map((p) => p.id),
      "DRAW_PROMPTS",
    );
    expect(DRAW_PROMPTS.length).toBeGreaterThanOrEqual(30);
    for (const p of DRAW_PROMPTS) {
      assertNonEmptyString(p.word, p.id);
      assertNonEmptyString(p.category, p.id);
    }
  });

  it("undercover pairs are unique and difficulty-pickable", () => {
    const keys = WORD_PAIRS.map((p) => `${p.civilianWord}|${p.undercoverWord}`);
    assertUniqueIds(keys, "WORD_PAIRS");
    expect(WORD_PAIRS.length).toBeGreaterThanOrEqual(35);
    for (const d of ["easy", "medium", "hard"] as const) {
      const pair = pickWordPair(d, () => 0);
      expect(pair.civilianWord).not.toBe(pair.undercoverWord);
      if (pair.difficulty) expect(["easy", "medium", "hard"]).toContain(pair.difficulty);
    }
  });

  it("party quiz bank: 330 unique, playable questions across nine topics", () => {
    expect(QUIZ_QUESTIONS).toHaveLength(330);
    assertUniqueIds(
      QUIZ_QUESTIONS.map((q) => q.id),
      "QUIZ_QUESTIONS",
    );
    assertUniqueIds(
      QUIZ_QUESTIONS.map((q) => q.prompt.normalize("NFKC").toLowerCase().trim()),
      "QUIZ_QUESTIONS prompts",
    );

    const topics = new Map<QuizTopic, number>();
    for (const q of QUIZ_QUESTIONS) {
      topics.set(q.topic, (topics.get(q.topic) ?? 0) + 1);
      assertNonEmptyString(q.prompt, q.id);
      assertNonEmptyString(q.explain, q.id);
      expect(q.options.length, q.id).toBeGreaterThanOrEqual(2);
      expect(q.options.length, q.id).toBeLessThanOrEqual(4);
      expect(q.correctIndex, q.id).toBeGreaterThanOrEqual(0);
      expect(q.correctIndex, q.id).toBeLessThan(q.options.length);
      expect(new Set(q.options).size, `${q.id} options`).toBe(q.options.length);
      for (const option of q.options) {
        expect(option.length, `${q.id} option`).toBeLessThanOrEqual(QUIZ_LIMITS.option);
      }
      if (q.options.length === 2) expect(q.options, q.id).toEqual(["是", "否"]);
      expect(q.prompt.length, q.id).toBeLessThanOrEqual(QUIZ_LIMITS.prompt);
      expect(q.explain.length, q.id).toBeLessThanOrEqual(QUIZ_LIMITS.explain);
    }
    expect(Object.fromEntries(topics)).toEqual({
      taiwan: 50,
      food: 40,
      entertainment: 40,
      curious: 50,
      world: 40,
      internet: 30,
      general: 30,
      trick: 20,
      yearreview: 30,
    });

    // Every built-in question must survive the same strict validation a
    // user-authored deck goes through before a room can start. (Decks cap at
    // QUIZ_MAX_ROUNDS, so validate in full-size chunks; prompt uniqueness is
    // already asserted globally above.)
    const stripped = QUIZ_QUESTIONS.map(({ id: _id, topic: _topic, hard: _hard, ...question }) => question);
    for (let i = 0; i < stripped.length; i += QUIZ_MAX_ROUNDS) {
      const chunk = stripped.slice(i, i + QUIZ_MAX_ROUNDS);
      expect(() => parseQuizDeck({ title: `內建題庫 ${i}`, questions: chunk }, false), `chunk ${i}`).not.toThrow();
    }

    expect(quizPool("mix")).toHaveLength(330);
    expect(quizPool("hard")).toHaveLength(66);
    expect(quizPool("yearreview")).toHaveLength(30);
    expect(quizPool("yearreview").every((q) => q.topic === "yearreview")).toBe(true);
    for (const bank of BUILTIN_BANKS) expect(quizPool(bank).length, bank).toBeGreaterThan(0);
  });

  it("mystery cases use unique 4-digit codes and self-consistent clues", () => {
    assertUniqueIds(
      MYSTERY_CASES.map((c) => c.id),
      "MYSTERY_CASES",
    );
    for (const c of MYSTERY_CASES) {
      expect(isFourDigitCode(c.correctCode), c.id).toBe(true);
      assertNonEmptyString(c.title, c.id);
      assertNonEmptyString(c.background, c.id);
      expect(c.clues.length).toBeGreaterThanOrEqual(4);
      assertUniqueIds(
        c.clues.map((cl) => cl.id),
        `${c.id}.clues`,
      );
      for (const cl of c.clues) {
        assertNonEmptyString(cl.title, cl.id);
        assertNonEmptyString(cl.content, cl.id);
        // Clues must not paste the full code (forces collaboration).
        expect(cl.content.includes(c.correctCode), `${c.id}/${cl.id} leaks code`).toBe(false);
      }
    }
  });
});
