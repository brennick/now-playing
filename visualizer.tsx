import type { PanelProps } from "@infinitary/contracts";
import { useEffect, useRef, useState } from "react";
import type { Levels } from "./sound";

/** What the ribbon is doing about Sound sync, for the line under its switch. */
export type Listening = "resting" | "reduced" | "starting" | "live" | "quiet";

/**
 * Follows Music's bass, middle and treble while `sync` is on; otherwise, and whenever no sound
 * arrives, simulated from playback state.
 */
export default function Visualizer({
  playing,
  collapsed,
  sync,
  invoke,
  onListening,
}: {
  playing: boolean;
  collapsed: boolean;
  sync: boolean;
  invoke: PanelProps["invoke"];
  onListening: (state: Listening) => void;
  theme: unknown;
}) {
  const app = useRef({ invoke, onListening });
  app.current = { invoke, onListening };
  const element = useRef<SVGSVGElement>(null);
  const frame = useRef<{ t: number; level: number; bands: number[] | null }>({
    t: 5.05,
    level: playing ? 1 : 0,
    bands: null,
  });
  const [picture, setPicture] = useState(frame.current);
  const [width, setWidth] = useState(300);
  useEffect(() => {
    const el = element.current;
    if (!el) return;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    let visible = false, last = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let listening = false, asking = false, gone = false;
    const hear = () => {
      if (!sync || !playing || asking) return;
      listening = true;
      asking = true;
      void (app.current.invoke("levels", null) as Promise<Levels>).then(
        (got) => {
          asking = false;
          if (gone || !listening) return;
          const live = got?.state === "live";
          frame.current.bands = live ? [got.bass ?? 0, got.middle ?? 0, got.treble ?? 0] : null;
          app.current.onListening(live ? "live" : got?.state === "quiet" ? "quiet" : "starting");
        },
        () => { asking = false; frame.current.bands = null; },
      );
    };
    const rest = (state: Listening) => {
      frame.current.bands = null;
      app.current.onListening(state);
      if (!listening) return;
      listening = false;
      void app.current.invoke("rest", null);
    };
    const stop = () => { if (timer !== undefined) clearTimeout(timer); timer = undefined; last = 0; };
    const allowed = () => visible && !collapsed && !document.hidden;
    const draw = () => setPicture({ ...frame.current });
    const tick = () => {
      timer = undefined;
      if (!allowed() || motion.matches) return;
      const now = performance.now();
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0.05;
      last = now;
      hear();
      frame.current.t += dt;
      frame.current.level = playing ? Math.min(1, frame.current.level + dt * 3) : Math.max(0, frame.current.level - dt * 1.8);
      draw();
      if (playing || frame.current.level > 0) timer = setTimeout(tick, 50);
      else last = 0;
    };
    const wake = () => {
      stop();
      if (!allowed()) return rest("resting");
      if (motion.matches) rest("reduced");
      else if (!playing) rest("resting");
      if (motion.matches) { frame.current.t = 5.05; frame.current.level = playing ? 1 : 0; draw(); }
      else if (playing || frame.current.level > 0) tick();
      else draw();
    };
    const intersection = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; wake(); });
    intersection.observe(el);
    const resize = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width || 300));
    resize.observe(el);
    document.addEventListener("visibilitychange", wake);
    motion.addEventListener("change", wake);
    return () => { gone = true; rest("resting"); stop(); intersection.disconnect(); resize.disconnect(); document.removeEventListener("visibilitychange", wake); motion.removeEventListener("change", wake); };
  }, [playing, collapsed, sync]);
  const t = picture.t * (0.55 + 0.45 * 50 / 60);
  const k = Math.min(1.15, 0.55 + 0.45 * 50 / 60);
  const breath = 0.82 + 0.18 * Math.sin(t * 0.7);
  // Real levels size the two waves (bass the long one, middle the short one) and treble adds a
  // fine third one; all three stay inside the 40 px the simulated motion uses.
  const [bass, middle, treble] = picture.bands ?? [];
  const long = picture.bands ? 0.68 * (0.15 + 0.85 * bass) : 0.68 * breath;
  const short = picture.bands ? 0.36 * (0.15 + 0.85 * middle) : 0.36 * breath;
  const fine = picture.bands ? 0.1 * treble : 0;
  const edge = (x: number, a: number) => 20 + (Math.sin(x * 0.0135 - t * 0.85 + a * 1.5) * long + Math.sin(x * 0.0262 + t * 0.52 + a * 2.6) * short + Math.sin(x * 0.09 - t * 3.1 + a * 2) * fine) * 18 * k * picture.level;
  return <svg ref={element} aria-hidden="true" width="100%" height="40" viewBox={`0 0 ${width} 40`} preserveAspectRatio="none" style={{ display: "block" }}>
    {Array.from({ length: 15 }, (_, i) => {
      const u = i / 14;
      const points: string[] = [];
      for (let x = 0; x < width; x += 6) points.push(`${x},${edge(x, 0) * (1 - u) + edge(x, 1) * u}`);
      points.push(`${width},${edge(width, 0) * (1 - u) + edge(width, 1) * u}`);
      const alpha = (0.2 + 0.7 * u * u) * (0.3 + 0.7 * picture.level) + (i === 0 ? 0.25 : 0);
      const tone = `color-mix(in srgb, var(--accent-strong) ${(1 - u) * 100}%, var(--accent))`;
      const color = `color-mix(in srgb, var(--idle) ${(1 - picture.level) * 100}%, ${tone})`;
      return <polyline key={i} points={points.join(" ")} fill="none" stroke={color} opacity={alpha} strokeWidth="1" />;
    })}
  </svg>;
}
