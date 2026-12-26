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

/** Falling lanterns, red packets and coins for the Lunar New Year campaign. */
const FESTOONS = Array.from({ length: 24 }, (_, i) => ({
  id: i,
  left: Math.round(pseudoRandom(i + 1) * 96 + 2),
  size: Math.round(14 + pseudoRandom(i + 19) * 12),
  duration: (9 + pseudoRandom(i + 37) * 9).toFixed(2),
  delay: (-pseudoRandom(i + 53) * 12).toFixed(2),
  opacity: (0.32 + pseudoRandom(i + 71) * 0.44).toFixed(2),
  drift: Math.round(pseudoRandom(i + 89) * 48 - 24),
  glyph: i % 5 === 0 ? "✨" : i % 3 === 0 ? "🪙" : i % 2 === 0 ? "🏮" : "🧧",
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
