"use client";

import { useEffect, useRef, type RefObject } from "react";

/**
 * The tutor's face: a glassy orb of colour blobs that swirl and swell with the
 * voice. `level` is a 0-1 loudness read every frame (from a Web Audio
 * analyser), so the orb moves with the actual speech rather than a loop.
 * `mode` changes the motion: idle breathes, thinking spins, speaking pulses.
 */

export type OrbMode = "idle" | "thinking" | "speaking";

const BLOBS = [
  { c: [255, 68, 16], sx: 0.9, sy: 1.3, p: 0.0, r: 0.62 }, // ember
  { c: [214, 255, 46], sx: 1.4, sy: 0.8, p: 2.1, r: 0.5 }, // volt
  { c: [255, 92, 168], sx: 1.1, sy: 1.7, p: 4.2, r: 0.55 }, // pink
  { c: [150, 120, 255], sx: 1.7, sy: 1.0, p: 1.2, r: 0.48 }, // violet
];

export function Orb({
  size,
  level,
  mode,
  className = "",
}: {
  size: number;
  level: RefObject<number>;
  mode: OrbMode;
  className?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const modeRef = useRef(mode);
  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    el.width = size * dpr;
    el.height = size * dpr;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    const R = size / 2;
    let t = Math.random() * 10;
    let smoothed = 0;
    let last = performance.now();
    let raf = 0;

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const m = modeRef.current;
      const target = m === "speaking" ? Math.min(1, (level.current ?? 0) * 1.6) : m === "thinking" ? 0.35 : 0.12;
      smoothed += (target - smoothed) * Math.min(1, dt * (target > smoothed ? 14 : 5));
      const lvl = smoothed;
      t += dt * (m === "thinking" ? 3.2 : 0.55 + lvl * 2.4);

      ctx.clearRect(0, 0, size, size);
      ctx.save();
      ctx.beginPath();
      ctx.arc(R, R, R, 0, Math.PI * 2);
      ctx.clip();

      const base = ctx.createRadialGradient(R, R * 0.8, 0, R, R, R);
      base.addColorStop(0, "#1c1b18");
      base.addColorStop(1, "#050504");
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, size, size);

      ctx.globalCompositeOperation = "lighter";
      ctx.filter = `blur(${Math.max(2, R * 0.2)}px)`;
      for (const b of BLOBS) {
        const orbit = R * (0.34 + lvl * 0.16);
        const x = R + Math.cos(t * b.sx + b.p) * orbit;
        const y = R + Math.sin(t * b.sy + b.p) * orbit;
        const rad = R * (b.r + lvl * 0.32 + Math.sin(t * 1.3 + b.p) * 0.05);
        const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
        const [r, gg, bb] = b.c;
        g.addColorStop(0, `rgba(${r},${gg},${bb},${0.75 + lvl * 0.25})`);
        g.addColorStop(1, `rgba(${r},${gg},${bb},0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, rad, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.filter = "none";
      ctx.globalCompositeOperation = "source-over";

      // Glass: a soft specular highlight and an inner rim.
      const spec = ctx.createRadialGradient(R * 0.7, R * 0.55, 0, R * 0.7, R * 0.55, R * 0.7);
      spec.addColorStop(0, "rgba(255,255,255,0.35)");
      spec.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = spec;
      ctx.fillRect(0, 0, size, size);
      ctx.restore();

      ctx.beginPath();
      ctx.arc(R, R, R - 0.75, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255,255,255,${0.18 + lvl * 0.25})`;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      el.style.transform = `scale(${1 + lvl * 0.08})`;
      el.style.boxShadow = `0 0 ${12 + lvl * 40}px ${lvl * 8}px rgba(255,92,80,${0.18 + lvl * 0.35})`;
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [size, level]);

  return (
    <canvas
      ref={canvas}
      aria-hidden
      className={`rounded-full transition-transform ${className}`}
      style={{ width: size, height: size }}
    />
  );
}
