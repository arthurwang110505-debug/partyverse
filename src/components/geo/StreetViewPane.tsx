"use client";
/// <reference types="google.maps" />

import { useEffect, useRef, useState } from "react";
import { hasGoogleMapsKey, loadStreetView, onGoogleMapsAuthFailure } from "@/lib/googleMaps";

export type StreetViewStatus = "loading" | "ready" | "unavailable";

interface Props {
  lat: number;
  lng: number;
  /** Starting camera direction in degrees. */
  heading: number;
  /** Slowly pan the camera so a passive TV audience sees all 360°. */
  autoRotate?: boolean;
  onStatus?: (status: StreetViewStatus) => void;
  className?: string;
}

/** Search radii (m): try close to the spot first, then widen. */
const SEARCH_RADII = [400, 2_000, 10_000];
/** Degrees per 50 ms frame: one full turn in about 75 s. */
const ROTATE_STEP = 0.24;
/** Pause auto-rotation for a moment after someone drags the view. */
const USER_PAUSE_MS = 6_000;

/**
 * A label-free Google Street View panorama: no address card, no road names,
 * no arrows to walk along — just the scene, so the location stays a puzzle.
 */
export function StreetViewPane({ lat, lng, heading, autoRotate = true, onStatus, className }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const panoRef = useRef<google.maps.StreetViewPanorama | null>(null);
  const pausedUntil = useRef(0);
  const [status, setStatus] = useState<StreetViewStatus>(hasGoogleMapsKey() ? "loading" : "unavailable");
  const statusCb = useRef(onStatus);
  statusCb.current = onStatus;

  useEffect(() => {
    statusCb.current?.(status);
  }, [status]);

  useEffect(() => onGoogleMapsAuthFailure(() => setStatus("unavailable")), []);

  useEffect(() => {
    if (!hasGoogleMapsKey()) {
      setStatus("unavailable");
      return;
    }
    let cancelled = false;
    setStatus("loading");
    (async () => {
      try {
        const lib = await loadStreetView();
        if (cancelled || !hostRef.current) return;
        const service = new lib.StreetViewService();
        let panoId: string | null = null;
        for (const radius of SEARCH_RADII) {
          try {
            const { data } = await service.getPanorama({
              location: { lat, lng },
              radius,
              preference: "nearest" as google.maps.StreetViewPreferenceString,
              // Official outdoor imagery only: user photo spheres can show captions.
              sources: ["google", "outdoor"] as google.maps.StreetViewSourceString[],
            });
            panoId = data.location?.pano ?? null;
            if (panoId) break;
          } catch {
            // ZERO_RESULTS at this radius: widen the search.
          }
          if (cancelled) return;
        }
        if (cancelled || !hostRef.current) return;
        if (!panoId) {
          setStatus("unavailable");
          return;
        }
        const options: google.maps.StreetViewPanoramaOptions = {
          pano: panoId,
          pov: { heading, pitch: 0 },
          zoom: 0,
          visible: true,
          addressControl: false,
          showRoadLabels: false,
          linksControl: false,
          clickToGo: false,
          panControl: false,
          zoomControl: false,
          fullscreenControl: false,
          motionTracking: false,
          motionTrackingControl: false,
          enableCloseButton: false,
          imageDateControl: false,
          disableDefaultUI: true,
          scrollwheel: false,
        };
        if (panoRef.current) {
          panoRef.current.setOptions(options);
        } else {
          panoRef.current = new lib.StreetViewPanorama(hostRef.current, options);
        }
        setStatus("ready");
      } catch {
        if (!cancelled) setStatus("unavailable");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [lat, lng, heading]);

  useEffect(() => {
    if (!autoRotate || status !== "ready") return;
    const id = window.setInterval(() => {
      const pano = panoRef.current;
      if (!pano || Date.now() < pausedUntil.current) return;
      const pov = pano.getPov();
      pano.setPov({ heading: (pov.heading + ROTATE_STEP) % 360, pitch: pov.pitch });
    }, 50);
    return () => window.clearInterval(id);
  }, [autoRotate, status]);

  return (
    <div
      ref={hostRef}
      className={className}
      onPointerDown={() => {
        pausedUntil.current = Date.now() + USER_PAUSE_MS;
      }}
      aria-label="街景畫面"
      role="img"
      data-status={status}
    />
  );
}
