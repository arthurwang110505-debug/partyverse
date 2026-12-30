/** Plain data shared by the question bank, local editor, and room engine. */
export const QUIZ_BANKS = {
  mix: { name: "派對大亂鬥", icon: "🎉" },
  hard: { name: "地獄難度", icon: "🔥" },
  yearreview: { name: "2026 年度回顧", icon: "🗓️" },
  taiwan: { name: "台灣人必懂", icon: "🇹🇼" },
  food: { name: "美食吃貨王", icon: "🍔" },
  entertainment: { name: "影視娛樂", icon: "🎬" },
  curious: { name: "奇怪冷知識", icon: "🐙" },
  world: { name: "世界大挑戰", icon: "🌍" },
  internet: { name: "網路流行文化", icon: "📱" },
  general: { name: "常識大考驗", icon: "🧠" },
  trick: { name: "搞笑陷阱題", icon: "😂" },
};
export type BuiltinBank = keyof typeof QUIZ_BANKS;
export type QuizTopic = Exclude<BuiltinBank, "mix" | "hard">;
export type QuizBank = BuiltinBank | "custom";
export const BUILTIN_BANKS = Object.keys(QUIZ_BANKS) as BuiltinBank[];
export const QUIZ_MAX_ROUNDS = 30;
export const QUIZ_LIMITS = { title: 36, prompt: 120, option: 48, explain: 160 };
/** Kahoot-style button palette — fixed per position, never tied to correctness. */
export const QUIZ_OPTION_COLORS = ["#ef4444", "#3b82f6", "#eab308", "#22c55e"];

export interface QuizQuestion {
  prompt: string;
  options: string[];
  correctIndex: number;
  explain: string;
}
export interface QuizDeck {
  title: string;
  questions: QuizQuestion[];
}
export interface SavedQuizDeck extends QuizDeck {
  id: string;
}

export function quizBank(value: unknown): QuizBank {
  return value === "custom" || BUILTIN_BANKS.includes(value as BuiltinBank) ? (value as QuizBank) : "mix";
}

export function emptyQuestion(): QuizQuestion {
  return { prompt: "", options: ["", "", "", ""], correctIndex: -1, explain: "" };
}

/** Whitelist fields before storing imported JSON, sharing a deck or playing it.
 * Drafts can be incomplete, but must still be safe to render in the editor. */
export function parseQuizDeck(input: unknown, draft = false): QuizDeck {
  const raw = input as Partial<QuizDeck> | null;
  const text = (value: unknown, max: number, label: string, optional = false) => {
    if (typeof value !== "string" || value.length > max) throw new Error(`${label}須為 ${max} 字以內的文字`);
    if (!draft && !optional && !value.trim()) throw new Error(`請填寫${label}`);
    return draft ? value : value.trim();
  };
  if (!Array.isArray(raw?.questions) || !raw.questions.length || raw.questions.length > QUIZ_MAX_ROUNDS) {
    throw new Error(`一份題庫需要 1–${QUIZ_MAX_ROUNDS} 題`);
  }
  const title = text(raw.title, QUIZ_LIMITS.title, "題庫名稱");
  const prompts = new Set<string>();
  const normalized = (s: string) => s.normalize("NFKC").toLowerCase().trim();
  const questions = raw.questions.map((q, index) => {
    const label = `第 ${index + 1} 題`;
    const prompt = text(q?.prompt, QUIZ_LIMITS.prompt, `${label}的題目`);
    if (!draft && prompts.has(normalized(prompt))) throw new Error(`${label}的題目重複了`);
    prompts.add(normalized(prompt));
    if (!Array.isArray(q.options) || ![2, 4].includes(q.options.length)) {
      throw new Error(`${label}須為四選一或是非題`);
    }
    const options = q.options.map((v, i) => text(v, QUIZ_LIMITS.option, `${label}的選項 ${"ABCD"[i]}`));
    if (options.length === 2 && (options[0] !== "是" || options[1] !== "否")) {
      throw new Error(`${label}的是非選項須為「是」和「否」`);
    }
    if (!draft && new Set(options.map(normalized)).size !== options.length) throw new Error(`${label}的選項不能重複`);
    const correctIndex = q.correctIndex;
    if (!Number.isInteger(correctIndex) || correctIndex < (draft ? -1 : 0) || correctIndex >= options.length) {
      throw new Error(`請標記${label}的正確答案`);
    }
    return { prompt, options, correctIndex, explain: text(q.explain ?? "", QUIZ_LIMITS.explain, `${label}的解說`, true) };
  });
  return { title, questions };
}
