"use client";

import { useEffect, useRef, useState } from "react";
import {
  armDetectors,
  feedLoudness,
  feedMotion,
  updateAmbient,
  type DetectorState,
  type MotionKind,
} from "@/lib/motionDetect";

/**
 * Phone sensors for 跟著做. Permissions and the microphone stream live at
 * module level so a rematch (which remounts the view) does not ask again.
 */
type Listener = (kind: MotionKind) => void;

interface SensorStatus {
  motion: "off" | "on" | "unsupported";
  mic: "off" | "on" | "denied";
}

let status: SensorStatus = { motion: "off", mic: "off" };
const statusListeners = new Set<(s: SensorStatus) => void>();
let detectors: DetectorState | null = null;
let armedAt = 0;
let fired = false;
let onDetect: Listener | null = null;
let ambient = 0.02;
let lastMotionEventAt = 0;
let motionAttached = false;
let micTimer: number | null = null;

/** Ignore the first moments of a command: the phone is still settling from the last one. */
const ARM_GRACE_MS = 300;

function setStatus(next: Partial<SensorStatus>) {
  status = { ...status, ...next };
  for (const l of statusListeners) l(status);
}

function detect(kind: MotionKind | null, t: number) {
  if (!kind || fired || !onDetect || t - armedAt < ARM_GRACE_MS) return;
  fired = true;
  onDetect(kind);
}

function onMotion(e: DeviceMotionEvent) {
  lastMotionEventAt = performance.now();
  if (!detectors) return;
  const t = performance.now();
  const a = e.acceleration;
  const g = e.accelerationIncludingGravity;
  const r = e.rotationRate;
  const kind = feedMotion(detectors, {
    t,
    accel: a && a.x != null && a.y != null && a.z != null ? { x: a.x, y: a.y, z: a.z } : null,
    gravity: g && g.x != null && g.y != null && g.z != null ? { x: g.x, y: g.y, z: g.z } : null,
    rotation:
      r && r.alpha != null && r.beta != null && r.gamma != null
        ? { alpha: r.alpha, beta: r.beta, gamma: r.gamma }
        : null,
  });
  detect(kind, t);
}

type PermissionFn = () => Promise<"granted" | "denied" | "default">;

async function enableMotion(): Promise<boolean> {
  if (typeof window === "undefined" || typeof DeviceMotionEvent === "undefined") {
    setStatus({ motion: "unsupported" });
    return false;
  }
  const request = (DeviceMotionEvent as unknown as { requestPermission?: PermissionFn }).requestPermission;
  if (typeof request === "function") {
    try {
      if ((await request()) !== "granted") {
        setStatus({ motion: "unsupported" });
        return false;
      }
    } catch {
      setStatus({ motion: "unsupported" });
      return false;
    }
  }
  if (!motionAttached) {
    window.addEventListener("devicemotion", onMotion);
    motionAttached = true;
  }
  // Desktops expose the API but never fire it: wait briefly for a real reading.
  const started = performance.now();
  await new Promise((resolve) => setTimeout(resolve, 1200));
  const ok = lastMotionEventAt >= started;
  setStatus({ motion: ok ? "on" : "unsupported" });
  return ok;
}

async function enableMic(): Promise<boolean> {
  if (status.mic === "on") return true;
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    setStatus({ mic: "denied" });
    return false;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    const Ctx =
      window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    await ctx.resume().catch(() => undefined);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    micTimer = window.setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      const level = Math.sqrt(sum / buf.length);
      ambient = updateAmbient(ambient, level);
      if (detectors) {
        detectors.ambient = ambient;
        detect(feedLoudness(detectors, performance.now(), level), performance.now());
      }
    }, 50);
    setStatus({ mic: "on" });
    return true;
  } catch {
    setStatus({ mic: "denied" });
    return false;
  }
}

/** Ask for motion + microphone (must be called from a tap). */
export async function enableFollowSensors(): Promise<SensorStatus> {
  const [motion] = await Promise.all([enableMotion(), enableMic()]);
  if (!motion) setStatus({ motion: "unsupported" });
  return status;
}

export function stopFollowMic() {
  if (micTimer !== null) window.clearInterval(micTimer);
  micTimer = null;
}

/**
 * Subscribe to sensor status, and arm the detectors whenever `armKey`
 * changes (a new command). `handler` fires at most once per armed command.
 */
export function useFollowSensors(armKey: string | null, handler: Listener) {
  const [current, setCurrent] = useState(status);
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    statusListeners.add(setCurrent);
    setCurrent(status);
    return () => {
      statusListeners.delete(setCurrent);
    };
  }, []);

  useEffect(() => {
    if (!armKey) {
      detectors = null;
      onDetect = null;
      return;
    }
    armedAt = performance.now();
    fired = false;
    detectors = armDetectors(armedAt, ambient);
    onDetect = (kind) => handlerRef.current(kind);
    return () => {
      detectors = null;
      onDetect = null;
    };
  }, [armKey]);

  return current;
}
