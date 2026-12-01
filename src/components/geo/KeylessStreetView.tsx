"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PanoHit, PanoMeta, StreetViewLink } from "@/lib/streetviewKeyless";

export type KeylessStreetViewStatus = "loading" | "ready" | "unavailable";

interface Props {
  lat: number;
  lng: number;
  /** Starting compass bearing of the camera (degrees). */
  heading: number;
  onStatus?: (status: KeylessStreetViewStatus) => void;
  className?: string;
}

/*
 * Walkable 360° Street View without an API key — a WebGL port of the uploaded
 * WorldGuessr clone's StreetViewWebGL. The panorama is an equirectangular
 * image cut into 512 px tiles (served by /api/sv/tile); each tile is drawn as a
 * patch of a sphere around the camera, sharper zoom levels stream in for
 * whatever you're looking at, and the arrow ring steps to neighbouring
 * panoramas along the road.
 *
 * TV-friendly extras: the camera slowly turns on its own when nobody touches
 * it, ←/→ turn, ↑ walks the way you face, and "回到起點" jumps back.
 */

const TILE = 512;
const PI = Math.PI;
const TAU = 2 * PI;
const D2R = PI / 180;
/** Horizontal field of view limits. */
const HFOV_MAX = 105 * D2R;
const HFOV_MIN = 14 * D2R;
/** Give up and let the host fall back to photos after this long without pixels. */
const FIRST_PIXELS_TIMEOUT_MS = 14_000;
/** Idle auto-turn: radians per second, and how long after input it resumes. */
const IDLE_TURN = 0.08;
const IDLE_RESUME_MS = 7_000;
const MAX_INFLIGHT = 12;
const MAX_ZOOM = 4;

interface TileMeta {
  key: string;
  z: number;
  x: number;
  y: number;
  /** θ0, θ1, φ0, φ1 of the patch. */
  ang: [number, number, number, number];
  /** Used fraction of the 512 px texture (edge tiles are partial). */
  uv: [number, number];
  /** Patch centre direction and angular radius, for culling. */
  dir: [number, number, number];
  rad: number;
}

interface Layout {
  maxZ: number;
  levels: { w: number; h: number }[];
  meta: TileMeta[][];
}

function makeLayout(baseW: number, baseH: number, maxZ: number): Layout {
  const levels: Layout["levels"] = [];
  const meta: TileMeta[][] = [];
  for (let z = 0; z <= maxZ; z++) {
    const w = baseW * 2 ** z;
    const h = baseH * 2 ** z;
    const cols = Math.ceil(w / TILE);
    const rows = Math.ceil(h / TILE);
    levels.push({ w, h });
    const tiles: TileMeta[] = [];
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const px1 = Math.min((x + 1) * TILE, w);
        const py1 = Math.min((y + 1) * TILE, h);
        const th0 = ((x * TILE) / w - 0.5) * TAU;
        const th1 = (px1 / w - 0.5) * TAU;
        const ph0 = (0.5 - (y * TILE) / h) * PI;
        const ph1 = (0.5 - py1 / h) * PI;
        const thC = (th0 + th1) / 2;
        const phC = (ph0 + ph1) / 2;
        tiles.push({
          key: `${z}/${x}/${y}`,
          z,
          x,
          y,
          ang: [th0, th1, ph0, ph1],
          uv: [(px1 - x * TILE) / TILE, (py1 - y * TILE) / TILE],
          dir: [Math.cos(phC) * Math.sin(thC), Math.sin(phC), -Math.cos(phC) * Math.cos(thC)],
          rad: Math.hypot(((th1 - th0) / 2) * Math.cos(phC), (ph0 - ph1) / 2) * 1.18 + 0.03,
        });
      }
    }
    meta.push(tiles);
  }
  return { maxZ, levels, meta };
}

const VS = `
attribute vec2 a;
uniform vec4 uAng;
uniform vec2 uUV;
uniform mat4 uVP;
uniform float uYawOff;
varying vec2 vUV;
void main() {
  float th = mix(uAng.x, uAng.y, a.x) + uYawOff;
  float ph = mix(uAng.z, uAng.w, a.y);
  vUV = a * uUV;
  gl_Position = uVP * vec4(cos(ph) * sin(th), sin(ph), -cos(ph) * cos(th), 1.0);
}`;
const FS = `
precision mediump float;
uniform sampler2D uTex;
varying vec2 vUV;
void main() { gl_FragColor = vec4(texture2D(uTex, vUV).rgb, 1.0); }`;

