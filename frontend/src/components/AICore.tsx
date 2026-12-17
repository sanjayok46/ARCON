/** The animated core. Everything that moves in response to sound reads live audio data. */
import { useEffect, useRef } from "react";
import type { Assistant, CoreState } from "../assistant/controller";

const PALETTE: Record<CoreState, [number, number, number]> = {
  idle: [59, 130, 246],
  listening: [34, 211, 238],
  processing: [129, 140, 248],
  speaking: [56, 189, 248],
  interrupted: [251, 191, 36],
};

export function AICore({ assistant }: { assistant: Assistant }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const colour = [...PALETTE.idle];
    const bars = new Float32Array(96);
    let level = 0;
    let think = 0;
    let spin = 0;
    let last = performance.now();
    let frame = 0;

    const draw = (now: number) => {
      const dt = Math.min(50, now - last) / 1000;
      last = now;
      const state = assistant.getSnapshot().state;
      const ease = 1 - Math.exp(-dt * 10);
      PALETTE[state].forEach((c, i) => (colour[i] += (c - colour[i]) * ease * 0.7));
      const audible = state === "listening" || state === "speaking" || state === "idle";
      const raw = audible ? Math.min(1, assistant.level() * 6) : 0;
      const target = state === "idle" ? raw * 0.15 : raw;
      level += (target - level) * (1 - Math.exp(-dt * (target > level ? 30 : 8)));
      think += ((state === "processing" ? 1 : 0) - think) * ease * 0.6;
      spin += dt * (calm ? 0.05 : 0.15 + think * 2.2);

      const ratio = window.devicePixelRatio || 1;
      const size = canvas.clientWidth;
      if (canvas.width !== Math.round(size * ratio)) canvas.width = canvas.height = Math.round(size * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, size, size);
      const mid = size / 2;
      const unit = size / 400;
      const rgb = (a: number) => `rgba(${colour.map(Math.round).join(",")},${a})`;
      const breathe = calm ? 0 : Math.sin(now / 1400) * 0.025;

      const glow = ctx.createRadialGradient(mid, mid, 0, mid, mid, 190 * unit);
      glow.addColorStop(0, rgb(0.35 + level * 0.3));
      glow.addColorStop(0.45, rgb(0.07 + level * 0.1));
      glow.addColorStop(1, rgb(0));
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, size, size);

      const ring = (radius: number, width: number, alpha: number, start = 0, sweep = Math.PI * 2) => {
        ctx.beginPath();
        ctx.arc(mid, mid, radius * unit, start, start + sweep);
        ctx.strokeStyle = rgb(alpha);
        ctx.lineWidth = width * unit;
        ctx.stroke();
      };
      ctx.lineCap = "round";
      ring(176, 1, 0.14);
      for (let i = 0; i < 3; i++) ring(160, 2, 0.5, spin * 0.6 + (i * Math.PI * 2) / 3, 0.7);
      ring(98 + level * 18 + breathe * 100, 1.5, 0.45);

      // Radial waveform from the live samples (mic or ARCON's own voice).
      const wave = audible && state !== "idle" ? assistant.wave() : null;
      for (let i = 0; i < bars.length; i++) {
        const sample = wave ? Math.abs(wave[Math.floor((i / bars.length) * wave.length)]) : 0;
        // Without raw samples (browser voice) the bars follow the word-pulse level evenly.
        const value = wave ? Math.min(1, sample * 5) : level * 0.5;
        bars[i] += (value - bars[i]) * (1 - Math.exp(-dt * 20));
        const angle = (i / bars.length) * Math.PI * 2 - Math.PI / 2;
        const inner = 112 + level * 14;
        const length = 2 + bars[i] * 38 * (0.3 + level);
        ctx.beginPath();
        ctx.moveTo(mid + Math.cos(angle) * inner * unit, mid + Math.sin(angle) * inner * unit);
        ctx.lineTo(mid + Math.cos(angle) * (inner + length) * unit, mid + Math.sin(angle) * (inner + length) * unit);
        ctx.strokeStyle = rgb(0.25 + bars[i] * 0.75);
        ctx.lineWidth = 2.4 * unit;
        ctx.stroke();
      }

      // Thinking: counter-rotating arcs and orbiting points.
      if (think > 0.01) {
        for (let i = 0; i < 3; i++) {
          ring(74 - i * 11, 3, think * (0.8 - i * 0.2), spin * (i % 2 ? -1.7 : 1.3) + i * 2, 1.6);
          const a = -spin * 1.4 + (i * Math.PI * 2) / 3;
          ctx.beginPath();
          ctx.arc(mid + Math.cos(a) * 140 * unit, mid + Math.sin(a) * 140 * unit, 4 * unit, 0, Math.PI * 2);
          ctx.fillStyle = rgb(think);
          ctx.fill();
        }
      }

      const heart = (30 + level * 34 + breathe * 120) * unit;
      const core = ctx.createRadialGradient(mid, mid, 0, mid, mid, heart);
      core.addColorStop(0, "rgba(240,253,255,0.98)");
      core.addColorStop(0.4, rgb(0.95));
      core.addColorStop(1, rgb(0));
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(mid, mid, heart, 0, Math.PI * 2);
      ctx.fill();
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [assistant]);

  return <canvas ref={ref} aria-hidden className="block aspect-square w-full" />;
}
