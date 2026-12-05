import type { Achievement, GameEngine, GameSummary, Room } from "@/types";
import { connectedParticipantIds } from "./participants";
import { topScorers } from "./scoring";
import { charsLink, linkModeFor, lookupWord, type LinkMode } from "./wordDictionary";

export const CHAIN_GAME_ID = "wordchain";

export type ChainPhase = "chaining" | "voting" | "round_reveal" | "result";

export interface PendingWord {
  word: string;
  playerId: string;
  id: number;
}

export interface ChainGameState {
  phase: ChainPhase;
  timeLeft: number;
  /** The round clock parked while the table votes on a word the dictionary does not know. */
  roundTimeLeft?: number;
  currentRound: number;
  totalRounds: number;
  /** The confirmed chain head everyone must link from. */
  headWord: string;
  /** Last character of `headWord` — the required first character (or a homophone of it). */
  requiredChar: string;
  /** Every accepted (and seeded) word this round; duplicates are illegal. */
  chain: string[];
  /** A word the dictionary does not know, waiting for the table vote. */
  pending: PendingWord | null;
  /** Legacy objection window (rooms started before machine judging). Always 0 now. */
  objectionWindow: number;
  objectionClosesAt?: number;
  feedback?: string;
  /** Legacy: objectors no longer exist. */
  objectors: string[];
  /** playerId -> true (valid) / false (invalid) while voting. */
  votes: Record<string, boolean>;
  wordSeq: number;
  starterIndex: number;
  currentScores: Record<string, number>;
  winnerId: string | null;
  winnerIds: string[];
}

export interface SubmitWordAction {
  type: "submitWord";
  word: string;
}
export interface VoteWordAction {
  type: "voteWord";
  valid: boolean;
}

export type ChainAction = SubmitWordAction | VoteWordAction;

export const VOTING_SECONDS = 5;
const REVEAL_SECONDS = 3;
export const LINK_POINTS = 10;
/** A word the table rejects costs its author this much (never below 0). */
export const REJECT_PENALTY = 3;

/**
 * Seed words used to open each round.
 * They only ever start chains — play itself is open-ended.
 */
export const STARTER_WORDS: string[] = [
  "開心",
  "心中",
  "中心",
  "心情",
  "情形",
  "情況",
  "概念",
  "思考",
  "考察",
  "清楚",
  "楚河",
  "河流",
  "流水",
  "水果",
  "果然",
  "然後",
  "後面",
  "面積",
  "積累",
  "累贅",
  "寶貝",
  "寶島",
  "寶藏",
  "勇敢",
  "敢言",
  "言語",
  "語言",
  "言詞",
  "詞語",
  "語文",
  "文章",
  "章程",
  "程序",
  "現代",
  "代表",
  "表現",
  "現場",
  "場地",
  "地方",
  "方便",
  "便利",
  "利益",
  "益處",
  "處所",
  "所有",
  "有限",
  "限制",
  "制度",
  "度日",
  "日常",
  "常規",
  "規律",
  "法律",
  "律所",
  "所以",
];

const CJK_WORD = /^[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]{2,4}$/;

export function normalizeWord(raw: unknown): string {
  return typeof raw === "string" ? raw.normalize("NFKC").trim() : "";
}

/**
 * Format and link rules the machine always enforces: 2–4 CJK characters,
 * starting with the required character (or, in homophone modes, one that sounds
 * the same), and not used earlier this round.
 */
export function isValidLink(word: string, requiredChar: string, used: string[], mode: LinkMode = "same"): boolean {
  if (!CJK_WORD.test(word)) return false;
  if (!charsLink(word[0], requiredChar, mode)) return false;
  if (used.includes(word)) return false;
  return true;
}

function initialScores(players: Room["players"]): Record<string, number> {
  const scores: Record<string, number> = {};
  for (const id of Object.keys(players)) scores[id] = 0;
  return scores;
}

function starterWord(index: number): string {
  return STARTER_WORDS[Math.abs(index) % STARTER_WORDS.length];
}

