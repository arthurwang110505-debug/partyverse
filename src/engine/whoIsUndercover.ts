import type { Achievement, GameEngine, GameSummary, Room } from "@/types";

export const UNDERCOVER_GAME_ID = "whoisundercoveragent";

export interface WordPair {
  civilianWord: string;
  undercoverWord: string;
  /** easy = obvious cousins; hard = near-synonyms that need careful talk. */
  difficulty?: "easy" | "medium" | "hard";
}

export const WORD_PAIRS: WordPair[] = [
  { civilianWord: "珍珠奶茶", undercoverWord: "水果茶", difficulty: "easy" },
  { civilianWord: "牛肉麵", undercoverWord: "羊肉爐", difficulty: "easy" },
  { civilianWord: "捷運", undercoverWord: "高鐵", difficulty: "easy" },
  { civilianWord: "企鵝", undercoverWord: "北極熊", difficulty: "easy" },
  { civilianWord: "鹽酥雞", undercoverWord: "炸雞排", difficulty: "easy" },
  { civilianWord: "麥當勞", undercoverWord: "肯德基", difficulty: "easy" },
  { civilianWord: "自行車", undercoverWord: "滑板車" },
  { civilianWord: "太陽眼鏡", undercoverWord: "護目鏡", difficulty: "medium" },
  { civilianWord: "吉他", undercoverWord: "烏克麗麗" },
  { civilianWord: "雨傘", undercoverWord: "雨衣" },
  { civilianWord: "小籠包", undercoverWord: "水煎包", difficulty: "medium" },
  { civilianWord: "麻辣鍋", undercoverWord: "壽喜燒", difficulty: "medium" },
  { civilianWord: "西瓜", undercoverWord: "哈密瓜" },
  { civilianWord: "貓咪", undercoverWord: "狐狸" },
  { civilianWord: "咖啡", undercoverWord: "奶茶" },
  { civilianWord: "電影院", undercoverWord: "歌劇院", difficulty: "hard" },
  { civilianWord: "跑步機", undercoverWord: "腳踏車" },
  { civilianWord: "手機", undercoverWord: "平板電腦" },
  { civilianWord: "泡麵", undercoverWord: "乾拌麵", difficulty: "hard" },
  { civilianWord: "拖鞋", undercoverWord: "涼鞋" },
  { civilianWord: "口紅", undercoverWord: "護唇膏" },
  { civilianWord: "圍巾", undercoverWord: "毛毯" },
  { civilianWord: "羽球", undercoverWord: "網球" },
  { civilianWord: "可樂", undercoverWord: "雪碧" },
  { civilianWord: "護照", undercoverWord: "身分證", difficulty: "medium" },
  { civilianWord: "夜市", undercoverWord: "市集", difficulty: "easy" },
  { civilianWord: "捷運卡", undercoverWord: "悠遊卡", difficulty: "easy" },
  { civilianWord: "鳳梨酥", undercoverWord: "太陽餅", difficulty: "easy" },
  { civilianWord: "芒果冰", undercoverWord: "草莓冰", difficulty: "easy" },
  { civilianWord: "海灘", undercoverWord: "游泳池", difficulty: "easy" },
  { civilianWord: "便利商店", undercoverWord: "超市", difficulty: "medium" },
  { civilianWord: "滷肉飯", undercoverWord: "雞肉飯", difficulty: "medium" },
  { civilianWord: "台北101", undercoverWord: "東京晴空塔", difficulty: "medium" },
  { civilianWord: "撲克牌", undercoverWord: "UNO", difficulty: "medium" },
  { civilianWord: "藍牙耳機", undercoverWord: "有線耳機", difficulty: "medium" },
  { civilianWord: "期末考", undercoverWord: "期中考", difficulty: "hard" },
  { civilianWord: "社群軟體", undercoverWord: "通訊軟體", difficulty: "hard" },
  { civilianWord: "空氣清淨機", undercoverWord: "除濕機", difficulty: "hard" },
  { civilianWord: "行動電源", undercoverWord: "充電器", difficulty: "hard" },
  { civilianWord: "共享單車", undercoverWord: "共享機車", difficulty: "hard" },
];


