import type { PanelProps } from "@infinitary/contracts";
import { useEffect, useRef, useState } from "react";
import { type Bars, barCount, barPaths, capsUp, frameMs, HEIGHT, ribbonLines, stepBars, type Style, tracePath } from "./shapes";
import type { Levels } from "./sound";

export type Listening = "resting" | "reduced" | "starting" | "live" | "quiet";

/**
 * Only a visible, moving visualizer can request levels. Without fresh readings,
 * motion follows playback state instead of the audio signal.
 */
export default function Visualizer({
  style,
  playing,
  collapsed,
  sync,
  invoke,
  onListening,
}: {
  style: Style;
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
  const frame = useRef<{ t: number; level: number; bands: number[] | null; bars: Bars | null }>({
    t: 5.05,
    level: playing ? 1 : 0,
    bands: null,
    bars: null,
  });
  // The style and width are read through refs: changing either redraws, and never restarts listening.
  const shown = useRef(style);
  shown.current = style;
  const wide = useRef(300);
  const redraw = useRef(() => {});
  const [picture, setPicture] = useState(frame.current);
  const [width, setWidth] = useState(300);
  useEffect(() => {
    const el = element.current;
    if (!el) return;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    let visible = false, last = 0, unheard = 0;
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
    const step = (dt: number) => {
      const f = frame.current;
      f.bars = shown.current === "bars" ? stepBars(f.bars, wide.current, f.t, f.level, f.bands, dt) : null;
    };
    const draw = () => {
      if (shown.current === "bars" && frame.current.bars?.h.length !== barCount(wide.current)) step(0);
      setPicture({ ...frame.current });
    };
    // One picture that stands: a fixed moment while playing, the flat shape while paused.
    const still = () => {
      const f = frame.current;
      f.level = playing ? 1 : 0;
      f.bars = null;
      f.t = 5.05;
      for (let i = 0; playing && shown.current === "bars" && i < 40; i++) { f.t += 1 / 30; step(1 / 30); }
      draw();
    };
    redraw.current = () => (motion.matches ? still() : draw());
    const moving = () => playing || frame.current.level > 0 || (shown.current === "bars" && capsUp(frame.current.bars));
    const tick = () => {
      timer = undefined;
      if (!allowed() || motion.matches) return;
      const now = performance.now();
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0.05;
      // Levels are asked for at most about 20 times a second, whatever the frame rate.
      unheard += dt;
      if (!last || unheard >= 0.045) { unheard = 0; hear(); }
      last = now;
      frame.current.t += dt;
      frame.current.level = playing ? Math.min(1, frame.current.level + dt * 3) : Math.max(0, frame.current.level - dt * 1.8);
      step(dt);
      draw();
      if (moving()) timer = setTimeout(tick, frameMs(shown.current));
      else last = 0;
    };
    const wake = () => {
      stop();
      if (!allowed()) return rest("resting");
      if (motion.matches) rest("reduced");
      else if (!playing) rest("resting");
      if (motion.matches) still();
      else if (moving()) tick();
      else draw();
    };
    const intersection = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; wake(); });
    intersection.observe(el);
    const resize = new ResizeObserver(([entry]) => {
      if (!entry) return;
      wide.current = entry.contentRect.width || 300;
      setWidth(wide.current);
      if (visible) redraw.current();
    });
    resize.observe(el);
    document.addEventListener("visibilitychange", wake);
    motion.addEventListener("change", wake);
    return () => { gone = true; rest("resting"); stop(); intersection.disconnect(); resize.disconnect(); document.removeEventListener("visibilitychange", wake); motion.removeEventListener("change", wake); };
  }, [playing, collapsed, sync]);
  useEffect(() => redraw.current(), [style]);
  return <svg ref={element} aria-hidden="true" data-style={style} width="100%" height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} preserveAspectRatio="none" style={{ display: "block" }}>
    {style === "bars" ? <Spectrum bars={picture.bars} level={picture.level} width={width} /> : null}
    {style === "trace" ? <Trace t={picture.t} level={picture.level} bands={picture.bands} width={width} /> : null}
    {style === "ribbon" ? <Ribbon t={picture.t} level={picture.level} bands={picture.bands} width={width} /> : null}
  </svg>;
}

const settle = (tone: string, level: number) => `color-mix(in srgb, var(--idle) ${(1 - level) * 100}%, ${tone})`;

const accent = (u: number) => `color-mix(in srgb, var(--accent-strong) ${(1 - u) * 100}%, var(--accent))`;

type Wave = { t: number; level: number; bands: number[] | null; width: number };

function Ribbon({ t, level, bands, width }: Wave) {
  return ribbonLines(t, level, bands, width).map((points, i) => {
    const u = i / 14;
    const alpha = (0.2 + 0.7 * u * u) * (0.3 + 0.7 * level) + (i === 0 ? 0.25 : 0);
    return <polyline key={i} points={points} fill="none" stroke={settle(accent(u), level)} opacity={alpha} strokeWidth="1" />;
  });
}

function Spectrum({ bars, level, width }: { bars: Bars | null; level: number; width: number }) {
  if (!bars) return null;
  const { rows, caps } = barPaths(bars, width);
  return <>
    {rows.map((d, r) => <path key={r} d={d} fill={settle(accent(r / rows.length), level)} opacity={0.55 + 0.45 * level} />)}
    <path data-part="caps" d={caps} fill="var(--fg-1)" opacity="0.85" />
  </>;
}

function Trace({ t, level, bands, width }: Wave) {
  const color = settle("var(--accent)", level);
  const line = tracePath(t, level, bands, width);
  // A trailing echo, two soft glows that fade out with the motion, then the line itself.
  const passes: [string, number, number][] = [
    [tracePath(t - 0.07, level, bands, width), 1.5, 0.22 * level],
    [line, 8, 0.1 * level],
    [line, 4, 0.22 * level],
    [line, 1.6, 1],
  ];
  return <>
    <path d={`M0 ${HEIGHT / 2}H${width}`} stroke="var(--idle)" opacity="0.35" strokeDasharray="2 6" />
    {passes.map(([d, stroke, opacity], i) => <path key={i} d={d} fill="none" stroke={color} strokeWidth={stroke} strokeLinejoin="round" opacity={opacity} />)}
  </>;
}