export const WordChainEngine: GameEngine<ChainGameState> = {
  createGame(room) {
    const rounds = room.settings?.rounds ?? 5;
    const starterIndex = Math.floor(Math.random() * STARTER_WORDS.length);
    const head = starterWord(starterIndex);
    return {
      phase: "chaining",
      timeLeft: room.settings?.timer ?? 20,
      currentRound: 1,
      totalRounds: Math.max(1, rounds),
      headWord: head,
      requiredChar: head[head.length - 1],
      chain: [head],
      pending: null,
      objectionWindow: 0,
      objectors: [],
      votes: {},
      wordSeq: 0,
      starterIndex,
      currentScores: initialScores(room.players),
      winnerId: null,
      winnerIds: [],
    };
  },

  startGame(room) {
    return this.createGame(room);
  },

  handlePlayerAction(room, playerId, action) {
    const state = room.gameState;
    if (!state) return state;
    const act = action as ChainAction;

    if (act?.type === "submitWord") {
      if (state.phase !== "chaining") return state;
      // Rooms from before machine judging may still hold a pending word: bank it.
      const base = state.pending ? confirmPending(state) : state;
      const word = normalizeWord(act.word);
      if (!isValidLink(word, base.requiredChar, base.chain, linkModeFor(room.settings?.difficulty))) return state;
      const pending = { word, playerId, id: base.wordSeq + 1 };
      if (lookupWord(word) === "known") {
        // In the dictionary: the machine accepts it on the spot.
        return {
          ...confirmPending({
            ...base,
            chain: [...base.chain, word],
            pending,
            wordSeq: pending.id,
          }),
          feedback: `「${word}」✓ 詞庫認證，+${LINK_POINTS} 分`,
        };
      }
      // Not in the dictionary (slang, names, or made up): the table decides.
      const eligible = voterIds(room, playerId);
      if (!eligible.length) {
        return {
          ...confirmPending({
            ...base,
            chain: [...base.chain, word],
            pending,
            wordSeq: pending.id,
          }),
          feedback: `「${word}」沒有人能投票，直接算有效 +${LINK_POINTS} 分`,
        };
      }
      return {
        ...base,
        phase: "voting",
        pending,
        wordSeq: pending.id,
        roundTimeLeft: base.timeLeft,
        timeLeft: VOTING_SECONDS,
        votes: {},
        objectionWindow: 0,
        objectors: [],
        feedback: `「${word}」不在詞庫裡，請大家投票`,
      };
    }

    if (act?.type === "voteWord") {
      if (state.phase !== "voting" || !state.pending) return state;
      if (playerId === state.pending.playerId) return state; // no voting for yourself
      if (state.votes[playerId] !== undefined || typeof act.valid !== "boolean") return state;
      const next = {
        ...state,
        votes: { ...state.votes, [playerId]: act.valid },
      };
      const allVoted = voterIds(room, state.pending.playerId).every((id) => next.votes[id] !== undefined);
      return allVoted ? resolveVotes(next) : next;
    }

    return state;
  },

  updateGameState(room) {
    const state = room.gameState;
    if (!state) return state;

    if (state.phase === "chaining") {
      // A legacy pending word (pre machine judging) is simply banked.
      const next = state.pending ? confirmPending({ ...state, objectionWindow: 0 }) : state;
      if (next.timeLeft > 1) return { ...next, timeLeft: next.timeLeft - 1 };
      // Every round ends, including empty rounds.
      return { ...next, phase: "round_reveal", timeLeft: REVEAL_SECONDS };
    }

    if (state.phase === "voting") {
      const eligible = voterIds(room, state.pending?.playerId);
      if (eligible.every((id) => state.votes[id] !== undefined)) return resolveVotes(state);
      if (state.timeLeft > 1) return { ...state, timeLeft: state.timeLeft - 1 };
      return resolveVotes(state);
    }

    if (state.phase === "round_reveal") {
      if (state.timeLeft > 1) return { ...state, timeLeft: state.timeLeft - 1 };
      if (state.currentRound >= state.totalRounds) {
        const winnerIds = topScorers(state.currentScores);
        return {
          ...state,
          phase: "result",
          timeLeft: 0,
          winnerId: winnerIds[0] ?? null,
          winnerIds,
        };
      }
      const head = starterWord(state.starterIndex + 1);
      const timer = room.settings?.timer ?? 20;
      return {
        ...state,
        phase: "chaining",
        currentRound: state.currentRound + 1,
        headWord: head,
        requiredChar: head[head.length - 1],
        chain: [head],
        pending: null,
        objectionWindow: 0,
        objectors: [],
        votes: {},
        feedback: "",
        starterIndex: state.starterIndex + 1,
        timeLeft: timer,
      };
    }

    return state;
  },

  endRound(room) {
    return this.createGame(room);
  },

  endGame(room): GameSummary {
    const state = room.gameState;
    const scores = state?.currentScores ?? {};
    const winnerIds = topScorers(scores);
    const winnerId = state?.winnerId ?? winnerIds[0] ?? "";

    const achievements: Achievement[] = [];
    if (winnerIds.length === 1 && winnerId) {
      achievements.push({
        id: "chain_master",
        name: "接龍高手",
        icon: "🀄",
        description: "文字接龍搶下最多分數",
        playerId: winnerId,
      });
    }

    return { scores, achievements, winnerId, winnerIds };
  },

  calculateScores(room) {
    return room.gameState?.currentScores ?? {};
  },
};