/** Prefer pairs matching the room difficulty; fall back to the full bank. */
export function pickWordPair(difficulty: string = "easy", rand: () => number = Math.random): WordPair {
  const want = difficulty === "hard" ? "hard" : difficulty === "medium" ? "medium" : "easy";
  const tiered = WORD_PAIRS.filter((p) => (p.difficulty ?? "easy") === want);
  const pool = tiered.length >= 3 ? tiered : WORD_PAIRS;
  return pool[Math.floor(rand() * pool.length)] ?? WORD_PAIRS[0];
}

export type UndercoverPhase = "viewing_words" | "discussion" | "voting" | "eliminated" | "result";

export const VOTE_SECONDS = 20;
/** A tied vote is re-run once between the tied players only. */
export const RUNOFF_SECONDS = 15;

export interface UndercoverGameState {
  phase: UndercoverPhase;
  currentRound: number;
  timeLeft: number;
  civilianWord: string;
  undercoverWord: string;
  undercoverPlayerId: string;
  /** playerId -> assigned secret word */
  playerWords: Record<string, string>;
  eliminatedPlayerIds: string[];
  votes: Record<string, string>;
  /** Non-empty while a tie is being re-voted: only these players can be accused. */
  runoffIds: string[];
  /** How the last player went out: the table's vote, or a draw after a tied runoff. */
  lastOutBy: "vote" | "draw" | null;
  lastVotedOutId: string | null;
  winnerTeam: "civilians" | "undercover" | null;
  currentScores: Record<string, number>;
  winnerId: string | null;
}

export interface UndercoverVoteAction {
  type: "vote";
  targetPlayerId: string;
}

export interface ReadyAction {
  type: "ready";
}

export type UndercoverAction = UndercoverVoteAction | ReadyAction;

function initialScores(players: Room["players"]): Record<string, number> {
  const scores: Record<string, number> = {};
  for (const id of Object.keys(players)) {
    scores[id] = 0;
  }
  return scores;
}

function assignWords(
  players: Room["players"],
  pair: WordPair,
): { words: Record<string, string>; undercoverId: string } {
  const playerIds = Object.keys(players).sort();
  const undercoverIndex = Math.floor(Math.random() * playerIds.length);
  const undercoverId = playerIds[undercoverIndex] ?? playerIds[0];

  const words: Record<string, string> = {};
  for (const id of playerIds) {
    words[id] = id === undercoverId ? pair.undercoverWord : pair.civilianWord;
  }

  return { words, undercoverId };
}

