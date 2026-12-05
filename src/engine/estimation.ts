import type { Achievement, GameEngine, GameSummary, Room, RoomSettings } from "@/types";
import { topScorers } from "./scoring";
import { ESTIMATE_QUESTIONS, type EstimateQuestion } from "./estimationQuestions";

export const ESTIMATION_GAME_ID = "estimation";
export { ESTIMATE_QUESTIONS, type EstimateQuestion };

export type EstimationPhase = "question" | "reveal" | "result";

export interface EstimationGameState {
  phase: EstimationPhase;
  currentRound: number;
  totalRounds: number;
  timeLeft: number;
  /** Full question while hidden on the host; phones get it without `answer`/`explain` until the reveal. */
  question: EstimateQuestion;
  /** Shuffled deck of question ids (host secret: it lists every upcoming question). */
  questionOrder: string[];
  usedPromptIds: string[];
  /** playerId -> guess. Host secret until the reveal so nobody can copy the table. */
  guesses: Record<string, number>;
  /** playerId -> true once they locked in (public: drives the "who's done" chips). */
  guessed: Record<string, boolean>;
  /** playerId -> points earned this round (filled at the reveal). */
  roundPoints: Record<string, number>;
  /** Players whose guess was the closest this round (they share the bonus). */
  closestIds: string[];
  currentScores: Record<string, number>;
  winnerId: string | null;
  winnerIds: string[];
}

export interface EstimationGuessAction {
  type: "guess";
  value: number;
}

export const REVEAL_SECONDS = 9;
export const CLOSEST_BONUS = 20;
export const MAX_ROUND_POINTS = 100;
/** Highest number the keypad can produce; keeps silly values out of RTDB. */
export const MAX_GUESS = 1e15;

/**
 * How far off scores zero. Ratio questions: "K times too big or too small";
 * span questions: a multiple of the question's own `span`.
 */
const RATIO_ZERO: Record<RoomSettings["difficulty"], number> = { easy: 10, medium: 5, hard: 3 };
const SPAN_ZERO: Record<RoomSettings["difficulty"], number> = { easy: 2, medium: 1, hard: 0.6 };

function shuffle<T>(items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function questionTime(room: Room<EstimationGameState>): number {
  return Math.max(10, room.settings?.timer ?? 25);
}

function difficultyOf(room: Pick<Room, "settings">): RoomSettings["difficulty"] {
  const d = room.settings?.difficulty;
  return d === "easy" || d === "hard" ? d : "medium";
}

export function questionById(id: string | undefined): EstimateQuestion {
  return ESTIMATE_QUESTIONS.find((q) => q.id === id) ?? ESTIMATE_QUESTIONS[0];
}

/**
 * How wrong a guess is, on the scale the question is judged on:
 * ratio questions use |ln(guess / answer)| (×2 too big = ×2 too small),
 * span questions the plain difference. Infinity for a non-positive guess
 * on a ratio question.
 */
export function estimateError(question: Pick<EstimateQuestion, "answer" | "span">, guess: number): number {
  if (!Number.isFinite(guess)) return Infinity;
  if (question.span) return Math.abs(guess - question.answer);
  if (guess <= 0) return Infinity;
  return Math.abs(Math.log(guess / question.answer));
}

/** 0–100 points for one guess; an exact (or within rounding) guess earns 100. */
export function estimatePoints(
  question: Pick<EstimateQuestion, "answer" | "span">,
  guess: number,
  difficulty: RoomSettings["difficulty"] = "medium",
): number {
  const err = estimateError(question, guess);
  if (!Number.isFinite(err)) return 0;
  const zero = question.span ? question.span * SPAN_ZERO[difficulty] : Math.log(RATIO_ZERO[difficulty]);
  return Math.max(0, Math.round(MAX_ROUND_POINTS * (1 - err / zero)));
}

/** "×1.3 太多" / "少了 12 年" style label of how far off a guess was. */
export function errorLabel(question: Pick<EstimateQuestion, "answer" | "span" | "unit">, guess: number): string {
  if (!Number.isFinite(guess)) return "";
  if (question.span) {
    const diff = Math.round((guess - question.answer) * 10) / 10;
    if (diff === 0) return "完全正確！";
    return `${diff > 0 ? "多了" : "少了"} ${Math.abs(diff)} ${question.unit}`;
  }
  if (guess <= 0) return "差太多了";
  const ratio = guess / question.answer;
  if (Math.abs(ratio - 1) < 0.005) return "完全正確！";
  if (Math.abs(ratio - 1) < 0.1) return `差 ${Math.max(1, Math.round(Math.abs(ratio - 1) * 100))}%`;
  const times = ratio > 1 ? ratio : 1 / ratio;
  return `${ratio > 1 ? "多了" : "少了"} ${times < 10 ? times.toFixed(1) : Math.round(times)} 倍`;
}

/** Readable Chinese number: 23400000 → "2,340 萬", 8e9 → "80 億", 42.195 → "42.195". */
export function formatEstimate(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  const fmt = (n: number, digits: number) =>
    n.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: 0 });
  if (abs >= 1e8) return `${fmt(value / 1e8, abs >= 1e10 ? 0 : 2)} 億`;
  if (abs >= 1e5) return `${fmt(value / 1e4, abs >= 1e7 ? 0 : 1)} 萬`;
  return fmt(value, 3);
}