const norm360 = (deg: number) => ((deg % 360) + 360) % 360;
/** Signed difference a − b in (−180, 180]. */
const angleDiff = (a: number, b: number) => ((a - b + 540) % 360) - 180;

export function KeylessStreetView({ lat, lng, heading, onStatus, className }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [startPano, setStartPano] = useState<string | null>(null);
  const [pano, setPano] = useState<string | null>(null);
  const [links, setLinks] = useState<StreetViewLink[]>([]);
  const [status, setStatus] = useState<KeylessStreetViewStatus>("loading");
  const [stepping, setStepping] = useState(false);
  const [steps, setSteps] = useState(0);
  const [bearing, setBearing] = useState(norm360(heading));
  const statusCb = useRef(onStatus);
  statusCb.current = onStatus;
  /** Camera state, read by the render loop. Yaw is a compass bearing in radians. */
  const cam = useRef({ yaw: heading * D2R, pitch: -0.03, fov: 1, fovT: 1, fovMin: 0.25, fovMax: 1.5, aspect: 1.6, cssW: 800, cssH: 450, vYaw: 0, vPitch: 0 });
  const lastInput = useRef(0);
  const everReady = useRef(false);
  /** Panorama to fall back to if a step's panorama fails to load. */
  const prevPano = useRef<string | null>(null);

  useEffect(() => {
    statusCb.current?.(status);
  }, [status]);

  // 1. Find the panorama nearest to the location.
  useEffect(() => {
    const ctrl = new AbortController();
    let cancelled = false;
    everReady.current = false;
    setStatus("loading");
    setStartPano(null);
    setPano(null);
    setSteps(0);
    cam.current.yaw = heading * D2R;
    cam.current.pitch = -0.03;
    const timer = window.setTimeout(() => ctrl.abort(), FIRST_PIXELS_TIMEOUT_MS);
    fetch(`/api/sv/lookup?lat=${lat}&lng=${lng}`, { signal: ctrl.signal })
      .then((res) => (res.ok ? (res.json() as Promise<PanoHit>) : null))
      .then((hit) => {
        if (cancelled) return;
        if (!hit?.panoid) return setStatus("unavailable");
        setStartPano(hit.panoid);
        setPano(hit.panoid);
      })
      .catch(() => {
        if (!cancelled) setStatus("unavailable");
      })
      .finally(() => window.clearTimeout(timer));
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [lat, lng, heading]);

  const stepTo = useCallback(
    (next: string) => {
      lastInput.current = Date.now();
      prevPano.current = pano;
      setStepping(true);
      setSteps((n) => n + 1);
      setPano(next);
    },
    [pano],
  );

  const backToStart = useCallback(() => {
    if (!startPano) return;
    lastInput.current = Date.now();
    setSteps(0);
    setPano(startPano);
  }, [startPano]);

  // Keyboard: ←/→ turn, ↑ walk towards the facing direction.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        lastInput.current = Date.now();
        cam.current.vYaw = event.key === "ArrowLeft" ? -1.6 : 1.6;
        event.preventDefault();
      } else if (event.key === "ArrowUp" && links.length) {
        const facing = norm360(cam.current.yaw / D2R);
        const best = [...links].sort((a, b) => Math.abs(angleDiff(a.bearingDeg, facing)) - Math.abs(angleDiff(b.bearingDeg, facing)))[0];
        if (Math.abs(angleDiff(best.bearingDeg, facing)) < 70) stepTo(best.panoid);
        event.preventDefault();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [links, stepTo]);

  // 2. Render the current panorama.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !pano) return;
    const panoid = pano;
    let destroyed = false;
    const gl = canvas.getContext("webgl", { antialias: true, alpha: false, preserveDrawingBuffer: false });
    if (!gl) {
      setStatus("unavailable");
      return;
    }

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      return sh;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    gl.useProgram(prog);
    const uAng = gl.getUniformLocation(prog, "uAng");
    const uUV = gl.getUniformLocation(prog, "uUV");
    const uVP = gl.getUniformLocation(prog, "uVP");
    const uYawOff = gl.getUniformLocation(prog, "uYawOff");
    const aPos = gl.getAttribLocation(prog, "a");
    gl.enableVertexAttribArray(aPos);
    gl.uniform1i(gl.getUniformLocation(prog, "uTex"), 0);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.clearColor(0.06, 0.09, 0.16, 1);

    const meshes = new Map<number, { vb: WebGLBuffer; ib: WebGLBuffer; count: number }>();
    const meshFor = (z: number) => {
      const n = Math.max(8, 48 >> z);
      const hit = meshes.get(n);
      if (hit) return hit;
      const verts = new Float32Array((n + 1) * (n + 1) * 2);
      let vi = 0;
      for (let j = 0; j <= n; j++) {
        for (let i = 0; i <= n; i++) {
          verts[vi++] = i / n;
          verts[vi++] = j / n;
        }
      }
      const idx = new Uint16Array(n * n * 6);
      let ii = 0;
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const p = j * (n + 1) + i;
          idx.set([p, p + 1, p + n + 1, p + 1, p + n + 2, p + n + 1], ii);
          ii += 6;
        }
      }
      const vb = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, vb);
      gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
      const ib = gl.createBuffer()!;
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
      const mesh = { vb, ib, count: idx.length };
      meshes.set(n, mesh);
      return mesh;
    };

    const resize = () => {
      const c = cam.current;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      c.cssW = Math.max(1, rect.width);
      c.cssH = Math.max(1, rect.height);
      canvas.width = Math.round(c.cssW * dpr);
      canvas.height = Math.round(c.cssH * dpr);
      c.aspect = canvas.width / canvas.height;
      // fov is vertical; derive its limits from the horizontal limits.
      c.fovMax = c.aspect >= 1 ? 2 * Math.atan(Math.tan(HFOV_MAX / 2) / c.aspect) : HFOV_MAX;
      c.fovMin = c.aspect >= 1 ? 2 * Math.atan(Math.tan(HFOV_MIN / 2) / c.aspect) : HFOV_MIN;
      c.fov = Math.min(c.fovMax, Math.max(c.fovMin, c.fov));
      c.fovT = Math.min(c.fovMax, Math.max(c.fovMin, c.fovT));
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    let layout: Layout | null = null;
    let panoHeading = 0;
    const loaded: Map<string, { tex: WebGLTexture; meta: TileMeta }>[] = [];
    const dead = new Set<string>();
    const inflight = new Set<string>();
    const uploads: { img: HTMLImageElement; meta: TileMeta }[] = [];
    let baseLoaded = 0;
    /** The base layer of this panorama is on screen. */
    let shown = false;
    const failed = () => {
      if (destroyed || shown) return;
      if (!everReady.current) return setStatus("unavailable");
      // A step went nowhere: stay where we were.
      setStepping(false);
      setSteps((n) => Math.max(0, n - 1));
      if (prevPano.current && prevPano.current !== panoid) setPano(prevPano.current);
    };

    const applyLayout = (baseW: number, baseH: number, maxZ: number, headingDeg: number) => {
      panoHeading = headingDeg * D2R;
      layout = makeLayout(baseW, baseH, Math.min(MAX_ZOOM, maxZ));
      for (let z = 0; z <= layout.maxZ; z++) loaded.push(new Map());
    };

    fetch(`/api/sv/meta?id=${encodeURIComponent(panoid)}`)
      .then((res) => (res.ok ? (res.json() as Promise<PanoMeta>) : null))
      .then((meta) => {
        if (destroyed) return;
        applyLayout(meta?.baseW || 416, meta?.baseH || 208, meta?.maxZ ?? 3, meta?.headingDeg ?? 0);
        setLinks(meta?.links ?? []);
      })
      .catch(() => {
        if (destroyed) return;
        applyLayout(416, 208, 3, 0);
        setLinks([]);
      });

    const startLoad = (m: TileMeta) => {
      inflight.add(m.key);
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.decoding = "async";
      img.onload = () => {
        if (!destroyed) uploads.push({ img, meta: m });
      };
      img.onerror = () => {
        inflight.delete(m.key);
        dead.add(m.key);
        if (m.z === 0 && layout && (layout as Layout).meta[0].every((t) => dead.has(t.key))) failed();
      };
      img.src = `/api/sv/tile?panoid=${encodeURIComponent(panoid)}&z=${m.z}&x=${m.x}&y=${m.y}`;
    };

    // Pointer input: drag to look, pinch / wheel / double-click to zoom.
    const pointers = new Map<number, { x: number; y: number }>();
    const flick: { t: number; y: number; p: number }[] = [];
    let pinch0 = 0;
    let pinchFov0 = 1;
    const clampPitch = (p: number) => Math.min(1.45, Math.max(-1.45, p));
    const onDown = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      lastInput.current = Date.now();
      cam.current.vYaw = cam.current.vPitch = 0;
      flick.length = 0;
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch0 = Math.hypot(a.x - b.x, a.y - b.y);
        pinchFov0 = cam.current.fovT;
      }
    };
    const onMove = (e: PointerEvent) => {
      const p = pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      lastInput.current = Date.now();
      const c = cam.current;
      if (pointers.size === 2 && pinch0 > 10) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d > 20) c.fovT = Math.min(c.fovMax, Math.max(c.fovMin, 2 * Math.atan((Math.tan(pinchFov0 / 2) * pinch0) / d)));
        return;
      }
      if (pointers.size !== 1) return;
      const kx = (2 * Math.atan(Math.tan(c.fov / 2) * c.aspect)) / c.cssW;
      const ky = c.fov / c.cssH;
      c.yaw -= dx * kx;
      c.pitch = clampPitch(c.pitch + dy * ky);
      flick.push({ t: e.timeStamp, y: -dx * kx, p: dy * ky });
      while (flick.length && e.timeStamp - flick[0].t > 100) flick.shift();
    };
    const onUp = (e: PointerEvent) => {
      if (!pointers.delete(e.pointerId) || pointers.size) return;
      while (flick.length && e.timeStamp - flick[0].t > 100) flick.shift();
      const dur = flick.length ? (e.timeStamp - flick[0].t) / 1000 : 0;
      if (dur > 0.03) {
        cam.current.vYaw = flick.reduce((s, f) => s + f.y, 0) / dur;
        cam.current.vPitch = flick.reduce((s, f) => s + f.p, 0) / dur;
      }
      flick.length = 0;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      lastInput.current = Date.now();
      const c = cam.current;
      const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      c.fovT = Math.min(c.fovMax, Math.max(c.fovMin, c.fovT * Math.exp(dy * 0.0014)));
    };
    const onDbl = () => {
      lastInput.current = Date.now();
      cam.current.fovT = Math.max(cam.current.fovMin, cam.current.fovT * 0.6);
    };
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("dblclick", onDbl);

    const vp = new Float32Array(16);
    let last = performance.now();
    let reported = -1;
    let raf = 0;
    const timeout = window.setTimeout(() => {
      if (baseLoaded === 0) failed();
    }, FIRST_PIXELS_TIMEOUT_MS);

    const tick = (now: number) => {
      if (destroyed) return;
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const c = cam.current;

      if (pointers.size === 0) {
        if (Math.abs(c.vYaw) > 0.001 || Math.abs(c.vPitch) > 0.001) {
          c.yaw += c.vYaw * dt;
          c.pitch = clampPitch(c.pitch + c.vPitch * dt);
          const decay = Math.exp(-6 * dt);
          c.vYaw *= decay;
          c.vPitch *= decay;
        } else if (Date.now() - lastInput.current > IDLE_RESUME_MS) {
          c.yaw += IDLE_TURN * dt;
          c.pitch += (-0.03 - c.pitch) * Math.min(1, dt);
        }
      }
      c.fov += (c.fovT - c.fov) * Math.min(1, dt * 12);

      const bearingNow = norm360(c.yaw / D2R);
      if (Math.abs(angleDiff(bearingNow, reported)) > 1) {
        reported = bearingNow;
        setBearing(bearingNow);
      }

      // View-projection matrix from the camera basis.
      const cy = Math.cos(c.yaw), sy = Math.sin(c.yaw), cp = Math.cos(c.pitch), sp = Math.sin(c.pitch);
      const R = [cy, 0, sy];
      const U = [-sp * sy, cp, sp * cy];
      const F = [cp * sy, sp, -cp * cy];
      const f = 1 / Math.tan(c.fov / 2);
      const near = 0.05, far = 4000;
      const p22 = (far + near) / (near - far), p32 = (2 * far * near) / (near - far);
      vp.set([
        (f / c.aspect) * R[0], f * U[0], -p22 * F[0], F[0],
        (f / c.aspect) * R[1], f * U[1], -p22 * F[1], F[1],
        (f / c.aspect) * R[2], f * U[2], -p22 * F[2], F[2],
        0, 0, p32, 0,
      ]);

      for (let i = 0; i < 3 && uploads.length; i++) {
        const { img, meta } = uploads.shift()!;
        inflight.delete(meta.key);
        const tex = gl.createTexture();
        if (!tex) continue;
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        loaded[meta.z]?.set(meta.key, { tex, meta });
        if (meta.z === 0) baseLoaded++;
      }
      if (!shown && layout && baseLoaded > 0 && loaded[0].size === (layout as Layout).meta[0].length) {
        shown = true;
        everReady.current = true;
        setStatus("ready");
        setStepping(false);
      }

      if (!layout) return;
      const L = layout as Layout;
      const need = 0.72 * canvas.height * (PI / c.fov);
      let zoom = 0;
      while (zoom < L.maxZ && L.levels[zoom].h < need) zoom++;

      // Camera forward in panorama space, for culling high-zoom tiles.
      const hc = Math.cos(panoHeading), hs = Math.sin(panoHeading);
      const cf = [hc * F[0] + hs * F[2], F[1], -hs * F[0] + hc * F[2]];
      const ty = Math.tan(c.fov / 2);
      const halfView = Math.atan(Math.hypot(ty * c.aspect, ty));
      const angTo = (m: TileMeta) => Math.acos(Math.max(-1, Math.min(1, m.dir[0] * cf[0] + m.dir[1] * cf[1] + m.dir[2] * cf[2])));

      const jobs: { meta: TileMeta; pri: number }[] = [];
      for (let z = 0; z <= Math.min(2, L.maxZ); z++) {
        for (const m of L.meta[z]) if (!loaded[z].has(m.key) && !dead.has(m.key) && !inflight.has(m.key)) jobs.push({ meta: m, pri: z });
      }
      for (let z = 3; z <= Math.min(zoom, L.maxZ); z++) {
        for (const m of L.meta[z]) {
          if (loaded[z].has(m.key) || dead.has(m.key) || inflight.has(m.key)) continue;
          const ang = angTo(m);
          if (ang < halfView + m.rad) jobs.push({ meta: m, pri: 10 + z * 10 + ang });
        }
      }
      jobs.sort((a, b) => a.pri - b.pri);
      for (const job of jobs) {
        if (inflight.size >= MAX_INFLIGHT) break;
        startLoad(job.meta);
      }

      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniformMatrix4fv(uVP, false, vp);
      gl.uniform1f(uYawOff, panoHeading);
      for (let z = 0; z <= Math.min(zoom, L.maxZ); z++) {
        const tiles = loaded[z];
        if (!tiles?.size) continue;
        const mesh = meshFor(z);
        gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vb);
        gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ib);
        for (const rec of tiles.values()) {
          if (z >= 3 && angTo(rec.meta) >= halfView + rec.meta.rad) continue;
          gl.bindTexture(gl.TEXTURE_2D, rec.tex);
          gl.uniform4fv(uAng, rec.meta.ang);
          gl.uniform2fv(uUV, rec.meta.uv);
          gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
        }
      }
    };
    raf = requestAnimationFrame(tick);

    return () => {
      destroyed = true;
      cancelAnimationFrame(raf);
      window.clearTimeout(timeout);
      ro.disconnect();
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("dblclick", onDbl);
      for (const tiles of loaded) for (const rec of tiles.values()) gl.deleteTexture(rec.tex);
      for (const m of meshes.values()) {
        gl.deleteBuffer(m.vb);
        gl.deleteBuffer(m.ib);
      }
      gl.deleteProgram(prog);
    };
  }, [pano]);

  const ready = status === "ready";
  return (
    <div className={`select-none overflow-hidden bg-slate-900 ${className ?? "relative h-full w-full"}`} data-status={status}>
      <canvas ref={canvasRef} className="absolute inset-0 block h-full w-full cursor-grab touch-none active:cursor-grabbing" aria-label="360 度街景，拖曳環顧、點箭頭前進" />

      {ready && (
        <>
          <Compass bearing={bearing} />
          {links.length > 0 && <MoveRing links={links} bearing={bearing} onStep={stepTo} disabled={stepping} />}
          <div className="absolute bottom-3 left-3 flex items-center gap-2">
            {steps > 0 && (
              <button
                type="button"
                onClick={backToStart}
                className="rounded-full border border-white/20 bg-black/60 px-3 py-1.5 text-xs font-bold text-white backdrop-blur hover:bg-black/80"
              >
                ↩ 回到起點
              </button>
            )}
            <span className="rounded-full bg-black/55 px-3 py-1 text-xs text-white/70 backdrop-blur">
              🚶 {steps} 步 · 拖曳環顧 · 點箭頭前進
            </span>
          </div>
          <span className="pointer-events-none absolute bottom-3 right-3 rounded-full bg-black/55 px-3 py-1 text-[10px] text-white/60">
            影像 © Google
          </span>
        </>
      )}
      {stepping && ready && (
        <div className="pointer-events-none absolute inset-x-0 top-14 flex justify-center">
          <span className="rounded-full bg-black/60 px-3 py-1 text-xs text-white/80">前進中…</span>
        </div>
      )}
    </div>
  );
}

