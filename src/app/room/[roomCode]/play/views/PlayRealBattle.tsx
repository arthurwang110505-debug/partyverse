"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { useRoom } from "@/providers/RoomContext";
import { useSubmitAction } from "@/hooks/useSubmitAction";
import { engineRoom } from "@/engine/participants";
import { serverNow } from "@/engine/clock";
import type { BattleGameState } from "@/engine/realBattle";
import { BattleArena } from "@/components/game/BattleArena";
import { PlayShell } from "@/components/game/PlayShell";
import { Button } from "@/components/ui/Button";
import { vibrate } from "@/lib/sound";
import {
  currentScreenAngle,
  dragHeading,
  requestOrientationPermission,
  screenTilt,
  tiltHeading,
  type Tilt,
} from "@/lib/tilt";
import { cn } from "@/lib/utils";
import { screenNoun } from "@/lib/hostMode";

/** Minimum gap between steer writes; the last heading is always sent. */
const SEND_GAP_MS = 120;
const JOYSTICK_RADIUS = 70;

type Mode = "setup" | "tilt" | "joystick";
type Heading = { dx: number; dy: number };

export default function PlayRealBattle() {
  const { room, player } = useRoom();
  const submit = useSubmitAction();
  const state = room?.gameState as BattleGameState | undefined;
  const battling = state?.phase === "battle";
  const [mode, setMode] = useState<Mode>("setup");
  const [notice, setNotice] = useState("");
  const [heading, setHeading] = useState<Heading>({ dx: 0, dy: 0 });
  const neutral = useRef<Tilt | null>(null);
  const latestTilt = useRef<Tilt | null>(null);
  const sent = useRef<Heading>({ dx: 0, dy: 0 });
  const lastSentAt = useRef(0);
  const trailing = useRef<number | null>(null);
  const wanted = useRef<Heading>({ dx: 0, dy: 0 });
  const battlingRef = useRef(battling);
  battlingRef.current = battling;

  /** Send the newest heading, at most every SEND_GAP_MS (trailing send guaranteed). */
  const pushHeading = useCallback(
    (next: Heading) => {
      wanted.current = next;
      setHeading(next);
      if (!battlingRef.current) return;
      const flush = () => {
        trailing.current = null;
        const h = wanted.current;
        if (h.dx === sent.current.dx && h.dy === sent.current.dy) return;
        sent.current = h;
        lastSentAt.current = Date.now();
        void submit(
          { type: "steer", dx: h.dx, dy: h.dy, at: serverNow() },
          { failMessage: "操作沒有送出，檢查連線", throttleMs: 5000 },
        );
      };
      const wait = SEND_GAP_MS - (Date.now() - lastSentAt.current);
      if (wait <= 0) flush();
      else if (trailing.current === null) trailing.current = window.setTimeout(flush, wait);
    },
    [submit],
  );

  // Tilt: listen to orientation once enabled.
  useEffect(() => {
    if (mode !== "tilt") return;
    const onOrientation = (e: DeviceOrientationEvent) => {
      if (e.beta == null || e.gamma == null) return;
      const tilt = screenTilt(e.beta, e.gamma, currentScreenAngle());
      latestTilt.current = tilt;
      if (!neutral.current) neutral.current = tilt;
      pushHeading(tiltHeading(tilt, neutral.current));
    };
    window.addEventListener("deviceorientation", onOrientation);
    return () => window.removeEventListener("deviceorientation", onOrientation);
  }, [mode, pushHeading]);

  // Keyboard is available alongside the pointer joystick on laptops and desktops.
  useEffect(() => {
    if (mode !== "joystick" || !battling) return;
    const keys = new Set<string>();
    const directions: Record<string, string> = {
      arrowup: "up", w: "up", arrowdown: "down", s: "down",
      arrowleft: "left", a: "left", arrowright: "right", d: "right",
    };
    const update = () => {
      const held = (direction: string) => [...keys].some((key) => directions[key] === direction);
      const x = Number(held("right")) - Number(held("left"));
      const y = Number(held("down")) - Number(held("up"));
      pushHeading(dragHeading(x * JOYSTICK_RADIUS, y * JOYSTICK_RADIUS, JOYSTICK_RADIUS));
    };
    const down = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      const target = event.target as HTMLElement | null;
      if (!directions[key] || event.altKey || event.ctrlKey || event.metaKey ||
          target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName ?? "")) return;
      event.preventDefault();
      keys.add(key);
      update();
    };
    const up = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (!keys.has(key)) return;
      event.preventDefault();
      keys.delete(key);
      update();
    };
    const stop = () => {
      if (!keys.size) return;
      keys.clear();
      pushHeading({ dx: 0, dy: 0 });
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", stop);
    document.addEventListener("visibilitychange", stop);
    return () => {
      stop();
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", stop);
      document.removeEventListener("visibilitychange", stop);
    };
  }, [mode, battling, pushHeading]);

  // Stand still when the phone is put away, and when the battle starts/ends re-send.
  useEffect(() => {
    const stop = () => {
      if (document.visibilityState === "hidden") pushHeading({ dx: 0, dy: 0 });
    };
    document.addEventListener("visibilitychange", stop);
    return () => document.removeEventListener("visibilitychange", stop);
  }, [pushHeading]);
  useEffect(() => {
    if (battling) {
      sent.current = { dx: 0, dy: 0 };
      pushHeading(wanted.current);
    }
  }, [battling, pushHeading]);
  useEffect(
    () => () => {
      if (trailing.current !== null) window.clearTimeout(trailing.current);
    },
    [],
  );

  const enableTilt = async () => {
    vibrate(20);
    const ok = await requestOrientationPermission();
    if (!ok) {
      setNotice("沒有拿到動作感應權限，改用搖桿操作。");
      setMode("joystick");
      return;
    }
    neutral.current = null;
    latestTilt.current = null;
    setMode("tilt");
    setNotice("");
    // Some browsers (desktop, locked-down WebViews) never fire orientation events.
    window.setTimeout(() => {
      if (!latestTilt.current) {
        setNotice("這支手機讀不到傾斜角度，改用搖桿操作。");
        setMode("joystick");
      }
    }, 1500);
  };

  const recalibrate = () => {
    if (latestTilt.current) neutral.current = latestTilt.current;
    vibrate(15);
    pushHeading({ dx: 0, dy: 0 });
  };

  // Joystick fallback.
  const origin = useRef<{ x: number; y: number; id: number } | null>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const padDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    origin.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
    setKnob({ x: 0, y: 0 });
  };
  const padMove = (e: PointerEvent<HTMLDivElement>) => {
    const o = origin.current;
    if (!o || o.id !== e.pointerId) return;
    const ox = e.clientX - o.x;
    const oy = e.clientY - o.y;
    const len = Math.hypot(ox, oy);
    const k = len > JOYSTICK_RADIUS ? JOYSTICK_RADIUS / len : 1;
    setKnob({ x: ox * k, y: oy * k });
    pushHeading(dragHeading(ox, oy, JOYSTICK_RADIUS));
  };
  const padUp = () => {
    origin.current = null;
    setKnob({ x: 0, y: 0 });
    pushHeading({ dx: 0, dy: 0 });
  };

  if (!state || !player || !room) return null;
  const players = engineRoom(room).players;
  const myScore = state.currentScores?.[player.id] ?? 0;

  return (
    <PlayShell>
      <div className="space-y-3 pt-2 text-center">
        <div className="flex items-center justify-between text-sm">
          <span className="font-bold text-orange-300">⚔️ 大亂鬥</span>
          <span className="font-mono font-bold text-cyan-300">
            {state.phase === "battle"
              ? `⏳ ${state.timeLeft} 秒`
              : state.phase === "countdown"
                ? `${state.timeLeft} 秒後開戰`
                : "結束"}
          </span>
          <span className="font-black text-yellow-300">{myScore} 分</span>
        </div>

        {/* Mini-map: where you are (cyan) without looking up at the big screen. */}
        <BattleArena state={state} players={players} meId={player.id} compact className="mx-auto max-w-[18rem]" />

        {mode === "setup" && (
          <section className="space-y-3 rounded-2xl border border-orange-400/30 bg-orange-500/10 p-4">
            <p className="text-sm font-bold text-orange-100">像端盤子一樣拿著手機，往哪邊傾斜就往哪邊跑</p>
            <Button variant="accent" className="w-full" onClick={() => void enableTilt()}>
              開啟傾斜控制
            </Button>
            <button type="button" aria-label="改用搖桿" className="text-xs text-white/50 underline" onClick={() => setMode("joystick")}>
              改用搖桿或鍵盤
            </button>
            <p className="text-[11px] text-white/45">建議先鎖定螢幕旋轉，避免畫面轉向。</p>
          </section>
        )}

        {mode === "tilt" && (
          <section className="space-y-3 rounded-2xl border border-cyan-400/30 bg-cyan-500/10 p-4">
            <div className="relative mx-auto h-24 w-24 rounded-full border-2 border-cyan-300/40" aria-hidden="true">
              <span
                className="absolute left-1/2 top-1/2 h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full bg-cyan-300 shadow-lg shadow-cyan-400/50"
                style={{ marginLeft: heading.dx * 34, marginTop: heading.dy * 34 }}
              />
            </div>
            <p className="text-sm text-cyan-100">{heading.dx || heading.dy ? "移動中…" : "放平＝停下，傾斜＝移動"}</p>
            <div className="flex justify-center gap-3">
              <Button size="sm" variant="ghost" onClick={recalibrate}>
                以現在的角度為「停」
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setMode("joystick")}>
                改用搖桿
              </Button>
            </div>
          </section>
        )}

        {mode === "joystick" && (
          <section className="space-y-2">
            <div
              role="application"
              aria-label="搖桿：按住拖動控制方向"
              onPointerDown={padDown}
              onPointerMove={padMove}
              onPointerUp={padUp}
              onPointerCancel={padUp}
              onContextMenu={(e) => e.preventDefault()}
              className="relative mx-auto flex h-44 w-44 touch-none select-none items-center justify-center rounded-full border-2 border-cyan-400/40 bg-cyan-950/40"
            >
              <span
                className={cn(
                  "h-16 w-16 rounded-full bg-cyan-300/80 shadow-lg shadow-cyan-500/40",
                  !origin.current && "transition-transform",
                )}
                style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }}
                aria-hidden="true"
              />
            </div>
            <p className="text-xs text-white/55">按住拖動，或使用方向鍵／WASD 移動；放開就停下</p>
            <button type="button" className="text-xs text-white/50 underline" onClick={() => void enableTilt()}>
              改用傾斜控制
            </button>
          </section>
        )}

        {notice && <p className="text-xs text-amber-200">{notice}</p>}
        {state.phase === "result" && <p className="text-sm text-white/70">比賽結束，看{screenNoun(room)}的排名！</p>}
      </div>
    </PlayShell>
  );
}
