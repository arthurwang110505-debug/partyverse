"use client";

import { useRef, useState } from "react";
import { Copy, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { QUIZ_BANKS, BUILTIN_BANKS, type QuizBank, type SavedQuizDeck } from "@/lib/quizDeck";
import { deleteQuizDeck, duplicateQuizDeck, importQuizDeck, loadQuizDecks, saveQuizDeck } from "@/lib/quizStorage";
import { quizPool } from "@/engine/partyQuizQuestions";
import { QuizEditor } from "./QuizEditor";
import { cn } from "@/lib/utils";

interface QuizBankPickerProps {
  value: QuizBank;
  /** The custom deck currently chosen (create) or attached to the room (lobby). */
  deck?: SavedQuizDeck | null;
  disabled?: boolean;
  onSelect: (bank: QuizBank, deck?: SavedQuizDeck) => void;
}

/**
 * Bank chooser for 派對搶答王: the built-in party banks up front, plus the
 * browser-local library of user-authored decks (create/edit/import) when the
 * host switches to 自訂題庫.
 */
export function QuizBankPicker({ value, deck, disabled = false, onSelect }: QuizBankPickerProps) {
  const deckLabel = deck?.title;
  const [decks, setDecks] = useState<SavedQuizDeck[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<SavedQuizDeck | null>(null);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = () => setDecks(loadQuizDecks());

  const openPicker = () => {
    refresh();
    setError("");
    setPickerOpen(true);
  };

  const pickCustom = (deck?: SavedQuizDeck) => {
    if (deck) onSelect("custom", deck);
    else openPicker();
  };

  const handleImport = async (file: File | undefined) => {
    if (!file) return;
    setError("");
    try {
      const imported = importQuizDeck(await file.text());
      const saved = saveQuizDeck(imported);
      refresh();
      onSelect("custom", saved);
      setPickerOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "匯入失敗，請再試一次");
    }
  };

  return (
    <div className="space-y-3">
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(event) => {
          void handleImport(event.target.files?.[0]);
          event.target.value = "";
        }}
      />

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {BUILTIN_BANKS.map((bank) => {
          const selected = value === bank;
          const meta = QUIZ_BANKS[bank];
          return (
            <button
              key={bank}
              type="button"
              aria-pressed={selected}
              disabled={disabled}
              onClick={() => onSelect(bank)}
              className={cn(
                "rounded-xl border px-2 py-2.5 text-left transition-all disabled:cursor-not-allowed disabled:opacity-50",
                selected
                  ? "border-violet-400/70 bg-violet-500/20 text-white ring-1 ring-violet-400/40"
                  : "border-white/10 bg-white/5 text-white/70 hover:bg-white/10",
              )}
            >
              <span className="block text-sm font-bold">
                <span aria-hidden="true">{meta.icon}</span> {meta.name}
              </span>
              <span className="mt-0.5 block text-[11px] text-white/45">{quizPool(bank).length} 題</span>
            </button>
          );
        })}
      </div>

      <div
        className={cn(
          "rounded-xl border p-3",
          value === "custom" ? "border-fuchsia-400/50 bg-fuchsia-500/10" : "border-white/10 bg-white/5",
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-bold text-white">
            ✏️ 自訂題庫
            {value === "custom" && deckLabel ? (
              <span className="ml-1 font-normal text-fuchsia-200">《{deckLabel}》</span>
            ) : null}
          </p>
          <div className="flex gap-1.5">
            <Button variant="ghost" size="sm" disabled={disabled} onClick={() => pickCustom()}>
              {value === "custom" && deckLabel ? "更換題庫" : "選擇／新增"}
            </Button>
            {value === "custom" && deck && (
              <Button
                variant="ghost"
                size="sm"
                disabled={disabled}
                onClick={() => {
                  setEditing(deck);
                  setEditorOpen(true);
                }}
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" /> 直接編輯
              </Button>
            )}
          </div>
        </div>
        <p className="mt-1 text-[11px] leading-relaxed text-white/45">
          自己出題：可新增、排序、標答案、存草稿、匯入匯出 JSON；題庫只存在這台裝置的瀏覽器裡。
        </p>
      </div>

      {value === "custom" && !deckLabel && (
        <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-200" role="status">
          還沒有選擇自訂題庫，開打前請先選一份或新增。
        </p>
      )}

      {/* Saved-deck library */}
      {pickerOpen && (
        <div className="rounded-xl border border-white/15 bg-black/25 p-3">
          <p className="mb-2 text-xs font-bold uppercase tracking-wider text-white/50">我的題庫（{decks.length}）</p>
          <ErrorNote className="mb-2">{error}</ErrorNote>
          <ul className="max-h-56 space-y-1.5 overflow-y-auto">
            {decks.map((deck) => (
              <li key={deck.id} className="flex items-center gap-2 rounded-lg bg-white/5 p-2">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    onSelect("custom", deck);
                    setPickerOpen(false);
                  }}
                  className="min-w-0 flex-1 text-left"
                >
                  <span className="block truncate text-sm font-semibold text-white">{deck.title}</span>
                  <span className="text-[11px] text-white/45">{deck.questions.length} 題</span>
                </button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`編輯 ${deck.title}`}
                  className="h-8 w-8"
                  onClick={() => {
                    setEditing(deck);
                    setEditorOpen(true);
                  }}
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`複製 ${deck.title}`}
                  className="h-8 w-8"
                  onClick={() => {
                    try {
                      duplicateQuizDeck(deck.id);
                      refresh();
                    } catch (e) {
                      setError(e instanceof Error ? e.message : "複製失敗");
                    }
                  }}
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`刪除 ${deck.title}`}
                  className="h-8 w-8 text-red-300"
                  onClick={() => {
                    deleteQuizDeck(deck.id);
                    refresh();
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </li>
            ))}
            {decks.length === 0 && (
              <li className="py-4 text-center text-xs text-white/45">還沒有題庫，按下方按鈕新增第一份。</li>
            )}
          </ul>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Button
              variant="accent"
              size="sm"
              disabled={disabled}
              onClick={() => {
                setEditing(null);
                setEditorOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" /> 新增題庫
            </Button>
            <Button variant="ghost" size="sm" disabled={disabled} onClick={() => fileRef.current?.click()}>
              <Upload className="h-3.5 w-3.5" aria-hidden="true" /> 匯入 JSON
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setPickerOpen(false)}>
              收合
            </Button>
          </div>
        </div>
      )}

      <QuizEditor
        open={editorOpen}
        deck={editing}
        onClose={() => setEditorOpen(false)}
        onSaved={(saved) => {
          refresh();
          onSelect("custom", saved);
          setPickerOpen(false);
        }}
      />
    </div>
  );
}
