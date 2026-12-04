import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  WordChainEngine as engine,
  isValidLink,
  requiredLinkChar,
  LINK_POINTS,
  REJECT_PENALTY,
  VOTING_SECONDS,
  type ChainGameState,
} from "./wordChain";
import {
  charsLink,
  clearWordDictionary,
  homophoneExamples,
  linkModeFor,
  lookupWord,
  setWordDictionary,
} from "./wordDictionary";
import { engineRoom } from "./participants";
import { databaseRoundTrip, startPlayingRoom, testRoom } from "@/test/fixtures";
import { advanceRoomGame, applyRoomAction } from "@/lib/gameSession";
import type { Room, RoomSettings } from "@/types";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// A tiny stand-in for public/wordchain/*.txt.
const WORDS = ["開心", "心情", "情況", "新聞", "信心", "欣賞", "心中", "新年", "新手"].join("\n");
const PINYIN = [
  "開 kai1",
  "心 xin1",
  "情 qing2",
  "況 kuang4",
  "新 xin1",
  "聞 wen2",
  "信 xin4",
  "欣 xin1",
  "賞 shang3",
  "中 zhong1 zhong4",
  "年 nian2",
  "手 shou3",
  "鋅 xin1",
].join("\n");

function roomWith(difficulty: RoomSettings["difficulty"] = "hard"): Room<ChainGameState> {
  const room = engineRoom(testRoom("wordchain")) as unknown as Room<ChainGameState>;
  room.settings.difficulty = difficulty;
  room.gameState = { ...engine.createGame(room), headWord: "開心", requiredChar: "心", chain: ["開心"] };
  return room;
}
function act(room: Room<ChainGameState>, id: string, value: unknown) {
  room.gameState = engine.handlePlayerAction(room, id, value);
  return room.gameState;
}
function tick(room: Room<ChainGameState>) {
  room.gameState = engine.updateGameState(room);
  return room.gameState;
}

beforeEach(() => setWordDictionary(WORDS, PINYIN));
afterEach(() => clearWordDictionary());

