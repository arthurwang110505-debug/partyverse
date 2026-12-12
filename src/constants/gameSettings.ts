import { DEFAULT_ROOM_SETTINGS } from "./room";
import type { RoomSettings } from "@/types";
import { quizBank } from "@/lib/quizDeck";

export interface GameSettingsProfile {
  timerLabel: string;
  timerHint: string;
  timerMin: number;
  timerMax: number;
  defaultTimer: number;
  /** When present, the timer offers these exact choices instead of a slider. */
  timerChoices?: number[];
  roundsLabel: string;
  defaultRounds: number;
  maxRounds: number;
  /** When present, the round count offers these exact choices instead of 1…max. */
  roundChoices?: number[];
  hasDifficulty: boolean;
  /** Game-specific names for the three difficulty buttons (default 輕鬆／普通／挑戰). */
  difficultyLegend?: string;
  difficultyLabels?: [string, string, string];
  difficultyHint?: string;
  hasTimer: boolean;
}

const BASE: GameSettingsProfile = {
  timerLabel: "作答秒數",
  timerHint: "全員完成後會提早揭曉，不必等到時間結束。",
  timerMin: 8,
  timerMax: 60,
  defaultTimer: 15,
  roundsLabel: "回合數",
  defaultRounds: 3,
  maxRounds: 10,
  hasDifficulty: false,
  hasTimer: true,
};
const PROFILES: Record<string, Partial<GameSettingsProfile>> = {
  bombcountdown: {
    timerLabel: "炸彈引信秒數",
    timerHint: "答對傳給下一人，引信不重置；每人另有持有限時，不能拖到最後才丟。難度越高、淘汰越多人，引信越短。",
    timerMin: 8,
    defaultTimer: 20,
    maxRounds: 5,
    hasDifficulty: true,
  },
  drawandguess: {
    timerLabel: "每人作畫秒數",
    timerHint: "每人輪流作畫；全員猜中會提早揭曉。",
    timerMin: 30,
    timerMax: 120,
    defaultTimer: 60,
    roundsLabel: "每人作畫次數",
    defaultRounds: 1,
    maxRounds: 3,
    hasDifficulty: true,
  },
  aibullshit: {
    timerLabel: "編寫答案秒數",
    timerHint: "每人最多可寫 2 個假答案；全員按「完成」會提早進入投票。",
    timerMin: 45,
    timerMax: 120,
    defaultTimer: 60,
    maxRounds: 16,
  },
  werewolf: {
    timerLabel: "白天討論秒數",
    timerHint: "討論完進入 20 秒放逐投票；難度越高夜晚思考時間越短。",
    timerMin: 30,
    timerMax: 120,
    defaultTimer: 60,
    roundsLabel: "回合數",
    defaultRounds: 1,
    maxRounds: 1,
    hasDifficulty: true,
  },
  christmasgift: {
    timerLabel: "挑選禮盒秒數",
    timerHint: "全員選完禮盒會立刻進入拆禮揭曉。",
    timerMin: 8,
    timerMax: 30,
    defaultTimer: 12,
    roundsLabel: "拆禮回合數",
    defaultRounds: 4,
    maxRounds: 8,
  },
  whoisundercoveragent: {
    timerLabel: "討論秒數",
    timerHint: "討論後有 20 秒投票。難度會挑選更接近的詞對。",
    timerMin: 30,
    timerMax: 120,
    defaultTimer: 60,
    maxRounds: 1,
    defaultRounds: 1,
    hasDifficulty: true,
  },
  song3seconds: { timerMin: 6, defaultTimer: 10, defaultRounds: 10, maxRounds: 20 },
  kingtonight: { hasTimer: false, defaultRounds: 6, maxRounds: 20 },
  fireworkmaster: {
    timerLabel: "作畫秒數",
    timerHint: "每人在手機畫出自己的煙火，全員送出後一起施放，再投票。",
    timerMin: 30,
    timerMax: 120,
    defaultTimer: 60,
    maxRounds: 1,
    defaultRounds: 1,
  },
  realbattle: {
    timerLabel: "戰鬥秒數",
    timerHint: "倒數結束後，全員同時搶奪金幣。",
    timerMin: 20,
    timerMax: 180,
    defaultTimer: 45,
    maxRounds: 1,
    defaultRounds: 1,
  },
  mysteryroom: {
    timerLabel: "解謎秒數",
    timerHint: "分享各自的線索，在時間內一起解出密碼。",
    timerMin: 45,
    timerMax: 600,
    defaultTimer: 180,
    maxRounds: 1,
    defaultRounds: 1,
  },
  musicalchairs: { hasTimer: false, defaultRounds: 1, maxRounds: 1 },
  whackmoles: {
    hasTimer: false,
    roundsLabel: "回合數",
    defaultRounds: 3,
    maxRounds: 5,
  },
  simonsays: {
    hasTimer: false,
    roundsLabel: "回合數",
    defaultRounds: 3,
    maxRounds: 5,
  },
  wordchain: {
    timerLabel: "接龍秒數",
    timerHint: "每回合限時接龍；時間到換新詞，沒有答案也會進入下一回合。詞庫查不到的詞投票時，回合時間會暫停。",
    hasDifficulty: true,
    difficultyLegend: "接龍規則",
    difficultyLabels: ["同音可接", "同音同調", "必須同字"],
    difficultyHint: "同音可接：心→新、欣、信都算（不分聲調）；同音同調：心→新、欣；必須同字：心→心。",
    timerMin: 10,
    timerMax: 60,
    defaultTimer: 20,
    defaultRounds: 5,
    maxRounds: 10,
  },
  brainteaser: {
    timerLabel: "作答秒數",
    timerHint: "全員作答完會提早揭曉；越快答對分數越高。",
    timerMin: 10,
    timerMax: 40,
    defaultTimer: 20,
    roundsLabel: "題數",
    defaultRounds: 8,
    maxRounds: 20,
  },
  followme: {
    timerLabel: "每題反應秒數",
    timerHint: "每個指令做動作的時間，後面指令會自動越出越快（最少 3 秒）。",
    timerMin: 3,
    timerMax: 8,
    defaultTimer: 5,
    roundsLabel: "指令數",
    defaultRounds: 24,
    maxRounds: 40,
  },
  geoguessr: {
    timerLabel: "每題作答秒數",
    timerHint: "每個人在自己手機上逛街景，全員送出後會提早揭曉。想多走幾步就開長一點。",
    timerMin: 30,
    timerMax: 180,
    defaultTimer: 90,
    roundsLabel: "地點數",
    defaultRounds: 5,
    maxRounds: 10,
  },
  estimation: {
    timerLabel: "每題作答秒數",
    timerHint: "全員送出後會提早揭曉。題目數字很大，給大家一點時間想。",
    timerMin: 10,
    timerMax: 60,
    defaultTimer: 25,
    roundsLabel: "題數",
    defaultRounds: 8,
    maxRounds: 20,
    hasDifficulty: true,
    difficultyLegend: "計分標準",
    difficultyLabels: ["寬鬆", "普通", "嚴格"],
    difficultyHint:
      "差幾倍就 0 分：寬鬆差 10 倍、普通差 5 倍、嚴格差 3 倍；年份題依題目的誤差範圍調整。最接近的人每題另加 20 分。",
  },
  partyquiz: {
    timerLabel: "每題作答秒數",
    timerHint: "全員作答完會提早揭曉。答對基礎 500 分，再依實際點擊速度加 0–500；連對 3 題起另有連勝加分。",
    timerMin: 10,
    timerMax: 60,
    defaultTimer: 20,
    timerChoices: [10, 15, 20, 30, 60],
    roundsLabel: "題數",
    defaultRounds: 10,
    maxRounds: 30,
    roundChoices: [5, 10, 15, 20, 30],
  },
};
export function gameSettingsProfile(gameId: string): GameSettingsProfile {
  return { ...BASE, ...PROFILES[gameId] };
}
function integer(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, Math.round(value)))
    : fallback;
}
/** Snap to the nearest offered choice when a profile lists exact values. */
function snap(value: number, choices: number[] | undefined): number {
  if (!choices?.length) return value;
  return choices.reduce((best, choice) => (Math.abs(choice - value) < Math.abs(best - value) ? choice : best), choices[0]);
}

export function normalizeSettings(gameId: string, input: Partial<RoomSettings> = {}): RoomSettings {
  const profile = gameSettingsProfile(gameId);
  const timer = snap(integer(input.timer, profile.defaultTimer, profile.timerMin, profile.timerMax), profile.timerChoices);
  const rounds = snap(integer(input.rounds, profile.defaultRounds, 1, profile.maxRounds), profile.roundChoices);
  return {
    ...DEFAULT_ROOM_SETTINGS,
    timer,
    rounds,
    difficulty: ["easy", "medium", "hard"].includes(input.difficulty ?? "") ? input.difficulty! : "easy",
    soundEnabled: input.soundEnabled !== false,
    ageMode: input.ageMode === "adults" ? "adults" : "family",
    // Only 派對搶答王 carries a bank choice; other games drop the field entirely.
    ...(gameId === "partyquiz" ? { quizBank: quizBank(input.quizBank) } : {}),
  };
}
