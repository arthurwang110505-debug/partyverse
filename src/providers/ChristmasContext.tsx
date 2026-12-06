"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

interface ChristmasContextValue {
  christmasMode: true;
  /** True while at least one mounted screen needs an unobstructed stage/controller. */
  snowfallPaused: boolean;
  /** Pause snowfall until the returned release function is called (ref-counted). */
  pauseSnowfall: () => () => void;
}

const noopPauseSnowfall = () => () => {};

const ChristmasContext = createContext<ChristmasContextValue>({
  christmasMode: true,
  snowfallPaused: false,
  pauseSnowfall: noopPauseSnowfall,
});

function pseudoRandom(seed: number): number {
  const x = Math.sin(seed * 7919.17) * 43758.5453;
  return x - Math.floor(x);
}

const FLAKES = Array.from({ length: 24 }, (_, i) => ({
  id: i,
  left: Math.round(pseudoRandom(i + 1) * 96 + 2),
  size: Math.round(10 + pseudoRandom(i + 19) * 10),
  duration: (8 + pseudoRandom(i + 37) * 8).toFixed(2),
  delay: (-pseudoRandom(i + 53) * 10).toFixed(2),
  opacity: (0.28 + pseudoRandom(i + 71) * 0.42).toFixed(2),
  glyph: i % 5 === 0 ? "✨" : i % 3 === 0 ? "❅" : "❄",
}));

function SnowfallOverlay() {
  return (
    <div
      data-testid="snowfall-overlay"
      className="pointer-events-none fixed inset-0 z-[45] overflow-hidden select-none"
      aria-hidden="true"
    >
      {FLAKES.map((f) => (
        <span
          key={f.id}
          className="christmas-snowflake absolute -top-8 text-white/80"
          style={{
            left: `${f.left}%`,
            fontSize: `${f.size}px`,
            opacity: Number(f.opacity),
            animationDuration: `${f.duration}s`,
            animationDelay: `${f.delay}s`,
          }}
        >
          {f.glyph}
        </span>
      ))}
    </div>
  );
}

export function ChristmasProvider({ children }: { children: ReactNode }) {
  const pauseTokens = useRef(new Set<symbol>());
  const [snowfallPaused, setSnowfallPaused] = useState(false);

  const pauseSnowfall = useCallback(() => {
    const token = Symbol("snowfall-pause");
    pauseTokens.current.add(token);
    setSnowfallPaused(true);

    let released = false;
    return () => {
      if (released) return;
      released = true;
      pauseTokens.current.delete(token);
      setSnowfallPaused(pauseTokens.current.size > 0);
    };
  }, []);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.classList.add("christmas-mode");
    }
  }, []);

  const value = useMemo<ChristmasContextValue>(
    () => ({ christmasMode: true, snowfallPaused, pauseSnowfall }),
    [snowfallPaused, pauseSnowfall],
  );

  return (
    <ChristmasContext.Provider value={value}>
      {/* Unmount rather than merely hide: no flakes over canvases/prompts and no
          `will-change` compositing layers competing with game input on phones. */}
      {!snowfallPaused && <SnowfallOverlay />}
      {children}
    </ChristmasContext.Provider>
  );
}

export function useChristmas() {
  return useContext(ChristmasContext);
}

/**
 * Removes the global snowfall layer while `paused` is true and restores it when
 * `paused` becomes false or the caller unmounts. Safe outside `ChristmasProvider`.
 */
export function usePauseSnowfall(paused = true) {
  const { pauseSnowfall } = useChristmas();

  useEffect(() => {
    if (!paused) return;
    return pauseSnowfall();
  }, [paused, pauseSnowfall]);
}
