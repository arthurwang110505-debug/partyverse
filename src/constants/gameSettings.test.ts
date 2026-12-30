import { describe, expect, it } from "vitest";
import { gameSettingsProfile, normalizeSettings } from "./gameSettings";
import { detectPace, settingsForPace } from "./pacePresets";

describe("partyquiz settings", () => {
  it("keeps the question bank on 派對搶答王 and drops it elsewhere", () => {
    const quiz = normalizeSettings("partyquiz", { quizBank: "hard" });
    expect(quiz.quizBank).toBe("hard");
    expect(normalizeSettings("partyquiz", { quizBank: "yearreview" }).quizBank).toBe("yearreview");

    // Unknown / missing values fall back to the default mixed bank.
    expect(normalizeSettings("partyquiz").quizBank).toBe("mix");
    expect(normalizeSettings("partyquiz", { quizBank: "nonsense" as never }).quizBank).toBe("mix");

    // Other games never carry the field around.
    expect("quizBank" in normalizeSettings("brainteaser", { quizBank: "hard" })).toBe(false);
    expect(normalizeSettings("brainteaser", { quizBank: "hard" }).quizBank).toBeUndefined();
  });

  it("offers the planned 5/10/15/20/30 questions and 10–60 second choices", () => {
    const profile = gameSettingsProfile("partyquiz");
    expect(profile.defaultRounds).toBe(10);
    expect(profile.defaultTimer).toBe(20);
    expect(profile.roundChoices).toEqual([5, 10, 15, 20, 30]);
    expect(profile.timerChoices).toEqual([10, 15, 20, 30, 60]);

    // Values snap onto the offered choices rather than passing through.
    expect(normalizeSettings("partyquiz", { rounds: 12 }).rounds).toBe(10);
    expect(normalizeSettings("partyquiz", { timer: 47 }).timer).toBe(60);
    expect(normalizeSettings("partyquiz", { rounds: 5, timer: 10 })).toEqual(
      expect.objectContaining({ rounds: 5, timer: 10 }),
    );
  });

  it("maps every pace preset onto legal choices", () => {
    for (const pace of ["quick", "standard", "relaxed"] as const) {
      const target = settingsForPace("partyquiz", pace);
      expect([5, 10, 15, 20, 30]).toContain(target.rounds);
      expect([10, 15, 20, 30, 60]).toContain(target.timer);
    }
    // The UI can still recognise the presets after snapping.
    expect(detectPace("partyquiz", normalizeSettings("partyquiz", settingsForPace("partyquiz", "quick")))).toBe(
      "quick",
    );
  });
});