describe("word chain machine judging", () => {
  it("accepts a dictionary word instantly: points, new head, no vote", () => {
    const room = roomWith();
    act(room, "p1", { type: "submitWord", word: "心情" });
    expect(room.gameState.phase).toBe("chaining");
    expect(room.gameState.pending).toBeNull();
    expect(room.gameState.headWord).toBe("心情");
    expect(room.gameState.requiredChar).toBe("情");
    expect(room.gameState.chain).toEqual(["開心", "心情"]);
    expect(room.gameState.currentScores.p1).toBe(LINK_POINTS);
    expect(room.gameState.feedback).toContain("詞庫");
    // The very next player links to the new head right away.
    act(room, "p2", { type: "submitWord", word: "情況" });
    expect(room.gameState.headWord).toBe("情況");
    expect(room.gameState.currentScores.p2).toBe(LINK_POINTS);
  });

  it("always blocks bad links, wrong lengths and repeats, whatever the dictionary says", () => {
    const room = roomWith();
    const original = room.gameState;
    for (const word of ["情況", "心", "心情心情心", "hello", "開心"]) {
      expect(act(room, "p1", { type: "submitWord", word })).toBe(original);
    }
    act(room, "p1", { type: "submitWord", word: "心情" });
    act(room, "p2", { type: "submitWord", word: "情況" });
    const before = room.gameState;
    room.gameState = { ...before, requiredChar: "心" };
    expect(act(room, "p3", { type: "submitWord", word: "心情" }).headWord).toBe("情況"); // already used
  });

  it("sends an unknown word to a vote, parks the round clock, and the author cannot vote", () => {
    const room = roomWith();
    room.gameState.timeLeft = 12;
    act(room, "p1", { type: "submitWord", word: "心累" });
    expect(room.gameState.phase).toBe("voting");
    expect(room.gameState.timeLeft).toBe(VOTING_SECONDS);
    expect(room.gameState.roundTimeLeft).toBe(12);
    expect(room.gameState.currentScores.p1).toBe(0);
    // A word under vote does not move the link.
    expect(requiredLinkChar(room.gameState)).toBe("心");
    act(room, "p1", { type: "voteWord", valid: true });
    expect(room.gameState.votes).toEqual({});
    // Nobody can chain while the table votes.
    const voting = room.gameState;
    expect(act(room, "p2", { type: "submitWord", word: "心情" })).toBe(voting);
  });

  it("passes with at least one 有效 and no more 無效 than 有效; resumes the saved clock", () => {
    const room = roomWith();
    room.gameState.timeLeft = 9;
    act(room, "p1", { type: "submitWord", word: "心累" });
    act(room, "p2", { type: "voteWord", valid: "yes" }); // malformed
    expect(room.gameState.votes).toEqual({});
    act(room, "p2", { type: "voteWord", valid: true });
    act(room, "p2", { type: "voteWord", valid: false }); // no changing your vote
    expect(room.gameState.votes).toEqual({ p2: true });
    act(room, "p3", { type: "voteWord", valid: false });
    act(room, "p4", { type: "voteWord", valid: true });
    expect(room.gameState.phase).toBe("chaining");
    expect(room.gameState.timeLeft).toBe(9);
    expect(room.gameState.headWord).toBe("心累");
    expect(room.gameState.chain).toContain("心累");
    expect(room.gameState.currentScores.p1).toBe(LINK_POINTS);
  });

  it("a 1–1 tie passes, but silence or a 無效 majority rejects with a floored penalty", () => {
    const tie = roomWith();
    act(tie, "p1", { type: "submitWord", word: "心累" });
    act(tie, "p2", { type: "voteWord", valid: true });
    act(tie, "p3", { type: "voteWord", valid: false });
    tie.players.p4.isConnected = false; // not waited for
    tick(tie);
    expect(tie.gameState.phase).toBe("chaining");
    expect(tie.gameState.headWord).toBe("心累");

    const silent = roomWith();
    act(silent, "p1", { type: "submitWord", word: "心累" });
    for (let i = 0; i < VOTING_SECONDS; i++) tick(silent);
    expect(silent.gameState.phase).toBe("chaining");
    expect(silent.gameState.headWord).toBe("開心");
    expect(silent.gameState.chain).toEqual(["開心"]);
    expect(silent.gameState.currentScores.p1).toBe(0); // floored at 0
    expect(silent.gameState.pending).toBeNull();

    const rejected = roomWith();
    rejected.gameState.currentScores.p1 = 20;
    act(rejected, "p1", { type: "submitWord", word: "心累" });
    for (const id of ["p2", "p3"]) act(rejected, id, { type: "voteWord", valid: false });
    act(rejected, "p4", { type: "voteWord", valid: true });
    expect(rejected.gameState.phase).toBe("chaining");
    expect(rejected.gameState.currentScores.p1).toBe(20 - REJECT_PENALTY);
    expect(rejected.gameState.feedback).toContain("沒通過");
    // A rejected word can be tried again later; it never entered the chain.
    expect(rejected.gameState.chain).toEqual(["開心"]);
  });

  it("does not wait for disconnected voters and accepts a word nobody can vote on", () => {
    const room = roomWith();
    for (const id of ["p3", "p4"]) room.players[id].isConnected = false;
    act(room, "p1", { type: "submitWord", word: "心累" });
    act(room, "p2", { type: "voteWord", valid: true });
    expect(room.gameState.phase).toBe("chaining");
    expect(room.gameState.headWord).toBe("心累");

    const solo = roomWith();
    for (const id of ["p2", "p3", "p4"]) solo.players[id].isConnected = false;
    act(solo, "p1", { type: "submitWord", word: "心累" });
    expect(solo.gameState.phase).toBe("chaining");
    expect(solo.gameState.currentScores.p1).toBe(LINK_POINTS);
  });

  it("sends every word to the vote when this device has no dictionary", () => {
    clearWordDictionary();
    expect(lookupWord("心情")).toBe("unavailable");
    const room = roomWith();
    act(room, "p1", { type: "submitWord", word: "心情" });
    expect(room.gameState.phase).toBe("voting");
  });

  it("banks a legacy pending word left by an older client", () => {
    const room = roomWith();
    room.gameState = { ...room.gameState, pending: { word: "心情", playerId: "p2", id: 1 }, objectionWindow: 3 };
    expect(requiredLinkChar(room.gameState)).toBe("情");
    act(room, "p1", { type: "submitWord", word: "情況" });
    expect(room.gameState.currentScores).toMatchObject({ p1: LINK_POINTS, p2: LINK_POINTS });
    expect(room.gameState.headWord).toBe("情況");

    const ticked = roomWith();
    ticked.gameState = { ...ticked.gameState, pending: { word: "心情", playerId: "p2", id: 1 }, objectionWindow: 3 };
    tick(ticked);
    expect(ticked.gameState.pending).toBeNull();
    expect(ticked.gameState.headWord).toBe("心情");
    expect(ticked.gameState.currentScores.p2).toBe(LINK_POINTS);
  });
});

