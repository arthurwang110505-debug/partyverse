/// <reference types="google.maps" />
/**
 * Lazy loader for the Google Maps JavaScript API (Street View only).
 *
 * The key is a browser key (`NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`); restrict it to
 * your site's domains and to the Maps JavaScript API in Google Cloud. Without a
 * key — local demo, previews, CI — nothing is requested and games fall back to
 * text clues.
 */

export const GOOGLE_MAPS_API_KEY = (process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? "").trim();

const LOAD_TIMEOUT_MS = 15_000;
let loading: Promise<google.maps.StreetViewLibrary> | null = null;
let authFailed = false;
const authListeners = new Set<() => void>();

export function hasGoogleMapsKey(): boolean {
  return GOOGLE_MAPS_API_KEY.length > 0;
}

/** Google calls `window.gm_authFailure` when the key is invalid or not allowed on this domain. */
export function onGoogleMapsAuthFailure(listener: () => void): () => void {
  if (authFailed) listener();
  authListeners.add(listener);
  return () => authListeners.delete(listener);
}

export function loadStreetView(): Promise<google.maps.StreetViewLibrary> {
  if (typeof window === "undefined") return Promise.reject(new Error("Street View needs a browser"));
  if (!hasGoogleMapsKey()) return Promise.reject(new Error("NEXT_PUBLIC_GOOGLE_MAPS_API_KEY is not set"));
  if (authFailed) return Promise.reject(new Error("Google Maps rejected the API key"));
  if (loading) return loading;

  const w = window as unknown as Record<string, unknown>;
  w.gm_authFailure = () => {
    authFailed = true;
    authListeners.forEach((listener) => listener());
  };

  loading = new Promise<google.maps.StreetViewLibrary>((resolve, reject) => {
    const callbackName = "__partyverseMapsReady";
    const timer = window.setTimeout(() => fail(new Error("Google Maps took too long to load")), LOAD_TIMEOUT_MS);
    function fail(error: Error) {
      window.clearTimeout(timer);
      loading = null;
      reject(error);
    }
    w[callbackName] = () => {
      window.clearTimeout(timer);
      google.maps
        .importLibrary("streetView")
        .then((lib) => resolve(lib as google.maps.StreetViewLibrary))
        .catch((error: unknown) => fail(error instanceof Error ? error : new Error(String(error))));
    };
    const params = new URLSearchParams({
      key: GOOGLE_MAPS_API_KEY,
      v: "weekly",
      loading: "async",
      callback: callbackName,
      language: "zh-TW",
    });
    const script = document.createElement("script");
    script.src = `https://maps.googleapis.com/maps/api/js?${params.toString()}`;
    script.async = true;
    script.onerror = () => fail(new Error("Google Maps script failed to load"));
    document.head.appendChild(script);
  });
  return loading;
}
