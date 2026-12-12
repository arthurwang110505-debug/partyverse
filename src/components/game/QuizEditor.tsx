"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Download, Eye, Plus, Save, Trash2, Upload, X } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { ErrorNote } from "@/components/ui/ErrorNote";
import {
  emptyQuestion,
  parseQuizDeck,
  QUIZ_LIMITS,
  QUIZ_MAX_ROUNDS,
  QUIZ_OPTION_COLORS,
  type QuizDeck,
  type QuizQuestion,
  type SavedQuizDeck,
} from "@/lib/quizDeck";
import { exportQuizDeck, importQuizDeck, saveQuizDeck } from "@/lib/quizStorage";
import { cn } from "@/lib/utils";

/** Draft slot so a half-finished bank survives a stray close / refresh. */
const DRAFT_KEY = "partyverse_quiz_deck_draft";
/** Synthetic id for "the deck currently attached to the room" (no library entry yet). */
export const ROOM_DECK_ID = "__room_deck__";

interface Draft {
  id?: string;
  deck: QuizDeck;
}

function readDraft(): Draft | null {
  try {
    const raw = window.localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Draft;
    if (!parsed || typeof parsed !== "object" || !parsed.deck) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeDraft(draft: Draft): void {
  try {
    window.localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Quota/private mode: the editor still works, it just cannot resume.
  }
}

function clearDraft(): void {
  try {
    window.localStorage.removeItem(DRAFT_KEY);
  } catch {
    // ignore
  }
}

function deepCopy(deck: QuizDeck): QuizDeck {
  return { title: deck.title, questions: deck.questions.map((q) => ({ ...q, options: [...q.options] })) };
}

/** Live per-question issues, mirroring parseQuizDeck's strict rules. */
function questionIssues(question: QuizQuestion, index: number, prompts: Set<string>): string[] {
  const issues: string[] = [];
  const label = `第 ${index + 1} 題`;
  if (!question.prompt.trim()) issues.push(`${label}：還沒寫題目`);
  if (question.options.length === 2) {
    if (question.options[0] !== "是" || question.options[1] !== "否") issues.push(`${label}：是非題選項須為「是」「否」`);
  } else if (question.options.some((option) => !option.trim())) {
    issues.push(`${label}：選項不能留空`);
  } else if (new Set(question.options.map((option) => option.trim().toLowerCase())).size !== question.options.length) {
    issues.push(`${label}：選項不能重複`);
  }
  if (question.correctIndex < 0 || question.correctIndex >= question.options.length) {
    issues.push(`${label}：還沒標記正確答案`);
  }
  const normalized = question.prompt.trim().toLowerCase();
  if (normalized && prompts.has(normalized)) issues.push(`${label}：題目與其他題重複`);
  return issues;
}

interface QuizEditorProps {
  open: boolean;
  onClose: () => void;
  /** Deck being edited; null/undefined creates a new one. */
  deck?: SavedQuizDeck | null;
  onSaved: (deck: SavedQuizDeck) => void;
}

export function QuizEditor({ open, onClose, deck, onSaved }: QuizEditorProps) {
  const [working, setWorking] = useState<Draft>({ deck: { title: "", questions: [emptyQuestion()] } });
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Load (or resume) when the dialog opens.
  useEffect(() => {
    if (!open) return;
    setPreview(false);
    setError("");
    const id = deck?.id;
    const draft = readDraft();
    if (draft && (draft.id ?? undefined) === (id ?? undefined)) {
      setWorking({ id: draft.id, deck: draft.deck });
      return;
    }
    setWorking(
      id
        ? { id, deck: deepCopy({ title: deck!.title, questions: deck!.questions }) }
        : { deck: { title: "", questions: [emptyQuestion()] } },
    );
  }, [open, deck]);

  // Autosave the draft while typing.
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => writeDraft(working), 300);
    return () => clearTimeout(timer);
  }, [open, working]);

  const questions = working.deck.questions;
  const allIssues = (() => {
    const prompts = new Set<string>();
    const list: string[] = [];
    questions.forEach((question, index) => {
      list.push(...questionIssues(question, index, prompts));
      const normalized = question.prompt.trim().toLowerCase();
      if (normalized) prompts.add(normalized);
    });
    if (!working.deck.title.trim()) list.unshift("請填寫題庫名稱");
    if (questions.length > QUIZ_MAX_ROUNDS) list.push(`最多 ${QUIZ_MAX_ROUNDS} 題`);
    return list;
  })();

  const patchDeck = useCallback((patch: Partial<QuizDeck>) => {
    setWorking((current) => ({ ...current, deck: { ...current.deck, ...patch } }));
  }, []);

  const patchQuestion = useCallback((index: number, patch: Partial<QuizQuestion>) => {
    setWorking((current) => ({
      ...current,
      deck: {
        ...current.deck,
        questions: current.deck.questions.map((question, i) => (i === index ? { ...question, ...patch } : question)),
      },
    }));
  }, []);

  const addQuestion = () => {
    if (questions.length >= QUIZ_MAX_ROUNDS) {
      setError(`一份題庫最多 ${QUIZ_MAX_ROUNDS} 題`);
      return;
    }
    patchDeck({ questions: [...questions, emptyQuestion()] });
  };

  const removeQuestion = (index: number) => {
    if (questions.length <= 1) {
      setError("題庫至少要保留 1 題");
      return;
    }
    patchDeck({ questions: questions.filter((_, i) => i !== index) });
  };

  const moveQuestion = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= questions.length) return;
    const next = [...questions];
    [next[index], next[target]] = [next[target], next[index]];
    patchDeck({ questions: next });
  };

  const toggleType = (index: number) => {
    const question = questions[index];
    if (question.options.length === 4) {
      const keep = question.correctIndex === 0 ? 0 : question.correctIndex === 1 ? 1 : -1;
      patchQuestion(index, { options: ["是", "否"], correctIndex: keep });
    } else {
      patchQuestion(index, { options: ["", "", "", ""], correctIndex: -1 });
    }
  };

  const handleSave = () => {
    setError("");
    try {
      const clean = parseQuizDeck(working.deck, false);
      const saved = saveQuizDeck(clean, working.id === ROOM_DECK_ID ? undefined : working.id);
      clearDraft();
      onSaved(saved);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "儲存失敗，請再試一次");
    }
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    setError("");
    try {
      const deckIn = importQuizDeck(await file.text());
      setWorking({ id: working.id, deck: deepCopy(deckIn) });
      setPreview(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "匯入失敗，請再試一次");
    }
  };

  const handleExport = () => {
    try {
      const blob = new Blob([exportQuizDeck(working.deck)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${working.deck.title.trim() || "題庫"}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : "匯出失敗");
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={preview ? "預覽題庫" : deck ? "編輯題庫" : "新增題庫"}
      className="max-w-2xl"
    >
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(event) => {
          void handleImportFile(event.target.files?.[0]);
          event.target.value = "";
        }}
      />

      {preview ? (
        <div className="space-y-4">
          <p className="text-sm text-white/60">
            {working.deck.title || "未命名題庫"} · {questions.length} 題（綠勾是正確答案）
          </p>
          <ol className="space-y-3">
            {questions.map((question, index) => (
              <li key={index} className="rounded-xl border border-white/10 bg-white/5 p-3">
                <p className="mb-2 text-sm font-bold text-white">
                  {index + 1}. {question.prompt || "（未填題目）"}
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  {question.options.map((option, optionIndex) => (
                    <p
                      key={optionIndex}
                      className={cn(
                        "rounded-lg px-2 py-1.5 text-xs font-semibold",
                        optionIndex === question.correctIndex
                          ? "bg-emerald-500/25 text-emerald-100"
                          : "bg-white/5 text-white/70",
                      )}
                    >
                      {"ABCD"[optionIndex]}. {option || "（空）"}
                      {optionIndex === question.correctIndex ? " ✓" : ""}
                    </p>
                  ))}
                </div>
                {question.explain && <p className="mt-2 text-xs text-white/50">💡 {question.explain}</p>}
              </li>
            ))}
          </ol>
          <Button variant="ghost" size="md" className="w-full" onClick={() => setPreview(false)}>
            返回編輯
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          <div>
            <label htmlFor="quiz-deck-title" className="mb-1.5 block text-sm font-medium text-white/60">
              題庫名稱
            </label>
            <input
              id="quiz-deck-title"
              value={working.deck.title}
              maxLength={QUIZ_LIMITS.title}
              onChange={(event) => patchDeck({ title: event.target.value })}
              placeholder="例如：辦公室冷知識"
              className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-white placeholder-white/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            />
            <p className="mt-1 text-right text-xs text-white/35">
              {working.deck.title.length}/{QUIZ_LIMITS.title}
            </p>
          </div>

          <ErrorNote>{error || (allIssues.length ? `還有 ${allIssues.length} 個問題：${allIssues[0]}` : "")}</ErrorNote>

          <ol className="space-y-3">
            {questions.map((question, index) => {
              const issues = questionIssues(question, index, new Set());
              const isTrueFalse = question.options.length === 2;
              return (
                <li key={index} className="rounded-xl border border-white/10 bg-white/5 p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-violet-300">第 {index + 1} 題</span>
                    <span className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`第 ${index + 1} 題上移`}
                        disabled={index === 0}
                        onClick={() => moveQuestion(index, -1)}
                        className="h-8 w-8"
                      >
                        <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`第 ${index + 1} 題下移`}
                        disabled={index === questions.length - 1}
                        onClick={() => moveQuestion(index, 1)}
                        className="h-8 w-8"
                      >
                        <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`刪除第 ${index + 1} 題`}
                        onClick={() => removeQuestion(index)}
                        className="h-8 w-8 text-red-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </span>
                  </div>

                  <textarea
                    value={question.prompt}
                    maxLength={QUIZ_LIMITS.prompt}
                    rows={2}
                    onChange={(event) => patchQuestion(index, { prompt: event.target.value })}
                    placeholder="題目：例如「台灣最高的山是哪一座？」"
                    className="w-full resize-none rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-sm text-white placeholder-white/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  />

                  <div className="mt-2 flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => toggleType(index)}
                      className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-xs font-semibold text-white/70 hover:bg-white/10"
                    >
                      {isTrueFalse ? "是非題 ⇄ 改回四選一" : "四選一 ⇄ 改成是非題"}
                    </button>
                    <span className="text-[11px] text-white/35">
                      {question.prompt.length}/{QUIZ_LIMITS.prompt}
                    </span>
                  </div>

                  <div className="mt-2 space-y-1.5">
                    {question.options.map((option, optionIndex) => (
                      <div key={optionIndex} className="flex items-center gap-2">
                        <button
                          type="button"
                          aria-label={`將 ${"ABCD"[optionIndex]} 設為正確答案`}
                          aria-pressed={question.correctIndex === optionIndex}
                          onClick={() => patchQuestion(index, { correctIndex: optionIndex })}
                          className={cn(
                            "h-8 w-8 shrink-0 rounded-lg text-xs font-black transition-all",
                            question.correctIndex === optionIndex
                              ? "bg-emerald-400 text-black"
                              : "border border-white/15 bg-white/5 text-white/50 hover:bg-white/10",
                          )}
                        >
                          {question.correctIndex === optionIndex ? "✓" : "ABCD"[optionIndex]}
                        </button>
                        <input
                          value={option}
                          maxLength={QUIZ_LIMITS.option}
                          disabled={isTrueFalse}
                          onChange={(event) => {
                            const next = [...question.options];
                            next[optionIndex] = event.target.value;
                            patchQuestion(index, { options: next });
                          }}
                          placeholder={isTrueFalse ? (optionIndex === 0 ? "是" : "否") : `選項 ${"ABCD"[optionIndex]}`}
                          className="w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-sm text-white placeholder-white/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-60"
                          style={
                            question.correctIndex === optionIndex
                              ? { borderColor: QUIZ_OPTION_COLORS[optionIndex] }
                              : undefined
                          }
                        />
                      </div>
                    ))}
                  </div>
                  <p className="mt-1.5 text-[11px] text-white/40">點左側字母標記正確答案（綠勾）</p>

                  <input
                    value={question.explain}
                    maxLength={QUIZ_LIMITS.explain}
                    onChange={(event) => patchQuestion(index, { explain: event.target.value })}
                    placeholder="解說（選填）：揭曉時會顯示給大家看"
                    className="mt-2 w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-xs text-white placeholder-white/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  />

                  {issues.length > 0 && (
                    <p className="mt-2 rounded-lg bg-red-500/10 px-2 py-1.5 text-xs text-red-300">{issues[0]}</p>
                  )}
                </li>
              );
            })}
          </ol>

          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" size="sm" onClick={addQuestion} disabled={questions.length >= QUIZ_MAX_ROUNDS}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" /> 新增一題（{questions.length}/{QUIZ_MAX_ROUNDS}）
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setPreview(true)}>
              <Eye className="h-3.5 w-3.5" aria-hidden="true" /> 預覽
            </Button>
            <Button variant="ghost" size="sm" onClick={() => fileRef.current?.click()}>
              <Upload className="h-3.5 w-3.5" aria-hidden="true" /> 匯入 JSON
            </Button>
            <Button variant="ghost" size="sm" onClick={handleExport}>
              <Download className="h-3.5 w-3.5" aria-hidden="true" /> 匯出
            </Button>
          </div>

          <div className="flex gap-2 border-t border-white/10 pt-4">
            <Button variant="ghost" size="md" className="flex-1" onClick={onClose}>
              <X className="h-4 w-4" aria-hidden="true" /> 取消
            </Button>
            <Button variant="accent" size="md" className="flex-1 font-bold" onClick={handleSave}>
              <Save className="h-4 w-4" aria-hidden="true" /> 儲存題庫
            </Button>
          </div>
          <p className="text-center text-[11px] text-white/35">內容會自動存成草稿，關掉也不會消失</p>
        </div>
      )}
    </Modal>
  );
}
