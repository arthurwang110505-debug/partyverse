import type { Achievement, GameEngine, Room } from "@/types";
import { parseQuizDeck, QUIZ_BANKS, QUIZ_MAX_ROUNDS, quizBank, type QuizDeck } from "@/lib/quizDeck";
import { serverNow, tapTime } from "./clock";
import { connectedParticipantIds, participantIds } from "./participants";
import { QUIZ_QUESTIONS, quizPool } from "./partyQuizQuestions";
import { seededShuffle } from "./rng";
import { topScorers } from "./scoring";

export const PARTY_QUIZ_GAME_ID = "partyquiz";
export const REVEAL_SECONDS = 7;
export const LEADERBOARD_SECONDS = 4;

type Scores = Record<string, number>;
interface PlayerStats {
  correct: number;
  totalMs: number;
  streak: number;
  bestStreak: number;
  bestClimb: number;
}
interface Progress {
  /** Only the selected deck OR a short list of built-in IDs goes in the host mirror. */
  quizDeck?: QuizDeck;
  questionOrder: string[];
  totalRounds: number;
  usedPromptIds: string[];
  currentScores: Scores;
  stats: Record<string, PlayerStats>;
}
interface AnswerKey {
  correctIndex: number;
  explain: string;
}
export interface QuizGameState extends Progress {
  phase: "question" | "reveal" | "leaderboard" | "result";
  currentRound: number;
  timeLeft: number;
  questionStartedAt: number;
  category: string;
  prompt: string;
  options: string[];
  /** Never public, even at results. Each phone gets only its own submission. */
  answerKey: AnswerKey;
  answers: Record<string, { choice: number; elapsedMs: number }>;
  submitted: Record<string, boolean>;
  review: (AnswerKey & { counts: number[]; fastest: { id: string; ms: number } | null }) | null;
  roundPoints: Scores;
  rankChanges: Scores;
  winnerId: string | null;
  winnerIds: string[];
}

export function rankIn(scores: Scores, id: string): number {
  return 1 + Object.values(scores).filter((score) => score > scores[id]).length;
}

export function streakBonus(streak: number): number {
  return streak >= 5 ? 200 : streak >= 3 ? 100 : 0;
}

function showQuestion(progress: Progress, round: number, timer: number): QuizGameState {
  const { quizDeck, questionOrder } = progress;
  // Built-in play always drives from questionOrder; an attached deck only
  // serves custom play (and is merely carried along during built-in rounds).
  const item = questionOrder.length ? QUIZ_QUESTIONS.find((q) => q.id === questionOrder[round - 1]) : undefined;
  const question = item ?? quizDeck?.questions[round - 1];
  if (!question) throw new Error("找不到這一題，請回大廳重選題庫");
  const order = question.options.map((_, i) => i);
  // Keep 是 / 否 in a predictable order; shuffle authored distractors with the answer.
  if (order.length === 4) seededShuffle(order, Math.random);
  return {
    ...progress,
    phase: "question",
    currentRound: round,
    timeLeft: timer,
    questionStartedAt: serverNow(),
    category: item ? QUIZ_BANKS[item.topic].name : (quizDeck?.title ?? "派對搶答王"),
    prompt: question.prompt,
    options: order.map((i) => question.options[i]),
    answerKey: { correctIndex: order.indexOf(question.correctIndex), explain: question.explain },
    answers: {},
    submitted: {},
    review: null,
    roundPoints: {},
    rankChanges: {},
    winnerId: null,
    winnerIds: [],
  };
}

function start(room: Room<QuizGameState>): QuizGameState {
  const bank = quizBank(room.settings.quizBank);
  const questionOrder: string[] = [];
  const storedDeck = room.privateHost?.quizDeck;
  let quizDeck: QuizDeck | undefined;
  const usingDeck = bank === "custom" && !room.sessionPlan;
  if (usingDeck) {
    if (!storedDeck) throw new Error("找不到自訂題庫，請回大廳「設定」重新選擇題庫");
    // Play the author's deck in a fresh shuffled order, capped by 題數.
    const deck = parseQuizDeck(storedDeck);
    quizDeck = {
      title: deck.title,
      questions: seededShuffle([...deck.questions], Math.random).slice(
        0,
        Math.max(1, Math.min(room.settings.rounds, QUIZ_MAX_ROUNDS)),
      ),
    };
  } else {
    const history = new Set(room.contentHistory?.[PARTY_QUIZ_GAME_ID] ?? []);
    const pool = seededShuffle([...quizPool(bank === "custom" ? "mix" : bank)], Math.random);
    const ids = pool.map((q) => q.id);
    const fresh = ids.filter((id) => !history.has(id));
    const old = ids.filter((id) => history.has(id));
    questionOrder.push(...fresh.concat(old).slice(0, Math.max(1, Math.min(room.settings.rounds, QUIZ_MAX_ROUNDS))));
    // Carry an unused custom deck along so switching back to it in a later
    // rematch does not force the host to re-import the file.
    if (storedDeck && !usingDeck) quizDeck = storedDeck as QuizDeck;
  }
  const currentScores: Scores = {};
  const stats: Progress["stats"] = {};
  for (const id of participantIds(room)) {
    currentScores[id] = 0;
    stats[id] = { correct: 0, totalMs: 0, streak: 0, bestStreak: 0, bestClimb: 0 };
  }
  return showQuestion(
    {
      ...(quizDeck ? { quizDeck } : {}),
      questionOrder,
      totalRounds: usingDeck && quizDeck ? quizDeck.questions.length : questionOrder.length,
      usedPromptIds: [],
      currentScores,
      stats,
    },
    1,
    room.settings.timer,
  );
}

