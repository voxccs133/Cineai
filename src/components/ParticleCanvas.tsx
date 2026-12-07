import { useEffect, useRef } from 'react';

interface ParticleCanvasProps {
  isPlaying: boolean;
  density?: number;
  className?: string;
}

interface DustParticle {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  alpha: number;
  phase: number;
  warm: boolean;
}

export function ParticleCanvas({
  isPlaying,
  density = 32,
  className = '',
}: ParticleCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const playingRef = useRef(isPlaying);
  playingRef.current = isPlaying;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    let width = 640;
    let height = 360;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      width = Math.max(160, Math.round(rect.width * dpr));
      height = Math.max(160, Math.round(rect.height * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
    };
    resize();

    const particles: DustParticle[] = Array.from({ length: density }, (_, i) => ({
      x: Math.random(),
      y: Math.random(),
      r: 0.7 + Math.random() * 1.9,
      vx: (Math.random() - 0.5) * 0.008,
      vy: -(0.004 + Math.random() * 0.011),
      alpha: 0.08 + Math.random() * 0.24,
      phase: (i * 1.37) % (Math.PI * 2),
      warm: i % 3 === 0,
    }));

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    let rafId = 0;
    let lastTs = performance.now();

    const render = (now: number) => {
      const dt = Math.min(0.08, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      ctx.clearRect(0, 0, width, height);

      for (const p of particles) {
        if (playingRef.current) {
          p.x += p.vx * dt + Math.sin(now * 0.00045 + p.phase) * 0.002 * dt;
          p.y += p.vy * dt;
          if (p.y < -0.04) {
            p.y = 1.04;
            p.x = Math.random();
          }
          if (p.x < -0.04) p.x = 1.04;
          if (p.x > 1.04) p.x = -0.04;
        }

        const twinkle = 0.6 + 0.4 * Math.sin(now * 0.0011 + p.phase);
        const a = p.alpha * twinkle;
        const px = p.x * width;
        const py = p.y * height;

        ctx.beginPath();
        ctx.arc(px, py, p.r, 0, Math.PI * 2);
        ctx.fillStyle = p.warm
          ? `rgba(255, 226, 200, ${a.toFixed(3)})`
          : `rgba(255, 255, 255, ${a.toFixed(3)})`;
        ctx.fill();
      }

      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);

    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [density]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 h-full w-full ${className}`}
    />
  );
}