function voterIds(room: Room<ChainGameState>, authorId: string | undefined): string[] {
  return connectedParticipantIds(room).filter((id) => id !== authorId);
}

function confirmPending(state: ChainGameState): ChainGameState {
  if (!state.pending) return state;
  const { word, playerId } = state.pending;
  return {
    ...state,
    feedback: `「${word}」有效，接詞者 +${LINK_POINTS} 分`,
    headWord: word,
    requiredChar: word[word.length - 1],
    chain: state.chain.includes(word) ? state.chain : [...state.chain, word],
    pending: null,
    objectionWindow: 0,
    objectors: [],
    currentScores: {
      ...state.currentScores,
      [playerId]: (state.currentScores[playerId] ?? 0) + LINK_POINTS,
    },
  };
}

/**
 * The table's verdict on a word the dictionary does not know: it stands with at
 * least one 有效 vote and no more 無效 than 有效 votes. Silence is not consent.
 */
function resolveVotes(state: ChainGameState): ChainGameState {
  const resume = {
    phase: "chaining" as const,
    timeLeft: state.roundTimeLeft ?? state.timeLeft,
    votes: {},
    objectionWindow: 0,
    objectors: [],
  };
  if (!state.pending) return { ...state, ...resume };
  const votes = Object.values(state.votes);
  const valid = votes.filter((v) => v === true).length;
  const invalid = votes.length - valid;
  if (valid >= 1 && valid >= invalid) {
    return {
      ...confirmPending(state),
      ...resume,
      feedback: `「${state.pending.word}」大家投票通過，+${LINK_POINTS} 分`,
    };
  }
  const author = state.pending.playerId;
  return {
    ...state,
    ...resume,
    pending: null,
    feedback: `「${state.pending.word}」沒通過投票，接詞者扣 ${REJECT_PENALTY} 分（最低 0）`,
    currentScores: {
      ...state.currentScores,
      [author]: Math.max(0, (state.currentScores[author] ?? 0) - REJECT_PENALTY),
    },
  };
}

/**
 * The character the next word must link to. A word under vote is not accepted
 * yet, so it never moves the link; only a legacy pending word (rooms from before
 * machine judging) still does.
 */
export function requiredLinkChar(state: ChainGameState): string {
  const word = state.phase === "chaining" ? state.pending?.word : undefined;
  return word ? word[word.length - 1] : state.requiredChar;
}