export const WhoIsUndercoverEngine: GameEngine<UndercoverGameState> = {
  createGame(room) {
    const pair = pickWordPair(room.settings?.difficulty ?? "easy");
    const { words, undercoverId } = assignWords(room.players, pair);

    return {
      phase: "viewing_words",
      currentRound: 1,
      timeLeft: 10, // 10s to read personal word quietly
      civilianWord: pair.civilianWord,
      undercoverWord: pair.undercoverWord,
      undercoverPlayerId: undercoverId,
      playerWords: words,
      eliminatedPlayerIds: [],
      votes: {},
      runoffIds: [],
      lastOutBy: null,
      lastVotedOutId: null,
      winnerTeam: null,
      currentScores: initialScores(room.players),
      winnerId: null,
    };
  },

  startGame(room) {
    return this.createGame(room);
  },

  handlePlayerAction(room, playerId, action) {
    const state = room.gameState;
    if (!state) return state;

    if (state.phase === "voting") {
      const act = action as UndercoverVoteAction;
      if (act?.type !== "vote" || typeof act.targetPlayerId !== "string") return state;

      if (!canAccuse(state, room, playerId, act.targetPlayerId)) return state;

      const votes = { ...state.votes, [playerId]: act.targetPlayerId };
      const allVoted = onlineLiving(state, room).every((id) => Boolean(votes[id]));

      if (allVoted) {
        return tallyVotesAndResolve(state, votes, room);
      }

      return { ...state, votes };
    }

    return state;
  },

  updateGameState(room) {
    const state = room.gameState;
    if (!state) return state;

    if (state.phase === "viewing_words") {
      const nextTime = state.timeLeft - 1;
      if (nextTime <= 0) {
        return {
          ...state,
          phase: "discussion",
          timeLeft: Math.max(30, room.settings?.timer ?? 45), // 45s discussion
        };
      }
      return { ...state, timeLeft: nextTime };
    }

    if (state.phase === "discussion") {
      const nextTime = state.timeLeft - 1;
      if (nextTime <= 0) {
        return {
          ...state,
          phase: "voting",
          timeLeft: VOTE_SECONDS,
          votes: {},
          runoffIds: [],
        };
      }
      return { ...state, timeLeft: nextTime };
    }

    if (state.phase === "voting") {
      // Someone dropped out mid-vote and everyone still online has voted.
      if (onlineLiving(state, room).length > 0 && onlineLiving(state, room).every((id) => Boolean(state.votes[id]))) {
        return tallyVotesAndResolve(state, state.votes, room);
      }
      const nextTime = state.timeLeft - 1;
      if (nextTime <= 0) {
        return tallyVotesAndResolve(state, state.votes, room);
      }
      return { ...state, timeLeft: nextTime };
    }

    if (state.phase === "eliminated") {
      const nextTime = state.timeLeft - 1;
      if (nextTime <= 0) {
        // Next round discussion or continue
        return {
          ...state,
          phase: "discussion",
          currentRound: state.currentRound + 1,
          timeLeft: Math.max(25, room.settings?.timer ?? 40),
          votes: {},
          runoffIds: [],
          lastVotedOutId: null,
        };
      }
      return { ...state, timeLeft: nextTime };
    }

    return state;
  },

  endRound(room) {
    return this.createGame(room);
  },

  endGame(room): GameSummary {
    const state = room.gameState;
    const scores = state?.currentScores ?? {};
    const entries = Object.entries(scores).sort((a, b) => b[1] - a[1]);
    const winnerId = state?.winnerId ?? entries[0]?.[0] ?? "";

    const achievements: Achievement[] = [];
    if (state?.winnerTeam === "undercover" && state.undercoverPlayerId) {
      achievements.push({
        id: "master_spy",
        name: "影帝臥底",
        icon: "🕵️",
        description: "隱藏身分成功存活到底",
        playerId: state.undercoverPlayerId,
      });
    } else if (state?.winnerTeam === "civilians") {
      achievements.push({
        id: "detective",
        name: "神探破案",
        icon: "🔍",
        description: "平民陣營合力揪出臥底",
        playerId: winnerId,
      });
    }

    return { scores, achievements, winnerId };
  },

  calculateScores(room) {
    return room.gameState?.currentScores ?? {};
  },
};

function isLiving(state: UndercoverGameState, room: Room<UndercoverGameState>, id: string): boolean {
  return Boolean(room.players[id]) && !state.eliminatedPlayerIds.includes(id);
}

/** Living players who are online: the only ones a vote waits for or counts. */
function onlineLiving(state: UndercoverGameState, room: Room<UndercoverGameState>): string[] {
  return Object.keys(room.players).filter((id) => isLiving(state, room, id) && room.players[id]?.isConnected !== false);
}

/** A living voter may accuse another living player (only the tied ones during a runoff). */
export function canAccuse(
  state: UndercoverGameState,
  room: Room<UndercoverGameState>,
  voterId: string,
  targetId: string,
): boolean {
  if (voterId === targetId || !isLiving(state, room, voterId) || !isLiving(state, room, targetId)) return false;
  const runoff = state.runoffIds ?? [];
  return runoff.length === 0 || runoff.includes(targetId);
}