const CARDINALS = [
  { deg: 0, label: "N" },
  { deg: 45, label: "NE" },
  { deg: 90, label: "E" },
  { deg: 135, label: "SE" },
  { deg: 180, label: "S" },
  { deg: 225, label: "SW" },
  { deg: 270, label: "W" },
  { deg: 315, label: "NW" },
];

function Compass({ bearing }: { bearing: number }) {
  return (
    <div className="pointer-events-none absolute left-1/2 top-3 h-8 w-64 -translate-x-1/2 overflow-hidden rounded-full border border-white/15 bg-black/55 backdrop-blur">
      {CARDINALS.map((c) => {
        const diff = angleDiff(c.deg, bearing);
        if (Math.abs(diff) > 100) return null;
        return (
          <span
            key={c.label}
            style={{ left: `${50 + (diff / 95) * 46}%` }}
            className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 ${
              c.label === "N" ? "text-sm font-black text-red-400" : c.label.length === 1 ? "text-xs font-bold text-white" : "text-[10px] text-white/60"
            }`}
          >
            {c.label}
          </span>
        );
      })}
      <span className="absolute left-1/2 top-0 h-1.5 w-0.5 -translate-x-1/2 bg-amber-300" />
    </div>
  );
}

function MoveRing({
  links,
  bearing,
  onStep,
  disabled,
}: {
  links: StreetViewLink[];
  bearing: number;
  onStep: (panoid: string) => void;
  disabled: boolean;
}) {
  return (
    <div className="absolute bottom-12 left-1/2 h-28 w-28 -translate-x-1/2 rounded-full border border-white/20 bg-black/40 backdrop-blur-sm">
      <span className="absolute inset-0 grid place-items-center text-[10px] font-bold tracking-widest text-white/50">MOVE</span>
      {links.slice(0, 6).map((link) => {
        const rel = angleDiff(link.bearingDeg, bearing);
        const rad = (rel - 90) * D2R;
        return (
          <button
            key={link.panoid}
            type="button"
            disabled={disabled}
            onClick={() => onStep(link.panoid)}
            aria-label="沿著道路前進"
            style={{ transform: `translate(${Math.cos(rad) * 40}px, ${Math.sin(rad) * 40}px) rotate(${rel}deg)` }}
            className="absolute left-1/2 top-1/2 -ml-[18px] -mt-[18px] grid h-9 w-9 place-items-center rounded-full border border-sky-300/70 bg-sky-500/90 text-lg font-black text-white shadow-lg transition hover:scale-110 hover:bg-sky-300 hover:text-slate-950 disabled:opacity-50"
          >
            ▲
          </button>
        );
      })}
    </div>
  );
}