describe("homophone linking", () => {
  it("maps difficulty to the link rule", () => {
    expect(linkModeFor("easy")).toBe("homophone");
    expect(linkModeFor(undefined)).toBe("homophone");
    expect(linkModeFor("medium")).toBe("homophoneTone");
    expect(linkModeFor("hard")).toBe("same");
  });

  it("同音可接 ignores tone, 同音同調 needs the tone, 同字 needs the character", () => {
    expect(charsLink("新", "心", "homophone")).toBe(true);
    expect(charsLink("信", "心", "homophone")).toBe(true);
    expect(charsLink("信", "心", "homophoneTone")).toBe(false);
    expect(charsLink("新", "心", "homophoneTone")).toBe(true);
    expect(charsLink("新", "心", "same")).toBe(false);
    expect(charsLink("心", "心", "same")).toBe(true);
    expect(charsLink("情", "心", "homophone")).toBe(false);
    // Any reading of a multi-reading character counts.
    expect(charsLink("中", "眾", "homophoneTone")).toBe(false); // 眾 has no reading in the fixture
    expect(isValidLink("新聞", "心", [], "homophone")).toBe(true);
    expect(isValidLink("新聞", "心", [], "same")).toBe(false);
  });

  it("plays a homophone link end to end under the default 輕鬆 setting", () => {
    const room = roomWith("easy");
    act(room, "p1", { type: "submitWord", word: "信心" });
    expect(room.gameState.headWord).toBe("信心");
    act(room, "p2", { type: "submitWord", word: "新年" });
    expect(room.gameState.headWord).toBe("新年");
    expect(room.gameState.currentScores).toMatchObject({ p1: LINK_POINTS, p2: LINK_POINTS });

    const hard = roomWith("hard");
    const before = hard.gameState;
    expect(act(hard, "p1", { type: "submitWord", word: "新年" })).toBe(before);
  });

  it("suggests real homophones, most common first, never the character itself", () => {
    const examples = homophoneExamples("心", "homophone");
    expect(examples).not.toContain("心");
    expect(examples[0]).toBe("新"); // starts the most fixture words
    expect(examples).toContain("信");
    expect(homophoneExamples("心", "homophoneTone")).not.toContain("信");
    expect(homophoneExamples("心", "same")).toEqual([]);
  });
});

describe("word chain pacing", () => {
  it("ends empty and accepted rounds at their deadline", () => {
    for (const withWord of [false, true]) {
      const room = roomWith();
      if (withWord) act(room, "p1", { type: "submitWord", word: "心情" });
      room.gameState.timeLeft = 1;
      tick(room);
      expect(room.gameState.phase).toBe("round_reveal");
      expect(room.gameState.currentScores.p1).toBe(withWord ? LINK_POINTS : 0);
    }
  });

  it("finishes an entirely idle match through real deadline advancement", () => {
    const base = testRoom("wordchain");
    base.settings.rounds = 2;
    let room = startPlayingRoom(base, 100000);
    for (let now = 101000; now <= 150000 && room.status !== "RESULTS"; now += 1000) {
      room = advanceRoomGame(databaseRoundTrip(room), now);
    }
    expect(room.status).toBe("RESULTS");
    expect(room.gameState.winnerIds).toEqual([]);
  });

  it("a vote survives the database round trip and duplicate host ticks do not eat vote time", () => {
    let room = startPlayingRoom(testRoom("wordchain"), 100000);
    room.gameState.headWord = "開心";
    room.gameState.requiredChar = "心";
    room.gameState.chain = ["開心"];
    const expected = () => ({
      gameId: room.gameId,
      phase: room.gameState.phase,
      round: room.gameState.currentRound,
      startedAt: room.startedAt,
    });
    room = applyRoomAction(room, "p1", { type: "submitWord", word: "心累" }, expected(), 100000);
    expect(room.gameState.phase).toBe("voting");
    for (let i = 0; i < 20; i++) room = advanceRoomGame(databaseRoundTrip(room), 100000);
    expect(room.gameState.phase).toBe("voting");
    expect(room.gameState.timeLeft).toBe(VOTING_SECONDS);
    room = applyRoomAction(databaseRoundTrip(room), "p2", { type: "voteWord", valid: true }, expected(), 101000);
    room = advanceRoomGame(databaseRoundTrip(room), 100000 + VOTING_SECONDS * 1000);
    expect(room.gameState.phase).toBe("chaining");
    expect(room.gameState.headWord).toBe("心累");
    expect(room.gameState.currentScores).toMatchObject({ p1: LINK_POINTS });
  });
});

describe("shipped dictionary files", () => {
  it("know everyday and Taiwanese words, reject junk, and give 心 its homophones", () => {
    const dir = join(process.cwd(), "public", "wordchain");
    setWordDictionary(readFileSync(join(dir, "words.txt"), "utf8"), readFileSync(join(dir, "pinyin.txt"), "utf8"));
    for (const word of ["開心", "心情", "電腦", "珍珠奶茶", "台積電", "滷肉飯", "悠遊卡"]) {
      expect(lookupWord(word), word).toBe("known");
    }
    for (const word of ["心亂七八", "好好好", "心情心"]) expect(lookupWord(word), word).toBe("unknown");
    expect(charsLink("新", "心", "homophoneTone")).toBe(true);
    expect(charsLink("信", "心", "homophone")).toBe(true);
    expect(homophoneExamples("心", "homophone").length).toBeGreaterThan(2);
  });
});
