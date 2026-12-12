"use client";

import type { RoomSettings } from "@/types";
import { gameSettingsProfile } from "@/constants/gameSettings";
import { detectPace, PACE_PRESETS, settingsForPace, type PaceId } from "@/constants/pacePresets";
import type { QuizBank, SavedQuizDeck } from "@/lib/quizDeck";
import { QuizBankPicker } from "@/components/game/QuizBankPicker";
import { cn } from "@/lib/utils";

export function RoomSettingsFields({
  gameId,
  settings,
  onChange,
  quizDeck,
  onQuizBankSelect,
}: {
  gameId: string;
  settings: RoomSettings;
  onChange: (patch: Partial<RoomSettings>) => void;
  /** 派對搶答王: the custom deck chosen in create / attached in the lobby. */
  quizDeck?: SavedQuizDeck | null;
  /** 派對搶答王: bank changes (custom needs a deck) route through here. */
  onQuizBankSelect?: (bank: QuizBank, deck?: SavedQuizDeck) => void;
}) {
  const profile = gameSettingsProfile(gameId);
  const activePace = detectPace(gameId, settings);

  const applyPace = (pace: PaceId) => {
    onChange(settingsForPace(gameId, pace));
  };

  return (
    <div className="space-y-5">
      <fieldset>
        <legend className="mb-2 text-sm font-medium text-white/75">節奏預設</legend>
        <div className="grid grid-cols-3 gap-2">
          {PACE_PRESETS.map((pace) => (
            <button
              key={pace.id}
              type="button"
              aria-pressed={activePace === pace.id}
              onClick={() => applyPace(pace.id)}
              className={cn(
                "min-h-11 rounded-xl border px-2 py-2 text-sm font-semibold",
                activePace === pace.id
                  ? "border-cyan-400/60 bg-cyan-500/20 text-cyan-100"
                  : "border-white/10 bg-white/5 text-white/65",
              )}
            >
              {pace.label}
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs leading-relaxed text-white/60">
          {PACE_PRESETS.find((p) => p.id === activePace)?.hint ?? "自訂秒數與回合，或點上方預設一鍵套用。"}
        </p>
      </fieldset>

      {profile.hasDifficulty && (
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-white/75">{profile.difficultyLegend ?? "難度"}</legend>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                ["easy", "輕鬆"],
                ["medium", "普通"],
                ["hard", "挑戰"],
              ] as const
            ).map(([value, fallback], index) => {
              const label = profile.difficultyLabels?.[index] ?? fallback;
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={settings.difficulty === value}
                  onClick={() => onChange({ difficulty: value })}
                  className={cn(
                    "min-h-11 rounded-xl border px-3 py-2 text-sm",
                    settings.difficulty === value
                      ? "border-violet-400/60 bg-violet-500/20 text-white"
                      : "border-white/10 bg-white/5 text-white/65",
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-xs text-white/60">
            {profile.difficultyHint
              ? profile.difficultyHint
              : gameId === "drawandguess"
                ? "輕鬆模式半程給首字提示；普通最後四分之一給提示；挑戰使用較長詞彙、不提示首字。"
                : gameId === "whoisundercoveragent"
                  ? "輕鬆＝差很多的詞對；挑戰＝幾乎同義、需要更小心描述。"
                  : "難度越高，引信越短；連續傳遞會出現更難的題目。"}
          </p>
        </fieldset>
      )}
      {gameId === "partyquiz" && (
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-white/75">題庫</legend>
          <QuizBankPicker
            value={settings.quizBank ?? "mix"}
            deck={quizDeck}
            onSelect={(bank, deck) => {
              if (onQuizBankSelect) onQuizBankSelect(bank, deck);
              else onChange({ quizBank: bank });
            }}
          />
        </fieldset>
      )}
      {profile.hasTimer && (
        <div>
          <label htmlFor="game-timer" className="mb-2 block text-sm font-medium text-white/75">
            {profile.timerLabel}：<strong className="tabular-nums text-white">{settings.timer}</strong>
          </label>
          {profile.timerChoices ? (
            <div className="mt-1 flex flex-wrap gap-2" role="radiogroup" aria-label={profile.timerLabel}>
              {profile.timerChoices.map((choice) => (
                <button
                  key={choice}
                  type="button"
                  role="radio"
                  aria-checked={settings.timer === choice}
                  onClick={() => onChange({ timer: choice })}
                  className={cn(
                    "min-h-11 flex-1 rounded-xl border px-3 py-2 text-sm font-semibold",
                    settings.timer === choice
                      ? "border-cyan-400/60 bg-cyan-500/20 text-cyan-100"
                      : "border-white/10 bg-white/5 text-white/65",
                  )}
                >
                  {choice} 秒
                </button>
              ))}
            </div>
          ) : (
            <input
              id="game-timer"
              aria-describedby="game-timer-hint"
              type="range"
              min={profile.timerMin}
              max={profile.timerMax}
              value={settings.timer}
              onChange={(e) => onChange({ timer: Number(e.target.value) })}
              className="h-8 w-full accent-violet-400"
            />
          )}
          <p id="game-timer-hint" className="mt-2 text-xs leading-relaxed text-white/60">
            {profile.timerHint}
          </p>
        </div>
      )}
      {profile.maxRounds > 1 && (
        <div>
          <label htmlFor="game-rounds" className="mb-2 block text-sm font-medium text-white/75">
            {profile.roundsLabel}
          </label>
          {profile.roundChoices ? (
            <div className="mt-1 flex flex-wrap gap-2" role="radiogroup" aria-label={profile.roundsLabel}>
              {profile.roundChoices.map((choice) => (
                <button
                  key={choice}
                  type="button"
                  role="radio"
                  aria-checked={settings.rounds === choice}
                  onClick={() => onChange({ rounds: choice })}
                  className={cn(
                    "min-h-11 flex-1 rounded-xl border px-3 py-2 text-sm font-semibold",
                    settings.rounds === choice
                      ? "border-cyan-400/60 bg-cyan-500/20 text-cyan-100"
                      : "border-white/10 bg-white/5 text-white/65",
                  )}
                >
                  {choice} 題
                </button>
              ))}
            </div>
          ) : (
            <select
              id="game-rounds"
              value={settings.rounds}
              onChange={(e) => onChange({ rounds: Number(e.target.value) })}
              className="min-h-11 w-full rounded-xl border border-white/20 bg-[#141522] px-3 py-2 text-base"
            >
              {Array.from({ length: profile.maxRounds }, (_, i) => (
                <option key={i + 1} value={i + 1}>
                  {i + 1}
                </option>
              ))}
            </select>
          )}
          {gameId === "drawandguess" && (
            <p className="mt-2 text-xs text-white/60">每輪讓所有在線玩家各畫一次，不會有人被跳過。</p>
          )}
        </div>
      )}
    </div>
  );
}