/** Commit the whole round at once. While answers are coming in even the score
 * and streak stay unchanged so they cannot give away which choice is right. */
function reveal(state: QuizGameState, timer: number): QuizGameState {
  const scores = { ...state.currentScores };
  const stats = { ...state.stats };
  const roundPoints: Scores = {};
  const rankChanges: Scores = {};
  const counts = state.options.map(() => 0);
  let fastest: { id: string; ms: number } | null = null;
  for (const id of Object.keys(scores)) {
    const answer = state.answers[id];
    if (answer) counts[answer.choice]++;
    const previous = stats[id];
    const correct = answer?.choice === state.answerKey.correctIndex;
    const streak = correct ? previous.streak + 1 : 0;
    stats[id] = {
      ...previous,
      correct: previous.correct + Number(correct),
      totalMs: previous.totalMs + (correct ? answer.elapsedMs : 0),
      streak,
      bestStreak: Math.max(previous.bestStreak, streak),
    };
    roundPoints[id] = 0;
    if (!correct) continue;
    const speed = Math.round(500 * Math.max(0, 1 - answer.elapsedMs / (timer * 1000)));
    roundPoints[id] = 500 + speed + streakBonus(streak);
    scores[id] += roundPoints[id];
    if (!fastest || answer.elapsedMs < fastest.ms) fastest = { id, ms: answer.elapsedMs };
  }
  for (const id of Object.keys(scores)) {
    const climb = rankIn(state.currentScores, id) - rankIn(scores, id);
    rankChanges[id] = climb;
    stats[id].bestClimb = Math.max(stats[id].bestClimb, climb);
  }
  const promptId = state.questionOrder[state.currentRound - 1];
  return {
    ...state,
    phase: "reveal",
    timeLeft: REVEAL_SECONDS,
    review: { ...state.answerKey, counts, fastest },
    currentScores: scores,
    stats,
    roundPoints,
    rankChanges,
    usedPromptIds: promptId ? [...state.usedPromptIds, promptId] : state.usedPromptIds,
  };
}

function everyoneAnswered(online: string[], state: QuizGameState): boolean {
  return online.length > 0 && online.every((id) => state.submitted[id]);
}

function awards(state: QuizGameState): Achievement[] {
  const entries = Object.entries(state.stats).filter(([, stats]) => stats.correct > 0);
  if (!entries.length) return [];
  const result: Achievement[] = [];
  const award = (id: string, name: string, icon: string, description: string, metric: (p: PlayerStats) => number) => {
    const best = Math.max(...entries.map(([, stats]) => metric(stats)));
    if (!Number.isFinite(best)) return;
    for (const [playerId, stats] of entries) {
      if (metric(stats) === best) result.push({ id, name, icon, description, playerId });
    }
  };
  award("quiz_speed", "閃電手", "⚡", "答對時平均用時最短", (s) => -s.totalMs / s.correct);
  award("quiz_correct", "知識之神", "🧠", "答對最多題", (s) => s.correct);
  award("quiz_streak", "連勝狂人", "🔥", "最長連續答對紀錄", (s) => s.bestStreak >= 2 ? s.bestStreak : -Infinity);
  award("quiz_climb", "逆轉之王", "🚀", "單題名次進步最多", (s) => s.bestClimb || -Infinity);
  award("quiz_perfect", "完美主義者", "💯", "每一題都答對", (s) => s.correct === state.totalRounds ? 1 : -Infinity);
  return result;
}

export const PartyQuizEngine: GameEngine<QuizGameState> = {
  createGame: start,
  startGame: start,
  endRound: start,
  handlePlayerAction(room, id, action) {
    const state = room.gameState;
    if (state.phase !== "question" || state.timeLeft <= 0 || state.submitted[id]) return state;
    const { type, choice } = (action ?? {}) as { type?: string; choice?: number };
    if (type !== "answer" || typeof choice !== "number" || !Number.isInteger(choice) ||
      choice < 0 || choice >= state.options.length) return state;
    const online = connectedParticipantIds(room);
    if (!online.includes(id)) return state;
    const elapsedMs = tapTime(action, serverNow(), state.questionStartedAt) - state.questionStartedAt;
    if (elapsedMs >= room.settings.timer * 1000) return state;
    const next = {
      ...state,
      answers: { ...state.answers, [id]: { choice, elapsedMs } },
      submitted: { ...state.submitted, [id]: true },
    };
    return everyoneAnswered(online, next) ? reveal(next, room.settings.timer) : next;
  },
  updateGameState(room) {
    const state = room.gameState;
    if (state.phase === "result") return state;
    if (state.phase === "question" && (state.timeLeft <= 1 || everyoneAnswered(connectedParticipantIds(room), state))) {
      return reveal(state, room.settings.timer);
    }
    if (state.timeLeft > 1) return { ...state, timeLeft: state.timeLeft - 1 };
    if (state.phase === "reveal") return { ...state, phase: "leaderboard", timeLeft: LEADERBOARD_SECONDS };
    if (state.currentRound < state.totalRounds) return showQuestion(state, state.currentRound + 1, room.settings.timer);
    const winnerIds = topScorers(state.currentScores);
    return { ...state, phase: "result", timeLeft: 0, winnerIds, winnerId: winnerIds[0] ?? null };
  },
  endGame(room) {
    const scores = room.gameState.currentScores;
    const winnerIds = topScorers(scores);
    return { scores, winnerIds, winnerId: winnerIds[0] ?? "", achievements: awards(room.gameState) };
  },
  calculateScores: (room) => room.gameState.currentScores,
};