function roundState(
  state: Omit<EstimationGameState, "question">,
  round: number,
  room: Room<EstimationGameState>,
): EstimationGameState {
  const question = questionById(state.questionOrder[(round - 1) % state.questionOrder.length]);
  return {
    ...state,
    phase: "question",
    currentRound: round,
    timeLeft: questionTime(room),
    question,
    guesses: {},
    guessed: {},
    roundPoints: {},
    closestIds: [],
    usedPromptIds: Array.from(new Set([...(state.usedPromptIds ?? []), question.id])),
  };
}

/** Score every guess at once: closeness points plus a shared bonus for the closest guess(es). */
function reveal(state: EstimationGameState, room: Room<EstimationGameState>): EstimationGameState {
  const difficulty = difficultyOf(room);
  const roundPoints: Record<string, number> = {};
  const scores = { ...state.currentScores };
  const errors = Object.entries(state.guesses).map(
    ([id, guess]) => [id, estimateError(state.question, guess)] as const,
  );
  for (const [id, guess] of Object.entries(state.guesses)) {
    roundPoints[id] = estimatePoints(state.question, guess, difficulty);
  }
  const finite = errors.filter(([, err]) => Number.isFinite(err));
  const best = finite.length ? Math.min(...finite.map(([, err]) => err)) : Infinity;
  // Float noise (e.g. two guesses on either side of the answer) must not split a real tie.
  const closestIds = finite.filter(([, err]) => err - best <= 1e-9).map(([id]) => id);
  for (const id of closestIds) roundPoints[id] = (roundPoints[id] ?? 0) + CLOSEST_BONUS;
  for (const [id, pts] of Object.entries(roundPoints)) scores[id] = (scores[id] ?? 0) + pts;
  return { ...state, phase: "reveal", timeLeft: REVEAL_SECONDS, roundPoints, closestIds, currentScores: scores };
}

function finish(state: EstimationGameState): EstimationGameState {
  const winnerIds = topScorers(state.currentScores);
  return { ...state, phase: "result", timeLeft: 0, winnerId: winnerIds[0] ?? null, winnerIds };
}

export const EstimationEngine: GameEngine<EstimationGameState> = {
  createGame(room) {
    const history = room.contentHistory?.[ESTIMATION_GAME_ID] ?? [];
    const totalRounds = Math.max(1, Math.min(room.settings?.rounds ?? 8, ESTIMATE_QUESTIONS.length));
    const fresh = ESTIMATE_QUESTIONS.filter((q) => !history.includes(q.id));
    // Unseen questions first; top up with old ones only when the fresh pool runs short.
    const stale = ESTIMATE_QUESTIONS.filter((q) => history.includes(q.id));
    const questionOrder = [...shuffle(fresh), ...(fresh.length >= totalRounds ? [] : shuffle(stale))].map((q) => q.id);
    const scores: Record<string, number> = {};
    for (const id of Object.keys(room.players)) scores[id] = 0;
    return roundState(
      {
        phase: "question",
        currentRound: 1,
        totalRounds,
        timeLeft: questionTime(room),
        questionOrder,
        usedPromptIds: [],
        guesses: {},
        guessed: {},
        roundPoints: {},
        closestIds: [],
        currentScores: scores,
        winnerId: null,
        winnerIds: [],
      },
      1,
      room,
    );
  },

  startGame(room) {
    return this.createGame(room);
  },

  handlePlayerAction(room, playerId, action) {
    const state = room.gameState;
    if (!state || state.phase !== "question") return state;
    const act = action as EstimationGuessAction;
    if (act?.type !== "guess" || typeof act.value !== "number") return state;
    if (!Number.isFinite(act.value) || act.value < 0 || act.value > MAX_GUESS) return state;
    if (!(playerId in room.players)) return state;
    // One locked-in guess per question, like writing it on a card.
    if (state.guesses[playerId] !== undefined) return state;
    const next = {
      ...state,
      guesses: { ...state.guesses, [playerId]: act.value },
      guessed: { ...state.guessed, [playerId]: true },
    };
    const online = Object.keys(room.players).filter((id) => room.players[id]?.isConnected !== false);
    return online.length > 0 && online.every((id) => next.guesses[id] !== undefined) ? reveal(next, room) : next;
  },

  updateGameState(room) {
    const state = room.gameState;
    if (!state) return state;
    if (state.phase === "question") {
      if (state.timeLeft > 1) return { ...state, timeLeft: state.timeLeft - 1 };
      return reveal(state, room);
    }
    if (state.phase === "reveal") {
      if (state.timeLeft > 1) return { ...state, timeLeft: state.timeLeft - 1 };
      if (state.currentRound >= state.totalRounds) return finish(state);
      return roundState(state, state.currentRound + 1, room);
    }
    return state;
  },

  endRound(room) {
    return this.createGame(room);
  },

  endGame(room): GameSummary {
    const scores = room.gameState?.currentScores ?? {};
    const winnerIds = topScorers(scores);
    const winnerId = winnerIds[0] ?? "";
    const achievements: Achievement[] = [];
    if (winnerIds.length === 1 && winnerId) {
      achievements.push({
        id: "estimation_king",
        name: "估算王",
        icon: "🎯",
        description: "數字感比誰都準",
        playerId: winnerId,
      });
    }
    return { scores, achievements, winnerId, winnerIds };
  },

  calculateScores(room) {
    return room.gameState?.currentScores ?? {};
  },
};
