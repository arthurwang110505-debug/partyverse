"use client";

import Link from "next/link";
import { ArrowRight, Coins, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

interface NewYearBannerProps {
  compact?: boolean;
}

export function NewYearBanner({ compact = false }: NewYearBannerProps) {
  return (
    <section
      aria-label="新春限定特企"
      className={cn(
        "relative overflow-hidden rounded-3xl border-2 border-amber-400/40 bg-gradient-to-br from-[#2a0508]/90 via-[#200702]/90 to-[#2b1a03]/90 shadow-[0_0_40px_rgba(239,68,68,0.2)]",
        compact ? "p-5 sm:p-6" : "p-6 sm:p-10",
      )}
    >
      {/* Top festive lights strip */}
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-red-600 via-amber-300 to-orange-500"
        aria-hidden="true"
      />

      <div className="relative z-10 flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0 flex-1 text-left">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-red-400/50 bg-red-500/20 px-3 py-1 text-xs font-black tracking-wider text-amber-100">
              <Coins className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
              LUNAR NEW YEAR SPECIAL
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-500/15 px-3 py-1 text-xs font-bold text-amber-200">
              <Sparkles className="h-3 w-3 text-amber-300" aria-hidden="true" />
              新春限定企劃 + 環遊世界猜猜看
            </span>
          </div>

          <h2 className={cn("font-black tracking-tight text-white", compact ? "text-xl sm:text-2xl" : "text-2xl sm:text-4xl")}>
            🧧 新春派對特別企劃：限定遊戲 ＆ 燈籠主題免費開放！
          </h2>

          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-amber-100/80">
            全場預設開啟新春特別企劃：<strong className="text-amber-300">「🧧 新春紅包大戰」</strong>、全站燈籠特效（遊玩時自動關閉）、新年鑼鼓音效與{" "}
            <span aria-hidden="true">🧧🏮🪙🍊🧨</span> 新年限定頭像！再揪朋友玩{" "}
            <strong className="text-sky-300">「🌍 環遊世界猜猜看」</strong>，用手機逛街景、在地圖上插旗，比誰猜得最近！
          </p>

          <div className="mt-4 flex flex-wrap gap-2 text-xs text-white/75">
            <span className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-black/30 px-3 py-1.5">
              <Sparkles className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" /> 燈籠視覺・遊玩時自動關閉
            </span>
            <span className="rounded-xl border border-white/10 bg-black/30 px-3 py-1.5">🧧 新春限定抽紅包</span>
            <span className="rounded-xl border border-white/10 bg-black/30 px-3 py-1.5">🔔 新年鑼鼓音效</span>
            <span className="rounded-xl border border-white/10 bg-black/30 px-3 py-1.5">🌍 環遊世界猜猜看</span>
          </div>
        </div>

        <div className="flex shrink-0 flex-col gap-2.5 sm:flex-row lg:flex-col">
          <Link
            href="/games/redpacket"
            className="inline-flex items-center justify-center gap-2 rounded-2xl border-2 border-amber-300/70 bg-gradient-to-r from-red-600 via-rose-600 to-orange-500 px-5 py-3 text-sm font-black text-white shadow-[0_0_25px_rgba(239,68,68,0.45)] transition-transform hover:scale-[1.02] active:scale-95"
          >
            <span>🧧 玩新春限定遊戲</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>

          <Link
            href="/games/geoguessr"
            className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-sky-400/40 bg-sky-950/60 px-5 py-2.5 text-xs font-bold text-sky-200 transition-colors hover:bg-sky-900/70"
          >
            <span>🌍 挑戰環遊世界猜猜看</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </section>
  );
}
