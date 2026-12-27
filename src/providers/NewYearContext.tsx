"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

interface NewYearContextValue {
  newYearMode: true;
  /** True while at least one mounted screen needs an unobstructed stage/controller. */
  festoonPaused: boolean;
  /** Pause the floating lanterns until the returned release function is called (ref-counted). */
  pauseFestoons: () => () => void;
}

const noopPauseFestoons = () => () => {};

const NewYearContext = createContext<NewYearContextValue>({
  newYearMode: true,
  festoonPaused: false,
  pauseFestoons: noopPauseFestoons,
});

function pseudoRandom(seed: number): number {
  const x = Math.sin(seed * 7919.17) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * A deliberately sparse layer of falling lanterns, red packets and coins.
 * Ten faint, slow decorations read as ambience; two dozen bright ones read as
 * clutter over the already neon landing page and game stage.
 */
export const FESTOON_COUNT = 10;

const FESTOONS = Array.from({ length: FESTOON_COUNT }, (_, i) => ({
  id: i,
  left: Math.round(pseudoRandom(i + 1) * 96 + 2),
  size: Math.round(12 + pseudoRandom(i + 19) * 8),
  duration: (13 + pseudoRandom(i + 37) * 10).toFixed(2),
  delay: (-pseudoRandom(i + 53) * 14).toFixed(2),
  opacity: (0.16 + pseudoRandom(i + 71) * 0.24).toFixed(2),
  drift: Math.round(pseudoRandom(i + 89) * 40 - 20),
  glyph: i % 4 === 0 ? "🪙" : i % 3 === 0 ? "🧧" : "🏮",
}));

function FestoonOverlay() {
  return (
    <div
      data-testid="festoon-overlay"
      className="pointer-events-none fixed inset-0 z-[45] overflow-hidden select-none"
      aria-hidden="true"
    >
      {FESTOONS.map((f) => (
        <span
          key={f.id}
          className="newyear-festoon absolute -top-10"
          style={{
            left: `${f.left}%`,
            fontSize: `${f.size}px`,
            opacity: Number(f.opacity),
            animationDuration: `${f.duration}s`,
            animationDelay: `${f.delay}s`,
            "--festoon-drift": `${f.drift}px`,
          } as CSSProperties}
        >
          {f.glyph}
        </span>
      ))}
    </div>
  );
}

export function NewYearProvider({ children }: { children: ReactNode }) {
  const pauseTokens = useRef(new Set<symbol>());
  const [festoonPaused, setFestoonPaused] = useState(false);

  const pauseFestoons = useCallback(() => {
    const token = Symbol("festoon-pause");
    pauseTokens.current.add(token);
    setFestoonPaused(true);

    let released = false;
    return () => {
      if (released) return;
      released = true;
      pauseTokens.current.delete(token);
      setFestoonPaused(pauseTokens.current.size > 0);
    };
  }, []);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.classList.add("newyear-mode");
    }
  }, []);

  const value = useMemo<NewYearContextValue>(
    () => ({ newYearMode: true, festoonPaused, pauseFestoons }),
    [festoonPaused, pauseFestoons],
  );

  return (
    <NewYearContext.Provider value={value}>
      {/* Unmount rather than merely hide: no lanterns over canvases/prompts and no
          `will-change` compositing layers competing with game input on phones. */}
      {!festoonPaused && <FestoonOverlay />}
      {children}
    </NewYearContext.Provider>
  );
}

export function useNewYear() {
  return useContext(NewYearContext);
}

/**
 * Removes the global lantern layer while `paused` is true and restores it when
 * `paused` becomes false or the caller unmounts. Safe outside `NewYearProvider`.
 */
export function usePauseFestoons(paused = true) {
  const { pauseFestoons } = useNewYear();

  useEffect(() => {
    if (!paused) return;
    return pauseFestoons();
  }, [paused, pauseFestoons]);
}
