"use client";

import { useEffect, useState } from "react";
import { isWordDictionaryLoaded, setWordDictionary } from "@/engine/wordDictionary";

export type DictionaryStatus = "loading" | "ready" | "failed";

let loading: Promise<boolean> | null = null;

/** Fetch the 文字接龍 word lists once per page load (cached by the browser after that). */
export function preloadWordDictionary(): Promise<boolean> {
  if (isWordDictionaryLoaded()) return Promise.resolve(true);
  if (!loading) {
    loading = Promise.all([
      fetch("/wordchain/words.txt").then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status))))),
      fetch("/wordchain/pinyin.txt").then((r) => (r.ok ? r.text() : "")),
    ])
      .then(([words, pinyin]) => {
        setWordDictionary(words, pinyin);
        return true;
      })
      .catch(() => {
        loading = null; // allow a retry on the next mount
        return false;
      });
  }
  return loading;
}

/** Load the dictionary while `enabled`; reports whether the machine judge is available. */
export function useWordDictionary(enabled = true): DictionaryStatus {
  const [status, setStatus] = useState<DictionaryStatus>(() => (isWordDictionaryLoaded() ? "ready" : "loading"));
  useEffect(() => {
    if (!enabled || status !== "loading") return;
    let alive = true;
    void preloadWordDictionary().then((ok) => alive && setStatus(ok ? "ready" : "failed"));
    return () => {
      alive = false;
    };
  }, [enabled, status]);
  return status;
}