function tallyVotesAndResolve(
  state: UndercoverGameState,
  votes: Record<string, string>,
  room: Room<UndercoverGameState>,
): UndercoverGameState {
  // Only ballots from online living voters for valid targets count.
  const counts: Record<string, number> = {};
  const online = onlineLiving(state, room);
  for (const [voter, target] of Object.entries(votes)) {
    if (!online.includes(voter) || !canAccuse(state, room, voter, target)) continue;
    counts[target] = (counts[target] ?? 0) + 1;
  }
  const runoff = (state.runoffIds ?? []).filter((id) => isLiving(state, room, id));
  const maxCount = Math.max(0, ...Object.values(counts));
  // Nobody voting is a tie between everyone who could have been accused.
  let leaders =
    maxCount > 0
      ? Object.keys(counts).filter((id) => counts[id] === maxCount)
      : runoff.length
        ? runoff
        : Object.keys(room.players).filter((id) => isLiving(state, room, id));

  let targetOut: string | null = null;
  let outBy: "vote" | "draw" = "vote";
  if (leaders.length === 1) {
    targetOut = leaders[0];
  } else if (runoff.length === 0 && leaders.length > 1) {
    // First tie: re-vote between the tied players only.
    return {
      ...state,
      phase: "voting",
      timeLeft: RUNOFF_SECONDS,
      votes: {},
      runoffIds: leaders,
      lastVotedOutId: null,
    };
  } else {
    // The runoff tied again (or nobody voted): draw one of the tied players so
    // the game always moves on instead of looping forever.
    if (!leaders.length) leaders = runoff;
    targetOut = leaders[Math.floor(Math.random() * leaders.length)] ?? null;
    outBy = "draw";
  }
  state = { ...state, runoffIds: [], lastOutBy: targetOut ? outBy : null };

  const eliminated = targetOut ? [...state.eliminatedPlayerIds, targetOut] : state.eliminatedPlayerIds;
  const livingPlayers = Object.keys(room.players).filter((id) => !eliminated.includes(id));
  const connectedLiving = livingPlayers.filter((id) => room.players[id]?.isConnected !== false);
  const undercoverCaught = targetOut === state.undercoverPlayerId;
  // Count only players still at the table: an offline seat cannot out-vote the spy.
  const undercoverSurvives = connectedLiving.length <= 2 && connectedLiving.includes(state.undercoverPlayerId);

  const scores = { ...state.currentScores };

  // Once at most one connected seat survives the rounds can no longer decide
  // anything: the spy wins if they hold it, otherwise the table does.
  const forcedEnd = !undercoverCaught && !undercoverSurvives && connectedLiving.length <= 1;
  if (forcedEnd) {
    if (connectedLiving.includes(state.undercoverPlayerId)) {
      scores[state.undercoverPlayerId] = (scores[state.undercoverPlayerId] ?? 0) + 50;
      return {
        ...state,
        votes,
        eliminatedPlayerIds: eliminated,
        lastVotedOutId: targetOut,
        phase: "result",
        winnerTeam: "undercover",
        winnerId: state.undercoverPlayerId,
        currentScores: scores,
        timeLeft: 0,
      };
    }
    for (const id of Object.keys(room.players)) {
      if (id !== state.undercoverPlayerId) {
        scores[id] = (scores[id] ?? 0) + 20;
      }
    }
    const entries = Object.entries(scores).sort((a, b) => b[1] - a[1]);
    return {
      ...state,
      votes,
      eliminatedPlayerIds: eliminated,
      lastVotedOutId: targetOut,
      phase: "result",
      winnerTeam: "civilians",
      winnerId: entries[0]?.[0] ?? null,
      currentScores: scores,
      timeLeft: 0,
    };
  }

  if (undercoverCaught) {
    // Civilians win!
    for (const id of Object.keys(room.players)) {
      if (id !== state.undercoverPlayerId) {
        scores[id] = (scores[id] ?? 0) + 20;
      }
    }
    const entries = Object.entries(scores).sort((a, b) => b[1] - a[1]);
    return {
      ...state,
      votes,
      eliminatedPlayerIds: eliminated,
      lastVotedOutId: targetOut,
      phase: "result",
      winnerTeam: "civilians",
      winnerId: entries[0]?.[0] ?? null,
      currentScores: scores,
      timeLeft: 0,
    };
  } else if (undercoverSurvives) {
    // Undercover wins!
    scores[state.undercoverPlayerId] = (scores[state.undercoverPlayerId] ?? 0) + 50;
    return {
      ...state,
      votes,
      eliminatedPlayerIds: eliminated,
      lastVotedOutId: targetOut,
      phase: "result",
      winnerTeam: "undercover",
      winnerId: state.undercoverPlayerId,
      currentScores: scores,
      timeLeft: 0,
    };
  }

  // Round continues
  return {
    ...state,
    votes,
    eliminatedPlayerIds: eliminated,
    lastVotedOutId: targetOut,
    phase: "eliminated",
    timeLeft: 6,
  };
}
